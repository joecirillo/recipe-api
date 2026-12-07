# recipe-api

Hono + Drizzle backend for `foodies-finds`, deployed on Cloudflare Workers.
The original implementation was `recipe-service` (Spring Boot). For tasks explicitly
porting remaining legacy behavior, compare the source repo; preserve the current
API contract and documented intentional differences such as PATCH null handling.

## Stack

- Hono (routing/middleware)
- Drizzle ORM + drizzle-kit (schema/migrations)
- Postgres (Supabase)
- Zod (request validation)
- Cloudflare Workers (application runtime), Hyperdrive (database connections), R2 (images)
- Node.js 24 (development tooling and tests)

## Resources

Recipe, Cuisine, Ingredient, Tag, Unit, Image. Recipe is the core entity with
relations to the others. These resources are already implemented; follow existing
routes, services, schemas, and tests when extending them.

## Conventions

- Directory layout: `src/routes/`, `src/db/schema/`, `src/services/`, `src/middleware/`, `src/lib/`
- One Drizzle schema file per resource in `src/db/schema/`
- Success body: `{ data: unknown, meta?: { pagination?: { nextCursor: string | null, limit: number } } }` (`ApiSuccessResponse` in `src/lib/response.ts`). `data` is the requested resource or list itself; information about the response, such as pagination, goes in `meta`, never inside `data`. Don't repeat the HTTP status or a timestamp in the body
- Error body: RFC 9457 Problem Details sent as `application/problem+json`: `{ type: 'about:blank', title: string, status: number, detail: string, instance: string, code: string, requestId: string, errors?: { field: string, code: string, message: string }[] }` (`ProblemDetails` in `src/lib/response.ts`). `title` is the status's reason phrase; `instance` is the request path; `requestId` matches the `X-Request-Id` header; `code` is a stable machine-readable code from `ErrorCode` in `src/lib/error-codes.ts`; `errors` is set only for `VALIDATION_FAILED`
- Logging: use `logInfo` / `logError` from `src/lib/logger.ts`, not `console.*`, so every entry carries the request ID
- Use `buildSuccess` for success bodies and `errorResponse` for errors (both in `src/lib/response.ts`), or throw an `ApiError` subclass from `src/errors.ts`. Never construct a body inline
- Auth: two layers. API-key middleware (`src/middleware/auth.ts`) proves the request came from our frontend. Optional Supabase user tokens (`src/middleware/user-auth.ts`) identify the user. Routes that write call `requireUser(c)`; recipe edits and deletes also check owner-or-admin in the service. See README "Authentication"
- Rate limiting: current in-memory middleware is isolate-local on Workers; see README.md for its limitations
- Partial updates (PATCH) ignore undefined fields; explicit null clears nullable fields. This intentionally differs from recipe-service, which ignores null fields.

## Cross-repository API contract

- `foodies-finds` is the Next.js frontend; `recipe-api` is the Hono backend on Cloudflare Workers. Check the sibling repository when changing a shared contract.
- The frontend calls the backend on the server using `API_URL` and `API_KEY`; send the key in `X-Api-Key`. Never expose it through a `NEXT_PUBLIC_` variable. The backend accepts `USER_API_KEY` (or `ADMIN_API_KEY`, which grants nothing extra). Signed-in requests also send the user's Supabase access token as `Authorization: Bearer <token>`. Reads are public; every write needs a signed-in user (`401 SIGN_IN_REQUIRED` otherwise), and editing or deleting a recipe needs its owner or an admin (`403 NOT_RECIPE_OWNER`). Recipe reads include `ownerUserId`. `PUT /users/me` provisions the signed-in user; call it after each sign-in.
- Success body: `{ data: unknown, meta?: { pagination?: { nextCursor: string | null, limit: number } } }`. Error body: RFC 9457 Problem Details (`Content-Type: application/problem+json`): `{ type: 'about:blank', title: string, status: number, detail: string, instance: string, code: string, requestId: string, errors?: { field: string, code: string, message: string }[] }`. Every error sets a stable `code` (listed in recipe-api's README); branch on `code`, not `detail`. `errors` lists per-field validation failures and is set only when `code` is `VALIDATION_FAILED`. Every response has an `X-Request-Id` header; the frontend may send its own `X-Request-Id`, which the backend reuses if valid. Frontend server-side helpers unwrap `data` and propagate useful error messages.
- Cursor-paginated lists (currently unfiltered `GET /recipes`) return `meta.pagination`. `nextCursor` is opaque: pass it back as `?cursor=` unchanged and never construct or parse it. `meta.pagination.nextCursor: null` marks the last page; a response without `meta` is not paginated and holds the complete result.
- PATCH leaves omitted fields unchanged. Explicit `null` clears nullable fields only; required fields must still satisfy the route's validation schema.
- Image uploads use `POST /recipes/images/presign`, then a direct PUT to R2. Submit the returned `key` as the recipe's `imageUrl`, not the public URL. Reads resolve stored keys to public URLs; legacy full URLs remain supported.

## Branch naming

- Format: `<type>/<issue-number>-<short-kebab-case-description>`
- Types: feat, fix, chore, refactor
- Example: `feat/142-fastapi-recipe-search`
- Always create branches off the latest `main` unless told otherwise.
- Pull the issue number from the GitHub issue being worked, and link a PR to its issue. For tasks without an issue, use `<type>/<short-kebab-case-description>`; do not invent an issue number.

## Commands

Use Node.js 24 and the pnpm version pinned in `package.json`. See README.md for local secrets and database setup.

- Install: `pnpm install --frozen-lockfile`
- Dev server: `pnpm dev`
- Drizzle commands: `pnpm db:generate --name <change>` writes a migration to `drizzle/` from schema changes; `pnpm db:migrate` applies pending migrations to the database in `.dev.vars`. Confirm the target database before applying changes; these are not validation commands. Don't use `pnpm db:push` or `pnpm db:introspect` (they crash on this database, #88). See README "Migrations" for the baseline and ordering rules.
- Type check: `pnpm typecheck`
- Regenerate Worker bindings after configuration changes: `pnpm cf-typegen`
- Tests: `pnpm test`
- Lint: `pnpm run lint`
- Format check: `pnpm run format:check` (use `pnpm run format` to auto-fix)

Run lint, formatting checks, tests, and type checking before handing off changes. Report checks that could not run.

## Definition of done for a migrated resource

Apply this checklist when the task is a migration from `recipe-service`.

- [ ] Drizzle schema matches the old entity's fields/types/relations
- [ ] Routes match old controller's HTTP contract (methods, status codes, params)
- [ ] Validation matches old DTO/service validation rules
- [ ] Tests pass and cover the same edge cases the old service handled
- [ ] Manually verified against a running dev server, not just "looks right"
