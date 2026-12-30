interface HomeInitialAssets {
  tagReferences: number
  uniqueAssetReferences: number
  urls: string[]
}

interface BundleBudgetValues {
  totalJsBytes: number
  totalCssBytes: number
  totalImageBytes: number
  largestChunkBytes: number
  largestJsChunkBytes: number
  largestCssChunkBytes: number
  homeInitialAssetCount: number
}

interface BundleBudgetMetrics extends BundleBudgetValues {
  distDir?: string
  largestChunkPath: string | null
  largestJsChunkPath: string | null
  largestCssChunkPath: string | null
  homeInitialAssetTagCount: number
  homeInitialAssetUrls: string[]
  fileCounts: { js: number; css: number; images: number; chunks: number; total: number }
}

type BundleBudgetLimits = {
  [Metric in keyof BundleBudgetValues as `max${Capitalize<Metric>}`]?: number | undefined
}

interface BundleBudgetViolation {
  metric: keyof BundleBudgetValues
  actual: number
  limit: number
  overBy: number
  reasonCode: string
}

interface BundleBudgetResult {
  status: 'failed' | 'passed'
  metrics: BundleBudgetMetrics
  budget: BundleBudgetLimits
  violations: BundleBudgetViolation[]
}

export interface BundleBudgetFailureSummary {
  violations: Pick<BundleBudgetViolation, 'metric' | 'actual' | 'limit' | 'overBy'>[]
}

export function buildBundleBudgetFailureSummary(report: unknown): BundleBudgetFailureSummary | null

export function countHomeInitialAssets(indexHtml?: string | null): HomeInitialAssets
export function collectBundleBudgetMetrics(options?: {
  distDir?: string | undefined
}): BundleBudgetMetrics & { distDir: string }
export function analyzeBundleBudget(
  metrics: BundleBudgetMetrics,
  budget: BundleBudgetLimits
): BundleBudgetResult
export function formatBytes(bytes?: unknown): string
export function formatBundleBudgetReport(result: BundleBudgetResult): string
