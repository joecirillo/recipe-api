import type { Context } from 'hono'
import { UnauthorizedError } from '../../errors'

export type AuthUser = { id: string; email: string | null }

declare module 'hono' {
  interface ContextVariableMap {
    user?: AuthUser
  }
}

export function requireUser(c: Context): AuthUser {
  const user = c.get('user')
  if (!user) {
    throw new UnauthorizedError('SIGN_IN_REQUIRED', 'Sign in to do this')
  }
  return user
}
