import type { MiddlewareHandler } from 'hono'
import { UnauthorizedError } from '../errors'
import { JwksCache } from '../lib/user-auth/jwks-cache'
import { supabaseAuthIssuer } from '../lib/user-auth/supabase-issuer'
import { verifyUserToken } from '../lib/user-auth/verify-user-token'

const BEARER_PATTERN = /^Bearer\s+(\S+)$/i

// Workers throws "Illegal invocation" when fetch is called as a method of another object,
// which is how JwksCache would call a bare `fetch` stored on it.
const globalFetch: typeof fetch = (input, init) => fetch(input, init)

export function createUserAuthMiddleware(
  fetchImpl: typeof fetch = globalFetch,
): MiddlewareHandler<{ Bindings: CloudflareBindings }> {
  const caches = new Map<string, JwksCache>()

  const cacheFor = (jwksUri: string): JwksCache => {
    let cache = caches.get(jwksUri)
    if (!cache) {
      cache = new JwksCache(jwksUri, fetchImpl)
      caches.set(jwksUri, cache)
    }
    return cache
  }

  return async (c, next) => {
    const authorization = c.req.header('Authorization')
    if (authorization === undefined) return next()

    const token = BEARER_PATTERN.exec(authorization)?.[1]
    if (!token) {
      throw new UnauthorizedError(
        'INVALID_USER_TOKEN',
        'Authorization header must be a Bearer token',
      )
    }

    const issuer = supabaseAuthIssuer(c.env.SUPABASE_URL)
    const cache = cacheFor(`${issuer}/.well-known/jwks.json`)
    c.set('user', await verifyUserToken(token, { issuer, keysFor: (kid) => cache.keysFor(kid) }))
    return next()
  }
}

export const userAuthMiddleware = createUserAuthMiddleware()
