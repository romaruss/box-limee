import type { Hono } from 'hono'
import { authUser, firebaseAuthConfigured, requireAuth } from '../auth'
import type { AppEnv } from '../env'

export function registerAuthRoutes(app: Hono<AppEnv>): void {
  app.get('/api/auth/status', (c) =>
    c.json({
      configured: firebaseAuthConfigured(c.env),
    }),
  )

  app.get('/api/auth/me', requireAuth, (c) => {
    const user = authUser(c)
    return c.json({
      uid: user.uid,
      role: user.role,
    })
  })
}
