import type { ZodError, core } from 'zod'
import type { FieldErrorCode } from './error-codes'

export interface FieldError {
  field: string
  code: FieldErrorCode
  message: string
}

const FIELD_ERROR_CODES: Partial<Record<core.$ZodIssue['code'], FieldErrorCode>> = {
  invalid_type: 'INVALID_TYPE',
  too_small: 'TOO_SMALL',
  too_big: 'TOO_BIG',
  invalid_format: 'INVALID_FORMAT',
  invalid_value: 'INVALID_VALUE',
}

function formatFieldPath(path: PropertyKey[]): string {
  return path.reduce<string>((formatted, segment) => {
    if (typeof segment === 'number') return `${formatted}[${segment}]`
    return formatted ? `${formatted}.${String(segment)}` : String(segment)
  }, '')
}

export function toFieldErrors(error: ZodError): FieldError[] {
  const byField = new Map<string, FieldError>()
  for (const issue of error.issues) {
    const field = formatFieldPath(issue.path)
    if (byField.has(field)) continue
    byField.set(field, {
      field,
      code: FIELD_ERROR_CODES[issue.code] ?? 'INVALID',
      message: issue.message,
    })
  }
  return [...byField.values()]
}
