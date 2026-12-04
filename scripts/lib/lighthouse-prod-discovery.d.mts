type DetailPageType = 'author-detail' | 'post-detail' | 'discussion-detail' | 'schedule-detail'
type AuditPageType = 'home' | 'public-entry' | 'anonymous-auth' | 'other-public' | DetailPageType

interface AuditEntry {
  url: string
  pageType: AuditPageType
  discoverySource: string
  indexedInSitemap: boolean
  robotsDisallowed: boolean
  selectionReason: string
}

type FallbackAuditEntry =
  | string
  | (({ url: string } | { path: string } | { href: string }) & {
      pageType?: string
      discoverySource?: string | null
      indexedInSitemap?: boolean
      robotsDisallowed?: boolean
      selectionReason?: string | null
    })

type AuditFetch = (
  url: string,
  init: RequestInit
) => Promise<Pick<Response, 'ok' | 'status' | 'text' | 'json'>>

interface AuditManifest {
  generatedAt: string
  base: string
  sitemapUrl: string
  robotsUrl: string
  entries: AuditEntry[]
  excluded: { url: string; pageType: AuditPageType; reason: string }[]
  coverage: {
    detailTargets: Record<DetailPageType, number>
    gaps: { pageType: DetailPageType; required: number; actual: number; missing: number }[]
    sourceFailures: { source: string; error: string }[]
    rejectedFallbacks: {
      url: string
      pageType: DetailPageType
      source: string
      status: number | null
      method: 'HEAD' | 'GET' | null
      error: string | null
      phase: 'page' | 'detail-api' | 'strict-uuidv7-contract'
      probeUrl: string
      reason: string
    }[]
    includedByPageType: Partial<Record<AuditPageType, number>>
    indexedCount: number
    robotsDisallowedCount: number
  }
}

export function parseSitemapXml(xml: string): string[]

export function parseRobotsTxt(robotsTxt: string): {
  groups: { agents: string[]; rules: { type: 'allow' | 'disallow'; value: string }[] }[]
  disallowRules: string[]
}

export function isRobotsDisallowed(
  targetUrl: string | URL,
  disallowRules?: readonly string[] | null
): boolean

export function discoverAuditTargets(options?: {
  base?: string | null | undefined
  fallbackUrlsFile?: string | null | undefined
  fallbackEntries?: readonly FallbackAuditEntry[] | null | undefined
  fetchImpl?: AuditFetch | undefined
}): Promise<AuditManifest>
