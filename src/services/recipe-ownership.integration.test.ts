import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../db/schema'
import { createRecipe, getRecipe } from './recipe-service'
import { ensureUserRow, provisionUser } from './user-service'

const postgresUrl = process.env.RECIPE_TEST_POSTGRES_URL

describe.skipIf(!postgresUrl)('recipe ownership against PostgreSQL', () => {
  const databaseName = `recipe_ownership_${randomUUID().replaceAll('-', '')}`
  let admin: ReturnType<typeof postgres>
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>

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
    author: 'Original Blog',
  }

  it('stores the owner and returns it on read', async () => {
    const owner = await provisionUser(db, {
      user: { id: randomUUID(), email: `${randomUUID()}@example.com` },
      isAdmin: false,
    })

    const created = await createRecipe(db, input, owner.id)

    expect(created.ownerUserId).toBe(owner.id)
    expect(created.author).toBe('Original Blog')
    expect((await getRecipe(db, created.id)).ownerUserId).toBe(owner.id)
  })

  it('makes recipes unowned when their owner is deleted', async () => {
    const owner = await provisionUser(db, {
      user: { id: randomUUID(), email: `${randomUUID()}@example.com` },
      isAdmin: false,
    })
    const created = await createRecipe(db, input, owner.id)

    await db.delete(schema.users).where(eq(schema.users.id, owner.id))

    expect((await getRecipe(db, created.id)).ownerUserId).toBeNull()
  })

  it('rejects an owner that is not a provisioned user', async () => {
    await expect(createRecipe(db, input, randomUUID())).rejects.toThrow()
  })

  it('lets an unprovisioned user create once their row is ensured', async () => {
    const user = { id: randomUUID(), email: `${randomUUID()}@example.com` }

    await ensureUserRow(db, user)
    const created = await createRecipe(db, input, user.id)

    expect(created.ownerUserId).toBe(user.id)
  })

  it('leaves an existing user unchanged when ensuring their row', async () => {
    const user = { id: randomUUID(), email: `${randomUUID()}@example.com` }
    const before = await provisionUser(db, { user, displayName: 'Ada', isAdmin: true })

    await ensureUserRow(db, { ...user, email: `changed-${user.email}` })

    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, user.id))
    expect(row).toMatchObject({ email: before.email, displayName: 'Ada', isAdmin: true })
  })
})
