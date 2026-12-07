import type { MiddlewareHandler } from 'hono'
import { errorResponse } from '../lib/response'

export const authMiddleware: MiddlewareHandler<{ Bindings: CloudflareBindings }> = async (
  c,
  next,
) => {
  const apiKey = c.req.header('X-Api-Key')
  if (apiKey && (apiKey === c.env.USER_API_KEY || apiKey === c.env.ADMIN_API_KEY)) {
    return next()
  }
  return errorResponse(c, 401, 'Invalid or missing API key', 'INVALID_API_KEY')
}
