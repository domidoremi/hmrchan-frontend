import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from 'node:child_process'

interface LocalAuditSmokeAccount {
  identifier: string
  username: string
  email: string
}

interface LocalAuditSmokeCredentials {
  login?: string | undefined
  password?: string | undefined
}

type LocalAuditSmokeSpawn = (
  command: string,
  args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding
) => SpawnSyncReturns<string>

interface LocalAuditSmokeAccountOptions {
  postgresContainer?: string | undefined
  postgresUser?: string | undefined
  postgresDb?: string | undefined
  timeoutMs?: number | undefined
  spawn?: LocalAuditSmokeSpawn | undefined
}

type LocalAuditSmokeAccountResult =
  | {
      ensured: true
      skipped: false
      username: string
      email: string
    }
  | {
      ensured: false
      skipped: true
      reason: 'not-local-audit-or-missing-credentials' | 'invalid-local-smoke-account'
    }
  | {
      ensured: false
      skipped: true
      reason: string
      username: string
      email: string
    }

export function resolveLocalAuditSmokeAccount(login: unknown): LocalAuditSmokeAccount
export function shouldEnsureLocalAuditSmokeAccount(
  baseUrl: string | URL,
  credentials?: LocalAuditSmokeCredentials | null
): boolean
export function ensureLocalAuditSmokeAccount(
  env: NodeJS.ProcessEnv | undefined,
  baseUrl: string | URL,
  credentials: LocalAuditSmokeCredentials | null | undefined,
  options?: LocalAuditSmokeAccountOptions
): LocalAuditSmokeAccountResult
