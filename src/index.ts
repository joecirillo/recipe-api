import { Hono } from 'hono'
import { contextStorage } from 'hono/context-storage'
import { requestId } from 'hono/request-id'
import { authMiddleware } from './middleware/auth'
import { errorHandler } from './middleware/error-handler'
import { rateLimiterMiddleware } from './middleware/rate-limiter'
import { userAuthMiddleware } from './middleware/user-auth'
import { errorResponse } from './lib/response'
import { cuisineRouter } from './routes/cuisines'
import { ingredientRouter } from './routes/ingredients'
import { tagRouter } from './routes/tags'
import { unitRouter } from './routes/units'
import { imageRouter } from './routes/images'
import { recipeRouter } from './routes/recipes'
import { userRouter } from './routes/users'

const app = new Hono<{ Bindings: CloudflareBindings }>()

app.onError(errorHandler)
app.notFound((c) => errorResponse(c, 404, 'Route not found', 'ROUTE_NOT_FOUND'))

app.use('*', requestId())
app.use('*', contextStorage())

app.get('/health', (c) => c.json({ status: 'ok' }))

app.use('*', authMiddleware)
app.use('*', rateLimiterMiddleware)
app.use('*', userAuthMiddleware)

app.route('/cuisines', cuisineRouter)
app.route('/ingredients', ingredientRouter)
app.route('/tags', tagRouter)
app.route('/units', unitRouter)
app.route('/recipes/images', imageRouter)
app.route('/recipes', recipeRouter)
app.route('/users', userRouter)

export default app
