import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { GradeSchema, SubjectSchema } from '../../../shared/schema'
import { roleAtLeast } from '../../../shared/roles'
import { optionalAuth } from '../auth'
import {
  canvaAppBaseUrl,
  canvaConfigured,
  canvaRedirectUri,
  clearCanvaTokens,
  consumeCanvaOAuthState,
  createCanvaAuthorizationUrl,
  exchangeCanvaAuthorizationCode,
  getCanvaAsset,
  importCanvaDesign,
  isCanvaConnected,
  listCanvaDesigns,
} from '../canva'
import type { AppEnv, Bindings } from '../env'
import { readJson } from '../http'

const ImportSchema = z.object({
  designId: z.string().min(1).max(200),
  title: z.string().trim().max(120).optional(),
  format: z.literal('png').default('png'),
  pages: z.array(z.number().int().min(1)).min(1).max(100).optional(),
  subject: SubjectSchema.default('altro'),
  grade: z.array(GradeSchema).min(1).default([1]),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
})

function canvaAuthRequired(env: Bindings): boolean {
  return Boolean(env.CANVA_ADMIN_TOKEN?.trim())
}

function canvaAuthorized(c: Context<AppEnv>): boolean {
  if (roleAtLeast(c.get('authUser')?.role ?? 'public', 'premium')) return true
  const adminToken = c.env.CANVA_ADMIN_TOKEN?.trim()
  if (!adminToken) return false
  return c.req.header('x-canva-admin-token') === adminToken
}

function requireCanvaAuth(c: Context<AppEnv>): Response | null {
  if (canvaAuthorized(c)) return null
  return c.json(
    {
      error: 'Token amministratore Canva richiesto.',
      authRequired: true,
    },
    401,
  )
}

function redirectToApp(
  c: Context<AppEnv>,
  params: Record<string, string>,
): Response {
  const url = new URL('/schede/canva', canvaAppBaseUrl(c.env))
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return c.redirect(url.toString())
}

export function registerCanvaRoutes(app: Hono<AppEnv>): void {
  app.get('/api/canva/status', optionalAuth, async (c) => {
    return c.json({
      configured: canvaConfigured(c.env),
      connected: await isCanvaConnected(c.env),
      authRequired: canvaAuthRequired(c.env),
      authorized: canvaAuthorized(c),
      redirectUri: canvaRedirectUri(c.env),
      appBaseUrl: canvaAppBaseUrl(c.env),
    })
  })

  app.get('/api/canva/connect', optionalAuth, async (c) => {
    const denied = requireCanvaAuth(c)
    if (denied) return denied
    return c.json({
      authorizationUrl: await createCanvaAuthorizationUrl(c.env),
    })
  })

  app.get('/api/canva/callback', async (c) => {
    const code = c.req.query('code') || undefined
    const state = c.req.query('state') || undefined
    const oauthError = c.req.query('error') || undefined
    const oauthErrorDescription = c.req.query('error_description') || undefined

    if (oauthError) {
      return redirectToApp(c, {
        canva: 'error',
        message: oauthErrorDescription ?? oauthError,
      })
    }

    if (!code || !state) {
      return redirectToApp(c, {
        canva: 'error',
        message: 'Risposta Canva incompleta.',
      })
    }

    const verifier = await consumeCanvaOAuthState(c.env, state)
    if (!verifier) {
      return redirectToApp(c, {
        canva: 'error',
        message: 'Sessione OAuth scaduta o non valida. Riprova il collegamento.',
      })
    }

    try {
      await exchangeCanvaAuthorizationCode(c.env, code, verifier)
      return redirectToApp(c, { canva: 'connected' })
    } catch (error) {
      return redirectToApp(c, {
        canva: 'error',
        message:
          error instanceof Error ? error.message : 'Collegamento Canva fallito.',
      })
    }
  })

  app.post('/api/canva/disconnect', optionalAuth, async (c) => {
    const denied = requireCanvaAuth(c)
    if (denied) return denied
    await clearCanvaTokens(c.env)
    return c.json({ ok: true })
  })

  app.get('/api/canva/designs', optionalAuth, async (c) => {
    const denied = requireCanvaAuth(c)
    if (denied) return denied
    if (!(await isCanvaConnected(c.env))) {
      return c.json({ error: 'Account Canva non collegato.' }, 401)
    }

    const search = c.req.query('query') || undefined
    const continuation = c.req.query('continuation') || undefined
    return c.json(await listCanvaDesigns(c.env, search, continuation))
  })

  app.post('/api/canva/import', optionalAuth, async (c) => {
    const denied = requireCanvaAuth(c)
    if (denied) return denied
    if (!(await isCanvaConnected(c.env))) {
      return c.json({ error: 'Account Canva non collegato.' }, 401)
    }

    const parsed = ImportSchema.safeParse(await readJson(c))
    if (!parsed.success) {
      return c.json(
        {
          error: 'Dati di importazione Canva non validi',
          issues: parsed.error.issues,
        },
        400,
      )
    }

    const result = await importCanvaDesign(c.env, {
      ...parsed.data,
      authorId: c.get('authUser')?.uid,
      isPublished: true,
    })
    return c.json(result, 201)
  })

  app.get('/api/canva/assets/:id', async (c) => {
    const id = c.req.param('id')
    const asset = await getCanvaAsset(c.env, id)
    if (!asset) return c.json({ error: 'File Canva non trovato.' }, 404)

    const object = await c.env.CANVA_BUCKET.get(asset.objectKey)
    if (!object) return c.json({ error: 'File Canva non trovato.' }, 404)

    return new Response(object.body, {
      headers: {
        'Content-Type': object.httpMetadata?.contentType ?? asset.mimeType,
        'Cache-Control': 'private, max-age=3600',
        'Content-Length': String(object.size),
      },
    })
  })
}
