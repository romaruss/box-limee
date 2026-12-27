import type { Hono } from 'hono'
import { z } from 'zod'
import { USER_ROLES } from '../../../shared/roles'
import { authUser, listUsers, requireRole, setUserRole } from '../auth'
import type { AppEnv } from '../env'
import { readJson } from '../http'

const RoleUpdateSchema = z.object({
  role: z.enum(USER_ROLES),
})

export function registerAdminRoutes(app: Hono<AppEnv>): void {
  app.get('/api/admin/users', requireRole('admin'), async (c) => {
    return c.json(await listUsers(c.env.DB))
  })

  app.patch('/api/admin/users/:uid', requireRole('admin'), async (c) => {
    const uid = c.req.param('uid')
    const parsed = RoleUpdateSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        {
          error: 'Ruolo non valido',
          issues: parsed.error.issues,
        },
        400,
      )
    }

    if (authUser(c).uid === uid && parsed.data.role !== 'admin') {
      return c.json(
        {
          error: 'Non puoi rimuovere il ruolo amministratore da te stesso.',
        },
        400,
      )
    }

    const updated = await setUserRole(c.env.DB, uid, parsed.data.role)
    if (!updated) return c.json({ error: 'Utente non trovato' }, 404)
    return c.json(updated)
  })
}
