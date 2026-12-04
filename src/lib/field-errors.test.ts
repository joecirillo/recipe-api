import { z } from 'zod'
import { describe, expect, it } from 'vitest'
import { toFieldErrors } from './field-errors'

function issuesFor(schema: z.ZodType, input: unknown) {
  const result = schema.safeParse(input)
  if (result.success) throw new Error('expected validation to fail')
  return toFieldErrors(result.error)
}

describe('toFieldErrors', () => {
  it('maps Zod issue codes to stable field error codes', () => {
    const schema = z.object({
      name: z.string(),
      servings: z.number().max(10),
      steps: z.array(z.string()).min(1),
      sourceUrl: z.url(),
      unit: z.enum(['g', 'kg']),
      cuisine: z.object({ id: z.number().optional() }).refine((c) => c.id !== undefined, {
        message: 'Cuisine needs an id',
      }),
    })

    const errors = issuesFor(schema, {
      name: 1,
      servings: 11,
      steps: [],
      sourceUrl: 'nope',
      unit: 'lb',
      cuisine: {},
    })

    expect(errors.map(({ field, code }) => ({ field, code }))).toEqual([
      { field: 'name', code: 'INVALID_TYPE' },
      { field: 'servings', code: 'TOO_BIG' },
      { field: 'steps', code: 'TOO_SMALL' },
      { field: 'sourceUrl', code: 'INVALID_FORMAT' },
      { field: 'unit', code: 'INVALID_VALUE' },
      { field: 'cuisine', code: 'INVALID' },
    ])
  })

  it('formats nested paths with dots and array indexes', () => {
    const schema = z.object({
      ingredients: z.array(z.object({ notes: z.object({ text: z.string() }) })),
    })

    const errors = issuesFor(schema, { ingredients: [{ notes: { text: 'ok' } }, { notes: {} }] })

    expect(errors[0].field).toBe('ingredients[1].notes.text')
  })

  it('keeps only the first issue for a field', () => {
    const schema = z.object({
      name: z
        .string()
        .min(5, 'too short')
        .regex(/^[A-Z]/, 'must be capitalized'),
    })

    expect(issuesFor(schema, { name: 'abc' })).toEqual([
      { field: 'name', code: 'TOO_SMALL', message: 'too short' },
    ])
  })

  it('uses an empty field for errors about the whole body', () => {
    expect(issuesFor(z.object({}), [])).toEqual([
      expect.objectContaining({ field: '', code: 'INVALID_TYPE' }),
    ])
  })
})
