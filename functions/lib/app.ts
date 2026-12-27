import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { CanvaError } from './canva'
import type { AppEnv } from './env'
import { registerActivityRoutes } from './routes/activities'
import { registerAdminRoutes } from './routes/admin'
import { registerAuthRoutes } from './routes/auth'
import { registerCanvaRoutes } from './routes/canva'
import { registerGameRoutes } from './routes/games'
import { registerSheetRoutes } from './routes/sheets'
import { registerTournamentRoutes } from './routes/tournaments'

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  app.get('/api/health', (c) => c.json({ ok: true }))
  registerAuthRoutes(app)
  registerAdminRoutes(app)
  registerActivityRoutes(app)
  registerSheetRoutes(app)
  registerGameRoutes(app)
  registerTournamentRoutes(app)
  registerCanvaRoutes(app)

  app.notFound((c) => c.json({ error: 'Endpoint non trovato' }, 404))
  app.onError((error, c) => {
    if (error instanceof CanvaError) {
      return c.json(
        { error: error.message, code: error.code },
        error.status as ContentfulStatusCode,
      )
    }
    console.error(error)
    return c.json({ error: 'Errore interno del server' }, 500)
  })

  return app
}
