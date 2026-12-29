import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { errorHandler } from '../../middleware/error-handler'
import { requireUser } from './auth-user'

function buildApp(user?: { id: string; email: string | null }) {
  const app = new Hono()
  app.onError(errorHandler)
  app.use('*', async (c, next) => {
    if (user) c.set('user', user)
    await next()
  })
  app.get('/me', (c) => c.json(requireUser(c)))
  return app
}

describe('requireUser', () => {
  it('returns the signed-in user', async () => {
    const user = { id: 'user-1', email: 'a@example.com' }

    const res = await buildApp(user).request('/me')

    expect(await res.json()).toEqual(user)
  })

  it('responds 401 SIGN_IN_REQUIRED when nobody is signed in', async () => {
    const res = await buildApp().request('/me')
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(401)
    expect(res.headers.get('Content-Type')).toBe('application/problem+json')
    expect(body).toMatchObject({ code: 'SIGN_IN_REQUIRED', title: 'Unauthorized', instance: '/me' })
  })
})
