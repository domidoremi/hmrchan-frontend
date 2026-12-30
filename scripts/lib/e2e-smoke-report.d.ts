type AuthCredentialSource = 'primary' | 'legacy' | 'none'
type SmokeMode = 'guest' | 'auth' | 'both'
type SmokeCheckKind = 'static' | 'browser' | 'auth' | 'service-worker'
type SmokeCheckStatus = 'passed' | 'failed' | 'skipped'
type SmokeFailureKind =
  'environment-blocked' | 'auth-contract-failed' | 'ui-timeout' | 'browser-crash'

interface SmokeCheckRecord {
  name: string
  kind: SmokeCheckKind
  mode: SmokeMode
  status: SmokeCheckStatus
  path?: string
  selector?: string
  readinessSelectorsAll?: string[]
  readinessSelectorsAny?: string[]
  expectedPath?: string
  detail?: string
}

interface SmokeFailureEvidence {
  checkName: string | null
  route: string | null
  url: string | null
  pathname: string | null
  title: string | null
  screenshotPath: string | null
  htmlSnapshotPath: string | null
  previewDiagnostics?: string[] | null
  consoleMessages?: string[] | null
  requestFailures?: string[] | null
  badResponses?: string[] | null
}

interface SmokeSummary {
  artifactDir: string
  baseUrl: string | null
  authSmokeRequired: boolean
  authLoginPresent: boolean
  authPasswordPresent: boolean
  authCredentialsDetected: boolean
  authSmokeExecuted: boolean
  authSmokeSkipReason: string | null
  lastStage: string | null
  lastFailedCheck: string | null
  failureKind: SmokeFailureKind | null
  lastFailureEvidence: SmokeFailureEvidence | null
  checks: SmokeCheckRecord[]
}

export function createSmokeSummary(
  artifactDir: string,
  authLogin?: string,
  authPassword?: string
): SmokeSummary
export function resolveAuthSmokeCredentials(env?: NodeJS.ProcessEnv): {
  login: string
  password: string
  source: AuthCredentialSource
}
export function getAuthSkipReason(
  authLogin?: string,
  authPassword?: string,
  source?: AuthCredentialSource
): string | null
export function buildSmokeMarkdownSummary(summary: SmokeSummary): string
export function writeSmokeArtifacts(summary: SmokeSummary): Promise<void>
