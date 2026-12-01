import { Hono } from 'hono'
import { contextStorage } from 'hono/context-storage'
import { requestId } from 'hono/request-id'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logError, logInfo } from './logger'

describe('logger', () => {
  let logSpy: ReturnType<typeof vi.spyOn>
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    logSpy.mockRestore()
    errorSpy.mockRestore()
  })

  it('adds the current request ID to entries logged during a request', async () => {
    const app = new Hono()
    app.use(requestId(), contextStorage())
    app.get('/', async (c) => {
      await Promise.resolve()
      logInfo({ message: 'info entry' })
      logError({ message: 'error entry', detail: 1 })
      return c.text('ok')
    })

    await app.request('/', { headers: { 'X-Request-Id': 'trace-log' } })

    expect(JSON.parse(logSpy.mock.calls[0][0] as string)).toEqual({
      message: 'info entry',
      requestId: 'trace-log',
    })
    expect(JSON.parse(errorSpy.mock.calls[0][0] as string)).toEqual({
      message: 'error entry',
      detail: 1,
      requestId: 'trace-log',
    })
  })

  it('logs without a request ID outside a request', () => {
    logInfo({ message: 'startup' })

    expect(JSON.parse(logSpy.mock.calls[0][0] as string)).toEqual({ message: 'startup' })
  })
})
