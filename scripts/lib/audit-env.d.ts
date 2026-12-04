interface ReadLocalAuditEnvOptions {
  cwd?: string
  fileName?: string
}

interface LocalAuditEnvFile {
  filePath: string
  exists: boolean
  values: Record<string, string>
}

interface CreateLocalAuditEnvOptions extends ReadLocalAuditEnvOptions {
  includeContractFallback?: boolean
  overrides?: NodeJS.ProcessEnv
}

interface LocalAuditEnv extends NodeJS.ProcessEnv {
  VITE_CLIENT_CONTRACT_VERSION?: string | undefined
}

export const LOCAL_AUDIT_ENV_FILE: '.env.smoke.local'
export const LOCAL_AUDIT_CONTRACT_VERSION: 'local-audit-contract'
export const LOCAL_AUDIT_PREVIEW_PORTS: readonly [4173, 5173, 3000]

export function parseAuditEnvFile(content: string): Record<string, string>
export function readLocalAuditEnv(options?: ReadLocalAuditEnvOptions): LocalAuditEnvFile
export function createLocalAuditEnv(
  baseEnv?: NodeJS.ProcessEnv,
  options?: CreateLocalAuditEnvOptions
): LocalAuditEnv
export function applyLocalAuditEnvToProcess(options?: ReadLocalAuditEnvOptions): LocalAuditEnvFile
export function resolveLocalAuditPreviewPorts(
  baseEnv?: NodeJS.ProcessEnv,
  envKeys?: readonly string[]
): number[]
