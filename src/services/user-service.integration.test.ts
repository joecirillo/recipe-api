import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../db/schema'
import { getUserProfile, provisionUser } from './user-service'

const postgresUrl = process.env.RECIPE_TEST_POSTGRES_URL

describe.skipIf(!postgresUrl)('user provisioning against PostgreSQL', () => {
  const databaseName = `user_service_${randomUUID().replaceAll('-', '')}`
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
    client = postgres(url.toString(), { max: 4 })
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

  const newUser = () => ({ id: randomUUID(), email: `${randomUUID()}@example.com` })
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  it('creates the row on first sign-in', async () => {
    const user = newUser()

    const profile = await provisionUser(db, { user, displayName: 'Ada', isAdmin: false })

    expect(profile).toMatchObject({ id: user.id, email: user.email, displayName: 'Ada' })
    expect(await getUserProfile(db, user.id)).toEqual(profile)
  })

  it('leaves a repeat sign-in with the same details unchanged', async () => {
    const user = newUser()
    const first = await provisionUser(db, { user, displayName: 'Ada', isAdmin: false })
    await sleep(10)

    const second = await provisionUser(db, { user, displayName: 'Ada', isAdmin: false })

    expect(second).toEqual(first)
  })

  it('updates a changed email and bumps updatedAt', async () => {
    const user = newUser()
    const first = await provisionUser(db, { user, isAdmin: false })
    await sleep(10)

    const second = await provisionUser(db, {
      user: { ...user, email: `new-${user.email}` },
      isAdmin: false,
    })

    expect(second.email).toBe(`new-${user.email}`)
    expect(second.createdAt).toBe(first.createdAt)
    expect(second.updatedAt > first.updatedAt).toBe(true)
  })

  it('clears the stored email when the token no longer carries a trusted one', async () => {
    const user = newUser()
    await provisionUser(db, { user, isAdmin: false })

    const profile = await provisionUser(db, { user: { ...user, email: null }, isAdmin: false })

    expect(profile.email).toBeNull()
  })

  it('keeps the stored display name when the request omits one', async () => {
    const user = newUser()
    await provisionUser(db, { user, displayName: 'Ada', isAdmin: false })

    const profile = await provisionUser(db, { user, isAdmin: false })

    expect(profile.displayName).toBe('Ada')
  })

  it('replaces the display name when a new one is sent', async () => {
    const user = newUser()
    await provisionUser(db, { user, displayName: 'Ada', isAdmin: false })

    const profile = await provisionUser(db, { user, displayName: 'Ada L.', isAdmin: false })

    expect(profile.displayName).toBe('Ada L.')
  })

  it('promotes an existing user to admin', async () => {
    const user = newUser()
    await provisionUser(db, { user, isAdmin: false })

    expect((await provisionUser(db, { user, isAdmin: true })).isAdmin).toBe(true)
  })

  it('never revokes admin automatically', async () => {
    const user = newUser()
    await provisionUser(db, { user, isAdmin: true })

    expect((await provisionUser(db, { user, isAdmin: false })).isAdmin).toBe(true)
  })

  it('handles concurrent first sign-ins without a unique-constraint error', async () => {
    const user = newUser()

    const results = await Promise.all(
      Array.from({ length: 4 }, () => provisionUser(db, { user, isAdmin: false })),
    )

    expect(new Set(results.map((profile) => profile.id))).toEqual(new Set([user.id]))
  })

  it('provisions a re-created Supabase user who reuses an email', async () => {
    const email = `${randomUUID()}@example.com`
    await provisionUser(db, { user: { id: randomUUID(), email }, isAdmin: false })
    const recreated = { id: randomUUID(), email }

    const profile = await provisionUser(db, { user: recreated, isAdmin: false })

    expect(profile).toMatchObject({ id: recreated.id, email })
  })

  it('lets a user change to an email another row still holds', async () => {
    const taken = `${randomUUID()}@example.com`
    await provisionUser(db, { user: { id: randomUUID(), email: taken }, isAdmin: false })
    const user = newUser()
    await provisionUser(db, { user, isAdmin: false })

    const profile = await provisionUser(db, { user: { ...user, email: taken }, isAdmin: false })

    expect(profile.email).toBe(taken)
  })

  it('reports a user that has not been provisioned', async () => {
    await expect(getUserProfile(db, randomUUID())).rejects.toMatchObject({
      code: 'USER_NOT_FOUND',
      statusCode: 404,
    })
  })
})
