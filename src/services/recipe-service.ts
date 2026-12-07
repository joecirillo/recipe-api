import { and, desc, eq, ilike, inArray, lt, sql, type SQL } from 'drizzle-orm'
import { createDb } from '../db/client'
import {
  cuisines,
  ingredients,
  recipes,
  recipeIngredients,
  recipeInstructionSteps,
  recipeTags,
  tags,
} from '../db/schema'
import { NotFoundError } from '../errors'
import { toStorageKey } from '../lib/image-url'
import { canModifyRecipe, notRecipeOwner, type RecipeActor } from '../lib/recipe-permissions'
import { logError } from '../lib/logger'
import { toTitleCase } from '../lib/text'
import { resolveCuisine } from './cuisine-service'
import { resolveIngredient } from './ingredient-service'
import { deleteImage } from './image-service'
import { resolveTag } from './tag-service'
import { resolveUnit } from './unit-service'

const IMAGE_DELETE_MAX_ATTEMPTS = 3
const IMAGE_DELETE_BACKOFF_MS = 200

type Db = ReturnType<typeof createDb>

export type CuisineInput = { id?: number | null; name?: string }
export type IngredientInput = {
  id?: number | null
  name?: string
  unitId: number | null
  quantity: number | null
  notes?: string | null
}
export type TagInput = { id?: number | null; name?: string }
export type StepInput = { stepNumber: number; description: string; tip?: string | null }

export type RecipeSaveInput = {
  name: string
  description?: string | null
  calories: number
  servings: number
  cookingTime: number
  preparationTime: number
  cuisine: CuisineInput
  ingredients: IngredientInput[]
  steps: StepInput[]
  tags?: TagInput[]
  author: string
  imageUrl?: string | null
  sourceUrl?: string | null
}

export type RecipeUpdateInput = {
  name?: string
  description?: string | null
  calories?: number
  servings?: number
  cookingTime?: number
  preparationTime?: number
  cuisine?: CuisineInput
  author?: string
  imageUrl?: string | null
  ingredients?: IngredientInput[]
  tags?: TagInput[]
  steps?: StepInput[]
}

export type RecipeSearchParams = {
  name?: string
  tag?: string
  cuisine?: string
  ingredient?: string
  tagId?: number
  cuisineId?: number
  ingredientId?: number
}

export type RecipeListItem = { id: number; name: string; imageUrl: string | null }
export type RecipeListPage = { recipes: RecipeListItem[]; nextId: number | null; limit: number }

export type RecipeIngredientResponse = {
  id: number
  name: string
  unitId: number | null
  unitName: string | null
  abbreviation: string | null
  quantity: number | null
  notes: string | null
}

export type RecipeTagResponse = {
  recipeTagId: number
  id: number
  name: string
}

export type RecipeStepResponse = {
  stepId: number
  stepNumber: number
  description: string
  tip: string | null
  imageUrl: string | null
}

export type RecipeResponse = {
  id: number
  name: string
  description: string
  cuisine: { id: number; name: string }
  author: string
  calories: number | null
  servings: number
  cookingTime: number
  preparationTime: number
  imageUrl: string | null
  sourceUrl: string | null
  ownerUserId: string | null
  createdAt: Date
  updatedAt: Date
  ingredients: RecipeIngredientResponse[]
  tags: RecipeTagResponse[]
  steps: RecipeStepResponse[]
}

// Deduplicates by resolved entity ID. The Java source keys on lowercased name, but that
// is equivalent here: resolveTag uses ilike (case-insensitive) lookup, so "Quick" and
// "quick" resolve to the same row and therefore the same ID. Dedup by ID is sufficient.
async function resolveUniqueTags(db: Db, tagInputs: TagInput[]) {
  const seen = new Set<number>()
  const resolved = []
  for (const t of tagInputs) {
    const tag = await resolveTag(db, t.id, t.name)
    if (!seen.has(tag.id)) {
      seen.add(tag.id)
      resolved.push(tag)
    }
  }
  return resolved
}

async function fetchFullRecipe(db: Db, id: number): Promise<RecipeResponse> {
  const row = await db.query.recipes.findFirst({
    where: eq(recipes.id, id),
    with: {
      cuisine: true,
      ingredients: {
        with: { ingredient: true, unit: true },
      },
      tags: {
        with: { tag: true },
      },
      steps: {
        orderBy: (steps, { asc }) => [asc(steps.stepNumber)],
      },
    },
  })

  if (!row) throw new NotFoundError('RECIPE_NOT_FOUND', `Recipe not found with id: ${id}`)

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    cuisine: { id: row.cuisine.id, name: row.cuisine.name },
    author: row.author,
    calories: row.calories ?? null,
    servings: row.servings,
    cookingTime: row.cookingTime,
    preparationTime: row.preparationTime,
    imageUrl: row.imageUrl ?? null,
    sourceUrl: row.sourceUrl ?? null,
    ownerUserId: row.ownerUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ingredients: row.ingredients.map((ri) => ({
      id: ri.ingredient.id,
      name: ri.ingredient.name,
      unitId: ri.unitId,
      unitName: ri.unit?.name ?? null,
      abbreviation: ri.unit?.abbreviation ?? null,
      quantity: ri.quantity === null ? null : parseFloat(ri.quantity),
      notes: ri.notes ?? null,
    })),
    tags: row.tags.map((rt) => ({
      recipeTagId: rt.id,
      id: rt.tag.id,
      name: rt.tag.name,
    })),
    steps: row.steps.map((s) => ({
      stepId: s.id,
      stepNumber: s.stepNumber,
      description: s.description,
      tip: s.tip ?? null,
      imageUrl: s.imageUrl ?? null,
    })),
  }
}

const MAX_LIST_LIMIT = 100

// Keyset pagination: fetching one row past the limit tells us whether another page
// exists without a separate COUNT query, and `id < beforeId` stays stable when new
// recipes are added between page loads (OFFSET would shift and repeat rows).
export async function listRecipes(
  db: Db,
  beforeId: number | undefined,
  limit: number,
): Promise<RecipeListPage> {
  const safeLimit = Math.min(limit, MAX_LIST_LIMIT)
  const rows = await db
    .select({ id: recipes.id, name: recipes.name, imageUrl: recipes.imageUrl })
    .from(recipes)
    .where(beforeId === undefined ? undefined : lt(recipes.id, beforeId))
    .orderBy(desc(recipes.id))
    .limit(safeLimit + 1)
  const pageRows = rows.slice(0, safeLimit)
  const hasMore = rows.length > safeLimit
  return {
    recipes: pageRows.map((r) => ({ id: r.id, name: r.name, imageUrl: r.imageUrl ?? null })),
    nextId: hasMore ? pageRows[pageRows.length - 1].id : null,
    limit: safeLimit,
  }
}

export async function searchRecipes(db: Db, params: RecipeSearchParams): Promise<RecipeListItem[]> {
  const conditions: SQL[] = []

  // Mirror RecipeSpecification.buildFrom: trim each text param and skip if blank.
  if (params.name?.trim()) {
    conditions.push(ilike(recipes.name, `%${params.name}%`))
  }
  if (params.cuisineId !== undefined) {
    conditions.push(eq(recipes.cuisineId, params.cuisineId))
  }
  if (params.cuisine?.trim()) {
    const cuisineSub = db
      .select({ id: cuisines.id })
      .from(cuisines)
      .where(ilike(cuisines.name, `%${params.cuisine}%`))
    conditions.push(inArray(recipes.cuisineId, cuisineSub))
  }
  if (params.tagId !== undefined) {
    const tagSub = db
      .select({ recipeId: recipeTags.recipeId })
      .from(recipeTags)
      .where(eq(recipeTags.tagId, params.tagId))
    conditions.push(inArray(recipes.id, tagSub))
  }
  if (params.tag?.trim()) {
    const matchingTagIds = db
      .select({ id: tags.id })
      .from(tags)
      .where(ilike(tags.name, `%${params.tag}%`))
    const tagSub = db
      .select({ recipeId: recipeTags.recipeId })
      .from(recipeTags)
      .where(inArray(recipeTags.tagId, matchingTagIds))
    conditions.push(inArray(recipes.id, tagSub))
  }
  if (params.ingredientId !== undefined) {
    const ingSub = db
      .select({ recipeId: recipeIngredients.recipeId })
      .from(recipeIngredients)
      .where(eq(recipeIngredients.ingredientId, params.ingredientId))
    conditions.push(inArray(recipes.id, ingSub))
  }
  if (params.ingredient?.trim()) {
    const matchingIngIds = db
      .select({ id: ingredients.id })
      .from(ingredients)
      .where(ilike(ingredients.name, `%${params.ingredient}%`))
    const ingSub = db
      .select({ recipeId: recipeIngredients.recipeId })
      .from(recipeIngredients)
      .where(inArray(recipeIngredients.ingredientId, matchingIngIds))
    conditions.push(inArray(recipes.id, ingSub))
  }

  const rows = await db
    .select({ id: recipes.id, name: recipes.name, imageUrl: recipes.imageUrl })
    .from(recipes)
    .where(conditions.length ? and(...conditions) : undefined)

  return rows.map((r) => ({ id: r.id, name: r.name, imageUrl: r.imageUrl ?? null }))
}

export async function getRecipe(db: Db, id: number): Promise<RecipeResponse> {
  return fetchFullRecipe(db, id)
}

// ORDER BY random() scans the whole table; fine at current size, but switch to an
// id-range pick if the table grows large (see #106).
export async function getRandomRecipe(db: Db): Promise<RecipeResponse> {
  const [row] = await db
    .select({ id: recipes.id })
    .from(recipes)
    .orderBy(sql`random()`)
    .limit(1)
  if (!row) throw new NotFoundError('NO_RECIPES_FOUND', 'No recipes found')
  return fetchFullRecipe(db, row.id)
}

export async function createRecipe(
  db: Db,
  input: RecipeSaveInput,
  ownerUserId: string | null,
): Promise<RecipeResponse> {
  const recipeId = await db.transaction(async (tx) => {
    // tx is structurally compatible with Db; cast required due to Drizzle's type hierarchy
    const txDb = tx as unknown as Db

    const cuisine = await resolveCuisine(txDb, input.cuisine.id, input.cuisine.name)
    const uniqueTags = await resolveUniqueTags(txDb, input.tags ?? [])

    const now = new Date()
    const [recipe] = await tx
      .insert(recipes)
      .values({
        name: toTitleCase(input.name),
        description: input.description ?? '',
        cuisineId: cuisine.id,
        author: input.author,
        // ?? null on nullable optional fields below: the postgres driver rejects
        // `undefined` bind params outright, so an omitted field must be coerced. Applies
        // wherever an insert takes a nullable-no-default column straight from input
        // (see also notes/tip in the ingredient/step inserts further down). calories is
        // NOT NULL and required by RecipeSaveInput, so it needs no such fallback.
        calories: input.calories,
        servings: input.servings,
        cookingTime: input.cookingTime,
        preparationTime: input.preparationTime,
        imageUrl: input.imageUrl ?? null,
        sourceUrl: input.sourceUrl ?? null,
        ownerUserId,
        createdAt: now,
        updatedAt: now,
      })
      .returning()

    for (const ing of input.ingredients) {
      const [ingredient, unit] = await Promise.all([
        resolveIngredient(txDb, ing.id, ing.name),
        ing.unitId === null ? null : resolveUnit(txDb, ing.unitId),
      ])
      await tx.insert(recipeIngredients).values({
        recipeId: recipe.id,
        ingredientId: ingredient.id,
        unitId: unit?.id ?? null,
        quantity: ing.quantity === null ? null : String(ing.quantity),
        notes: ing.notes ?? null,
      })
    }

    for (const tag of uniqueTags) {
      await tx.insert(recipeTags).values({ recipeId: recipe.id, tagId: tag.id })
    }

    for (const step of input.steps) {
      await tx.insert(recipeInstructionSteps).values({
        recipeId: recipe.id,
        stepNumber: step.stepNumber,
        description: step.description,
        tip: step.tip ?? null,
      })
    }

    return recipe.id
  })

  return fetchFullRecipe(db, recipeId)
}

export async function updateRecipe(
  db: Db,
  id: number,
  input: RecipeUpdateInput,
  bucket: R2Bucket,
  publicUrl: string,
  actor: RecipeActor,
): Promise<RecipeResponse> {
  let replacedImageKey: string | null = null

  await db.transaction(async (tx) => {
    // tx is structurally compatible with Db; cast required due to Drizzle's type hierarchy
    const txDb = tx as unknown as Db

    const existing = await tx.query.recipes.findFirst({ where: eq(recipes.id, id) })
    if (!existing) throw new NotFoundError('RECIPE_NOT_FOUND', `Recipe not found with id: ${id}`)
    if (!canModifyRecipe(existing.ownerUserId, actor)) throw notRecipeOwner(id)

    // Only the old image is orphaned by a replacement: a null imageUrl clears the field
    // without uploading a new one (nothing to delete), and an omitted field leaves it
    // untouched. Resolve the existing value to a key in case it's a legacy full URL.
    if (input.imageUrl !== undefined && input.imageUrl !== null && existing.imageUrl) {
      const oldKey = toStorageKey(existing.imageUrl, publicUrl)
      if (oldKey !== input.imageUrl) {
        replacedImageKey = oldKey
      }
    }

    // updatedAt is always set explicitly on PATCH, as required by the spec.
    // Note: unlike the Java source (which ignores null fields), null here nullifies
    // nullable columns (imageUrl). description is non-nullable in the DB, so a null
    // input clears it to '' instead. calories rejects null at the request-validation
    // layer, so it never arrives here as null.
    const patch: Record<string, unknown> = { updatedAt: new Date() }

    if (input.name !== undefined) patch.name = toTitleCase(input.name)
    if (input.description !== undefined) patch.description = input.description ?? ''
    if (input.author !== undefined) patch.author = input.author
    if (input.calories !== undefined) patch.calories = input.calories
    if (input.servings !== undefined) patch.servings = input.servings
    if (input.cookingTime !== undefined) patch.cookingTime = input.cookingTime
    if (input.preparationTime !== undefined) patch.preparationTime = input.preparationTime
    if (input.imageUrl !== undefined) patch.imageUrl = input.imageUrl

    if (input.cuisine !== undefined) {
      const cuisine = await resolveCuisine(txDb, input.cuisine.id, input.cuisine.name)
      patch.cuisineId = cuisine.id
    }

    await tx.update(recipes).set(patch).where(eq(recipes.id, id))

    if (input.ingredients !== undefined) {
      await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, id))
      for (const ing of input.ingredients) {
        const [ingredient, unit] = await Promise.all([
          resolveIngredient(txDb, ing.id, ing.name),
          ing.unitId === null ? null : resolveUnit(txDb, ing.unitId),
        ])
        await tx.insert(recipeIngredients).values({
          recipeId: id,
          ingredientId: ingredient.id,
          unitId: unit?.id ?? null,
          quantity: ing.quantity === null ? null : String(ing.quantity),
          notes: ing.notes ?? null,
        })
      }
    }

    if (input.tags !== undefined) {
      await tx.delete(recipeTags).where(eq(recipeTags.recipeId, id))
      const uniqueTags = await resolveUniqueTags(txDb, input.tags)
      for (const tag of uniqueTags) {
        await tx.insert(recipeTags).values({ recipeId: id, tagId: tag.id })
      }
    }

    if (input.steps !== undefined) {
      await tx.delete(recipeInstructionSteps).where(eq(recipeInstructionSteps.recipeId, id))
      for (const step of input.steps) {
        await tx.insert(recipeInstructionSteps).values({
          recipeId: id,
          stepNumber: step.stepNumber,
          description: step.description,
          tip: step.tip ?? null,
        })
      }
    }
  })

  if (replacedImageKey) {
    await deleteRecipeImage(bucket, replacedImageKey, id)
  }

  return fetchFullRecipe(db, id)
}

export async function deleteRecipe(
  db: Db,
  id: number,
  bucket: R2Bucket,
  publicUrl: string,
  actor: RecipeActor,
): Promise<void> {
  // The ownership condition is part of the delete itself, so a check can't go stale
  // before the write. An empty result is then either "not found" or "not allowed".
  const ownedByActor = actor.isAdmin ? undefined : eq(recipes.ownerUserId, actor.userId)
  const [deleted] = await db
    .delete(recipes)
    .where(and(eq(recipes.id, id), ownedByActor))
    .returning({ id: recipes.id, imageUrl: recipes.imageUrl })
  if (!deleted) {
    const exists = await db.query.recipes.findFirst({
      where: eq(recipes.id, id),
      columns: { id: true },
    })
    if (exists) throw notRecipeOwner(id)
    throw new NotFoundError('RECIPE_NOT_FOUND', `Recipe not found with id: ${id}`)
  }

  if (deleted.imageUrl) {
    await deleteRecipeImage(bucket, toStorageKey(deleted.imageUrl, publicUrl), id)
  }
}

// By the time this runs, the recipe row is either gone (deleteRecipe) or already
// updated to point at the new image (updateRecipe), so a failure here can't be
// surfaced to the caller without falsely implying the write failed. Retry a bounded
// number of times, then log the orphaned key for manual/sweep cleanup rather than
// blocking or failing the recipe write response.
async function deleteRecipeImage(bucket: R2Bucket, key: string, recipeId: number): Promise<void> {
  for (let attempt = 1; attempt <= IMAGE_DELETE_MAX_ATTEMPTS; attempt++) {
    try {
      await deleteImage(bucket, key)
      return
    } catch (err) {
      if (attempt === IMAGE_DELETE_MAX_ATTEMPTS) {
        logError({
          message: 'Failed to delete orphaned recipe image from R2',
          recipeId,
          imageKey: key,
          attempts: attempt,
          error: err instanceof Error ? err.message : String(err),
        })
        return
      }
      await sleep(IMAGE_DELETE_BACKOFF_MS * attempt)
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
