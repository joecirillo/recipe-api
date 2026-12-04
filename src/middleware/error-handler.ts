import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { ZodError } from 'zod'
import { ApiError } from '../errors'
import { toFieldErrors } from '../lib/field-errors'
import { logError } from '../lib/logger'
import { errorResponse } from '../lib/response'

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof ApiError) {
    return errorResponse(c, err.statusCode, err.message, err.code)
  }

  if (err instanceof ZodError) {
    const message = err.issues[0]?.message ?? 'Validation error'
    return errorResponse(c, 400, message, 'VALIDATION_FAILED', toFieldErrors(err))
  }

  if (err instanceof SyntaxError) {
    return errorResponse(c, 400, 'Malformed JSON in request body', 'MALFORMED_JSON')
  }

  if (err instanceof HTTPException) {
    return errorResponse(c, err.status, err.message, 'HTTP_ERROR')
  }

  logError({
    message: 'Unhandled error',
    error: err.message,
    stack: err.stack,
  })
  return errorResponse(c, 500, 'Internal server error', 'INTERNAL_ERROR')
}
