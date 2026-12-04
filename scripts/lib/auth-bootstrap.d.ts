interface AuthBootstrapProbeInput {
  name?: string
  path: string
  method: string
  attachContract?: boolean
  body?: Record<string, unknown> | string | null
  redirect?: RequestRedirect
}

interface AuthBootstrapProbeDefinition extends AuthBootstrapProbeInput {
  name: string
  method: 'GET' | 'POST'
  attachContract: boolean
  body: Record<string, string | boolean> | null
}

interface AuthBootstrapProbeOptions {
  clientFingerprint?: string | undefined
  contractVersion?: string | undefined
  clientCredentials?: { clientToken: string; clientSecret: string } | null | undefined
  originCsrfToken?: string | null | undefined
}

interface AuthBootstrapProbeObservation {
  path: string
  method?: string
  status: number
  ok?: boolean
  code?: string | null
  message?: string | null
  body?: unknown
}

type AuthBootstrapProbeSummaryInput = AuthBootstrapProbeObservation & { method: string }

interface AuthBootstrapProbeResult extends AuthBootstrapProbeObservation {
  method: string
  ok: boolean
  code: string | null
  message: string | null
  body: unknown
}

type AuthBootstrapFailureKind =
  | 'request-preparation-failed'
  | 'upstream-tunnel-unavailable'
  | 'upstream-unreachable'
  | 'client-init-missing'
  | 'client-init-5xx'
  | 'client-contract-mismatch'
  | 'bff-not-configured'
  | 'session-resolve-5xx'
  | 'login-5xx'
  | 'passkeys-login-forbidden'
  | 'passkeys-login-5xx'
  | 'google-start-missing'
  | 'google-start-5xx'

export function extractAuthBootstrapError(
  payload: unknown,
  rawBody?: string
): { code: string | null; message: string | null; detail: Record<string, unknown> | null }
export function buildAuthBootstrapProbeSummary(probe: AuthBootstrapProbeSummaryInput): string
export function buildAuthBootstrapProbeReport(probe: AuthBootstrapProbeResult): {
  method: string
  path: string
  status: number
  code: string | null
  ok: boolean
  kind: AuthBootstrapFailureKind | null
  summary: string
}
export function classifyAuthBootstrapProbe(
  probe: AuthBootstrapProbeObservation
): AuthBootstrapFailureKind | null
export function getLatestAuthBootstrapProbes<T extends AuthBootstrapProbeObservation>(
  probes: readonly T[]
): T[]
export function findFatalAuthBootstrapProbe<T extends AuthBootstrapProbeObservation>(
  probes: readonly T[]
): (Omit<T, 'kind'> & { kind: AuthBootstrapFailureKind }) | null
export function isLocalAuditEnvironmentBlockedProbe(probe: AuthBootstrapProbeObservation): boolean
export function findLocalAuditEnvironmentBlockedProbe<T extends AuthBootstrapProbeObservation>(
  probes: readonly T[]
): T | null
export function formatLocalAuditEnvironmentBlockedProbe(
  probe: AuthBootstrapProbeSummaryInput
): string
export function formatFatalAuthBootstrapProbe(
  probe: AuthBootstrapProbeSummaryInput & { kind: AuthBootstrapFailureKind }
): string
export function getAuthBootstrapProbeDefinitions(): AuthBootstrapProbeDefinition[]
export function validateAuthBootstrapContract(): { code: string; message: string }[]
export function probeAuthBootstrapEndpoint(
  baseUrl: string | URL,
  probe: AuthBootstrapProbeInput,
  options?: AuthBootstrapProbeOptions
): Promise<AuthBootstrapProbeResult>
export function probeAuthBootstrapEndpoints(
  baseUrl: string | URL,
  options?: AuthBootstrapProbeOptions & { probeIntervalMs?: number | undefined }
): Promise<AuthBootstrapProbeResult[]>
