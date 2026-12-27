import type { ActivityDefinition, ActivityMetadata } from '../../shared/schema'
import { execute, getSetting, queryFirst, setSetting } from './db'
import type { Bindings } from './env'

const CANVA_API_URL = 'https://api.canva.com/rest/v1'
const CANVA_AUTH_URL = 'https://www.canva.com/api/oauth/authorize'
const CANVA_TOKEN_URL = 'https://api.canva.com/rest/v1/oauth/token'
const TOKEN_SETTING_KEY = 'canva_tokens'
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const EXPORT_TIMEOUT_MS = 90 * 1000

export class CanvaError extends Error {
  status: number
  code?: string

  constructor(message: string, status = 500, code?: string) {
    super(message)
    this.name = 'CanvaError'
    this.status = status
    this.code = code
  }
}

interface CanvaConfig {
  clientId?: string
  clientSecret?: string
  appBaseUrl: string
  redirectUri: string
  scopes: string
}

interface CanvaTokens {
  accessToken: string
  refreshToken: string
  expiresAt: number
  scope?: string
}

interface CanvaTokenResponse {
  access_token: string
  refresh_token?: string
  token_type: string
  expires_in: number
  scope?: string
  code?: string
  message?: string
  error?: string
  error_description?: string
}

interface CanvaDesignApi {
  id: string
  title?: string
  thumbnail?: { width: number; height: number; url: string }
  page_count?: number
  updated_at?: number | string
  urls?: { edit_url?: string; view_url?: string }
}

function canvaConfig(env: Bindings): CanvaConfig {
  const appBaseUrl = (env.APP_BASE_URL?.trim() || 'http://localhost:8788').replace(/\/+$/, '')
  return {
    clientId: env.CANVA_CLIENT_ID?.trim() || undefined,
    clientSecret: env.CANVA_CLIENT_SECRET?.trim() || undefined,
    appBaseUrl,
    redirectUri:
      env.CANVA_REDIRECT_URI?.trim() || `${appBaseUrl}/api/canva/callback`,
    scopes: env.CANVA_SCOPES?.trim() || 'design:meta:read design:content:read',
  }
}

function toIsoDate(value?: number | string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const timestamp =
    typeof value === 'number'
      ? value * 1000
      : /^\d+$/.test(value)
        ? Number(value) * 1000
        : Date.parse(value)
  if (!Number.isFinite(timestamp)) return undefined
  return new Date(timestamp).toISOString()
}

export interface CanvaDesignSummary {
  id: string
  title: string
  thumbnailUrl?: string
  pageCount?: number
  updatedAt?: string
  viewUrl?: string
  editUrl?: string
}

interface CanvaExportJob {
  id: string
  status: 'failed' | 'in_progress' | 'success'
  urls?: string[]
  error?: { code?: string; message?: string }
}

export interface CanvaAssetRecord {
  id: string
  designId: string
  title: string
  format: 'png' | 'pdf'
  mimeType: string
  objectKey: string
  page: number
  totalPages: number
  createdAt: string
}

export interface CanvaAssetSummary {
  id: string
  format: 'png' | 'pdf'
  mimeType: string
  page: number
  totalPages: number
  url: string
}

export interface CanvaImportInput {
  designId: string
  title?: string
  format: 'png'
  pages?: number[]
  subject?: ActivityMetadata['subject']
  grade?: number[]
  tags?: string[]
  authorId?: string
  isPublished?: boolean
}

export interface CanvaImportResult {
  activities: ActivityDefinition[]
  assets: CanvaAssetSummary[]
}

export function canvaConfigured(env: Bindings): boolean {
  const config = canvaConfig(env)
  return Boolean(config.clientId && config.clientSecret)
}

export function canvaRedirectUri(env: Bindings): string {
  return canvaConfig(env).redirectUri
}

export function canvaAppBaseUrl(env: Bindings): string {
  return canvaConfig(env).appBaseUrl
}

async function getStoredTokens(env: Bindings): Promise<CanvaTokens | null> {
  const raw = await getSetting(env.DB, TOKEN_SETTING_KEY)
  if (!raw) return null

  try {
    const parsed = JSON.parse(raw) as Partial<CanvaTokens>
    if (
      typeof parsed.accessToken === 'string' &&
      typeof parsed.refreshToken === 'string' &&
      typeof parsed.expiresAt === 'number'
    ) {
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        expiresAt: parsed.expiresAt,
        scope: parsed.scope,
      }
    }
  } catch {
    /* token corrotto: l'utente dovrà ricollegare Canva */
  }

  return null
}

async function saveTokens(env: Bindings, tokens: CanvaTokens): Promise<void> {
  await setSetting(env.DB, TOKEN_SETTING_KEY, JSON.stringify(tokens))
}

export async function isCanvaConnected(env: Bindings): Promise<boolean> {
  return Boolean((await getStoredTokens(env))?.refreshToken)
}

export async function clearCanvaTokens(env: Bindings): Promise<void> {
  await execute(env.DB, 'DELETE FROM settings WHERE key = ?', TOKEN_SETTING_KEY)
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return toBase64Url(new Uint8Array(digest))
}

async function requestToken(
  env: Bindings,
  body: Record<string, string>,
  previousRefreshToken?: string,
): Promise<CanvaTokens> {
  const config = canvaConfig(env)
  if (!config.clientId || !config.clientSecret) {
    throw new CanvaError(
      'Canva non configurato: imposta CANVA_CLIENT_ID e CANVA_CLIENT_SECRET.',
      503,
    )
  }

  const credentials = btoa(`${config.clientId}:${config.clientSecret}`)
  const response = await fetch(CANVA_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(body).toString(),
  })

  const data = (await response.json().catch(() => null)) as CanvaTokenResponse | null

  if (!response.ok || !data?.access_token) {
    throw new CanvaError(
      data?.message ?? data?.error_description ?? data?.error ?? `Token Canva ${response.status}`,
      response.status,
      data?.code,
    )
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? previousRefreshToken ?? '',
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    scope: data.scope,
  }
}

let refreshInFlight: Promise<CanvaTokens> | null = null

async function refreshAccessToken(env: Bindings): Promise<CanvaTokens> {
  if (refreshInFlight) return refreshInFlight

  refreshInFlight = (async () => {
    const tokens = await getStoredTokens(env)
    if (!tokens?.refreshToken) {
      throw new CanvaError('Account Canva non collegato.', 401)
    }

    const refreshed = await requestToken(
      env,
      {
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
      },
      tokens.refreshToken,
    )
    await saveTokens(env, refreshed)
    return refreshed
  })().finally(() => {
    refreshInFlight = null
  })

  return refreshInFlight
}

async function getAccessToken(env: Bindings, forceRefresh = false): Promise<string> {
  const tokens = await getStoredTokens(env)
  if (!tokens) throw new CanvaError('Account Canva non collegato.', 401)

  if (forceRefresh || !tokens.accessToken || Date.now() > tokens.expiresAt - 60_000) {
    const refreshed = await refreshAccessToken(env)
    return refreshed.accessToken
  }

  return tokens.accessToken
}

async function canvaApiFetch<T>(
  env: Bindings,
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<T> {
  const token = await getAccessToken(env)
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${CANVA_API_URL}${path}`, { ...init, headers })

  if (response.status === 401 && retry) {
    await refreshAccessToken(env)
    return canvaApiFetch<T>(env, path, init, false)
  }

  const body = (await response.json().catch(() => null)) as
    | (T & { code?: string; message?: string })
    | null

  if (!response.ok) {
    throw new CanvaError(
      body?.message ?? `Canva API ${response.status}`,
      response.status,
      body?.code,
    )
  }

  if (!body) throw new CanvaError('Risposta Canva non valida.', 502)
  return body as T
}

export async function createCanvaAuthorizationUrl(env: Bindings): Promise<string> {
  const config = canvaConfig(env)
  if (!config.clientId || !config.clientSecret) {
    throw new CanvaError(
      'Canva non configurato: imposta CANVA_CLIENT_ID e CANVA_CLIENT_SECRET.',
      503,
    )
  }

  const state = crypto.randomUUID()
  const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(64)))
  const challenge = await sha256Base64Url(verifier)
  const now = Date.now()

  await execute(env.DB, 'DELETE FROM canva_oauth_states WHERE createdAt < ?', now - OAUTH_STATE_TTL_MS)
  await execute(
    env.DB,
    'INSERT INTO canva_oauth_states (state, verifier, createdAt) VALUES (?, ?, ?)',
    state,
    verifier,
    now,
  )

  const params = new URLSearchParams({
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: config.scopes,
    response_type: 'code',
    client_id: config.clientId,
    state,
    redirect_uri: config.redirectUri,
  })

  return `${CANVA_AUTH_URL}?${params.toString()}`
}

export async function consumeCanvaOAuthState(
  env: Bindings,
  state: string,
): Promise<string | null> {
  const row = await queryFirst<{ verifier: string; createdAt: number }>(
    env.DB,
    'SELECT verifier, createdAt FROM canva_oauth_states WHERE state = ?',
    state,
  )

  await execute(env.DB, 'DELETE FROM canva_oauth_states WHERE state = ?', state)

  if (!row) return null
  if (Date.now() - row.createdAt > OAUTH_STATE_TTL_MS) return null
  return row.verifier
}

export async function exchangeCanvaAuthorizationCode(
  env: Bindings,
  code: string,
  verifier: string,
): Promise<void> {
  const tokens = await requestToken(env, {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: canvaRedirectUri(env),
  })
  await saveTokens(env, tokens)
}

function mapDesign(design: CanvaDesignApi): CanvaDesignSummary {
  return {
    id: design.id,
    title: design.title?.trim() || 'Design senza titolo',
    thumbnailUrl: design.thumbnail?.url,
    pageCount: design.page_count,
    updatedAt: toIsoDate(design.updated_at),
    viewUrl: design.urls?.view_url,
    editUrl: design.urls?.edit_url,
  }
}

export async function listCanvaDesigns(
  env: Bindings,
  query?: string,
  continuation?: string,
): Promise<{ items: CanvaDesignSummary[]; continuation?: string }> {
  const params = new URLSearchParams({
    limit: '50',
    sort_by: 'modified_descending',
    ownership: 'owned',
  })

  if (query?.trim()) params.set('query', query.trim().slice(0, 255))
  if (continuation) params.set('continuation', continuation)

  const data = await canvaApiFetch<{ items: CanvaDesignApi[]; continuation?: string }>(
    env,
    `/designs?${params.toString()}`,
  )

  return {
    items: data.items.map(mapDesign),
    continuation: data.continuation,
  }
}

async function getCanvaDesign(
  env: Bindings,
  designId: string,
): Promise<CanvaDesignSummary> {
  const data = await canvaApiFetch<{ design: CanvaDesignApi }>(
    env,
    `/designs/${encodeURIComponent(designId)}`,
  )
  return mapDesign(data.design)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

async function exportCanvaDesign(
  env: Bindings,
  designId: string,
  pages?: number[],
): Promise<string[]> {
  const formatPayload: Record<string, unknown> = { type: 'png' }
  if (pages?.length) formatPayload.pages = pages

  const created = await canvaApiFetch<{ job: CanvaExportJob }>(env, '/exports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      design_id: designId,
      format: formatPayload,
    }),
  })

  let job = created.job
  const deadline = Date.now() + EXPORT_TIMEOUT_MS

  while (job.status === 'in_progress') {
    if (Date.now() > deadline) {
      throw new CanvaError('Timeout durante l’esportazione da Canva.', 504)
    }
    await sleep(1500)
    const polled = await canvaApiFetch<{ job: CanvaExportJob }>(
      env,
      `/exports/${encodeURIComponent(job.id)}`,
    )
    job = polled.job
  }

  if (job.status !== 'success' || !job.urls?.length) {
    throw new CanvaError(
      job.error?.message ?? 'Esportazione Canva non riuscita.',
      502,
      job.error?.code,
    )
  }

  return job.urls
}

async function storeCanvaObject(
  env: Bindings,
  url: string,
  objectKey: string,
): Promise<void> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new CanvaError(`Download del file Canva fallito (${response.status}).`, 502)
  }
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength === 0) {
    throw new CanvaError('Il file esportato da Canva è vuoto.', 502)
  }
  await env.CANVA_BUCKET.put(objectKey, buffer, {
    httpMetadata: { contentType: 'image/png' },
  })
}

export async function getCanvaAsset(
  env: Bindings,
  id: string,
): Promise<CanvaAssetRecord | null> {
  return queryFirst<CanvaAssetRecord>(
    env.DB,
    'SELECT id, designId, title, format, mimeType, objectKey, page, totalPages, createdAt FROM canva_assets WHERE id = ?',
    id,
  )
}

function normalizeTitle(value: string): string {
  const title = value.trim().replace(/\s+/g, ' ')
  if (title.length >= 3) return title.slice(0, 120)
  return 'Design Canva'
}

function toAssetSummary(asset: CanvaAssetRecord): CanvaAssetSummary {
  return {
    id: asset.id,
    format: asset.format,
    mimeType: asset.mimeType,
    page: asset.page,
    totalPages: asset.totalPages,
    url: `/api/canva/assets/${asset.id}`,
  }
}

function createCanvaActivity(
  asset: CanvaAssetRecord,
  design: CanvaDesignSummary,
  baseTitle: string,
  input: CanvaImportInput,
): ActivityDefinition {
  const pageTitle =
    asset.totalPages > 1 ? `${baseTitle} - pagina ${asset.page}` : baseTitle
  const stamp = new Date().toISOString()

  return {
    id: crypto.randomUUID(),
    authorId: input.authorId ?? 'local',
    createdAt: stamp,
    updatedAt: stamp,
    layout: { colsSpan: 2, rowsSpan: 4 },
    metadata: {
      title: pageTitle.slice(0, 80),
      subject: input.subject ?? 'altro',
      grade: input.grade?.length ? [...input.grade].sort((a, b) => a - b) : [1],
      tags: input.tags?.length ? input.tags : ['canva'],
      isPublished: input.isPublished ?? true,
    },
    payload: {
      type: 'canva_design',
      config: {
        assetId: asset.id,
        designId: design.id,
        title: pageTitle.slice(0, 120),
        format: asset.format,
        mimeType: asset.mimeType,
        page: asset.page,
        totalPages: asset.totalPages,
        viewUrl: design.viewUrl,
        editUrl: design.editUrl,
      },
    },
  }
}

export async function importCanvaDesign(
  env: Bindings,
  input: CanvaImportInput,
): Promise<CanvaImportResult> {
  if (!canvaConfigured(env)) {
    throw new CanvaError(
      'Canva non configurato: imposta CANVA_CLIENT_ID e CANVA_CLIENT_SECRET.',
      503,
    )
  }

  const design = await getCanvaDesign(env, input.designId)
  const baseTitle = normalizeTitle(input.title ?? design.title)
  const urls = await exportCanvaDesign(env, input.designId, input.pages)
  const totalPages = Math.max(1, design.pageCount ?? urls.length)
  const assets: CanvaAssetRecord[] = []

  for (let index = 0; index < urls.length; index += 1) {
    const id = crypto.randomUUID()
    const objectKey = `${id}.png`
    await storeCanvaObject(env, urls[index], objectKey)
    assets.push({
      id,
      designId: design.id,
      title: design.title,
      format: 'png',
      mimeType: 'image/png',
      objectKey,
      page: input.pages?.[index] ?? index + 1,
      totalPages,
      createdAt: new Date().toISOString(),
    })
  }

  const activities = assets.map((asset) =>
    createCanvaActivity(asset, design, baseTitle, input),
  )

  const statements = [
    ...assets.map((asset) =>
      env.DB.prepare(
        `INSERT INTO canva_assets
          (id, designId, title, format, mimeType, objectKey, page, totalPages, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        asset.id,
        asset.designId,
        asset.title,
        asset.format,
        asset.mimeType,
        asset.objectKey,
        asset.page,
        asset.totalPages,
        asset.createdAt,
      ),
    ),
    ...activities.map((activity) =>
      env.DB.prepare(
        'INSERT INTO activities (id, title, subject, isPublished, data, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        activity.id,
        activity.metadata.title,
        activity.metadata.subject,
        activity.metadata.isPublished ? 1 : 0,
        JSON.stringify(activity),
        activity.createdAt,
        activity.updatedAt,
      ),
    ),
  ]

  if (statements.length) await env.DB.batch(statements)

  return {
    activities,
    assets: assets.map(toAssetSummary),
  }
}
