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

// Only a verified email is trusted: emails grant admin (ADMIN_EMAILS), so an unverified
// address could otherwise claim someone else's role. Supabase records verification in
// user_metadata.email_verified (always true for Google sign-in).
function verifiedEmail(payload: Record<string, unknown>): string | null {
  const metadata = payload.user_metadata
  const isVerified =
    typeof metadata === 'object' &&
    metadata !== null &&
    (metadata as { email_verified?: unknown }).email_verified === true
  return isVerified && typeof payload.email === 'string' ? payload.email : null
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
