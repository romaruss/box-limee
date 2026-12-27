import type { Context, Hono } from 'hono'
import {
  ClassroomInputSchema,
  MatchGameSchema,
  MatchResultSchema,
  TournamentCreateSchema,
  TournamentRenameSchema,
  type Classroom,
  type Tournament,
} from '../../../shared/tournament'
import { roleAtLeast } from '../../../shared/roles'
import { authUser, requireAuth } from '../auth'
import { queryAll, queryFirst } from '../db'
import type { AppEnv } from '../env'
import { getGameAccess } from '../gameAccess'
import { readJson } from '../http'
import {
  applyMatchGame,
  applyMatchResult,
  createTournament,
  startMatch,
  toTournamentSummary,
} from '../tournamentEngine'

interface DataRow {
  data: string
}

async function getClassroom(db: D1Database, id: string): Promise<Classroom | null> {
  const row = await queryFirst<DataRow>(
    db,
    'SELECT data FROM classrooms WHERE id = ?',
    id,
  )
  return row ? (JSON.parse(row.data) as Classroom) : null
}

async function getTournament(db: D1Database, id: string): Promise<Tournament | null> {
  const row = await queryFirst<DataRow>(
    db,
    'SELECT data FROM tournaments WHERE id = ?',
    id,
  )
  return row ? (JSON.parse(row.data) as Tournament) : null
}

async function saveTournament(db: D1Database, tournament: Tournament): Promise<void> {
  await db
    .prepare('UPDATE tournaments SET name = ?, status = ?, data = ?, updatedAt = ? WHERE id = ?')
    .bind(
      tournament.name,
      tournament.status,
      JSON.stringify(tournament),
      tournament.updatedAt,
      tournament.id,
    )
    .run()
}

async function ownClassroom(
  c: Context<AppEnv>,
): Promise<Classroom | Response> {
  const id = c.req.param('id') ?? ''
  const classroom = await getClassroom(c.env.DB, id)
  if (!classroom) return c.json({ error: 'Classe non trovata.' }, 404)
  if (classroom.ownerId !== authUser(c).uid) {
    return c.json({ error: 'Puoi gestire solo le tue classi.' }, 403)
  }
  return classroom
}

async function ownTournament(
  c: Context<AppEnv>,
): Promise<Tournament | Response> {
  const id = c.req.param('id') ?? ''
  const tournament = await getTournament(c.env.DB, id)
  if (!tournament) return c.json({ error: 'Campionato non trovato.' }, 404)
  if (tournament.ownerId !== authUser(c).uid) {
    return c.json({ error: 'Puoi gestire solo i tuoi campionati.' }, 403)
  }
  return tournament
}

function normalizedStudents(students: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const name of students.map((item) => item.trim()).filter(Boolean)) {
    const key = name.toLocaleLowerCase('it')
    if (seen.has(key)) continue
    seen.add(key)
    result.push(name)
  }
  return result
}

export function registerTournamentRoutes(app: Hono<AppEnv>): void {
  app.get('/api/classrooms', requireAuth, async (c) => {
    const rows = await queryAll<DataRow>(
      c.env.DB,
      'SELECT data FROM classrooms WHERE ownerId = ? ORDER BY updatedAt DESC',
      authUser(c).uid,
    )
    return c.json(rows.map((row) => JSON.parse(row.data) as Classroom))
  })

  app.post('/api/classrooms', requireAuth, async (c) => {
    const parsed = ClassroomInputSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        { error: 'Dati classe non validi', issues: parsed.error.issues },
        400,
      )
    }

    const students = normalizedStudents(parsed.data.students)
    if (!students.length) {
      return c.json({ error: 'Inserisci almeno un alunno.' }, 400)
    }

    const now = new Date().toISOString()
    const classroom: Classroom = {
      id: crypto.randomUUID(),
      ownerId: authUser(c).uid,
      name: parsed.data.name.trim(),
      students,
      createdAt: now,
      updatedAt: now,
    }

    await c.env.DB.prepare(
      'INSERT INTO classrooms (id, ownerId, name, data, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(
        classroom.id,
        classroom.ownerId,
        classroom.name,
        JSON.stringify(classroom),
        classroom.createdAt,
        classroom.updatedAt,
      )
      .run()

    return c.json(classroom, 201)
  })

  app.put('/api/classrooms/:id', requireAuth, async (c) => {
    const classroom = await ownClassroom(c)
    if (classroom instanceof Response) return classroom

    const parsed = ClassroomInputSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        { error: 'Dati classe non validi', issues: parsed.error.issues },
        400,
      )
    }

    const students = normalizedStudents(parsed.data.students)
    if (!students.length) {
      return c.json({ error: 'Inserisci almeno un alunno.' }, 400)
    }

    const updated: Classroom = {
      ...classroom,
      name: parsed.data.name.trim(),
      students,
      updatedAt: new Date().toISOString(),
    }

    await c.env.DB.prepare(
      'UPDATE classrooms SET name = ?, data = ?, updatedAt = ? WHERE id = ?',
    )
      .bind(updated.name, JSON.stringify(updated), updated.updatedAt, updated.id)
      .run()
    return c.json(updated)
  })

  app.delete('/api/classrooms/:id', requireAuth, async (c) => {
    const classroom = await ownClassroom(c)
    if (classroom instanceof Response) return classroom

    await c.env.DB.prepare('DELETE FROM classrooms WHERE id = ?')
      .bind(classroom.id)
      .run()
    return c.body(null, 204)
  })

  app.get('/api/tournaments', requireAuth, async (c) => {
    const rows = await queryAll<DataRow>(
      c.env.DB,
      'SELECT data FROM tournaments WHERE ownerId = ? ORDER BY updatedAt DESC',
      authUser(c).uid,
    )
    return c.json(
      rows.map((row) => toTournamentSummary(JSON.parse(row.data) as Tournament)),
    )
  })

  app.post('/api/tournaments', requireAuth, async (c) => {
    const parsed = TournamentCreateSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        {
          error: 'Dati campionato non validi',
          issues: parsed.error.issues,
        },
        400,
      )
    }
    if (!parsed.data.gameKeys.every((key) => key.startsWith('/'))) {
      return c.json({ error: 'Gioco del campionato non valido.' }, 400)
    }
    const user = authUser(c)
    const access = await getGameAccess(c.env.DB)
    if (
      !parsed.data.gameKeys.every((key) =>
        roleAtLeast(user.role, access[key] ?? 'public'),
      )
    ) {
      return c.json(
        { error: 'Uno dei giochi scelti non è disponibile per il tuo livello.' },
        403,
      )
    }

    const classroom = await getClassroom(c.env.DB, parsed.data.classId)
    if (!classroom) return c.json({ error: 'Classe non trovata.' }, 404)
    if (classroom.ownerId !== user.uid) {
      return c.json({ error: 'Puoi usare solo le tue classi.' }, 403)
    }

    try {
      const tournament = createTournament(user.uid, classroom, parsed.data)
      await c.env.DB.prepare(
        'INSERT INTO tournaments (id, ownerId, classId, name, status, data, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
        .bind(
          tournament.id,
          tournament.ownerId,
          tournament.classId,
          tournament.name,
          tournament.status,
          JSON.stringify(tournament),
          tournament.createdAt,
          tournament.updatedAt,
        )
        .run()
      return c.json(tournament, 201)
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error ? error.message : 'Impossibile creare il campionato.',
        },
        400,
      )
    }
  })

  app.get('/api/tournaments/:id', requireAuth, async (c) => {
    const tournament = await ownTournament(c)
    if (tournament instanceof Response) return tournament
    return c.json(tournament)
  })

  app.patch('/api/tournaments/:id', requireAuth, async (c) => {
    const tournament = await ownTournament(c)
    if (tournament instanceof Response) return tournament

    const parsed = TournamentRenameSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json({ error: 'Nome campionato non valido.' }, 400)
    }
    tournament.name = parsed.data.name.trim()
    tournament.updatedAt = new Date().toISOString()
    await saveTournament(c.env.DB, tournament)
    return c.json(tournament)
  })

  app.delete('/api/tournaments/:id', requireAuth, async (c) => {
    const tournament = await ownTournament(c)
    if (tournament instanceof Response) return tournament

    await c.env.DB.prepare('DELETE FROM tournaments WHERE id = ?')
      .bind(tournament.id)
      .run()
    return c.body(null, 204)
  })

  app.post('/api/tournaments/:id/matches/:matchId/start', requireAuth, async (c) => {
    const tournament = await ownTournament(c)
    if (tournament instanceof Response) return tournament

    const matchId = c.req.param('matchId') ?? ''
    try {
      const updated = startMatch(tournament, matchId)
      await saveTournament(c.env.DB, updated)
      return c.json(updated)
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error ? error.message : 'Impossibile avviare la partita.',
        },
        400,
      )
    }
  })

  app.post(
    '/api/tournaments/:id/matches/:matchId/game',
    requireAuth,
    async (c) => {
      const tournament = await ownTournament(c)
      if (tournament instanceof Response) return tournament

      const matchId = c.req.param('matchId') ?? ''
      const parsed = MatchGameSchema.safeParse(await readJson(c))
      if (!parsed.success) {
        return c.json({ error: 'Gioco della partita non valido.' }, 400)
      }
      const access = await getGameAccess(c.env.DB)
      if (
        !roleAtLeast(
          authUser(c).role,
          access[parsed.data.gameKey] ?? 'public',
        )
      ) {
        return c.json(
          { error: 'Il gioco scelto non è disponibile per il tuo livello.' },
          403,
        )
      }
      try {
        const updated = applyMatchGame(tournament, matchId, parsed.data)
        await saveTournament(c.env.DB, updated)
        return c.json(updated)
      } catch (error) {
        return c.json(
          {
            error:
              error instanceof Error ? error.message : 'Impossibile scegliere il gioco.',
          },
          400,
        )
      }
    },
  )

  app.post(
    '/api/tournaments/:id/matches/:matchId/result',
    requireAuth,
    async (c) => {
      const tournament = await ownTournament(c)
      if (tournament instanceof Response) return tournament

      const matchId = c.req.param('matchId') ?? ''
      const parsed = MatchResultSchema.safeParse(await readJson(c))
      if (!parsed.success) {
        return c.json({ error: 'Risultato partita non valido.' }, 400)
      }
      try {
        const updated = applyMatchResult(tournament, matchId, parsed.data)
        await saveTournament(c.env.DB, updated)
        return c.json(updated)
      } catch (error) {
        return c.json(
          {
            error:
              error instanceof Error ? error.message : 'Impossibile salvare il risultato.',
          },
          400,
        )
      }
    },
  )
}
