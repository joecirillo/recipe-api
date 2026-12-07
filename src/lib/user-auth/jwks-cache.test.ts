import { describe, expect, it, vi } from 'vitest'
import * as logger from '../logger'
import { JwksCache } from './jwks-cache'

const URI = 'https://test-project.supabase.co/auth/v1/.well-known/jwks.json'

function jwksResponse(...kids: string[]): Response {
  return Response.json({ keys: kids.map((kid) => ({ kty: 'EC', kid })) })
}

function setup(...responses: (() => Response | Promise<Response>)[]) {
  let now = 1_000_000
  const fetchImpl = vi.fn<typeof fetch>()
  for (const respond of responses) fetchImpl.mockImplementationOnce(async () => respond())
  const cache = new JwksCache(URI, fetchImpl, () => now)
  return { cache, fetchImpl, advance: (ms: number) => (now += ms) }
}

const kids = (keys: { kid?: string }[]) => keys.map((key) => key.kid)

describe('JwksCache', () => {
  it('fetches the keys on first use', async () => {
    const { cache, fetchImpl } = setup(() => jwksResponse('a'))

    expect(kids(await cache.keysFor('a'))).toEqual(['a'])
    expect(fetchImpl).toHaveBeenCalledWith(URI)
  })

  it('reuses cached keys for a known key ID', async () => {
    const { cache, fetchImpl, advance } = setup(() => jwksResponse('a'))
    await cache.keysFor('a')
    advance(5 * 60_000)

    await cache.keysFor('a')

    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('refetches after ten minutes', async () => {
    const { cache, fetchImpl, advance } = setup(
      () => jwksResponse('a'),
      () => jwksResponse('a'),
    )
    await cache.keysFor('a')
    advance(10 * 60_000)

    await cache.keysFor('a')

    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('refetches for an unknown key ID, to pick up a rotated key', async () => {
    const { cache, advance } = setup(
      () => jwksResponse('a'),
      () => jwksResponse('a', 'b'),
    )
    await cache.keysFor('a')
    advance(60_000)

    expect(kids(await cache.keysFor('b'))).toEqual(['a', 'b'])
  })

  it('refetches for unknown key IDs at most once a minute', async () => {
    const { cache, fetchImpl, advance } = setup(() => jwksResponse('a'))
    await cache.keysFor('a')
    advance(59_000)

    await cache.keysFor('forged-1')
    await cache.keysFor('forged-2')

    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('throws when the first fetch fails', async () => {
    const { cache } = setup(() => new Response('down', { status: 503 }))

    await expect(cache.keysFor('a')).rejects.toThrow('failed with status 503')
  })

  it('throws when the response has no keys array', async () => {
    const { cache } = setup(() => Response.json({ nope: true }))

    await expect(cache.keysFor('a')).rejects.toThrow('has no keys array')
  })

  it('keeps serving cached keys when a refresh fails', async () => {
    const { cache, advance } = setup(
      () => jwksResponse('a'),
      () => new Response('down', { status: 503 }),
    )
    await cache.keysFor('a')
    advance(10 * 60_000)
    const logError = vi.spyOn(logger, 'logError').mockImplementation(() => {})

    expect(kids(await cache.keysFor('a'))).toEqual(['a'])
    expect(logError).toHaveBeenCalledOnce()
    logError.mockRestore()
  })

  it('retries a failed refresh at most once a minute', async () => {
    const down = () => new Response('down', { status: 503 })
    const { cache, fetchImpl, advance } = setup(() => jwksResponse('a'), down, down, down)
    await cache.keysFor('a')
    advance(10 * 60_000)
    const logError = vi.spyOn(logger, 'logError').mockImplementation(() => {})

    await cache.keysFor('a')
    await cache.keysFor('a')
    advance(59_000)
    await cache.keysFor('forged')
    advance(1_000)
    await cache.keysFor('a')

    expect(fetchImpl).toHaveBeenCalledTimes(3)
    logError.mockRestore()
  })

  it('does not refetch within a minute after a failed first fetch', async () => {
    const { cache, fetchImpl } = setup(() => new Response('down', { status: 503 }))
    await cache.keysFor('a').catch(() => {})

    await expect(cache.keysFor('a')).rejects.toThrow('No signing keys available')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('shares one fetch between concurrent first requests', async () => {
    let release: (res: Response) => void = () => {}
    const { cache, fetchImpl } = setup(() => new Promise<Response>((r) => (release = r)))

    const all = Promise.all([cache.keysFor('a'), cache.keysFor('a'), cache.keysFor('a')])
    release(jwksResponse('a'))

    expect((await all).map(kids)).toEqual([['a'], ['a'], ['a']])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('throws when the key set is empty', async () => {
    const { cache } = setup(() => jwksResponse())

    await expect(cache.keysFor('a')).rejects.toThrow('No signing keys available')
  })
})
