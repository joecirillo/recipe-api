import type { HonoJsonWebKey } from 'hono/utils/jwt/jws'
import { logError } from '../logger'

const MAX_AGE_MS = 10 * 60_000
// A token with an unknown key ID may follow a key rotation, so it triggers a refetch.
// The floor stops forged key IDs from turning every request into a JWKS fetch.
const MIN_REFETCH_INTERVAL_MS = 60_000

export class JwksCache {
  private keys: HonoJsonWebKey[] = []
  private fetchedAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly jwksUri: string,
    private readonly fetchImpl: typeof fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async keysFor(kid: string): Promise<HonoJsonWebKey[]> {
    const age = this.now() - this.fetchedAt
    const hasKid = this.keys.some((key) => key.kid === kid)
    if (age >= MAX_AGE_MS || (!hasKid && age >= MIN_REFETCH_INTERVAL_MS)) {
      await this.refresh()
    }
    return this.keys
  }

  private async refresh(): Promise<void> {
    try {
      this.keys = await this.fetchKeys()
      this.fetchedAt = this.now()
    } catch (error) {
      if (this.keys.length === 0) throw error
      logError({
        message: 'JWKS refresh failed; using cached keys',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  private async fetchKeys(): Promise<HonoJsonWebKey[]> {
    const res = await this.fetchImpl(this.jwksUri)
    if (!res.ok) {
      throw new Error(`JWKS request to ${this.jwksUri} failed with status ${res.status}`)
    }
    const body: unknown = await res.json()
    if (!isJwks(body)) {
      throw new Error(`JWKS response from ${this.jwksUri} has no keys array`)
    }
    return body.keys
  }
}

function isJwks(body: unknown): body is { keys: HonoJsonWebKey[] } {
  return (
    typeof body === 'object' && body !== null && Array.isArray((body as { keys?: unknown }).keys)
  )
}
