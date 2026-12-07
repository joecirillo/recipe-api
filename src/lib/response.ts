import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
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
  data: T
  meta?: ResponseMeta
}

export interface ProblemDetails {
  type: 'about:blank'
  title: string
  status: number
  detail: string
  instance: string
  code: ErrorCode
  requestId: string
  errors?: FieldError[]
}

const STATUS_TITLES: Partial<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
}

const PROBLEM_HEADERS = { 'Content-Type': 'application/problem+json' }

export function buildSuccess<T>(data: T, meta?: ResponseMeta): ApiSuccessResponse<T> {
  return meta ? { data, meta } : { data }
}

// RFC 9457: with type "about:blank", title should be the status's reason phrase.
// `code` is the machine-readable discriminator.
export function buildError(
  c: Context,
  status: number,
  detail: string,
  code: ErrorCode,
  errors?: FieldError[],
): ProblemDetails {
  const problem: ProblemDetails = {
    type: 'about:blank',
    title: STATUS_TITLES[status] ?? 'Error',
    status,
    detail,
    instance: c.req.path,
    code,
    requestId: c.get('requestId'),
  }
  return errors ? { ...problem, errors } : problem
}

export function errorResponse(
  c: Context,
  status: ContentfulStatusCode,
  detail: string,
  code: ErrorCode,
  errors?: FieldError[],
): Response {
  return c.json(buildError(c, status, detail, code, errors), status, PROBLEM_HEADERS)
}
