import type { Context, MiddlewareHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import {
  isUserRole,
  roleAtLeast,
  type AccessRole,
  type UserRole,
} from '../../shared/roles'
import { execute, queryAll, queryFirst } from './db'
import type { AppEnv, AuthUser, Bindings } from './env'

export interface UserRecord extends AuthUser {
  createdAt: string
  updatedAt: string
}

interface UserRow {
  uid: string
  role: string
  createdAt: string
  updatedAt: string
}

class AuthError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    message: string,
  ) {
    super(message)
  }
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

function firebaseProjectId(env: Bindings): string | undefined {
  return env.FIREBASE_PROJECT_ID?.trim() || undefined
}

function jwksFor(projectId: string): ReturnType<typeof createRemoteJWKSet> {
  let jwks = jwksCache.get(projectId)
  if (!jwks) {
    jwks = createRemoteJWKSet(
      new URL(
        'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
      ),
    )
    jwksCache.set(projectId, jwks)
  }
  return jwks
}

export function firebaseAuthConfigured(env: Bindings): boolean {
  return Boolean(firebaseProjectId(env))
}

function adminUids(env: Bindings): Set<string> {
  return new Set(
    (env.ADMIN_UIDS ?? '')
      .split(',')
      .map((uid) => uid.trim())
      .filter(Boolean),
  )
}

function toUserRecord(row: UserRow): UserRecord {
  return {
    uid: row.uid,
    role: isUserRole(row.role) ? row.role : 'registered',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export async function getUser(db: D1Database, uid: string): Promise<UserRecord | null> {
  const row = await queryFirst<UserRow>(
    db,
    'SELECT uid, role, createdAt, updatedAt FROM users WHERE uid = ?',
    uid,
  )
  return row ? toUserRecord(row) : null
}

export async function listUsers(db: D1Database): Promise<UserRecord[]> {
  const rows = await queryAll<UserRow>(
    db,
    'SELECT uid, role, createdAt, updatedAt FROM users ORDER BY createdAt ASC',
  )
  return rows.map(toUserRecord)
}

export async function setUserRole(
  db: D1Database,
  uid: string,
  role: UserRole,
): Promise<UserRecord | null> {
  const existing = await getUser(db, uid)
  if (!existing) return null
  const updatedAt = new Date().toISOString()
  await execute(db, 'UPDATE users SET role = ?, updatedAt = ? WHERE uid = ?', role, updatedAt, uid)
  return { ...existing, role, updatedAt }
}

export async function getOrCreateUser(
  db: D1Database,
  env: Bindings,
  uid: string,
): Promise<UserRecord> {
  const existing = await getUser(db, uid)
  const now = new Date().toISOString()
  const isAdminUid = adminUids(env).has(uid)

  if (existing) {
    if (isAdminUid && existing.role !== 'admin') {
      await execute(
        db,
        'UPDATE users SET role = ?, updatedAt = ? WHERE uid = ?',
        'admin',
        now,
        uid,
      )
      return { ...existing, role: 'admin', updatedAt: now }
    }
    return existing
  }

  const role: UserRole = isAdminUid ? 'admin' : 'registered'
  await execute(
    db,
    'INSERT OR IGNORE INTO users (uid, role, createdAt, updatedAt) VALUES (?, ?, ?, ?)',
    uid,
    role,
    now,
    now,
  )
  return (await getUser(db, uid)) ?? { uid, role, createdAt: now, updatedAt: now }
}

function bearerToken(authorization: string | undefined): string | null {
  if (!authorization?.startsWith('Bearer ')) return null
  const token = authorization.slice('Bearer '.length).trim()
  return token || null
}

async function verifyIdToken(env: Bindings, token: string): Promise<string> {
  const projectId = firebaseProjectId(env)
  if (!projectId) {
    throw new AuthError(503, 'Autenticazione non configurata sul server.')
  }

  try {
    const { payload } = await jwtVerify(token, jwksFor(projectId), {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    })
    if (typeof payload.sub !== 'string' || !payload.sub) {
      throw new Error('UID mancante')
    }
    return payload.sub
  } catch {
    throw new AuthError(401, 'Sessione non valida o scaduta.')
  }
}

async function loadAuth(
  c: Context<AppEnv>,
  required: boolean,
): Promise<AuthUser | Response | undefined> {
  const token = bearerToken(c.req.header('Authorization'))
  if (!token) {
    if (required) return c.json({ error: 'Accedi per continuare.' }, 401)
    return undefined
  }

  try {
    const uid = await verifyIdToken(c.env, token)
    const user = await getOrCreateUser(c.env.DB, c.env, uid)
    c.set('authUser', user)
    return user
  } catch (error) {
    const authError =
      error instanceof AuthError
        ? error
        : new AuthError(401, 'Sessione non valida o scaduta.')
    return c.json({ error: authError.message }, authError.status)
  }
}

export const optionalAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const result = await loadAuth(c, false)
  if (result instanceof Response) return result
  await next()
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const result = await loadAuth(c, true)
  if (result instanceof Response) return result
  if (!result) return c.json({ error: 'Accedi per continuare.' }, 401)
  await next()
}

export function requireRole(minRole: AccessRole): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const result = await loadAuth(c, true)
    if (result instanceof Response) return result
    if (!result) return c.json({ error: 'Accedi per continuare.' }, 401)
    if (!roleAtLeast(result.role, minRole)) {
      return c.json({ error: 'Permessi insufficienti per questa operazione.' }, 403)
    }
    await next()
  }
}

export function authUser(c: Context<AppEnv>): AuthUser {
  const user = c.get('authUser')
  if (!user) throw new AuthError(401, 'Accedi per continuare.')
  return user
}
