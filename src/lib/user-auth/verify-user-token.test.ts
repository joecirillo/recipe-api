import { sign } from 'hono/jwt'
import { beforeAll, describe, expect, it } from 'vitest'
import { UnauthorizedError } from '../../errors'
import {
  createTestSigningKey,
  signTestToken,
  TEST_ISSUER,
  type TestSigningKey,
} from './test-user-tokens'
import { verifyUserToken } from './verify-user-token'

const USER_ID = '0b7c6d5e-4f3a-4b2c-8d1e-9f0a1b2c3d4e'

let key: TestSigningKey
let otherKey: TestSigningKey

beforeAll(async () => {
  key = await createTestSigningKey('current')
  otherKey = await createTestSigningKey('current')
})

function verify(token: string) {
  return verifyUserToken(token, { issuer: TEST_ISSUER, keysFor: async () => [key.publicJwk] })
}

async function expectInvalid(token: string) {
  const error = await verify(token).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(UnauthorizedError)
  expect(error).toMatchObject({ code: 'INVALID_USER_TOKEN' })
}

describe('verifyUserToken', () => {
  it('returns the user ID and email from a valid token', async () => {
    const token = await signTestToken(key, { sub: USER_ID, email: 'a@example.com' })

    await expect(verify(token)).resolves.toEqual({ id: USER_ID, email: 'a@example.com' })
  })

  it('returns a null email when the token has none', async () => {
    const token = await signTestToken(key, { email: undefined })

    await expect(verify(token)).resolves.toMatchObject({ email: null })
  })

  it('asks for keys by the token key ID', async () => {
    const token = await signTestToken(key)
    const requested: string[] = []

    await verifyUserToken(token, {
      issuer: TEST_ISSUER,
      keysFor: async (kid) => {
        requested.push(kid)
        return [key.publicJwk]
      },
    })

    expect(requested).toEqual(['current'])
  })

  it('rejects a token signed by a different key with the same key ID', async () => {
    await expectInvalid(await signTestToken(otherKey))
  })

  it('rejects a token with a tampered payload', async () => {
    const [header, , signature] = (await signTestToken(key)).split('.')
    const forged = btoa(
      JSON.stringify({ sub: 'someone-else', aud: 'authenticated', iss: TEST_ISSUER }),
    )
      .replace(/=+$/, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')

    await expectInvalid(`${header}.${forged}.${signature}`)
  })

  it('rejects a token from another issuer', async () => {
    await expectInvalid(await signTestToken(key, { iss: 'https://other.supabase.co/auth/v1' }))
  })

  it('rejects a token for another audience', async () => {
    await expectInvalid(await signTestToken(key, { aud: 'anon' }))
  })

  it('rejects an expired token', async () => {
    await expectInvalid(await signTestToken(key, { exp: Math.floor(Date.now() / 1000) - 10 }))
  })

  it.each([
    ['without a subject', undefined],
    ['whose subject is not a UUID', 'user-1'],
  ])('rejects a token %s', async (_, sub) => {
    await expectInvalid(await signTestToken(key, { sub }))
  })

  it('rejects a token signed with a shared secret', async () => {
    const token = await sign({ sub: 'user-1', aud: 'authenticated', iss: TEST_ISSUER }, 'secret')

    await expectInvalid(token)
  })

  it('rejects an RS256 token even when its key is published', async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )
    const rsaKey: TestSigningKey = {
      kid: 'rsa',
      privateJwk: Object.assign(await crypto.subtle.exportKey('jwk', pair.privateKey), {
        alg: 'RS256',
        kid: 'rsa',
      }),
      publicJwk: Object.assign(await crypto.subtle.exportKey('jwk', pair.publicKey), {
        alg: 'RS256',
        kid: 'rsa',
      }),
    }
    const token = await signTestToken(rsaKey)

    const error = await verifyUserToken(token, {
      issuer: TEST_ISSUER,
      keysFor: async () => [rsaKey.publicJwk],
    }).catch((e: unknown) => e)

    expect(error).toMatchObject({ code: 'INVALID_USER_TOKEN' })
  })

  it('rejects a value that is not a JWT', async () => {
    await expectInvalid('not-a-token')
  })
})
