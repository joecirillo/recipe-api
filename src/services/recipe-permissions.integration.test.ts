import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../db/schema'
import type { RecipeActor } from '../lib/recipe-permissions'
import { createRecipe, deleteRecipe, getRecipe, updateRecipe } from './recipe-service'
import { ensureUserRow, loadRecipeActor, provisionUser } from './user-service'

const postgresUrl = process.env.RECIPE_TEST_POSTGRES_URL

describe.skipIf(!postgresUrl)('recipe edit and delete permissions against PostgreSQL', () => {
  const databaseName = `recipe_permissions_${randomUUID().replaceAll('-', '')}`
  let admin: ReturnType<typeof postgres>
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let owner: RecipeActor
  let other: RecipeActor
  let adminActor: RecipeActor
  const bucket = { delete: async () => undefined } as unknown as R2Bucket

  const newAuthUser = () => ({ id: randomUUID(), email: `${randomUUID()}@example.com` })

  beforeAll(async () => {
    const url = new URL(postgresUrl!)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('RECIPE_TEST_POSTGRES_URL must point to a local disposable PostgreSQL server')
    }
    admin = postgres(url.toString(), { max: 1 })
    await admin.unsafe(`CREATE DATABASE "${databaseName}"`)
    url.pathname = `/${databaseName}`
    client = postgres(url.toString(), { max: 1 })
    db = drizzle(client, { schema })
    await client`CREATE SCHEMA recipeservice`
    const statements = await generateMigration(
      generateDrizzleJson({}),
      generateDrizzleJson(schema, undefined, ['recipeservice']),
    )
    for (const statement of statements) await client.unsafe(statement)

    const ownerUser = newAuthUser()
    const otherUser = newAuthUser()
    const adminUser = newAuthUser()
    await ensureUserRow(db, ownerUser)
    await ensureUserRow(db, otherUser)
    await provisionUser(db, { user: adminUser, isAdmin: true })
    owner = await loadRecipeActor(db, ownerUser)
    other = await loadRecipeActor(db, otherUser)
    adminActor = await loadRecipeActor(db, adminUser)
  }, 30_000)

  afterAll(async () => {
    if (client) await client.end()
    if (admin) {
      await admin.unsafe(`DROP DATABASE IF EXISTS "${databaseName}"`)
      await admin.end()
    }
  })

  const input = {
    name: 'Pasta',
    calories: 450,
    servings: 2,
    cookingTime: 10,
    preparationTime: 5,
    cuisine: { name: 'Italian' },
    ingredients: [{ name: 'Spaghetti', unitId: null, quantity: null }],
    steps: [{ stepNumber: 1, description: 'Boil water' }],
    author: '',
  }
  const ownedRecipe = async () => (await createRecipe(db, input, owner.userId)).id
  const unownedRecipe = async () => (await createRecipe(db, input, null)).id
  const update = (id: number, actor: RecipeActor) =>
    updateRecipe(db, id, { name: 'Renamed' }, bucket, '', actor)
  const remove = (id: number, actor: RecipeActor) => deleteRecipe(db, id, bucket, '', actor)

  it('loads admin status from the users table', () => {
    expect(adminActor.isAdmin).toBe(true)
    expect(owner.isAdmin).toBe(false)
  })

  it('treats a user without a row as a non-admin', async () => {
    expect(await loadRecipeActor(db, newAuthUser())).toMatchObject({ isAdmin: false })
  })

  describe('update', () => {
    it('lets the owner update', async () => {
      expect((await update(await ownedRecipe(), owner)).name).toBe('Renamed')
    })

    it('lets an admin update another user’s recipe', async () => {
      expect((await update(await ownedRecipe(), adminActor)).name).toBe('Renamed')
    })

    it('forbids another user and leaves the recipe unchanged', async () => {
      const id = await ownedRecipe()

      await expect(update(id, other)).rejects.toMatchObject({ code: 'NOT_RECIPE_OWNER' })
      expect((await getRecipe(db, id)).name).toBe('Pasta')
    })

    it('lets only admins update an unowned recipe', async () => {
      const id = await unownedRecipe()

      await expect(update(id, owner)).rejects.toMatchObject({ code: 'NOT_RECIPE_OWNER' })
      expect((await update(id, adminActor)).name).toBe('Renamed')
    })

    it('reports a missing recipe as not found before checking ownership', async () => {
      await expect(update(999_999, other)).rejects.toMatchObject({ code: 'RECIPE_NOT_FOUND' })
    })
  })

  describe('delete', () => {
    it('lets the owner delete', async () => {
      const id = await ownedRecipe()

      await remove(id, owner)

      await expect(getRecipe(db, id)).rejects.toMatchObject({ code: 'RECIPE_NOT_FOUND' })
    })

    it('lets an admin delete another user’s recipe', async () => {
      const id = await ownedRecipe()

      await remove(id, adminActor)

      await expect(getRecipe(db, id)).rejects.toMatchObject({ code: 'RECIPE_NOT_FOUND' })
    })

    it('forbids another user and keeps the recipe', async () => {
      const id = await ownedRecipe()

      await expect(remove(id, other)).rejects.toMatchObject({ code: 'NOT_RECIPE_OWNER' })
      expect((await getRecipe(db, id)).id).toBe(id)
    })

    it('lets only admins delete an unowned recipe', async () => {
      const id = await unownedRecipe()

      await expect(remove(id, owner)).rejects.toMatchObject({ code: 'NOT_RECIPE_OWNER' })
      await remove(id, adminActor)
      await expect(getRecipe(db, id)).rejects.toMatchObject({ code: 'RECIPE_NOT_FOUND' })
    })

    it('reports a missing recipe as not found for a non-owner', async () => {
      await expect(remove(999_999, other)).rejects.toMatchObject({ code: 'RECIPE_NOT_FOUND' })
    })
  })
})
