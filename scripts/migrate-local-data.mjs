import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const dbPath = process.env.DB_PATH ?? resolve(process.cwd(), 'data', 'schede.db')
const outputPath = process.env.OUTPUT_SQL ?? resolve(process.cwd(), 'data', 'd1-import.sql')

if (!existsSync(dbPath)) {
  console.error(`Database locale non trovato: ${dbPath}`)
  process.exit(1)
}

const db = new DatabaseSync(dbPath, { readOnly: true })
const quote = (value) => {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  return `'${String(value).replaceAll("'", "''")}'`
}

function hasTable(name) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name)
  return Boolean(row)
}

function tableRows(name) {
  return hasTable(name) ? db.prepare(`SELECT * FROM ${name}`).all() : []
}

function insertStatements(table, columns, rows) {
  return rows.map(
    (row) =>
      `INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((column) => quote(row[column])).join(', ')});`,
  )
}

const lines = [
  '-- Import dati dal database SQLite locale verso Cloudflare D1.',
  '-- Generato da scripts/migrate-local-data.mjs. Eseguire dopo le migrazioni.',
  '',
]

const users = tableRows('users')
lines.push(...insertStatements('users', ['uid', 'role', 'createdAt', 'updatedAt'], users))

const activities = tableRows('activities')
lines.push(
  ...insertStatements(
    'activities',
    ['id', 'title', 'subject', 'isPublished', 'data', 'createdAt', 'updatedAt'],
    activities,
  ),
)

const sheets = tableRows('sheets')
lines.push(
  ...insertStatements('sheets', ['id', 'title', 'data', 'createdAt', 'updatedAt'], sheets),
)

const settings = tableRows('settings')
lines.push(...insertStatements('settings', ['key', 'value'], settings))

const classrooms = tableRows('classrooms')
lines.push(
  ...insertStatements(
    'classrooms',
    ['id', 'ownerId', 'name', 'data', 'createdAt', 'updatedAt'],
    classrooms,
  ),
)

const tournaments = tableRows('tournaments')
lines.push(
  ...insertStatements(
    'tournaments',
    ['id', 'ownerId', 'classId', 'name', 'status', 'data', 'createdAt', 'updatedAt'],
    tournaments,
  ),
)

const canvaAssets = tableRows('canva_assets').map((row) => {
  const fileName =
    row.fileName ?? row.objectKey ?? basename(String(row.filePath ?? ''))
  return { ...row, objectKey: row.objectKey ?? fileName }
})
lines.push(
  ...insertStatements(
    'canva_assets',
    [
      'id',
      'designId',
      'title',
      'format',
      'mimeType',
      'objectKey',
      'page',
      'totalPages',
      'createdAt',
    ],
    canvaAssets,
  ),
)

lines.push('')

mkdirSync(dirname(outputPath), { recursive: true })
writeFileSync(outputPath, lines.join('\n'))

console.log(`SQL generato: ${outputPath}`)
console.log(`Record: ${users.length} utenti, ${activities.length} attività, ${sheets.length} schede, ${classrooms.length} classi, ${tournaments.length} campionati, ${canvaAssets.length} asset Canva`)
console.log('Prossimi passi:')
console.log('  1. npx wrangler d1 execute DB --remote --file=' + outputPath)
console.log('  2. Carica i file di data/canva/ nel bucket R2 "limeebox-canva" mantenendo gli stessi nomi file.')
