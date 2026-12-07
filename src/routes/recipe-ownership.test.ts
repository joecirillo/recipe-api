import { Hono } from 'hono'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createTestSigningKey,
  jwksFetch,
  signTestToken,
  TEST_SUPABASE_URL,
  type TestSigningKey,
} from '../lib/user-auth/test-user-tokens'
import { errorHandler } from '../middleware/error-handler'
import { createUserAuthMiddleware } from '../middleware/user-auth'
import * as recipeService from '../services/recipe-service'
import * as userService from '../services/user-service'
import { recipeRouter } from './recipes'

vi.mock('../db/client', () => ({ createDb: vi.fn(() => ({})) }))
vi.mock('../services/recipe-service')
vi.mock('../services/user-service')

const OWNER_ID = '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d'
const OTHER_ID = '0b7c6d5e-4f3a-4b2c-8d1e-9f0a1b2c3d4e'
const ENV = {
  SUPABASE_URL: TEST_SUPABASE_URL,
  HYPERDRIVE: { connectionString: 'postgresql://test' },
  IMAGE_BUCKET: {} as unknown as R2Bucket,
  R2_PUBLIC_URL: 'https://pub-test.r2.dev',
}
const SAVE_BODY = {
  name: 'Pasta',
  calories: 450,
  servings: 2,
  cookingTime: 10,
  preparationTime: 5,
  cuisine: { name: 'Italian' },
  ingredients: [{ name: 'Spaghetti', unitId: null, quantity: null }],
  steps: [{ stepNumber: 1, description: 'Boil water' }],
}
const RECIPE: recipeService.RecipeResponse = {
  id: 1,
  name: 'Pasta',
  description: '',
  cuisine: { id: 1, name: 'Italian' },
  author: '',
  calories: 450,
  servings: 2,
  cookingTime: 10,
  preparationTime: 5,
  imageUrl: null,
  sourceUrl: null,
  ownerUserId: OWNER_ID,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  ingredients: [],
  tags: [],
  steps: [],
}

let key: TestSigningKey
let app: Hono<{ Bindings: typeof ENV }>

beforeAll(async () => {
  key = await createTestSigningKey()
  app = new Hono<{ Bindings: typeof ENV }>()
  app.onError(errorHandler)
  app.use('*', createUserAuthMiddleware(jwksFetch(key)))
  app.route('/recipes', recipeRouter)
})

afterEach(() => vi.resetAllMocks())

async function send(path: string, method: string, body?: unknown, signedIn = true) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (signedIn) headers.Authorization = `Bearer ${await signTestToken(key, { sub: OWNER_ID })}`
  return app.request(
    path,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    ENV,
  )
}

describe('recipe ownership', () => {
  it('records the signed-in user as the owner on create', async () => {
    vi.mocked(recipeService.createRecipe).mockResolvedValue(RECIPE)

    const res = await send('/recipes', 'POST', SAVE_BODY)

    expect(res.status).toBe(201)
    expect(recipeService.createRecipe).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      OWNER_ID,
    )
    expect(userService.ensureUserRow).toHaveBeenCalledWith(expect.anything(), {
      id: OWNER_ID,
      email: 'cook@example.com',
    })
  })

  it('creates an unowned recipe for an anonymous request', async () => {
    vi.mocked(recipeService.createRecipe).mockResolvedValue({ ...RECIPE, ownerUserId: null })

    await send('/recipes', 'POST', SAVE_BODY, false)

    expect(recipeService.createRecipe).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      null,
    )
    expect(userService.ensureUserRow).not.toHaveBeenCalled()
  })

  it('ignores an ownerUserId in the create body', async () => {
    vi.mocked(recipeService.createRecipe).mockResolvedValue(RECIPE)

    await send('/recipes', 'POST', { ...SAVE_BODY, ownerUserId: OTHER_ID })

    const [, input, ownerUserId] = vi.mocked(recipeService.createRecipe).mock.calls[0]
    expect(input).not.toHaveProperty('ownerUserId')
    expect(ownerUserId).toBe(OWNER_ID)
  })

  it('ignores an ownerUserId in a PATCH body', async () => {
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(RECIPE)

    await send('/recipes/1', 'PATCH', { name: 'Penne', ownerUserId: OTHER_ID })

    const [, , input] = vi.mocked(recipeService.updateRecipe).mock.calls[0]
    expect(input).toEqual({ name: 'Penne' })
  })

  it('includes ownerUserId when reading a recipe', async () => {
    vi.mocked(recipeService.getRecipe).mockResolvedValue(RECIPE)

    const res = await send('/recipes/1', 'GET', undefined, false)
    const body = (await res.json()) as { data: { ownerUserId: string | null } }

    expect(body.data.ownerUserId).toBe(OWNER_ID)
  })
})
