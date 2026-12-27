import { isAccessRole, type GameAccessMap } from '../../shared/roles'
import { getSetting, setSetting } from './db'

const SETTINGS_KEY = 'game_access_v1'

export async function getGameAccess(db: D1Database): Promise<GameAccessMap> {
  const raw = await getSetting(db, SETTINGS_KEY)
  if (!raw) return {}

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}

    const access: GameAccessMap = {}
    for (const [path, role] of Object.entries(parsed)) {
      if (path.trim() && isAccessRole(role)) access[path] = role
    }
    return access
  } catch {
    return {}
  }
}

export async function setGameAccess(
  db: D1Database,
  access: GameAccessMap,
): Promise<GameAccessMap> {
  await setSetting(db, SETTINGS_KEY, JSON.stringify(access))
  return getGameAccess(db)
}
