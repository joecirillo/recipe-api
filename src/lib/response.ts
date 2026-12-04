import type { Context } from 'hono'
import type { ErrorCode } from './error-codes'
import type { FieldError } from './field-errors'

export interface CursorPagination {
  nextCursor: string | null
  limit: number
}

export interface ResponseMeta {
  pagination?: CursorPagination
}

export interface ApiSuccessResponse<T> {
  timestamp: string
  status: number
  message: string
  data: T
  meta?: ResponseMeta
}

export interface ApiErrorResponse {
  timestamp: string
  status: number
  message: string
  path: string
  requestId: string
  code: ErrorCode
  errors?: FieldError[]
}

export function buildSuccess<T>(
  status: number,
  message: string,
  data: T,
  meta?: ResponseMeta,
): ApiSuccessResponse<T> {
  const base = { timestamp: new Date().toISOString(), status, message, data }
  return meta ? { ...base, meta } : base
}

export function buildError(
  c: Context,
  status: number,
  message: string,
  code: ErrorCode,
  errors?: FieldError[],
): ApiErrorResponse {
  const base = {
    timestamp: new Date().toISOString(),
    status,
    message,
    path: c.req.path,
    requestId: c.get('requestId'),
    code,
  }
  return errors ? { ...base, errors } : base
}
