type RouteRiskTag = 'public' | 'authenticated' | 'sensitive' | 'seo-critical' | 'edge-critical'

interface BrowserRouteDefinition {
  name: string
  path: string
  shellSelector: string
  riskTags: RouteRiskTag[]
  includeInProductionReport: boolean
  expectedPath?: string
  sampleDataPolicy?: 'data-dependent'
}

interface GuestBrowserRouteDefinition extends BrowserRouteDefinition {
  mode: 'guest'
  expectedCanonicalPath?: string
}

interface AuthenticatedRouteDefinition extends BrowserRouteDefinition {
  mode: 'auth'
  securityLevel?: 'sensitive'
  sectionId?: string
  expectedTitleKey?: string
  readinessSelectorsAll?: string[]
  readinessSelectorsAny?: string[]
  runnerReadinessSelectorsAny?: string[]
  includeInManualRunner?: boolean
}

interface ReleaseRouteContractOverview {
  guestRouteCount: number
  authRouteCount: number
  manualRunnerRouteCount: number
  profileRouteCount: number
  detailReadinessRouteCount: number
  productionReportRouteCount: number
  riskTagCounts: Partial<Record<RouteRiskTag, number>>
  manualRunnerRouteNames: string[]
  profileRouteNames: string[]
  detailReadinessRouteNames: string[]
  productionReportRouteNames: string[]
}

interface ReleaseRouteContractIssue {
  code: string
  message: string
}

export const DEFAULT_SAMPLE_DISCUSSION_ROUTE: string
export const DEFAULT_SAMPLE_POST_ROUTE: string
export const SAMPLE_DISCUSSION_ROUTE_TOKEN: '__SAMPLE_DISCUSSION__'
export const SAMPLE_POST_ROUTE_TOKEN: '__SAMPLE_POST__'

export function buildProfileSectionShellSelector(sectionId: string): string
export function getGuestBrowserRouteDefinitions(): GuestBrowserRouteDefinition[]
export function getAuthenticatedRouteDefinitions(): AuthenticatedRouteDefinition[]
export function getSmokeRouteMatrix(options?: {
  samplePostRoute?: string | undefined
  sampleDiscussionRoute?: string | undefined
}): {
  guest: GuestBrowserRouteDefinition[]
  auth: AuthenticatedRouteDefinition[]
}
export function getManualRunnerProtectedRoutes(): AuthenticatedRouteDefinition[]
export function getReleaseRouteContractOverview(): ReleaseRouteContractOverview
export function validateReleaseRouteContract(): ReleaseRouteContractIssue[]
