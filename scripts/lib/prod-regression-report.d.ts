interface SkippedCheck {
  scope: string
  name: string
  reason?: string | null
  classification?: string | null
  severity?: string | null
}

interface PreflightConfig {
  baseUrl: string
  artifactDir: string
  headless: boolean
}

interface PreflightRouteCounts {
  guestRouteCount: number
  authRouteCount: number
  manualRunnerRouteCount: number
  profileRouteCount: number
  detailReadinessRouteCount: number
}

interface PreflightRouteOverview extends PreflightRouteCounts {
  manualRunnerRouteNames: readonly string[]
  detailReadinessRouteNames: readonly string[]
}

type PreflightCheck = { name: string; detail: string } & (
  | { status: 'passed'; classification: null }
  | { status: 'failed'; classification: 'credential-missing' | 'dependency' | 'contract-drift' }
)

interface PreflightSummary<RouteOverview extends PreflightRouteOverview = PreflightRouteOverview> {
  kind: 'preflight'
  generatedAt: string
  status: PreflightCheck['status']
  baseUrl: string
  artifactDir: string
  browserMode: 'headless' | 'headed'
  checks: readonly PreflightCheck[]
  routeOverview: RouteOverview
}

export function renderSkippedChecks(skips: readonly SkippedCheck[]): string[]

interface PostProbeStatus {
  ok: boolean
  status: number | null
}

export function formatPostProbeError(probe: PostProbeStatus): string | null

export function buildLegacyPostProbeReport(
  url: URL,
  probe: PostProbeStatus
): { url: string | null; error: string | null }

export function buildRunnerPreflightChecks(options: {
  config: PreflightConfig & {
    primaryUsername: string
    primaryPassword: string
    secondaryEmailMode: string
  }
  artifactDirReady: boolean
  artifactDirError?: string | null
  contractIssues: readonly { code: string; message: string }[]
  routeOverview: PreflightRouteCounts
}): PreflightCheck[]

export function buildRunnerPreflightSummary<RouteOverview extends PreflightRouteOverview>(options: {
  config: PreflightConfig
  checks: readonly PreflightCheck[]
  routeOverview: RouteOverview
}): PreflightSummary<RouteOverview>

export function buildRunnerPreflightMarkdownSummary(summary: PreflightSummary): string

export function writeRunnerPreflightArtifacts(summary: PreflightSummary): Promise<void>
