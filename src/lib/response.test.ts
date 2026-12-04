import { describe, expect, it } from 'vitest'
import { buildSuccess } from './response'

describe('buildSuccess', () => {
  it('returns only data when no meta is given', () => {
    expect(buildSuccess([1])).toEqual({ data: [1] })
  })

  it('puts pagination in meta next to data', () => {
    expect(buildSuccess([1], { pagination: { nextCursor: 'abc', limit: 12 } })).toEqual({
      data: [1],
      meta: { pagination: { nextCursor: 'abc', limit: 12 } },
    })
  })
})
