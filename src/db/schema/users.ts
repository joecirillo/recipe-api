import { boolean, pgSchema, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

const recipeservice = pgSchema('recipeservice')

// `id` is the Supabase auth user ID. There is no foreign key into Supabase's `auth` schema,
// which Supabase manages.
export const users = recipeservice.table('users', {
  id: uuid('id').primaryKey(),
  // Not unique: a Supabase user deleted and re-created with the same email gets a new ID,
  // and its old row stays behind. Supabase itself keeps live emails unique.
  email: varchar('email', { length: 320 }),
  displayName: varchar('display_name', { length: 100 }),
  isAdmin: boolean('is_admin').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
})

export type User = typeof users.$inferSelect
