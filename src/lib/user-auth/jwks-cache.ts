import type { HonoJsonWebKey } from 'hono/utils/jwt/jws'
import { logError } from '../logger'

const MAX_AGE_MS = 10 * 60_000
// A token with an unknown key ID may follow a key rotation, so it triggers a refetch. The floor
// applies to every attempt, failed ones included, so forged key IDs or an upstream outage can't
// turn each request into a JWKS fetch.
const MIN_REFETCH_INTERVAL_MS = 60_000

export class JwksCache {
  private keys: HonoJsonWebKey[] = []
  private fetchedAt = Number.NEGATIVE_INFINITY
  private lastAttemptAt = Number.NEGATIVE_INFINITY
  private pending: Promise<void> | null = null

  constructor(
    private readonly jwksUri: string,
    private readonly fetchImpl: typeof fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async keysFor(kid: string): Promise<HonoJsonWebKey[]> {
    if (this.pending) {
      await this.pending
    } else if (this.needsRefresh(kid)) {
      await this.refresh()
    }
    if (this.keys.length === 0) {
      throw new Error(`No signing keys available from ${this.jwksUri}`)
    }
    return this.keys
  }

  private needsRefresh(kid: string): boolean {
    const now = this.now()
    if (now - this.lastAttemptAt < MIN_REFETCH_INTERVAL_MS) return false
    return now - this.fetchedAt >= MAX_AGE_MS || !this.keys.some((key) => key.kid === kid)
  }

  private refresh(): Promise<void> {
    this.lastAttemptAt = this.now()
    this.pending = this.load().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  private async load(): Promise<void> {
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
