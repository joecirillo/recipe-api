import { describe, expect, it } from 'vitest'
import { canModifyRecipe } from './recipe-permissions'

const OWNER = '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d'
const OTHER = '0b7c6d5e-4f3a-4b2c-8d1e-9f0a1b2c3d4e'

describe('canModifyRecipe', () => {
  it.each([
    ['the owner', OWNER, { userId: OWNER, isAdmin: false }, true],
    ['another user', OWNER, { userId: OTHER, isAdmin: false }, false],
    ['an admin', OWNER, { userId: OTHER, isAdmin: true }, true],
    ['a non-admin on an unowned recipe', null, { userId: OTHER, isAdmin: false }, false],
    ['an admin on an unowned recipe', null, { userId: OTHER, isAdmin: true }, true],
  ])('for %s → %s', (_, owner, actor, expected) => {
    expect(canModifyRecipe(owner, actor)).toBe(expected)
  })
})
