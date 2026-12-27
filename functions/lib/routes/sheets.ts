import type { Hono } from 'hono'
import { SheetInputSchema, SheetSchema, type Sheet } from '../../../shared/schema'
import { roleAtLeast } from '../../../shared/roles'
import { authUser, optionalAuth, requireAuth } from '../auth'
import { queryAll, queryFirst } from '../db'
import type { AppEnv } from '../env'
import { readJson } from '../http'

interface SheetRow {
  data: string
}

export function registerSheetRoutes(app: Hono<AppEnv>): void {
  app.get('/api/sheets', optionalAuth, async (c) => {
    const rows = await queryAll<SheetRow>(
      c.env.DB,
      'SELECT data FROM sheets ORDER BY updatedAt DESC',
    )
    const sheets = rows.map((row) => SheetSchema.parse(JSON.parse(row.data)))
    const user = c.get('authUser')

    let visible: Sheet[]
    if (!user) {
      visible = sheets.filter((sheet) => sheet.isPublished)
    } else if (user.role === 'admin') {
      visible = sheets
    } else {
      visible = sheets.filter(
        (sheet) => sheet.isPublished || sheet.authorId === user.uid,
      )
    }

    return c.json(
      visible.map((sheet) =>
        user?.role === 'admin' || sheet.authorId === user?.uid
          ? sheet
          : { ...sheet, authorId: '' },
      ),
    )
  })

  app.get('/api/sheets/:id', optionalAuth, async (c) => {
    const id = c.req.param('id')
    const row = await queryFirst<SheetRow>(
      c.env.DB,
      'SELECT data FROM sheets WHERE id = ?',
      id,
    )
    if (!row) return c.json({ error: 'Scheda non trovata' }, 404)

    const sheet = SheetSchema.parse(JSON.parse(row.data))
    const user = c.get('authUser')
    if (!sheet.isPublished && user?.role !== 'admin' && sheet.authorId !== user?.uid) {
      return c.json({ error: 'Scheda non trovata' }, 404)
    }
    return c.json(
      user?.role === 'admin' || sheet.authorId === user?.uid
        ? sheet
        : { ...sheet, authorId: '' },
    )
  })

  app.post('/api/sheets', requireAuth, async (c) => {
    const parsed = SheetInputSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        { error: 'Dati scheda non validi', issues: parsed.error.issues },
        400,
      )
    }

    const user = authUser(c)
    if (parsed.data.isPublished && !roleAtLeast(user.role, 'premium')) {
      return c.json(
        {
          error: 'Solo gli utenti premium o gli amministratori possono pubblicare schede.',
        },
        403,
      )
    }

    const stamp = new Date().toISOString()
    const sheet: Sheet = {
      id: crypto.randomUUID(),
      authorId: user.uid,
      createdAt: stamp,
      updatedAt: stamp,
      ...parsed.data,
    }

    await c.env.DB.prepare(
      'INSERT INTO sheets (id, title, data, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(sheet.id, sheet.title, JSON.stringify(sheet), sheet.createdAt, sheet.updatedAt)
      .run()

    return c.json(sheet, 201)
  })

  app.put('/api/sheets/:id', requireAuth, async (c) => {
    const id = c.req.param('id')
    const existing = await queryFirst<SheetRow>(
      c.env.DB,
      'SELECT data FROM sheets WHERE id = ?',
      id,
    )
    if (!existing) return c.json({ error: 'Scheda non trovata' }, 404)

    const parsed = SheetInputSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        { error: 'Dati scheda non validi', issues: parsed.error.issues },
        400,
      )
    }

    const previous = SheetSchema.parse(JSON.parse(existing.data))
    const user = authUser(c)
    if (previous.authorId !== user.uid && user.role !== 'admin') {
      return c.json({ error: 'Puoi modificare solo le tue schede.' }, 403)
    }
    if (
      parsed.data.isPublished &&
      !previous.isPublished &&
      !roleAtLeast(user.role, 'premium')
    ) {
      return c.json(
        {
          error: 'Solo gli utenti premium o gli amministratori possono pubblicare schede.',
        },
        403,
      )
    }

    const sheet: Sheet = {
      ...previous,
      ...parsed.data,
      id,
      updatedAt: new Date().toISOString(),
    }

    await c.env.DB.prepare(
      'UPDATE sheets SET title = ?, data = ?, updatedAt = ? WHERE id = ?',
    )
      .bind(sheet.title, JSON.stringify(sheet), sheet.updatedAt, id)
      .run()

    return c.json(sheet)
  })

  app.delete('/api/sheets/:id', requireAuth, async (c) => {
    const id = c.req.param('id')
    const row = await queryFirst<SheetRow>(
      c.env.DB,
      'SELECT data FROM sheets WHERE id = ?',
      id,
    )
    if (!row) return c.json({ error: 'Scheda non trovata' }, 404)

    const sheet = SheetSchema.parse(JSON.parse(row.data))
    const user = authUser(c)
    if (sheet.authorId !== user.uid && user.role !== 'admin') {
      return c.json({ error: 'Puoi eliminare solo le tue schede.' }, 403)
    }

    await c.env.DB.prepare('DELETE FROM sheets WHERE id = ?').bind(id).run()
    return c.body(null, 204)
  })
}
