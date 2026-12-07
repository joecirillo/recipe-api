# recipe-api

Hono + Drizzle rewrite of `recipe-service` (Spring Boot), deployed on Cloudflare Workers.

**Production URL:** `https://recipe-api.joecirillo02.workers.dev`

## Authentication

Requests carry up to two credentials, checked in this order:

1. **`X-Api-Key`** (required on every route except `/health`) proves the request comes from our
   frontend. Either `USER_API_KEY` or `ADMIN_API_KEY` is accepted; neither grants any extra
   access on its own (see [Who can write](#who-can-write)). A missing or wrong key returns
   `401 INVALID_API_KEY`.
2. **`Authorization: Bearer <Supabase access token>`** (optional) says which signed-in user made the
   request. The token is checked against the Supabase project's public signing keys
   (`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`): it must be signed with `ES256`, be
   issued by `<SUPABASE_URL>/auth/v1` for the `authenticated` audience, not be expired, and
   have a UUID `sub` (the Supabase user ID).
   - No header: the request continues anonymously, so public reads need no user.
   - A header that is present but malformed, invalid or expired returns `401 INVALID_USER_TOKEN`.
     It never falls back to anonymous.
   - Routes that need a user call `requireUser(c)` (`src/lib/user-auth/auth-user.ts`), which
     returns `401 SIGN_IN_REQUIRED` for anonymous requests.

### Who can write

Reads are public. Every write needs a signed-in user, whichever API key is sent:

| Route                                                                            | Who                                                     |
| -------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `POST /recipes`                                                                  | Any signed-in user; they become the owner               |
| `PATCH /recipes/:id`, `DELETE /recipes/:id`                                      | The recipe's owner, or an admin                         |
| `POST /recipes/import-preview`                                                   | Any signed-in user                                      |
| `POST /recipes/images/presign`, `POST /recipes/images`, `DELETE /recipes/images` | Any signed-in user (#121 tracks limiting image deletes) |
| `PUT /users/me`, `GET /users/me`                                                 | The signed-in user, for themselves                      |

- Anonymous requests to these routes get `401 SIGN_IN_REQUIRED`.
- A signed-in user who isn't the owner or an admin gets `403 NOT_RECIPE_OWNER`. A recipe that
  doesn't exist is still `404 RECIPE_NOT_FOUND`, checked first.
- Unowned recipes (`ownerUserId: null`, including every recipe created before ownership) can only be
  changed by admins.
- Admin status is `users.is_admin`, set from `ADMIN_EMAILS` (see [Users](#users)).
- Cuisines, ingredients, tags and units have no write routes of their own. They're created only as
  part of a recipe create or update, so they follow the recipe's rules.

User tokens are checked after the rate limiter, so requests with invalid tokens still count
against the limit.

Signing keys are cached per Worker isolate for 10 minutes. A token with an unknown key ID triggers
a refetch, so key rotations are picked up without a deploy. Fetch attempts, failed or not, happen
at most once a minute, and concurrent requests share one fetch. If a refresh fails, the cached keys
keep being used; with no keys at all, requests with a token fail with `500 INTERNAL_ERROR`. A
missing or invalid `SUPABASE_URL` also returns `500` and logs which variable is wrong. This
requires the Supabase project's current JWT signing key to be `ES256`; tokens signed with an RSA
key (`RS256`) or the legacy shared secret (`HS256`) are rejected.

## Users

Signed-in users get an app-side profile row in `recipeservice.users`, keyed by their Supabase user
ID. Both routes require a user token (`401 SIGN_IN_REQUIRED` without one).

- **`PUT /users/me`** creates or updates the caller's profile from their token and returns it.
  Call it after every sign-in (foodies-finds does this in `/auth/callback`). The body is optional:
  `{ "displayName"?: string }` (trimmed, at most 100 characters). An omitted or blank
  `displayName` keeps the stored one. Repeating the call with unchanged details changes nothing,
  including `updatedAt`, and concurrent first calls are safe.
- **`GET /users/me`** returns the stored profile, or `404 USER_NOT_FOUND` if `PUT /users/me` hasn't
  been called yet.

```json
{
  "data": {
    "id": "0b7c6d5e-4f3a-4b2c-8d1e-9f0a1b2c3d4e",
    "email": "cook@example.com",
    "displayName": "Ada",
    "isAdmin": false,
    "createdAt": "2026-12-07T01:15:54.708Z",
    "updatedAt": "2026-12-07T01:15:54.708Z"
  }
}
```

`email` is the token's email only when the user signed in with Google (`app_metadata.provider`,
which users can't change); otherwise it is `null`, and the stored email is cleared on the next
`PUT /users/me`. `user_metadata.email_verified` is not used because users can edit
`user_metadata` themselves. The email isn't unique: a Supabase user deleted and re-created with
the same email gets a new row. If another sign-in method is added, extend
`TRUSTED_EMAIL_PROVIDERS` in `src/lib/user-auth/verify-user-token.ts` only for providers that
verify emails. `provider` is the sign-up method, not the source of the current email, so keep
Supabase's **Confirm email** and **Secure email change** settings on (both are on by default);
with them off, a Google user could change to an unconfirmed address that matches `ADMIN_EMAILS`.

`isAdmin` becomes `true` when the user's trusted email is in `ADMIN_EMAILS` (comma-separated,
compared case-insensitively). It is never set back to `false` automatically: removing an email from the
list doesn't revoke admin. To revoke it, update the row directly:
`UPDATE recipeservice.users SET is_admin = false WHERE email = '…';`

### Recipe ownership

Recipes have an `ownerUserId`: the ID of the signed-in user who created them, or `null` for
recipes created anonymously or before ownership existed. `POST /recipes` sets it from the user
token and ignores any `ownerUserId` in the body; `PATCH` can't change it. It's returned on
`GET /recipes/:id`, `GET /recipes/random`, and the create and update responses, so the frontend can
decide whether to show editing controls. `author` stays a free-text credit (for example the
original blog author of an imported recipe) and is unrelated to the owner. Deleting a user leaves
their recipes unowned. If a signed-in user has no `users` row yet, `POST /recipes` creates a
minimal one first.

## Request IDs

Every response, including errors and `204`s, has an `X-Request-Id` header. Error bodies also
include it as `requestId`. Clients can send their own `X-Request-Id` to correlate a request with
their logs; it is reused when it is at most 255 characters of `A-Z`, `a-z`, `0-9`, `_`, `-` or
`=`, and replaced with a generated UUID otherwise. Every log line the API writes includes the
`requestId`, so a "ref" shown to a user can be searched in Workers Logs. A client-supplied ID is
used only to correlate logs: it is not checked for uniqueness, so two requests can share one.

## Responses

Successful responses with a body return `{ data, meta? }`. `data` is the resource or list itself;
`meta` holds information about the response, currently only cursor `pagination`. HTTP status
and time are carried by the status line and the `Date` header, not repeated in the body.

## Errors

Errors are [RFC 9457 Problem Details](https://www.rfc-editor.org/rfc/rfc9457) with
`Content-Type: application/problem+json`. `type` is always `about:blank`, so `title` is the HTTP
reason phrase; `detail` is a human-readable explanation and `instance` is the request path. Three
extension members are added: `code`, `requestId` and, for validation failures, `errors`.

Every error has a stable, machine-readable `code`. Branch on `code`, not on `detail`: details are
for people and may be reworded.

```json
{
  "type": "about:blank",
  "title": "Bad Request",
  "status": 400,
  "detail": "Recipe name must be between 2 to 150 characters.",
  "instance": "/recipes",
  "code": "VALIDATION_FAILED",
  "requestId": "5631f34d-a159-4bc0-aafa-a694ec35daa9",
  "errors": [
    {
      "field": "name",
      "code": "TOO_SMALL",
      "message": "Recipe name must be between 2 to 150 characters."
    },
    { "field": "steps", "code": "TOO_SMALL", "message": "There must be at least one step." }
  ]
}
```

| Status | Code                                                                                                                                     | When                                                                                             |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 400    | `VALIDATION_FAILED`                                                                                                                      | The request body failed validation; see `errors`                                                 |
| 400    | `MALFORMED_JSON`                                                                                                                         | The request body is not valid JSON                                                               |
| 400    | `INVALID_ID`                                                                                                                             | A recipe ID path parameter or `tagId`/`cuisineId`/`ingredientId` query parameter is not a number |
| 400    | `INVALID_CURSOR`, `INVALID_LIMIT`                                                                                                        | Bad pagination parameters on `GET /recipes`                                                      |
| 400    | `ID_OR_NAME_REQUIRED`                                                                                                                    | A nested cuisine, ingredient or tag has neither `id` nor `name`                                  |
| 400    | `EMPTY_FILE`, `FILE_TOO_LARGE`, `UNSUPPORTED_FILE_TYPE`, `INVALID_CONTENT_LENGTH`, `INVALID_IMAGE_KEY`                                   | Image upload, presign or delete rejected                                                         |
| 400    | Recipe import codes                                                                                                                      | See [Recipe import preview](#recipe-import-preview)                                              |
| 401    | `INVALID_API_KEY`                                                                                                                        | Missing or wrong `X-Api-Key`                                                                     |
| 401    | `INVALID_USER_TOKEN`                                                                                                                     | `Authorization` is not a valid, unexpired Supabase access token                                  |
| 401    | `SIGN_IN_REQUIRED`                                                                                                                       | The route needs a signed-in user and no user token was sent                                      |
| 403    | `NOT_RECIPE_OWNER`                                                                                                                       | Only the recipe's owner or an admin can change or delete it                                      |
| 404    | `ROUTE_NOT_FOUND`                                                                                                                        | No such route                                                                                    |
| 404    | `RECIPE_NOT_FOUND`, `NO_RECIPES_FOUND`, `CUISINE_NOT_FOUND`, `INGREDIENT_NOT_FOUND`, `TAG_NOT_FOUND`, `UNIT_NOT_FOUND`, `USER_NOT_FOUND` | A referenced resource does not exist                                                             |
| 409    | `DUPLICATE_RESOURCE`                                                                                                                     | The write conflicts with existing data                                                           |
| 429    | `RATE_LIMIT_EXCEEDED`                                                                                                                    | See [Rate limiting](#rate-limiting)                                                              |
| 500    | `INTERNAL_ERROR`                                                                                                                         | Unexpected failure; report the `requestId`                                                       |
| varies | `HTTP_ERROR`                                                                                                                             | A framework-level HTTP error                                                                     |

`errors` is present only with `VALIDATION_FAILED`. It has one entry per invalid field (the first
problem found for that field). `field` is the path in the request body, using dots and array
indexes (e.g. `ingredients[1].quantity`); it is `""` when the body itself has the wrong shape.
Field `code` is one of `INVALID_TYPE`, `TOO_SMALL`, `TOO_BIG`, `INVALID_FORMAT`, `INVALID_VALUE`
or `INVALID` (a custom rule, such as "must have either an ID or a name"). The top-level `detail`
repeats the first field error's message, for clients that show a single message.

The full list is the `ErrorCode` type in `src/lib/error-codes.ts`.

## Rate limiting

Requests are rate limited to **60 per minute per API key**. Exceeding the limit returns a `429` problem response with code `RATE_LIMIT_EXCEEDED`.

> **Note:** The current implementation uses an in-memory fixed window counter. This does not work correctly on Cloudflare Workers — each isolate maintains its own memory with no shared state, so the effective limit per key will be higher than 60 when requests are spread across instances. To enforce the limit globally, replace the in-memory store with a [Cloudflare Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) or a Durable Object.

## Listing recipes

`GET /recipes` lists recipes newest first using keyset (cursor) pagination:

- `limit` — page size, default `12`, capped at `100`.
- `cursor` — the `nextCursor` from the previous page, passed back unchanged. It is an opaque
  string; clients must not build or parse it.
- `data` is an array of `{ id, name, imageUrl }`.
- `meta.pagination` is `{ nextCursor, limit }`. `nextCursor` is `null` on the last page, and
  `limit` is the page size actually applied after the cap.
- A malformed `cursor`, or a `limit` that isn't a positive safe integer, returns `400`.

```json
{
  "data": [{ "id": 12, "name": "Tacos", "imageUrl": "https://cdn.foodiesfinds.com/recipes/a.jpg" }],
  "meta": { "pagination": { "nextCursor": "eyJpZCI6MTJ9", "limit": 12 } }
}
```

With any filter (`name`, `tag`, `cuisine`, `ingredient`, `tagId`, `cuisineId`, `ingredientId`), the
route searches instead: `data` has the same item shape but holds every match, there is no `meta`,
and `cursor`/`limit` are ignored. Paginating search is not implemented yet.

## Random recipe

`GET /recipes/random` returns one recipe picked uniformly from the whole table, in the same full
shape as `GET /recipes/:id` (stored image keys resolved to public URLs), with no `meta`. It returns
`404` with code `NO_RECIPES_FOUND` when there are no recipes.
Each call picks independently, so consecutive calls can return the same recipe.

The pick uses `ORDER BY random() LIMIT 1`, which scans the table; switch to an id-range pick if
the table grows large.

## Recipe import preview

`POST /recipes/import-preview` with `{ "url": "https://…" }` fetches a recipe page, extracts schema.org
Recipe JSON-LD and returns an editable preview (`buildSuccess(200, 'Recipe parsed', preview)`). It never
writes to the database; provenance (`sourceUrl`, plus the reviewed `author`) is persisted only when the
client saves through `POST /recipes`, which accepts an optional `sourceUrl` (absolute HTTPS, ≤ 2048 chars)
and returns it on every read. `sourceUrl` is set at creation only; `PATCH /recipes/:id` does not accept it yet.

**Deploy order: run `migrations/0080-recipe-source-url.sql` first, then deploy the API.** Reads now select `source_url`, so deploying the API before the column exists makes every recipe read fail. The migration is idempotent and adds a nullable column, so existing rows are untouched. Migrations are not applied automatically by the deployment workflow.

**Auth and rate limiting.** The route sits behind the same app-level `X-Api-Key` middleware as every other
route (`USER_API_KEY` or `ADMIN_API_KEY`) and also requires a signed-in user (`401 SIGN_IN_REQUIRED`).
All of these checks run before any fetch, so rejected callers trigger no outbound request. The rate limit key is the **API key** (an API client, not a user or IP). The
foodies-finds server actions all call with one server-side key, so every end user shares one 60/min bucket
(per isolate; see the rate limiting note above).

**Error codes.** Failures return a problem response with one of these `code`s, all with HTTP 400:
`INVALID_URL`, `SOURCE_NOT_ALLOWED`, `FETCH_FAILED`, `SOURCE_HTTP_ERROR`, `FETCH_TIMEOUT`, `SOURCE_BLOCKED`,
`RESPONSE_TOO_LARGE`, `UNSUPPORTED_CONTENT_TYPE`, `NO_RECIPE_FOUND`. Messages never include upstream bodies,
resolved addresses or exception text. 401 and 429 use the shared codes in [Errors](#errors).

**Safe outbound fetching: design and its limits.**

- HTTPS only, port 443 only, no credentials, no literal IPs, no single-label/`localhost` hosts.
- **Supported-source allowlist** (`IMPORT_ALLOWED_HOSTS` var in `wrangler.jsonc`, subdomains included).
  The default keeps simplehomeedit.com from the original list (not yet live-tested) and otherwise lists
  sites whose recipe pages imported successfully in live testing: foodnetwork.com, bbcgoodfood.com,
  budgetbytes.com, recipetineats.com, pinchofyum.com, sallysbakingaddiction.com, loveandlemons.com,
  tasteofhome.com, kingarthurbaking.com, bonappetit.com and cooking.nytimes.com (not all of
  nytimes.com). Allrecipes and Serious Eats are excluded because their publisher returned 402 Payment
  Required to the importer. Keep `DEFAULT_ALLOWED_HOSTS` in `validate-import-url.ts` in sync with the
  var. This is a deliberate
  narrowing: Workers has no `dns.lookup` and no way to pin the TCP connection to a validated address, so
  arbitrary-domain fetching cannot be made DNS-rebinding-proof here, and this API does not claim it is.
  Only list publishers you trust: subdomains are included, and a broad entry weakens this guarantee. An
  explicitly empty value allows nothing (import disabled); leaving it unset uses the defaults.
- Defence in depth on top of the allowlist: before each hop the hostname is resolved over DNS-over-HTTPS
  and the request is refused if **any** A/AAAA answer is non-public (loopback, private, link-local, CGNAT,
  reserved/multicast, documentation, IPv4-mapped IPv6, NAT64, 6to4, Teredo). This check and the connection
  are still two separate lookups; the allowlist is what bounds that check-to-fetch gap.
- Redirects are never followed automatically: at most 3 are followed manually, each re-validated with the
  same URL, allowlist and DNS policy.
- One 10 s deadline covers DNS, redirects and body consumption; the body is streamed with a 5 MiB cap
  (Content-Length is ignored) and cancelled on overflow or timeout. Only `text/html` /
  `application/xhtml+xml` is accepted.
- Requests carry only `User-Agent: foodies-finds-recipe-import/1.0` and `Accept`; the API key and any
  cookies are never forwarded. Auth challenges and paywalls are reported as `SOURCE_BLOCKED`, not bypassed:
  upstream 401, 402 (Payment Required, used by pay-per-crawl paywalls), 403 and 429, plus Cloudflare
  `cf-mitigated: challenge` responses. The message tells the user to add the recipe manually; for 429 it
  also suggests trying again later, since rate limits are usually temporary.

## Environment variables

Worker secrets are injected at runtime via Cloudflare secrets (production) or `.dev.vars` (local). Drizzle runs outside the Worker; the `db:*` scripts explicitly load `.dev.vars` into its process environment.

| Variable               | Description                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`         | Postgres **direct** connection string (Supabase, port 5432) — used only by `drizzle-kit` migrations, which run outside the Worker and can't use the `HYPERDRIVE` binding |
| `USER_API_KEY`         | API key for standard access (`X-Api-Key` header)                                                                                                                         |
| `ADMIN_API_KEY`        | Second accepted API key. It no longer grants admin access: admins are users listed in `ADMIN_EMAILS`. Kept so existing callers keep working; removal is #120             |
| `ADMIN_EMAILS`         | Optional comma-separated emails that are made admins on `PUT /users/me`. A secret, so the list isn't committed                                                           |
| `R2_ACCOUNT_ID`        | Cloudflare account ID — used to build the R2 S3-compatible endpoint                                                                                                      |
| `R2_ACCESS_KEY_ID`     | R2 API token access key ID, scoped to the `recipe-images` bucket                                                                                                         |
| `R2_SECRET_ACCESS_KEY` | R2 API token secret access key                                                                                                                                           |

`R2_PUBLIC_URL`, `R2_BUCKET_NAME`, `SUPABASE_URL` and `IMAGE_BUCKET` are configured in
`wrangler.jsonc` and do not need to be set as secrets. `SUPABASE_URL` is the Supabase project URL
(`https://<project-ref>.supabase.co`), used to verify user tokens; it is not a database connection
string. Override it in `.dev.vars` to test against another project.

### Image URL storage

`recipes.imageUrl` stores the R2 **key** (e.g. `recipes/<uuid>.jpg`), not a full URL — clients
should submit the presign response's `key` (not its `imageUrl`) as the recipe's `imageUrl` field.
`R2_PUBLIC_URL` is prepended on every read (`GET /recipes`, `GET /recipes/:id`, search, and the
`POST`/`PATCH` responses), so a future domain change (see #41) never requires rewriting existing
rows. Rows written before this change still hold a full URL and are returned unchanged — no
migration is required, though existing rows can optionally be backfilled to bare keys for
consistency.

`R2_PUBLIC_URL` points at a custom domain (`cdn.foodiesfinds.com`) connected to the `recipe-images`
R2 bucket. Connecting a custom domain to an R2 bucket is a Cloudflare dashboard-only step (R2 →
`recipe-images` → Settings → Custom Domains) and isn't something `wrangler.jsonc` can provision —
if you're setting this up fresh, connect the domain there before deploying, otherwise requests to
`R2_PUBLIC_URL` will 404.

### Database connection (Hyperdrive)

The Worker itself queries Postgres through a [Hyperdrive](https://developers.cloudflare.com/hyperdrive/)
binding (`HYPERDRIVE`), not `DATABASE_URL` directly — Hyperdrive keeps a warm connection pool near
Supabase so requests don't pay a full TCP+TLS+auth handshake on every invocation.

Both `DATABASE_URL` and the Hyperdrive config must point at Supabase's **direct connection (port 5432)**, not the Supavisor pooler (port 6543). Supavisor runs in transaction-pooling mode, which
doesn't support prepared statements — routing Hyperdrive through it would reintroduce that
constraint on top of Hyperdrive's own pooling. Supabase's direct connection defaults to IPv6; if
Hyperdrive's egress can't reach it, Supabase's IPv4 add-on (Pro plan+) provides a static IPv4
address for the direct connection.

One-time setup (see also the Deployment section below):

```bash
pnpm exec wrangler hyperdrive create recipe-api-db \
  --connection-string="postgresql://user:password@host:5432/dbname"
```

Copy the printed `id` into the `hyperdrive` binding's `id` field in `wrangler.jsonc`, replacing
`<HYPERDRIVE_ID>`.

## Local development

Use Node.js 24 (`nvm use`) and pnpm 10.33.2, pinned in `package.json`.
With Corepack installed, run `corepack enable` so `pnpm` uses that version.

```bash
pnpm install --frozen-lockfile
cp .dev.vars.example .dev.vars  # fill in development values
pnpm dev
```

The Worker listens at <http://localhost:8787>. Match the frontend's server-side
`API_KEY` to this backend's `USER_API_KEY`. The example keys are local placeholders,
not production credentials. Use a development database and R2 credentials for manual
endpoint checks; never commit `.dev.vars`.

`.dev.vars` needs both `DATABASE_URL` (for `drizzle-kit`) and
`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` (read by `wrangler dev` in place of the
real Hyperdrive binding) pointed at Supabase's direct connection.

## Validation and database tooling

```bash
pnpm lint
pnpm format:check
pnpm test
pnpm typecheck
```

These checks do not require production credentials. Pull requests and pushes to
`main` run them in GitHub Actions. Use `pnpm exec prettier --write <files>` to format
changed files. Worker bindings are declared in `worker-configuration.d.ts`; run
`pnpm cf-typegen` and review the generated changes when changing Worker configuration.

Drizzle does not automatically load Wrangler's `.dev.vars`. Use the wrappers below,
which run Node with `--env-file=.dev.vars` and read `DATABASE_URL` from it:

```bash
pnpm db:generate --name <change>  # write drizzle/NNNN_<change>.sql from schema changes
pnpm db:migrate                   # apply pending drizzle/ migrations to the configured DB
```

An existing shell `DATABASE_URL` takes precedence over the env file. Confirm that the
target is the intended development database before applying anything. Do not run these
commands as part of routine validation.

### Migrations

Schema changes are made in `src/db/schema/*`, turned into SQL with `pnpm db:generate`, reviewed
in the pull request, and applied with `pnpm db:migrate`. Apply a migration to production
**before** merging the code that uses it: merging to `main` deploys the Worker, but does not run
migrations.

- `drizzle/0000_baseline.sql` describes the tables that existed before drizzle-kit managed
  migrations. Don't run it. On each existing database, run
  `psql "$DATABASE_URL" -f migrations/0097-mark-drizzle-baseline.sql` once before the first
  `pnpm db:migrate`; it records the baseline as applied.
- drizzle-orm's migrator only runs migrations whose journal `when` is later than the newest one
  already applied, and skips older ones without an error. If another branch's migration was
  applied after yours was generated, delete yours and generate it again before merging.
- `migrations/` holds the hand-written SQL from before the baseline (`0080`, `0084`), kept for
  history.
- Avoid `pnpm db:push` and `pnpm db:introspect`: drizzle-kit 0.31.10 crashes while reading this
  database's schema (#88). `db:generate` and `db:migrate` don't read the schema, so they are not
  affected.

## Coding agents

`AGENTS.md` is the shared instruction source for Codex and Claude Code; `CLAUDE.md`
imports it. Both agents use the same commands and API conventions. Existing Claude
skills, subagents, and GitHub workflows remain Claude-specific and unchanged.
When changing a shared API contract, inspect the sibling `foodies-finds` repository.

## Deployment

Pushes to `main` run `.github/workflows/deploy.yml`: install, `pnpm lint`, `pnpm format:check`,
`pnpm test`, `pnpm typecheck`, then `wrangler deploy`. The deploy step only runs if all checks pass.

### CI/CD secrets

Set these as [GitHub Actions repository secrets](https://github.com/settings/secrets), not in
`wrangler.jsonc` — the account ID is treated as sensitive alongside the API token.

| Secret                  | Description                                                          |
| ----------------------- | -------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | Token with `Workers Scripts:Edit` permission, scoped to this account |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID the Worker deploys to                          |

### One-time setup

1. Authenticate with Cloudflare: `pnpm exec wrangler login`
2. Provision secrets (you'll be prompted to paste each value):

```bash
pnpm exec wrangler secret put DATABASE_URL
pnpm exec wrangler secret put USER_API_KEY
pnpm exec wrangler secret put ADMIN_API_KEY
pnpm exec wrangler secret put R2_ACCOUNT_ID
pnpm exec wrangler secret put R2_ACCESS_KEY_ID
pnpm exec wrangler secret put R2_SECRET_ACCESS_KEY
```

3. Verify the `recipe-images` R2 bucket exists in your Cloudflare account. If not: `pnpm exec wrangler r2 bucket create recipe-images`
4. Create the Hyperdrive config (see [Database connection](#database-connection-hyperdrive) above)
   and update the `id` in `wrangler.jsonc`'s `hyperdrive` binding.

### Deploy

```bash
pnpm run deploy
```

### Regenerate Worker types after config changes

```bash
pnpm run cf-typegen
```

### PostgreSQL integration tests

PostgreSQL integration tests are opt-in locally and do not run in CI. To run them,
set `RECIPE_TEST_POSTGRES_URL` to a disposable localhost PostgreSQL 17 server with a
role permitted to create databases, then run `pnpm test`. Do not use production
credentials.
The suite creates a uniquely named database, generates tables from the Drizzle
schema, recreates the old NOT NULL constraints, seeds a measured recipe, applies the
migration twice, and checks create/read, update/read, explicit clearing, omitted
PATCH ingredients, rollback after an invalid unit, and duplicate-ingredient
behavior. It drops only its own database when finished. Without this variable, the PostgreSQL integration suite is skipped;
the ordinary unit and route tests still run.
