import type { Hono } from 'hono'
import { z } from 'zod'
import { ACCESS_ROLES } from '../../../shared/roles'
import { requireRole } from '../auth'
import type { AppEnv } from '../env'
import { getGameAccess, setGameAccess } from '../gameAccess'
import { readJson } from '../http'

const GameAccessUpdateSchema = z.object({
  access: z.record(
    z.string().min(1).max(200),
    z.enum(ACCESS_ROLES),
  ),
})

export function registerGameRoutes(app: Hono<AppEnv>): void {
  app.get('/api/games/access', async (c) => {
    return c.json(await getGameAccess(c.env.DB))
  })

  app.put('/api/admin/games/access', requireRole('admin'), async (c) => {
    const parsed = GameAccessUpdateSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        {
          error: 'Visibilità dei giochi non valida',
          issues: parsed.error.issues,
        },
        400,
      )
    }

    return c.json(await setGameAccess(c.env.DB, parsed.data.access))
  })
}
