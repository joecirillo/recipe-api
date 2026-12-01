import { Hono } from 'hono'
import { contextStorage } from 'hono/context-storage'
import { requestId } from 'hono/request-id'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BadRequestError, DuplicateError, NotFoundError } from '../errors'
import { errorHandler } from './error-handler'

function buildTestApp() {
  const app = new Hono()
  app.onError(errorHandler)
  app.use(requestId(), contextStorage())

  app.get('/throw/not-found', () => {
    throw new NotFoundError()
  })
  app.get('/throw/not-found-custom', () => {
    throw new NotFoundError('Tag not found')
  })
  app.get('/throw/bad-request', () => {
    throw new BadRequestError()
  })
  app.get('/throw/bad-request-custom', () => {
    throw new BadRequestError('Name is required')
  })
  app.get('/throw/duplicate', () => {
    throw new DuplicateError()
  })
  app.get('/throw/duplicate-custom', () => {
    throw new DuplicateError('Cuisine already exists')
  })
  app.get('/throw/zod', () => {
    z.object({ name: z.string() }).parse({ name: 42 })
    return new Response()
  })
  app.get('/throw/unhandled', () => {
    throw new Error('something broke')
  })
  app.post('/throw/malformed-json', async (c) => {
    await c.req.json()
    return new Response()
  })

  return app
}

const app = buildTestApp()

const ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

describe('errorHandler', () => {
  it('maps NotFoundError to 404 with default message', async () => {
    const res = await app.request('/throw/not-found')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(404)
    expect(body.message).toBe('Not found')
    expect(body.path).toBe('/throw/not-found')
  })

  it('maps NotFoundError to 404 with custom message', async () => {
    const res = await app.request('/throw/not-found-custom')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(404)
    expect(body.message).toBe('Tag not found')
  })

  it('maps BadRequestError to 400 with default message', async () => {
    const res = await app.request('/throw/bad-request')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(400)
    expect(body.message).toBe('Bad request')
  })

  it('maps BadRequestError to 400 with custom message', async () => {
    const res = await app.request('/throw/bad-request-custom')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(400)
    expect(body.message).toBe('Name is required')
  })

  it('maps DuplicateError to 409 with default message', async () => {
    const res = await app.request('/throw/duplicate')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(409)
    expect(body.message).toBe('Data integrity violation')
  })

  it('maps DuplicateError to 409 with custom message', async () => {
    const res = await app.request('/throw/duplicate-custom')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(409)
    expect(body.message).toBe('Cuisine already exists')
  })

  it('maps ZodError to 400 with first issue message only', async () => {
    const res = await app.request('/throw/zod')
    const body = (await res.json()) as Record<string, any>

    // z.object({ name: z.string() }).parse({ name: 42 }) produces a single issue
    // for the `name` field; only that first issue's message is surfaced
    expect(res.status).toBe(400)
    expect(body.message).toBe('Invalid input: expected string, received number')
  })

  it('maps malformed JSON body to 400', async () => {
    const res = await app.request('/throw/malformed-json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    })
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(400)
    expect(body.message).toBe('Malformed JSON in request body')
  })

  describe('unhandled errors', () => {
    let errorSpy: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    })

    afterEach(() => {
      errorSpy.mockRestore()
    })

    it('maps unhandled errors to 500 without leaking details', async () => {
      const res = await app.request('/throw/unhandled')
      const text = await res.text()

      expect(res.status).toBe(500)
      expect(text).not.toContain('something broke')
      expect(text).not.toContain('stack')
    })

    it('logs the error with the request ID the client receives', async () => {
      const res = await app.request('/throw/unhandled', {
        headers: { 'X-Request-Id': 'trace-500' },
      })
      const body = (await res.json()) as Record<string, any>

      const entry = JSON.parse(errorSpy.mock.calls[0][0] as string)
      expect(entry).toMatchObject({
        message: 'Unhandled error',
        error: 'something broke',
        requestId: 'trace-500',
      })
      expect(body.requestId).toBe('trace-500')
      expect(res.headers.get('X-Request-Id')).toBe('trace-500')
    })
  })

  it('includes correct envelope shape on error responses', async () => {
    const res = await app.request('/throw/not-found')
    const body = (await res.json()) as Record<string, any>

    expect(ISO_REGEX.test(body.timestamp)).toBe(true)
    expect(typeof body.status).toBe('number')
    expect(body.status).toBe(404)
    expect('data' in body).toBe(false)
    expect('path' in body).toBe(true)
    expect(typeof body.requestId).toBe('string')
  })
})
