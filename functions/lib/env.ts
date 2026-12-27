import type { UserRole } from '../../shared/roles'

export interface Bindings {
  DB: D1Database
  CANVA_BUCKET: R2Bucket
  FIREBASE_PROJECT_ID?: string
  ADMIN_UIDS?: string
  CANVA_CLIENT_ID?: string
  CANVA_CLIENT_SECRET?: string
  CANVA_ADMIN_TOKEN?: string
  APP_BASE_URL?: string
  CANVA_REDIRECT_URI?: string
  CANVA_SCOPES?: string
}

export interface AuthUser {
  uid: string
  role: UserRole
}

export interface AppEnv {
  Bindings: Bindings
  Variables: {
    authUser?: AuthUser
  }
}
