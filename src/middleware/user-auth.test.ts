import { Hono } from 'hono'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createTestSigningKey,
  jwksFetch,
  signTestToken,
  TEST_JWKS_URI,
  TEST_SUPABASE_URL,
  type TestSigningKey,
} from '../lib/user-auth/test-user-tokens'
import * as logger from '../lib/logger'
import { errorHandler } from './error-handler'
import { createUserAuthMiddleware } from './user-auth'

const ENV = { SUPABASE_URL: TEST_SUPABASE_URL }
const USER_ID = '0b7c6d5e-4f3a-4b2c-8d1e-9f0a1b2c3d4e'

let key: TestSigningKey

beforeAll(async () => {
  key = await createTestSigningKey()
})

function buildApp(fetchImpl: typeof fetch = jwksFetch(key)) {
  const app = new Hono<{ Bindings: typeof ENV }>()
  app.onError(errorHandler)
  app.use('*', createUserAuthMiddleware(fetchImpl))
  app.get('/whoami', (c) => c.json({ user: c.get('user') ?? null }))
  return app
}

function request(app: Hono<{ Bindings: typeof ENV }>, authorization?: string) {
  const headers: Record<string, string> =
    authorization === undefined ? {} : { Authorization: authorization }
  return app.request('/whoami', { headers }, ENV)
}

async function expectProblem(res: Response, code: string) {
  expect(res.status).toBe(401)
  expect(res.headers.get('Content-Type')).toBe('application/problem+json')
  expect(await res.json()).toMatchObject({ status: 401, code, instance: '/whoami' })
}

describe('userAuthMiddleware', () => {
  it('sets the user from a valid bearer token', async () => {
    const token = await signTestToken(key, { sub: USER_ID, email: 'a@example.com' })

    const res = await request(buildApp(), `Bearer ${token}`)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user: { id: USER_ID, email: 'a@example.com' } })
  })

  it('continues as anonymous without an Authorization header', async () => {
    const fetchImpl = vi.fn(jwksFetch(key))

    const res = await request(buildApp(fetchImpl))

    expect(await res.json()).toEqual({ user: null })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('fetches keys from the project JWKS endpoint', async () => {
    const fetchImpl = vi.fn(jwksFetch(key))

    await request(buildApp(fetchImpl), `Bearer ${await signTestToken(key)}`)

    expect(fetchImpl).toHaveBeenCalledWith(TEST_JWKS_URI)
  })

  it('reuses fetched keys across requests', async () => {
    const fetchImpl = vi.fn(jwksFetch(key))
    const app = buildApp(fetchImpl)
    const token = await signTestToken(key)

    await request(app, `Bearer ${token}`)
    await request(app, `Bearer ${token}`)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects an invalid token instead of continuing as anonymous', async () => {
    const token = await signTestToken(key, { exp: Math.floor(Date.now() / 1000) - 10 })

    await expectProblem(await request(buildApp(), `Bearer ${token}`), 'INVALID_USER_TOKEN')
  })

  it.each([['Basic abc'], ['Bearer'], ['Bearer a b'], ['']])(
    'rejects a malformed Authorization header %j',
    async (header) => {
      await expectProblem(await request(buildApp(), header), 'INVALID_USER_TOKEN')
    },
  )

  it('responds 500 when the signing keys cannot be fetched', async () => {
    const logError = vi.spyOn(logger, 'logError').mockImplementation(() => {})
    const app = buildApp(async () => new Response('down', { status: 503 }))

    const res = await request(app, `Bearer ${await signTestToken(key)}`)

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ code: 'INTERNAL_ERROR' })
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining('503') }),
    )
    logError.mockRestore()
  })

  it.each([
    ['missing', undefined],
    ['not a URL', 'test-project.supabase.co'],
  ])('responds 500 with a clear log when SUPABASE_URL is %s', async (_, supabaseUrl) => {
    const logError = vi.spyOn(logger, 'logError').mockImplementation(() => {})
    const app = buildApp()

    const res = await app.request(
      '/whoami',
      { headers: { Authorization: `Bearer ${await signTestToken(key)}` } },
      { SUPABASE_URL: supabaseUrl },
    )

    expect(res.status).toBe(500)
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining('SUPABASE_URL') }),
    )
    logError.mockRestore()
  })

  it('accepts a SUPABASE_URL with a trailing slash', async () => {
    const res = await buildApp().request(
      '/whoami',
      { headers: { Authorization: `Bearer ${await signTestToken(key)}` } },
      { SUPABASE_URL: `${TEST_SUPABASE_URL}/` },
    )

    expect(res.status).toBe(200)
  })
})
