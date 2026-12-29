import { describe, expect, it } from 'vitest'
import { supabaseAuthIssuer } from './supabase-issuer'

describe('supabaseAuthIssuer', () => {
  it.each([
    ['https://abc.supabase.co'],
    ['https://abc.supabase.co/'],
    ['https://abc.supabase.co/rest/v1'],
  ])('builds the auth issuer from %s', (url) => {
    expect(supabaseAuthIssuer(url)).toBe('https://abc.supabase.co/auth/v1')
  })

  it('throws a clear error when the variable is missing', () => {
    expect(() => supabaseAuthIssuer(undefined)).toThrow('SUPABASE_URL is not set')
  })

  it('throws a clear error for a value that is not a URL', () => {
    expect(() => supabaseAuthIssuer('abc.supabase.co')).toThrow('SUPABASE_URL is not a valid URL')
  })
})
