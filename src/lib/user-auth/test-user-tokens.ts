import type { MiddlewareHandler } from 'hono'
import { sign } from 'hono/jwt'
import type { HonoJsonWebKey } from 'hono/utils/jwt/jws'
import type { AuthUser } from './auth-user'

export const TEST_SUPABASE_URL = 'https://test-project.supabase.co'
export const TEST_ISSUER = `${TEST_SUPABASE_URL}/auth/v1`
export const TEST_JWKS_URI = `${TEST_ISSUER}/.well-known/jwks.json`

export type TestSigningKey = { kid: string; privateJwk: HonoJsonWebKey; publicJwk: HonoJsonWebKey }

export async function createTestSigningKey(kid = 'test-key'): Promise<TestSigningKey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return {
    kid,
    privateJwk: Object.assign(privateJwk, { alg: 'ES256', kid }),
    publicJwk: Object.assign(publicJwk, { alg: 'ES256', kid }),
  }
}

export function signTestToken(
  key: TestSigningKey,
  claims: Record<string, unknown> = {},
): Promise<string> {
  const nowSeconds = Math.floor(Date.now() / 1000)
  return sign(
    {
      sub: '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d',
      email: 'cook@example.com',
      app_metadata: { provider: 'google', providers: ['google'] },
      iss: TEST_ISSUER,
      aud: 'authenticated',
      iat: nowSeconds,
      exp: nowSeconds + 3600,
      ...claims,
    },
    key.privateJwk,
  )
}

export function jwksFetch(...keys: TestSigningKey[]): typeof fetch {
  return async () => Response.json({ keys: keys.map((key) => key.publicJwk) })
}

export const TEST_USER: AuthUser = {
  id: '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d',
  email: 'cook@example.com',
}

export function signedInAs(user: AuthUser = TEST_USER): MiddlewareHandler {
  return async (c, next) => {
    c.set('user', user)
    await next()
  }
}
