import { ForbiddenError } from '../errors'

export type RecipeActor = { userId: string; isAdmin: boolean }

export function canModifyRecipe(ownerUserId: string | null, actor: RecipeActor): boolean {
  return actor.isAdmin || (ownerUserId !== null && ownerUserId === actor.userId)
}

export function notRecipeOwner(id: number): ForbiddenError {
  return new ForbiddenError(
    'NOT_RECIPE_OWNER',
    `Only the recipe's owner or an admin can change recipe ${id}`,
  )
}
