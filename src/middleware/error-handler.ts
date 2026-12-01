import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { ZodError } from 'zod'
import { BadRequestError, DuplicateError, NotFoundError } from '../errors'
import { ImportError } from '../lib/recipe-import/import-error'
import { logError } from '../lib/logger'
import { buildError } from '../lib/response'

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof NotFoundError) {
    return c.json(buildError(c, 404, err.message), 404)
  }

  if (err instanceof BadRequestError) {
    return c.json(buildError(c, 400, err.message), 400)
  }

  if (err instanceof ImportError) {
    return c.json(buildError(c, 400, err.message, err.code), 400)
  }

  if (err instanceof DuplicateError) {
    return c.json(buildError(c, 409, err.message), 409)
  }

  if (err instanceof ZodError) {
    const message = err.issues[0]?.message ?? 'Validation error'
    return c.json(buildError(c, 400, message), 400)
  }

  if (err instanceof SyntaxError) {
    return c.json(buildError(c, 400, 'Malformed JSON in request body'), 400)
  }

  if (err instanceof HTTPException) {
    return c.json(buildError(c, err.status, err.message), err.status)
  }

  logError({
    message: 'Unhandled error',
    error: err.message,
    stack: err.stack,
  })
  return c.json(buildError(c, 500, 'Internal server error'), 500)
}
