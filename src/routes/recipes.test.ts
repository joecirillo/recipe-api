import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authMiddleware } from '../middleware/auth'
import { errorHandler } from '../middleware/error-handler'
import { encodeIdCursor } from '../lib/id-cursor'
import { NotFoundError } from '../errors'
import * as recipeService from '../services/recipe-service'
import { recipeRouter } from './recipes'

vi.mock('../db/client', () => ({ createDb: vi.fn(() => ({})) }))
vi.mock('../services/recipe-service')

type TestBindings = {
  USER_API_KEY: string
  ADMIN_API_KEY: string
  HYPERDRIVE: { connectionString: string }
  IMAGE_BUCKET: R2Bucket
  R2_PUBLIC_URL: string
}

const USER_KEY = 'test-user-key'
const ADMIN_KEY = 'test-admin-key'
const TEST_ENV: TestBindings = {
  USER_API_KEY: USER_KEY,
  ADMIN_API_KEY: ADMIN_KEY,
  HYPERDRIVE: { connectionString: 'postgresql://test' },
  IMAGE_BUCKET: {} as unknown as R2Bucket,
  R2_PUBLIC_URL: 'https://pub-test.r2.dev',
}

const SAMPLE_LIST_ITEMS: recipeService.RecipeListItem[] = [
  { id: 1, name: 'Pasta', imageUrl: 'https://example.com/pasta.jpg' },
  { id: 2, name: 'Salad', imageUrl: null },
]

const FULL_RECIPE: recipeService.RecipeResponse = {
  id: 1,
  name: 'Pasta',
  description: 'A simple pasta dish',
  cuisine: { id: 1, name: 'Italian' },
  author: 'Chef Mario',
  calories: 450,
  servings: 2,
  cookingTime: 10,
  preparationTime: 5,
  imageUrl: 'https://example.com/pasta.jpg',
  sourceUrl: null,
  createdAt: new Date('2024-01-01T00:00:00Z'),
  updatedAt: new Date('2024-01-01T00:00:00Z'),
  ingredients: [
    {
      id: 10,
      name: 'Spaghetti',
      unitId: 1,
      unitName: 'Gram',
      abbreviation: 'g',
      quantity: 200,
      notes: null,
    },
  ],
  tags: [{ recipeTagId: 1, id: 5, name: 'Quick' }],
  steps: [{ stepId: 1, stepNumber: 1, description: 'Boil water', tip: null, imageUrl: null }],
}

const SAVE_BODY = {
  name: 'Pasta',
  description: 'A simple pasta dish',
  calories: 450,
  servings: 2,
  cookingTime: 10,
  preparationTime: 5,
  cuisine: { name: 'Italian' },
  ingredients: [{ name: 'Spaghetti', unitId: 1, quantity: 200 }],
  steps: [{ stepNumber: 1, description: 'Boil water' }],
}

function buildTestApp() {
  const app = new Hono<{ Bindings: TestBindings }>()
  app.onError(errorHandler)
  app.use('*', authMiddleware)
  app.route('/recipes', recipeRouter)
  return app
}

const app = buildTestApp()

function request(
  path: string,
  options: { method?: string; body?: unknown; apiKey?: string | null } = {},
) {
  const { method = 'GET', body, apiKey = USER_KEY } = options
  const headers: Record<string, string> = {}
  if (apiKey != null) headers['X-Api-Key'] = apiKey
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return app.request(
    path,
    {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    TEST_ENV,
  )
}

describe('GET /recipes', () => {
  beforeEach(() => {
    vi.mocked(recipeService.listRecipes).mockResolvedValue({
      recipes: SAMPLE_LIST_ITEMS,
      nextId: 1,
      limit: 12,
    })
    vi.mocked(recipeService.searchRecipes).mockResolvedValue(SAMPLE_LIST_ITEMS)
  })

  afterEach(() => vi.clearAllMocks())

  it('returns the page as a plain array with pagination in meta', async () => {
    const res = await request('/recipes')
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, any>
    expect(body.status).toBe(200)
    expect(body.message).toBe('Recipes retrieved')
    expect(body.data).toEqual(SAMPLE_LIST_ITEMS)
    expect(body.meta).toEqual({ pagination: { nextCursor: encodeIdCursor(1), limit: 12 } })
    expect(vi.mocked(recipeService.listRecipes)).toHaveBeenCalledWith(
      expect.anything(),
      undefined,
      12,
    )
  })

  it('returns a null cursor on the last page', async () => {
    vi.mocked(recipeService.listRecipes).mockResolvedValue({
      recipes: [],
      nextId: null,
      limit: 12,
    })
    const res = await request('/recipes')
    const body = (await res.json()) as Record<string, any>
    expect(body.meta.pagination.nextCursor).toBeNull()
  })

  it('reports the limit the service applied', async () => {
    vi.mocked(recipeService.listRecipes).mockResolvedValue({
      recipes: [],
      nextId: null,
      limit: 100,
    })
    const res = await request('/recipes?limit=999')
    const body = (await res.json()) as Record<string, any>
    expect(body.meta.pagination.limit).toBe(100)
  })

  it('leaves meta off filtered results', async () => {
    const res = await request('/recipes?cuisineId=3')
    const body = (await res.json()) as Record<string, any>
    expect(body.data).toEqual(SAMPLE_LIST_ITEMS)
    expect(body).not.toHaveProperty('meta')
  })

  it('resolves a bare stored key to a full public URL', async () => {
    vi.mocked(recipeService.listRecipes).mockResolvedValue({
      recipes: [{ id: 3, name: 'Tacos', imageUrl: 'recipes/xyz-789.jpg' }],
      nextId: null,
      limit: 12,
    })
    const res = await request('/recipes')
    const body = (await res.json()) as Record<string, any>
    expect(body.data[0].imageUrl).toBe(`${TEST_ENV.R2_PUBLIC_URL}/recipes/xyz-789.jpg`)
  })

  it('decodes the cursor and passes the limit', async () => {
    const res = await request(`/recipes?cursor=${encodeIdCursor(20)}&limit=5`)
    expect(res.status).toBe(200)
    expect(vi.mocked(recipeService.listRecipes)).toHaveBeenCalledWith(expect.anything(), 20, 5)
  })

  it('passes limit to service uncapped', async () => {
    const res = await request('/recipes?limit=999')
    expect(res.status).toBe(200)
    expect(vi.mocked(recipeService.listRecipes)).toHaveBeenCalledWith(
      expect.anything(),
      undefined,
      999,
    )
  })

  it.each(['abc', '20', '', encodeIdCursor(20).slice(1)])(
    'returns 400 for cursor=%s',
    async (cursor) => {
      const res = await request(`/recipes?cursor=${encodeURIComponent(cursor)}`)
      expect(res.status).toBe(400)
      expect(((await res.json()) as Record<string, any>).code).toBe('INVALID_CURSOR')
      expect(vi.mocked(recipeService.listRecipes)).not.toHaveBeenCalled()
    },
  )

  it('rejects a cursor that decodes to an unusable id', async () => {
    const res = await request(`/recipes?cursor=${btoa('{"id":0}')}`)
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.listRecipes)).not.toHaveBeenCalled()
  })

  it.each(['abc', '0', '-1', '1.5', '1e30'])('returns 400 for limit=%s', async (limit) => {
    const res = await request(`/recipes?limit=${limit}`)
    expect(res.status).toBe(400)
    expect(((await res.json()) as Record<string, any>).code).toBe('INVALID_LIMIT')
    expect(vi.mocked(recipeService.listRecipes)).not.toHaveBeenCalled()
  })

  it('returns 400 for non-numeric tagId', async () => {
    const res = await request('/recipes?tagId=abc')
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.searchRecipes)).not.toHaveBeenCalled()
  })

  it('returns 400 for non-numeric cuisineId', async () => {
    const res = await request('/recipes?cuisineId=abc')
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.searchRecipes)).not.toHaveBeenCalled()
  })

  it('returns 400 for non-numeric ingredientId', async () => {
    const res = await request('/recipes?ingredientId=abc')
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.searchRecipes)).not.toHaveBeenCalled()
  })

  it('routes to searchRecipes when filter params are present', async () => {
    const res = await request('/recipes?name=pasta&cuisineId=1')
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Recipes queried')
    expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'pasta', cuisineId: 1 }),
    )
    expect(vi.mocked(recipeService.listRecipes)).not.toHaveBeenCalled()
  })

  it('returns 401 when API key is missing', async () => {
    const res = await request('/recipes', { apiKey: null })
    expect(res.status).toBe(401)
  })

  describe('search mode', () => {
    beforeEach(() => {
      vi.mocked(recipeService.searchRecipes).mockResolvedValue(SAMPLE_LIST_ITEMS)
    })

    it('filters by name', async () => {
      const res = await request('/recipes?name=pasta')
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, any>
      expect(body.message).toBe('Recipes queried')
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ name: 'pasta' }),
      )
      expect(vi.mocked(recipeService.listRecipes)).not.toHaveBeenCalled()
    })

    it('filters by tag (text)', async () => {
      const res = await request('/recipes?tag=quick')
      expect(res.status).toBe(200)
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ tag: 'quick' }),
      )
    })

    it('filters by cuisine (text)', async () => {
      const res = await request('/recipes?cuisine=italian')
      expect(res.status).toBe(200)
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ cuisine: 'italian' }),
      )
    })

    it('filters by ingredient (text)', async () => {
      const res = await request('/recipes?ingredient=garlic')
      expect(res.status).toBe(200)
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ingredient: 'garlic' }),
      )
    })

    it('filters by cuisineId', async () => {
      const res = await request('/recipes?cuisineId=3')
      expect(res.status).toBe(200)
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ cuisineId: 3 }),
      )
    })

    it('filters by tagId', async () => {
      const res = await request('/recipes?tagId=7')
      expect(res.status).toBe(200)
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ tagId: 7 }),
      )
    })

    it('filters by ingredientId', async () => {
      const res = await request('/recipes?ingredientId=42')
      expect(res.status).toBe(200)
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ingredientId: 42 }),
      )
    })

    it('ANDs multiple filter params together', async () => {
      const res = await request('/recipes?name=pasta&cuisineId=1&tag=quick')
      expect(res.status).toBe(200)
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ name: 'pasta', cuisineId: 1, tag: 'quick' }),
      )
    })

    it('blank ?name= still triggers search mode (service is responsible for ignoring it)', async () => {
      const res = await request('/recipes?name=')
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, any>
      expect(body.message).toBe('Recipes queried')
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ name: '' }),
      )
      expect(vi.mocked(recipeService.listRecipes)).not.toHaveBeenCalled()
    })

    it('whitespace-only ?name= still triggers search mode', async () => {
      const res = await request('/recipes?name=%20%20%20')
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, any>
      expect(body.message).toBe('Recipes queried')
      expect(vi.mocked(recipeService.searchRecipes)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ name: '   ' }),
      )
      expect(vi.mocked(recipeService.listRecipes)).not.toHaveBeenCalled()
    })

    it('returns slim { id, name, imageUrl } DTO shape', async () => {
      const res = await request('/recipes?name=pasta')
      const body = (await res.json()) as Record<string, any>
      expect(body.data).toEqual(SAMPLE_LIST_ITEMS)
      expect(body.data[0]).toMatchObject({ id: expect.any(Number), name: expect.any(String) })
      expect(body.data[0]).toHaveProperty('imageUrl')
      expect(body.data[0]).not.toHaveProperty('description')
      expect(body.data[0]).not.toHaveProperty('ingredients')
    })
  })
})

describe('POST /recipes', () => {
  beforeEach(() => {
    vi.mocked(recipeService.createRecipe).mockResolvedValue(FULL_RECIPE)
  })

  afterEach(() => vi.clearAllMocks())

  it('returns 201 with full response and Location header', async () => {
    const res = await request('/recipes', { method: 'POST', body: SAVE_BODY })
    expect(res.status).toBe(201)
    expect(res.headers.get('Location')).toBe('/recipes/1')
    const body = (await res.json()) as Record<string, any>
    expect(body.status).toBe(201)
    expect(body.message).toBe('Recipe saved')
    expect(body.data.id).toBe(1)
    expect(body.data.cuisine).toEqual({ id: 1, name: 'Italian' })
    expect(body.data.ingredients).toHaveLength(1)
    expect(body.data.steps).toHaveLength(1)
  })

  it('strips the public URL prefix before storing a presigned imageUrl', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, imageUrl: `${TEST_ENV.R2_PUBLIC_URL}/recipes/xyz-789.jpg` },
    })
    expect(res.status).toBe(201)
    expect(vi.mocked(recipeService.createRecipe)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ imageUrl: 'recipes/xyz-789.jpg' }),
    )
  })

  it('stores an already-bare imageUrl key unchanged', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, imageUrl: 'recipes/xyz-789.jpg' },
    })
    expect(res.status).toBe(201)
    expect(vi.mocked(recipeService.createRecipe)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ imageUrl: 'recipes/xyz-789.jpg' }),
    )
  })

  it('returns 400 when name is too short', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, name: 'A' },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Recipe name must be between 2 to 150 characters.')
  })

  it('returns a field error for each invalid recipe field', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, name: 'A', servings: 0, steps: [] },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.code).toBe('VALIDATION_FAILED')
    expect(body.errors).toEqual([
      {
        field: 'name',
        code: 'TOO_SMALL',
        message: 'Recipe name must be between 2 to 150 characters.',
      },
      { field: 'servings', code: 'TOO_SMALL', message: 'Servings must be a more than zero.' },
      { field: 'steps', code: 'TOO_SMALL', message: 'There must be at least one step.' },
    ])
    expect(vi.mocked(recipeService.createRecipe)).not.toHaveBeenCalled()
  })

  it('returns 400 when servings is zero', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, servings: 0 },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Servings must be a more than zero.')
  })

  it('returns 400 when cookingTime is negative', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, cookingTime: -1 },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Cooking time cannot be negative.')
  })

  it('returns 400 when preparationTime is zero', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, preparationTime: 0 },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Preparation time cannot be zero minutes.')
  })

  it('returns 400 when ingredients array is empty', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, ingredients: [] },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('There must be at least one ingredient.')
  })

  it('returns 400 when steps array is empty', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, steps: [] },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('There must be at least one step.')
  })

  it('accepts calories of zero', async () => {
    const res = await request('/recipes', { method: 'POST', body: { ...SAVE_BODY, calories: 0 } })
    expect(res.status).toBe(201)
  })

  it('returns 400 for an explicit null calories', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, calories: null },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Calories is required and cannot be null.')
    expect(vi.mocked(recipeService.createRecipe)).not.toHaveBeenCalled()
  })

  it('returns 400 when calories is omitted', async () => {
    const bodyWithoutCalories: Record<string, unknown> = { ...SAVE_BODY }
    delete bodyWithoutCalories.calories
    const res = await request('/recipes', { method: 'POST', body: bodyWithoutCalories })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Calories is required and cannot be null.')
    expect(vi.mocked(recipeService.createRecipe)).not.toHaveBeenCalled()
  })

  it('accepts a null description', async () => {
    vi.mocked(recipeService.createRecipe).mockResolvedValue(FULL_RECIPE)
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, description: null },
    })
    expect(res.status).toBe(201)
    expect(vi.mocked(recipeService.createRecipe)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ description: null }),
    )
  })

  it('accepts explicit null id on cuisine, ingredients, and tags', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: {
        ...SAVE_BODY,
        cuisine: { id: null, name: 'Italian' },
        ingredients: [{ id: null, name: 'Spaghetti', unitId: 1, quantity: 200 }],
        tags: [{ id: null, name: 'Quick' }],
      },
    })
    expect(res.status).toBe(201)
  })

  it('returns 400 when cuisine has neither id nor name', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, cuisine: {} },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Cuisine request must have either an ID or a name.')
  })

  it('returns 400 when cuisine name is too short', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, cuisine: { name: 'I' } },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Cuisine name must be between 2 and 100 characters.')
  })

  it('returns 400 when cuisine name is too long', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, cuisine: { name: 'a'.repeat(101) } },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Cuisine name must be between 2 and 100 characters.')
  })

  it('accepts a cuisine name at the max length boundary', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, cuisine: { name: 'a'.repeat(100) } },
    })
    expect(res.status).toBe(201)
  })

  // An explicit empty string now fails length validation before the object-level
  // .refine() (id-or-name) check runs, so the message differs from the {} case above.
  it('returns the length error, not the id-or-name error, for an explicit empty cuisine name', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, cuisine: { name: '' } },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Cuisine name must be between 2 and 100 characters.')
  })

  it('returns 400 when ingredient name is too short', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, ingredients: [{ name: 'S', unitId: 1, quantity: 200 }] },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Ingredient name must be between 2 and 255 characters.')
  })

  it('returns 400 when ingredient name is too long', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: {
        ...SAVE_BODY,
        ingredients: [{ name: 'a'.repeat(256), unitId: 1, quantity: 200 }],
      },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Ingredient name must be between 2 and 255 characters.')
  })

  it('accepts an ingredient name at the max length boundary', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: {
        ...SAVE_BODY,
        ingredients: [{ name: 'a'.repeat(255), unitId: 1, quantity: 200 }],
      },
    })
    expect(res.status).toBe(201)
  })

  it('returns the length error, not the id-or-name error, for an explicit empty ingredient name', async () => {
    const res = await request('/recipes', {
      method: 'POST',
      body: { ...SAVE_BODY, ingredients: [{ name: '', unitId: 1, quantity: 200 }] },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Ingredient name must be between 2 and 255 characters.')
  })

  it('propagates 404 from service when unit is not found', async () => {
    vi.mocked(recipeService.createRecipe).mockRejectedValue(
      new NotFoundError('UNIT_NOT_FOUND', 'Unit ID not found: 999'),
    )
    const res = await request('/recipes', { method: 'POST', body: SAVE_BODY })
    expect(res.status).toBe(404)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Unit ID not found: 999')
  })
})

describe('GET /recipes/random', () => {
  afterEach(() => vi.clearAllMocks())

  it('returns 200 with a full recipe', async () => {
    vi.mocked(recipeService.getRandomRecipe).mockResolvedValue(FULL_RECIPE)
    const res = await request('/recipes/random')
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Recipe retrieved')
    expect(body.data.id).toBe(FULL_RECIPE.id)
    expect(body.data.cuisine).toEqual(FULL_RECIPE.cuisine)
    expect(body.data.ingredients).toEqual(FULL_RECIPE.ingredients)
    expect(body.data.steps).toEqual(FULL_RECIPE.steps)
  })

  it('is not matched as GET /recipes/:id', async () => {
    vi.mocked(recipeService.getRandomRecipe).mockResolvedValue(FULL_RECIPE)
    const res = await request('/recipes/random')
    expect(res.status).toBe(200)
    expect(vi.mocked(recipeService.getRandomRecipe)).toHaveBeenCalledOnce()
    expect(vi.mocked(recipeService.getRecipe)).not.toHaveBeenCalled()
  })

  it('resolves a stored image key to a public URL', async () => {
    vi.mocked(recipeService.getRandomRecipe).mockResolvedValue({
      ...FULL_RECIPE,
      imageUrl: 'recipes/xyz-789.jpg',
    })
    const res = await request('/recipes/random')
    const body = (await res.json()) as Record<string, any>
    expect(body.data.imageUrl).toBe(`${TEST_ENV.R2_PUBLIC_URL}/recipes/xyz-789.jpg`)
  })

  it('returns 404 with the error envelope when there are no recipes', async () => {
    vi.mocked(recipeService.getRandomRecipe).mockRejectedValue(
      new NotFoundError('NO_RECIPES_FOUND', 'No recipes found'),
    )
    const res = await request('/recipes/random')
    expect(res.status).toBe(404)
    const body = (await res.json()) as Record<string, any>
    expect(body).toEqual({
      timestamp: expect.any(String),
      status: 404,
      message: 'No recipes found',
      path: '/recipes/random',
      code: 'NO_RECIPES_FOUND',
    })
  })
})

describe('GET /recipes/:id', () => {
  afterEach(() => vi.clearAllMocks())

  it('returns 200 with full recipe response', async () => {
    vi.mocked(recipeService.getRecipe).mockResolvedValue(FULL_RECIPE)
    const res = await request('/recipes/1')
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, any>
    expect(body.status).toBe(200)
    expect(body.message).toBe('Recipe retrieved')
    expect(body.data.id).toBe(1)
    expect(body.data.tags).toEqual([{ recipeTagId: 1, id: 5, name: 'Quick' }])
    expect(body.data.steps[0].stepId).toBe(1)
    expect(body.data.steps[0].imageUrl).toBeNull()
  })

  it('returns 404 when recipe does not exist', async () => {
    vi.mocked(recipeService.getRecipe).mockRejectedValue(
      new NotFoundError('RECIPE_NOT_FOUND', 'Recipe not found with id: 999'),
    )
    const res = await request('/recipes/999')
    expect(res.status).toBe(404)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Recipe not found with id: 999')
  })

  it('returns 400 for non-numeric id', async () => {
    const res = await request('/recipes/abc')
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.getRecipe)).not.toHaveBeenCalled()
  })
})

describe('PATCH /recipes/:id', () => {
  afterEach(() => vi.clearAllMocks())

  it('returns 200 with updated full response', async () => {
    const updated = { ...FULL_RECIPE, name: 'Updated Pasta' }
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(updated)
    const res = await request('/recipes/1', { method: 'PATCH', body: { name: 'Updated Pasta' } })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Recipe updated')
    expect(body.data.name).toBe('Updated Pasta')
  })

  it('passes only provided fields to service', async () => {
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(FULL_RECIPE)
    await request('/recipes/1', { method: 'PATCH', body: { description: null } })
    expect(vi.mocked(recipeService.updateRecipe)).toHaveBeenCalledWith(
      expect.anything(),
      1,
      expect.objectContaining({ description: null }),
      TEST_ENV.IMAGE_BUCKET,
      TEST_ENV.R2_PUBLIC_URL,
    )
  })

  it('returns 400 for an explicit null calories', async () => {
    const res = await request('/recipes/1', { method: 'PATCH', body: { calories: null } })
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Calories cannot be null.')
    expect(vi.mocked(recipeService.updateRecipe)).not.toHaveBeenCalled()
  })

  it('strips the public URL prefix before storing a presigned imageUrl', async () => {
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(FULL_RECIPE)
    await request('/recipes/1', {
      method: 'PATCH',
      body: { imageUrl: `${TEST_ENV.R2_PUBLIC_URL}/recipes/xyz-789.jpg` },
    })
    expect(vi.mocked(recipeService.updateRecipe)).toHaveBeenCalledWith(
      expect.anything(),
      1,
      expect.objectContaining({ imageUrl: 'recipes/xyz-789.jpg' }),
      TEST_ENV.IMAGE_BUCKET,
      TEST_ENV.R2_PUBLIC_URL,
    )
  })

  it('leaves an explicit null imageUrl untouched (nullifies the field)', async () => {
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(FULL_RECIPE)
    await request('/recipes/1', { method: 'PATCH', body: { imageUrl: null } })
    expect(vi.mocked(recipeService.updateRecipe)).toHaveBeenCalledWith(
      expect.anything(),
      1,
      expect.objectContaining({ imageUrl: null }),
      TEST_ENV.IMAGE_BUCKET,
      TEST_ENV.R2_PUBLIC_URL,
    )
  })

  it('returns 400 when ingredients is an empty array', async () => {
    const res = await request('/recipes/1', { method: 'PATCH', body: { ingredients: [] } })
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.updateRecipe)).not.toHaveBeenCalled()
  })

  it('accepts explicit null id on cuisine, ingredients, and tags', async () => {
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(FULL_RECIPE)
    const res = await request('/recipes/1', {
      method: 'PATCH',
      body: {
        cuisine: { id: null, name: 'Italian' },
        ingredients: [{ id: null, name: 'Spaghetti', unitId: 1, quantity: 200 }],
        tags: [{ id: null, name: 'Quick' }],
      },
    })
    expect(res.status).toBe(200)
  })

  it('returns 400 when steps is an empty array', async () => {
    const res = await request('/recipes/1', { method: 'PATCH', body: { steps: [] } })
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.updateRecipe)).not.toHaveBeenCalled()
  })

  it('returns 404 when recipe does not exist', async () => {
    vi.mocked(recipeService.updateRecipe).mockRejectedValue(
      new NotFoundError('RECIPE_NOT_FOUND', 'Recipe not found with id: 999'),
    )
    const res = await request('/recipes/999', { method: 'PATCH', body: { name: 'New Name' } })
    expect(res.status).toBe(404)
  })

  it('returns 400 for non-numeric id', async () => {
    const res = await request('/recipes/abc', { method: 'PATCH', body: { name: 'x' } })
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.updateRecipe)).not.toHaveBeenCalled()
  })
})

describe('DELETE /recipes/:id', () => {
  afterEach(() => vi.clearAllMocks())

  it('returns 204 with admin key', async () => {
    vi.mocked(recipeService.deleteRecipe).mockResolvedValue(undefined)
    const res = await request('/recipes/1', { method: 'DELETE', apiKey: ADMIN_KEY })
    expect(res.status).toBe(204)
    expect(vi.mocked(recipeService.deleteRecipe)).toHaveBeenCalledWith(
      expect.anything(),
      1,
      TEST_ENV.IMAGE_BUCKET,
      TEST_ENV.R2_PUBLIC_URL,
    )
  })

  it('returns 401 without admin key (user key is rejected)', async () => {
    const res = await request('/recipes/1', { method: 'DELETE', apiKey: USER_KEY })
    expect(res.status).toBe(401)
    expect(vi.mocked(recipeService.deleteRecipe)).not.toHaveBeenCalled()
  })

  it('returns 401 when no API key provided', async () => {
    const res = await request('/recipes/1', { method: 'DELETE', apiKey: null })
    expect(res.status).toBe(401)
  })

  it('returns 404 when recipe does not exist', async () => {
    vi.mocked(recipeService.deleteRecipe).mockRejectedValue(
      new NotFoundError('RECIPE_NOT_FOUND', 'Recipe not found with id: 999'),
    )
    const res = await request('/recipes/999', { method: 'DELETE', apiKey: ADMIN_KEY })
    expect(res.status).toBe(404)
    const body = (await res.json()) as Record<string, any>
    expect(body.message).toBe('Recipe not found with id: 999')
  })

  it('returns 400 for non-numeric id', async () => {
    const res = await request('/recipes/abc', { method: 'DELETE', apiKey: ADMIN_KEY })
    expect(res.status).toBe(400)
    expect(vi.mocked(recipeService.deleteRecipe)).not.toHaveBeenCalled()
  })
})

describe.each(['POST', 'PATCH'])('%s ingredient measurements', (method) => {
  beforeEach(() => {
    vi.mocked(recipeService.createRecipe).mockResolvedValue(FULL_RECIPE)
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(FULL_RECIPE)
  })
  afterEach(() => vi.clearAllMocks())

  const saveIngredient = (measurement: Record<string, unknown>) =>
    request(method === 'POST' ? '/recipes' : '/recipes/1', {
      method,
      body: {
        ...(method === 'POST' ? SAVE_BODY : {}),
        ingredients: [{ name: 'Spaghetti', ...measurement }],
      },
    })

  it.each([
    { quantity: null, unitId: 1 },
    { quantity: 200, unitId: null },
    { quantity: null, unitId: null },
    { quantity: 200, unitId: 1 },
  ])('preserves $quantity quantity and $unitId unitId', async (measurement) => {
    const res = await saveIngredient(measurement)
    expect(res.status).toBe(method === 'POST' ? 201 : 200)
    const service = method === 'POST' ? recipeService.createRecipe : recipeService.updateRecipe
    const input = vi.mocked(service).mock.calls[0][method === 'POST' ? 1 : 2]
    expect(input).toMatchObject({ ingredients: [{ name: 'Spaghetti', ...measurement }] })
  })

  it.each([
    { quantity: 0, unitId: null },
    { quantity: -1, unitId: null },
    { quantity: '2', unitId: null },
    { quantity: null, unitId: 0 },
    { quantity: null, unitId: -1 },
    { quantity: null, unitId: 1.5 },
    { quantity: null, unitId: '1' },
    { quantity: null },
    { unitId: null },
  ])('rejects invalid or omitted measurements: %j', async (measurement) => {
    const res = await saveIngredient(measurement)
    expect(res.status).toBe(400)
    expect(recipeService.createRecipe).not.toHaveBeenCalled()
    expect(recipeService.updateRecipe).not.toHaveBeenCalled()
  })
})

describe.each(['POST', 'PATCH'])('%s recipe tag validation', (method) => {
  beforeEach(() => {
    vi.mocked(recipeService.createRecipe).mockResolvedValue(FULL_RECIPE)
    vi.mocked(recipeService.updateRecipe).mockResolvedValue(FULL_RECIPE)
  })

  afterEach(() => vi.clearAllMocks())

  const saveTags = (tags: unknown[]) =>
    request(method === 'POST' ? '/recipes' : '/recipes/1', {
      method,
      body: method === 'POST' ? { ...SAVE_BODY, tags } : { tags },
    })

  it.each(['', 'a', 'a'.repeat(101)])('rejects an invalid tag name (%s)', async (name) => {
    const res = await saveTags([{ name }])
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({
      message: 'Tag name must be between 2 and 100 characters.',
    })
    expect(recipeService.createRecipe).not.toHaveBeenCalled()
    expect(recipeService.updateRecipe).not.toHaveBeenCalled()
  })

  it.each(['ab', 'a'.repeat(100)])('accepts a boundary-length tag (%s)', async (name) => {
    const res = await saveTags([{ name }])
    expect(res.status).toBe(method === 'POST' ? 201 : 200)
  })

  it('accepts an ID-only tag', async () => {
    const res = await saveTags([{ id: 5 }])
    expect(res.status).toBe(method === 'POST' ? 201 : 200)
  })

  it.each([{}, { name: '  ' }])('rejects a tag without an ID or nonblank name', async (tag) => {
    const res = await saveTags([tag])
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({
      message: 'Tag request must have either an ID or a name.',
    })
  })

  it('validates a supplied name even when an ID is present', async () => {
    const res = await saveTags([{ id: 5, name: 'a' }])
    expect(res.status).toBe(400)
    expect(recipeService.createRecipe).not.toHaveBeenCalled()
    expect(recipeService.updateRecipe).not.toHaveBeenCalled()
  })
})
