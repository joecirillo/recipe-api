import { Hono } from 'hono'
import { z } from 'zod'
import { createDb } from '../db/client'
import { isAdminEmail } from '../lib/admin-emails'
import { buildSuccess } from '../lib/response'
import { requireUser } from '../lib/user-auth/auth-user'
import { getUserProfile, provisionUser } from '../services/user-service'

export const ProvisionUserSchema = z.object({
  displayName: z
    .string({ error: 'Display name must be a string.' })
    .trim()
    .max(100, 'Display name must be at most 100 characters.')
    .optional()
    .transform((name) => (name === '' ? undefined : name)),
})

export const userRouter = new Hono<{ Bindings: CloudflareBindings }>()

userRouter.put('/me', async (c) => {
  const user = requireUser(c)
  // The body is optional. Malformed JSON still throws a SyntaxError, which the error handler
  // maps to MALFORMED_JSON.
  const rawBody = await c.req.text()
  const { displayName } = ProvisionUserSchema.parse(rawBody ? JSON.parse(rawBody) : {})

  const db = createDb(c.env.HYPERDRIVE.connectionString)
  const data = await provisionUser(db, {
    user,
    displayName,
    isAdmin: isAdminEmail(user.email, c.env.ADMIN_EMAILS),
  })
  return c.json(buildSuccess(data), 200)
})

userRouter.get('/me', async (c) => {
  const user = requireUser(c)
  const db = createDb(c.env.HYPERDRIVE.connectionString)
  const data = await getUserProfile(db, user.id)
  return c.json(buildSuccess(data), 200)
})
