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
    throw new NotFoundError('RECIPE_NOT_FOUND')
  })
  app.get('/throw/not-found-custom', () => {
    throw new NotFoundError('TAG_NOT_FOUND', 'Tag not found')
  })
  app.get('/throw/bad-request', () => {
    throw new BadRequestError('INVALID_ID')
  })
  app.get('/throw/bad-request-custom', () => {
    throw new BadRequestError('ID_OR_NAME_REQUIRED', 'Name is required')
  })
  app.get('/throw/duplicate', () => {
    throw new DuplicateError('DUPLICATE_RESOURCE')
  })
  app.get('/throw/duplicate-custom', () => {
    throw new DuplicateError('DUPLICATE_RESOURCE', 'Cuisine already exists')
  })
  app.get('/throw/zod', () => {
    z.object({ name: z.string() }).parse({ name: 42 })
    return new Response()
  })
  app.get('/throw/zod-many', () => {
    z.object({
      name: z.string().min(2, 'Name too short'),
      ingredients: z.array(
        z.object({ quantity: z.number().positive('Quantity must be positive') }),
      ),
    }).parse({ name: 'a', ingredients: [{ quantity: 1 }, { quantity: -1 }] })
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

describe('errorHandler', () => {
  it('maps NotFoundError to 404 with default message', async () => {
    const res = await app.request('/throw/not-found')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(404)
    expect(body.detail).toBe('Not found')
    expect(body.code).toBe('RECIPE_NOT_FOUND')
    expect(body.instance).toBe('/throw/not-found')
  })

  it('maps NotFoundError to 404 with custom message', async () => {
    const res = await app.request('/throw/not-found-custom')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(404)
    expect(body.detail).toBe('Tag not found')
    expect(body.code).toBe('TAG_NOT_FOUND')
  })

  it('maps BadRequestError to 400 with default message', async () => {
    const res = await app.request('/throw/bad-request')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(400)
    expect(body.detail).toBe('Bad request')
    expect(body.code).toBe('INVALID_ID')
  })

  it('maps BadRequestError to 400 with custom message', async () => {
    const res = await app.request('/throw/bad-request-custom')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(400)
    expect(body.detail).toBe('Name is required')
  })

  it('maps DuplicateError to 409 with default message', async () => {
    const res = await app.request('/throw/duplicate')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(409)
    expect(body.detail).toBe('Data integrity violation')
    expect(body.code).toBe('DUPLICATE_RESOURCE')
  })

  it('maps DuplicateError to 409 with custom message', async () => {
    const res = await app.request('/throw/duplicate-custom')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(409)
    expect(body.detail).toBe('Cuisine already exists')
  })

  it('maps ZodError to 400 with first issue message only', async () => {
    const res = await app.request('/throw/zod')
    const body = (await res.json()) as Record<string, any>

    // z.object({ name: z.string() }).parse({ name: 42 }) produces a single issue
    // for the `name` field; only that first issue's message is surfaced
    expect(res.status).toBe(400)
    expect(body.detail).toBe('Invalid input: expected string, received number')
    expect(body.code).toBe('VALIDATION_FAILED')
    expect(body.errors).toEqual([
      {
        field: 'name',
        code: 'INVALID_TYPE',
        message: 'Invalid input: expected string, received number',
      },
    ])
  })

  it('returns one field error per invalid field with nested paths', async () => {
    const res = await app.request('/throw/zod-many')
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(400)
    expect(body.detail).toBe('Name too short')
    expect(body.errors).toEqual([
      { field: 'name', code: 'TOO_SMALL', message: 'Name too short' },
      { field: 'ingredients[1].quantity', code: 'TOO_SMALL', message: 'Quantity must be positive' },
    ])
  })

  it('omits errors for non-validation failures', async () => {
    const res = await app.request('/throw/bad-request')
    const body = (await res.json()) as Record<string, any>

    expect('errors' in body).toBe(false)
  })

  it('maps malformed JSON body to 400', async () => {
    const res = await app.request('/throw/malformed-json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    })
    const body = (await res.json()) as Record<string, any>

    expect(res.status).toBe(400)
    expect(body.detail).toBe('Malformed JSON in request body')
    expect(body.code).toBe('MALFORMED_JSON')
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
      expect(JSON.parse(text).code).toBe('INTERNAL_ERROR')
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

  it('returns RFC 9457 problem details', async () => {
    const res = await app.request('/throw/not-found-custom', {
      headers: { 'X-Request-Id': 'trace-problem' },
    })

    expect(res.headers.get('Content-Type')).toBe('application/problem+json')
    expect(await res.json()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'Tag not found',
      instance: '/throw/not-found-custom',
      code: 'TAG_NOT_FOUND',
      requestId: 'trace-problem',
    })
  })

  it('uses the status reason phrase as the title', async () => {
    const cases = [
      ['/throw/bad-request', 'Bad Request'],
      ['/throw/duplicate', 'Conflict'],
      ['/throw/unhandled', 'Internal Server Error'],
    ] as const
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    for (const [path, title] of cases) {
      const body = (await (await app.request(path)).json()) as Record<string, any>
      expect(body.title).toBe(title)
    }
    vi.mocked(console.error).mockRestore()
  })
})
