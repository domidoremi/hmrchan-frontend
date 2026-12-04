interface Metrics {
  performance: number | null
  accessibility: number | null
  bestPractices: number | null
  seo: number | null
  fcpMs: number | null
  lcpMs: number | null
  cls: number | null
  tbtMs: number | null
  speedIndexMs: number | null
  requestCount: number | null
  transferSizeBytes: number | null
}

interface PageMetadata {
  pageType: string
  discoverySource: string | null
  indexedInSitemap: boolean
  robotsDisallowed: boolean
  selectionReason: string | null
}

interface Opportunity {
  id: string
  title: string
  displayValue: string | null
  score: number | null
}

interface RunResult extends Partial<Metrics>, Partial<PageMetadata> {
  url: string
  profile: string
  finalDisplayedUrl?: string | null | undefined
  warnings?: readonly string[] | null
  error?: string | null
  runtimeError?: string | null
  opportunities?:
    | readonly (Pick<Opportunity, 'id' | 'title'> &
        Partial<Pick<Opportunity, 'displayValue' | 'score'>>)[]
    | null
}

interface RunSummary {
  base: string
  runId?: string | null
  profiles?: readonly string[] | null
  results?: readonly RunResult[] | null
}

interface RunRecord extends Metrics {
  run: number
  runLabel: string
  error: string | null
  warnings: readonly string[]
  runtimeError: string | null
  navigationMismatch: 'navigation-origin-mismatch' | 'navigation-path-mismatch' | null
}

type RunFailure = Pick<RunRecord, 'run' | 'runLabel' | 'warnings'> & { error: string }

interface AggregateResult extends Metrics, PageMetadata {
  url: string
  profile: string
  finalDisplayedUrl: string | null
  runtimeError: string | null
  warnings: string[]
  runs: RunRecord[]
  error: RunFailure[] | null
  unstable: boolean
  unstableReasons: string[]
  challengeLikely: boolean
  opportunities: (Opportunity & { count: number })[]
}

interface Coverage {
  detailTargets?: Readonly<Record<string, number | undefined>>
  includedByPageType?: Readonly<Record<string, number | undefined>>
  indexedCount: number
  robotsDisallowedCount: number
  gaps?: readonly { pageType: string; missing: number; required?: number; actual?: number }[]
  sourceFailures?: readonly { source: string; error: string }[]
  rejectedFallbacks?: readonly {
    pageType: string
    url: string
    source?: string
    status?: number | null
    method?: 'HEAD' | 'GET' | null
    error?: string | null
    phase?: 'page' | 'detail-api' | 'strict-uuidv7-contract'
    probeUrl?: string | null
    reason?: string
  }[]
}

interface ExcludedPage {
  url: string
  pageType?: string
  reason?: string
}

interface Manifest {
  entries?:
    | readonly ({
        url: string
        finalDisplayedUrl?: string | null | undefined
      } & Partial<PageMetadata>)[]
    | null
  coverage?: Coverage | null
  excluded?: readonly ExcludedPage[] | null
}

interface ReportResultFields extends Partial<Omit<Metrics, 'speedIndexMs'>> {
  url: string
  profile: string
  pageType: string
  error?: readonly Pick<RunFailure, 'runLabel' | 'error'>[] | null
  challengeLikely?: boolean
  opportunities?: readonly Pick<Opportunity, 'title'>[] | null
}

type ReportResult = ReportResultFields &
  (
    | { unstable?: false; unstableReasons?: readonly string[] }
    | { unstable: boolean; unstableReasons: readonly string[] }
  )

interface ReportSummary {
  generatedAt: string
  base: string
  runs: readonly string[]
  coverage?: Coverage | null
  excluded?: readonly ExcludedPage[] | null
  results: readonly ReportResult[]
}

interface AggregateSummary extends ReportSummary {
  profiles: string[]
  runs: string[]
  coverage: Coverage | null
  excluded: readonly ExcludedPage[]
  results: AggregateResult[]
}

export function mergeRunSummaries(options: {
  runSummaries: readonly RunSummary[]
  manifest?: Manifest | null | undefined
}): AggregateSummary

export function createAggregateAnalysis(summary: ReportSummary): string
