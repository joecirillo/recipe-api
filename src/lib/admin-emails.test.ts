import { describe, expect, it } from 'vitest'
import { isAdminEmail } from './admin-emails'

describe('isAdminEmail', () => {
  it('matches an email in the comma-separated list', () => {
    expect(isAdminEmail('b@example.com', 'a@example.com,b@example.com')).toBe(true)
  })

  it('ignores case and surrounding spaces', () => {
    expect(isAdminEmail('Chef@Example.com', ' a@example.com , chef@example.COM ')).toBe(true)
  })

  it('does not match a partial address', () => {
    expect(isAdminEmail('chef@example.com', 'sous-chef@example.com')).toBe(false)
  })

  it.each([
    ['no email', null, 'a@example.com'],
    ['no list', 'a@example.com', undefined],
    ['an empty list', 'a@example.com', ''],
    ['an empty email with a trailing comma', '', 'a@example.com,'],
  ])('is false with %s', (_, email, list) => {
    expect(isAdminEmail(email, list)).toBe(false)
  })
})
