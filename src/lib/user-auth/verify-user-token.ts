import { decode, verifyWithJwks } from 'hono/jwt'
import type { HonoJsonWebKey } from 'hono/utils/jwt/jws'
import { UnauthorizedError } from '../../errors'
import type { AuthUser } from './auth-user'

const SUPABASE_AUDIENCE = 'authenticated'
const ALLOWED_ALGORITHMS = ['ES256', 'RS256'] as const
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type VerifyUserTokenOptions = {
  issuer: string
  keysFor: (kid: string) => Promise<HonoJsonWebKey[]>
}

export async function verifyUserToken(
  token: string,
  { issuer, keysFor }: VerifyUserTokenOptions,
): Promise<AuthUser> {
  const kid = readKeyId(token)
  const keys = await keysFor(kid)

  let payload: Record<string, unknown>
  try {
    payload = await verifyWithJwks(token, {
      keys,
      allowedAlgorithms: ALLOWED_ALGORITHMS,
      verification: { iss: issuer, aud: SUPABASE_AUDIENCE },
    })
  } catch {
    throw invalidToken()
  }

  if (typeof payload.sub !== 'string' || !UUID_PATTERN.test(payload.sub)) {
    throw invalidToken()
  }
  return { id: payload.sub, email: verifiedEmail(payload) }
}

// Emails grant admin (ADMIN_EMAILS), so only an email the user can't fake is trusted.
// user_metadata is writable by the user (supabase.auth.updateUser), so its email_verified flag
// can't be relied on. app_metadata is server-controlled; provider "google" means the account was
// created through Google, which only issues verified addresses. provider is the sign-up method,
// not the source of the current email, so this also relies on Supabase's "Confirm email" and
// "Secure email change" staying on: otherwise a user could switch to an unconfirmed address.
const TRUSTED_EMAIL_PROVIDERS = new Set(['google'])

function verifiedEmail(payload: Record<string, unknown>): string | null {
  const appMetadata = payload.app_metadata
  const provider =
    typeof appMetadata === 'object' && appMetadata !== null
      ? (appMetadata as { provider?: unknown }).provider
      : undefined
  const isTrusted = typeof provider === 'string' && TRUSTED_EMAIL_PROVIDERS.has(provider)
  return isTrusted && typeof payload.email === 'string' ? payload.email : null
}

function readKeyId(token: string): string {
  let kid: unknown
  try {
    kid = decode(token).header.kid
  } catch {
    throw invalidToken()
  }
  if (typeof kid !== 'string' || kid === '') throw invalidToken()
  return kid
}

function invalidToken(): UnauthorizedError {
  return new UnauthorizedError('INVALID_USER_TOKEN', 'Invalid or expired user token')
}
