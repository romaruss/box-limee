export async function queryFirst<T>(
  db: D1Database,
  sql: string,
  ...values: unknown[]
): Promise<T | null> {
  const row = await db
    .prepare(sql)
    .bind(...values)
    .first<T>()
  return row ?? null
}

export async function queryAll<T>(
  db: D1Database,
  sql: string,
  ...values: unknown[]
): Promise<T[]> {
  const result = await db
    .prepare(sql)
    .bind(...values)
    .all<T>()
  return result.results ?? []
}

export async function execute(
  db: D1Database,
  sql: string,
  ...values: unknown[]
): Promise<void> {
  await db
    .prepare(sql)
    .bind(...values)
    .run()
}

export async function getSetting(
  db: D1Database,
  key: string,
): Promise<string | undefined> {
  const row = await queryFirst<{ value: string }>(
    db,
    'SELECT value FROM settings WHERE key = ?',
    key,
  )
  return row?.value
}

export async function setSetting(
  db: D1Database,
  key: string,
  value: string,
): Promise<void> {
  await execute(
    db,
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value,
  )
}
