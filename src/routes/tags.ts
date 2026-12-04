import { Hono } from 'hono'
import { createDb } from '../db/client'
import { buildSuccess } from '../lib/response'
import { listTags, searchTags } from '../services/tag-service'

export const tagRouter = new Hono<{ Bindings: CloudflareBindings }>()

tagRouter.get('/', async (c) => {
  const db = createDb(c.env.HYPERDRIVE.connectionString)
  const query = c.req.query('query')

  if (!query || !query.trim()) {
    const data = await listTags(db)
    return c.json(buildSuccess(data), 200)
  }

  const data = await searchTags(db, query)
  return c.json(buildSuccess(data), 200)
})
