import { describe, expect, it } from 'vitest'
import app from '../index'
import { TEST_SUPABASE_URL } from '../lib/user-auth/test-user-tokens'

const ENV = {
  USER_API_KEY: 'test-user-key',
  ADMIN_API_KEY: 'test-admin-key',
  SUPABASE_URL: TEST_SUPABASE_URL,
}

describe.each([
  ['POST', '/recipes'],
  ['PATCH', '/recipes/1'],
  ['DELETE', '/recipes/1'],
  ['POST', '/recipes/import-preview'],
  ['POST', '/recipes/images/presign'],
  ['POST', '/recipes/images'],
  ['DELETE', '/recipes/images?key=recipes/a.jpg'],
])('%s %s', (method, path) => {
  it.each([
    ['user', ENV.USER_API_KEY],
    ['admin', ENV.ADMIN_API_KEY],
  ])(
    'returns 401 SIGN_IN_REQUIRED without a user token, even with the %s API key',
    async (_, key) => {
      const res = await app.request(
        path,
        { method, headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' }, body: '{}' },
        ENV,
      )

      expect(res.status).toBe(401)
      expect(await res.json()).toMatchObject({ code: 'SIGN_IN_REQUIRED' })
    },
  )
})
