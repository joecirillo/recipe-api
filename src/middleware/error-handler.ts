import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { ZodError } from 'zod'
import { ApiError } from '../errors'
import { toFieldErrors } from '../lib/field-errors'
import { logError } from '../lib/logger'
import { buildError } from '../lib/response'

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof ApiError) {
    return c.json(buildError(c, err.statusCode, err.message, err.code), err.statusCode)
  }

  if (err instanceof ZodError) {
    const message = err.issues[0]?.message ?? 'Validation error'
    return c.json(buildError(c, 400, message, 'VALIDATION_FAILED', toFieldErrors(err)), 400)
  }

  if (err instanceof SyntaxError) {
    return c.json(buildError(c, 400, 'Malformed JSON in request body', 'MALFORMED_JSON'), 400)
  }

  if (err instanceof HTTPException) {
    return c.json(buildError(c, err.status, err.message, 'HTTP_ERROR'), err.status)
  }

  logError({
    message: 'Unhandled error',
    error: err.message,
    stack: err.stack,
  })
  return c.json(buildError(c, 500, 'Internal server error', 'INTERNAL_ERROR'), 500)
}
