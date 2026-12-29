import { describe, expect, it, vi } from 'vitest'
import {
  createTestSigningKey,
  jwksFetch,
  signTestToken,
  TEST_SUPABASE_URL,
} from './lib/user-auth/test-user-tokens'
import app from './index'

const env = {
  USER_API_KEY: 'user-key',
  ADMIN_API_KEY: 'admin-key',
  SUPABASE_URL: TEST_SUPABASE_URL,
}
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function request(path: string, headers: Record<string, string> = {}) {
  return app.request(path, { headers: { 'X-Api-Key': env.USER_API_KEY, ...headers } }, env)
}

describe('notFound', () => {
  it('returns the standard error envelope for an unmatched route', async () => {
    const res = await request('/nope')
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(404)
    expect(body.detail).toBe('Route not found')
    expect(body.instance).toBe('/nope')
    expect('data' in body).toBe(false)
  })
})

describe('request ID', () => {
  it('generates an ID for requests that do not send one', async () => {
    const res = await app.request('/health')

    expect(res.status).toBe(200)
    expect(res.headers.get('X-Request-Id')).toMatch(UUID_REGEX)
  })

  it('generates a different ID per request', async () => {
    const first = await app.request('/health')
    const second = await app.request('/health')

    expect(first.headers.get('X-Request-Id')).not.toBe(second.headers.get('X-Request-Id'))
  })

  it('reuses a valid incoming X-Request-Id', async () => {
    const res = await request('/health', { 'X-Request-Id': 'frontend-abc_123' })

    expect(res.headers.get('X-Request-Id')).toBe('frontend-abc_123')
  })

  it.each([
    ['contains characters outside [A-Za-z0-9_=-]', 'bad id {"forged":true}'],
    ['is longer than 255 characters', 'a'.repeat(256)],
  ])('replaces an incoming ID that %s', async (_, incoming) => {
    const res = await request('/health', { 'X-Request-Id': incoming })

    expect(res.headers.get('X-Request-Id')).toMatch(UUID_REGEX)
  })

  it('sets the header on a 204 with no body', async () => {
    const key = await createTestSigningKey()
    vi.stubGlobal('fetch', jwksFetch(key))
    const bucket = { delete: async () => undefined }
    const res = await app.request(
      '/recipes/images?key=recipes/a.jpg',
      {
        method: 'DELETE',
        headers: {
          'X-Api-Key': env.USER_API_KEY,
          'X-Request-Id': 'trace-204',
          Authorization: `Bearer ${await signTestToken(key)}`,
        },
      },
      { ...env, IMAGE_BUCKET: bucket },
    )
    vi.unstubAllGlobals()

    expect(res.status).toBe(204)
    expect(res.headers.get('X-Request-Id')).toBe('trace-204')
  })

  it('puts the same ID in the header and body of a 404', async () => {
    const res = await request('/nope', { 'X-Request-Id': 'trace-404' })
    const body = (await res.json()) as Record<string, unknown>

    expect(res.headers.get('X-Request-Id')).toBe('trace-404')
    expect(body.requestId).toBe('trace-404')
  })

  it('puts the same ID in the header and body when auth rejects the request', async () => {
    const res = await app.request('/tags', { headers: { 'X-Request-Id': 'trace-401' } }, env)
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(401)
    expect(res.headers.get('X-Request-Id')).toBe('trace-401')
    expect(body.requestId).toBe('trace-401')
  })

  it('puts the same ID in the header and body of a thrown route error', async () => {
    const res = await request('/recipes/not-a-number', { 'X-Request-Id': 'trace-400' })
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(400)
    expect(res.headers.get('X-Request-Id')).toBe('trace-400')
    expect(body.requestId).toBe('trace-400')
  })
})

describe('user auth', () => {
  it('lets requests without a user token through', async () => {
    const res = await request('/nope')

    expect(res.status).toBe(404)
  })

  it('rejects a malformed user token on any route', async () => {
    const res = await request('/nope', { Authorization: 'Basic abc' })
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(401)
    expect(body.code).toBe('INVALID_USER_TOKEN')
  })
})
