import type { ErrorCode } from './lib/error-codes'

export abstract class ApiError extends Error {
  abstract readonly statusCode: 400 | 404 | 409

  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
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

  constructor(code: ErrorCode = 'DUPLICATE_RESOURCE', message = 'Data integrity violation') {
    super(code, message)
    this.name = 'DuplicateError'
  }
}
