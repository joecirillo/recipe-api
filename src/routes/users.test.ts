import { Hono } from 'hono'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { NotFoundError } from '../errors'
import {
  createTestSigningKey,
  jwksFetch,
  signTestToken,
  TEST_SUPABASE_URL,
  type TestSigningKey,
} from '../lib/user-auth/test-user-tokens'
import { errorHandler } from '../middleware/error-handler'
import { createUserAuthMiddleware } from '../middleware/user-auth'
import * as userService from '../services/user-service'
import { userRouter } from './users'

vi.mock('../services/user-service')

const ENV = {
  SUPABASE_URL: TEST_SUPABASE_URL,
  ADMIN_EMAILS: 'chef@example.com',
  HYPERDRIVE: { connectionString: 'postgres://unused' } as Hyperdrive,
}
const USER_ID = '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d'
const PROFILE: userService.UserProfile = {
  id: USER_ID,
  email: 'cook@example.com',
  displayName: 'Ada',
  isAdmin: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

let key: TestSigningKey
let app: Hono<{ Bindings: typeof ENV }>

beforeAll(async () => {
  key = await createTestSigningKey()
  app = new Hono<{ Bindings: typeof ENV }>()
  app.onError(errorHandler)
  app.use('*', createUserAuthMiddleware(jwksFetch(key)))
  app.route('/users', userRouter)
})

afterEach(() => {
  vi.resetAllMocks()
})

async function send(
  method: 'GET' | 'PUT',
  { claims, body }: { claims?: Record<string, unknown> | null; body?: string } = {},
) {
  const headers: Record<string, string> = {}
  if (claims !== null) headers.Authorization = `Bearer ${await signTestToken(key, claims)}`
  return app.request('/users/me', { method, headers, body }, ENV)
}

describe('PUT /users/me', () => {
  it('provisions the signed-in user and returns the profile', async () => {
    vi.mocked(userService.provisionUser).mockResolvedValue(PROFILE)

    const res = await send('PUT', { body: JSON.stringify({ displayName: 'Ada' }) })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: PROFILE })
    expect(userService.provisionUser).toHaveBeenCalledWith(expect.anything(), {
      user: { id: USER_ID, email: 'cook@example.com' },
      displayName: 'Ada',
      isAdmin: false,
    })
  })

  it('accepts an empty body', async () => {
    vi.mocked(userService.provisionUser).mockResolvedValue(PROFILE)

    const res = await send('PUT')

    expect(res.status).toBe(200)
    expect(vi.mocked(userService.provisionUser).mock.calls[0][1].displayName).toBeUndefined()
  })

  it.each([['""'], ['"   "']])('treats a blank display name %s as omitted', async (name) => {
    vi.mocked(userService.provisionUser).mockResolvedValue(PROFILE)

    await send('PUT', { body: `{"displayName":${name}}` })

    expect(vi.mocked(userService.provisionUser).mock.calls[0][1].displayName).toBeUndefined()
  })

  it('trims the display name', async () => {
    vi.mocked(userService.provisionUser).mockResolvedValue(PROFILE)

    await send('PUT', { body: JSON.stringify({ displayName: '  Ada  ' }) })

    expect(vi.mocked(userService.provisionUser).mock.calls[0][1].displayName).toBe('Ada')
  })

  it('marks users listed in ADMIN_EMAILS as admin, ignoring case', async () => {
    vi.mocked(userService.provisionUser).mockResolvedValue(PROFILE)

    await send('PUT', { claims: { email: 'Chef@Example.com' } })

    expect(vi.mocked(userService.provisionUser).mock.calls[0][1].isAdmin).toBe(true)
  })

  it('does not make a listed email an admin when it is not from Google', async () => {
    vi.mocked(userService.provisionUser).mockResolvedValue(PROFILE)

    await send('PUT', {
      claims: {
        email: 'chef@example.com',
        app_metadata: { provider: 'email' },
        user_metadata: { email_verified: true },
      },
    })

    expect(vi.mocked(userService.provisionUser).mock.calls[0][1]).toMatchObject({
      user: { email: null },
      isAdmin: false,
    })
  })

  it.each([
    ['a display name over 100 characters', JSON.stringify({ displayName: 'a'.repeat(101) })],
    ['a non-string display name', JSON.stringify({ displayName: 42 })],
  ])('rejects %s', async (_, body) => {
    const res = await send('PUT', { body })

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(userService.provisionUser).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON', async () => {
    const res = await send('PUT', { body: '{' })

    expect(await res.json()).toMatchObject({ code: 'MALFORMED_JSON' })
  })

  it('returns 401 without a user token', async () => {
    const res = await send('PUT', { claims: null })

    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ code: 'SIGN_IN_REQUIRED' })
    expect(userService.provisionUser).not.toHaveBeenCalled()
  })
})

describe('GET /users/me', () => {
  it('returns the stored profile', async () => {
    vi.mocked(userService.getUserProfile).mockResolvedValue(PROFILE)

    const res = await send('GET')

    expect(await res.json()).toEqual({ data: PROFILE })
    expect(userService.getUserProfile).toHaveBeenCalledWith(expect.anything(), USER_ID)
  })

  it('returns 404 when the user has not been provisioned', async () => {
    vi.mocked(userService.getUserProfile).mockRejectedValue(
      new NotFoundError('USER_NOT_FOUND', 'User has not been provisioned'),
    )

    const res = await send('GET')

    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: 'USER_NOT_FOUND' })
  })

  it('returns 401 without a user token', async () => {
    const res = await send('GET', { claims: null })

    expect(res.status).toBe(401)
    expect(userService.getUserProfile).not.toHaveBeenCalled()
  })
})
