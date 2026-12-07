import {
  bigserial,
  index,
  pgSchema,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { cuisines } from './cuisines'
import { recipeIngredients } from './recipe-ingredients'
import { recipeTags } from './recipe-tags'
import { recipeInstructionSteps } from './recipe-instruction-steps'
import { users } from './users'

const recipeservice = pgSchema('recipeservice')

export const recipes = recipeservice.table(
  'recipes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    name: varchar('recipe_name', { length: 255 }).notNull(),
    description: text('description').notNull(),
    cuisineId: smallint('cuisine_id')
      .notNull()
      .references(() => cuisines.id),
    author: varchar('author', { length: 255 }).notNull(),
    calories: smallint('calories').notNull(),
    servings: smallint('servings').notNull(),
    cookingTime: smallint('cooking_time').notNull(),
    preparationTime: smallint('preparation_time').notNull(),
    imageUrl: varchar('image_url', { length: 255 }),
    sourceUrl: varchar('source_url', { length: 2048 }),
    // The signed-in user who created the recipe; NULL means unowned. `author` is a separate
    // free-text credit, e.g. the original blog author of an imported recipe.
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (table) => [index('recipes_owner_user_id_idx').on(table.ownerUserId)],
)

export const recipesRelations = relations(recipes, ({ one, many }) => ({
  cuisine: one(cuisines, {
    fields: [recipes.cuisineId],
    references: [cuisines.id],
  }),
  ingredients: many(recipeIngredients),
  tags: many(recipeTags),
  steps: many(recipeInstructionSteps),
}))

export type Recipe = typeof recipes.$inferSelect
export type NewRecipe = typeof recipes.$inferInsert
