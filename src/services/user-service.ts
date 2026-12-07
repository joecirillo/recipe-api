import { eq, sql } from 'drizzle-orm'
import { createDb } from '../db/client'
import { users, type User } from '../db/schema/users'
import { NotFoundError } from '../errors'
import type { RecipeActor } from '../lib/recipe-permissions'
import type { AuthUser } from '../lib/user-auth/auth-user'

type Db = ReturnType<typeof createDb>

export type UserProfile = {
  id: string
  email: string | null
  displayName: string | null
  isAdmin: boolean
  createdAt: string
  updatedAt: string
}

export type ProvisionUserInput = {
  user: AuthUser
  displayName?: string
  isAdmin: boolean
}

function toProfile(row: User): UserProfile {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    isAdmin: row.isAdmin,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function provisionUser(
  db: Db,
  { user, displayName, isAdmin }: ProvisionUserInput,
): Promise<UserProfile> {
  const nextEmail = sql`excluded.email`
  const nextDisplayName =
    displayName === undefined ? sql`${users.displayName}` : sql`excluded.display_name`
  // Admin is only ever granted here; revoking it is a deliberate manual change.
  const nextIsAdmin = sql`${users.isAdmin} OR excluded.is_admin`
  const changed = sql`(${users.email}, ${users.displayName}, ${users.isAdmin})
    IS DISTINCT FROM (${nextEmail}, ${nextDisplayName}, ${nextIsAdmin})`

  const [row] = await db
    .insert(users)
    .values({ id: user.id, email: user.email, displayName, isAdmin })
    .onConflictDoUpdate({
      target: users.id,
      set: {
        email: nextEmail,
        displayName: nextDisplayName,
        isAdmin: nextIsAdmin,
        updatedAt: sql`CASE WHEN ${changed} THEN now() ELSE ${users.updatedAt} END`,
      },
    })
    .returning()
  return toProfile(row)
}

// Recipes reference users by ID. The frontend provisions users at sign-in, but if that call
// failed the user can still be signed in; this keeps their first write from hitting the FK.
export async function ensureUserRow(db: Db, user: AuthUser): Promise<void> {
  await db
    .insert(users)
    .values({ id: user.id, email: user.email })
    .onConflictDoNothing({ target: users.id })
}

export async function loadRecipeActor(db: Db, user: AuthUser): Promise<RecipeActor> {
  const [row] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, user.id))
  return { userId: user.id, isAdmin: row?.isAdmin ?? false }
}

export async function getUserProfile(db: Db, id: string): Promise<UserProfile> {
  const [row] = await db.select().from(users).where(eq(users.id, id))
  if (!row) throw new NotFoundError('USER_NOT_FOUND', 'User has not been provisioned')
  return toProfile(row)
}
