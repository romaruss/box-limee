import type { Hono } from 'hono'
import { ActivityInputSchema, type ActivityDefinition } from '../../../shared/schema'
import { roleAtLeast } from '../../../shared/roles'
import { authUser, optionalAuth, requireAuth } from '../auth'
import { queryAll, queryFirst } from '../db'
import type { AppEnv } from '../env'
import { readJson } from '../http'

interface ActivityRow {
  data: string
}

export function registerActivityRoutes(app: Hono<AppEnv>): void {
  app.get('/api/activities', optionalAuth, async (c) => {
    const rows = await queryAll<ActivityRow>(
      c.env.DB,
      'SELECT data FROM activities ORDER BY updatedAt DESC',
    )
    const activities = rows.map((row) => JSON.parse(row.data) as ActivityDefinition)
    const user = c.get('authUser')

    let visible: ActivityDefinition[]
    if (c.req.query('published') === 'true' || !user) {
      visible = activities.filter((activity) => activity.metadata.isPublished)
    } else if (user.role === 'admin') {
      visible = activities
    } else {
      visible = activities.filter(
        (activity) =>
          activity.metadata.isPublished || activity.authorId === user.uid,
      )
    }

    return c.json(
      visible.map((activity) =>
        user?.role === 'admin' || activity.authorId === user?.uid
          ? activity
          : { ...activity, authorId: '' },
      ),
    )
  })

  app.get('/api/activities/:id', optionalAuth, async (c) => {
    const id = c.req.param('id')
    const row = await queryFirst<ActivityRow>(
      c.env.DB,
      'SELECT data FROM activities WHERE id = ?',
      id,
    )
    if (!row) return c.json({ error: 'Attività non trovata' }, 404)

    const activity = JSON.parse(row.data) as ActivityDefinition
    const user = c.get('authUser')
    if (
      !activity.metadata.isPublished &&
      user?.role !== 'admin' &&
      activity.authorId !== user?.uid
    ) {
      return c.json({ error: 'Attività non trovata' }, 404)
    }
    return c.json(
      user?.role === 'admin' || activity.authorId === user?.uid
        ? activity
        : { ...activity, authorId: '' },
    )
  })

  app.post('/api/activities', requireAuth, async (c) => {
    const parsed = ActivityInputSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        { error: 'Dati attività non validi', issues: parsed.error.issues },
        400,
      )
    }

    const user = authUser(c)
    if (
      parsed.data.metadata.isPublished &&
      !roleAtLeast(user.role, 'premium')
    ) {
      return c.json(
        {
          error: 'Solo gli utenti premium o gli amministratori possono pubblicare attività.',
        },
        403,
      )
    }

    const stamp = new Date().toISOString()
    const activity: ActivityDefinition = {
      id: crypto.randomUUID(),
      authorId: user.uid,
      createdAt: stamp,
      updatedAt: stamp,
      ...parsed.data,
    }

    await c.env.DB.prepare(
      'INSERT INTO activities (id, title, subject, isPublished, data, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        activity.id,
        activity.metadata.title,
        activity.metadata.subject,
        activity.metadata.isPublished ? 1 : 0,
        JSON.stringify(activity),
        activity.createdAt,
        activity.updatedAt,
      )
      .run()

    return c.json(activity, 201)
  })

  app.put('/api/activities/:id', requireAuth, async (c) => {
    const id = c.req.param('id')
    const existing = await queryFirst<ActivityRow>(
      c.env.DB,
      'SELECT data FROM activities WHERE id = ?',
      id,
    )
    if (!existing) return c.json({ error: 'Attività non trovata' }, 404)

    const parsed = ActivityInputSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        { error: 'Dati attività non validi', issues: parsed.error.issues },
        400,
      )
    }

    const previous = JSON.parse(existing.data) as ActivityDefinition
    const user = authUser(c)
    if (previous.authorId !== user.uid && user.role !== 'admin') {
      return c.json({ error: 'Puoi modificare solo le tue attività.' }, 403)
    }
    if (
      parsed.data.metadata.isPublished &&
      !previous.metadata.isPublished &&
      !roleAtLeast(user.role, 'premium')
    ) {
      return c.json(
        {
          error: 'Solo gli utenti premium o gli amministratori possono pubblicare attività.',
        },
        403,
      )
    }

    const activity: ActivityDefinition = {
      ...previous,
      ...parsed.data,
      id,
      updatedAt: new Date().toISOString(),
    }

    await c.env.DB.prepare(
      'UPDATE activities SET title = ?, subject = ?, isPublished = ?, data = ?, updatedAt = ? WHERE id = ?',
    )
      .bind(
        activity.metadata.title,
        activity.metadata.subject,
        activity.metadata.isPublished ? 1 : 0,
        JSON.stringify(activity),
        activity.updatedAt,
        id,
      )
      .run()

    return c.json(activity)
  })

  app.delete('/api/activities/:id', requireAuth, async (c) => {
    const id = c.req.param('id')
    const row = await queryFirst<ActivityRow>(
      c.env.DB,
      'SELECT data FROM activities WHERE id = ?',
      id,
    )
    if (!row) return c.json({ error: 'Attività non trovata' }, 404)

    const activity = JSON.parse(row.data) as ActivityDefinition
    const user = authUser(c)
    if (activity.authorId !== user.uid && user.role !== 'admin') {
      return c.json({ error: 'Puoi eliminare solo le tue attività.' }, 403)
    }

    await c.env.DB.prepare('DELETE FROM activities WHERE id = ?').bind(id).run()
    return c.body(null, 204)
  })
}
