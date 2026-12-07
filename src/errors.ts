import type { ErrorCode } from './lib/error-codes'

export abstract class ApiError extends Error {
  abstract readonly statusCode: 400 | 401 | 403 | 404 | 409

  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
  }
}

export class UnauthorizedError extends ApiError {
  readonly statusCode = 401

  constructor(code: ErrorCode, message = 'Unauthorized') {
    super(code, message)
    this.name = 'UnauthorizedError'
  }
}

export class ForbiddenError extends ApiError {
  readonly statusCode = 403

  constructor(code: ErrorCode, message = 'Forbidden') {
    super(code, message)
    this.name = 'ForbiddenError'
  }
}

export class NotFoundError extends ApiError {
  readonly statusCode = 404

  constructor(code: ErrorCode, message = 'Not found') {
    super(code, message)
    this.name = 'NotFoundError'
  }
}

export class BadRequestError extends ApiError {
  readonly statusCode = 400

  constructor(code: ErrorCode, message = 'Bad request') {
    super(code, message)
    this.name = 'BadRequestError'
  }
}

export class DuplicateError extends ApiError {
  readonly statusCode = 409

  constructor(code: ErrorCode, message = 'Data integrity violation') {
    super(code, message)
    this.name = 'DuplicateError'
  }
}
