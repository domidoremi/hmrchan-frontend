interface ComplexityFileMetric {
  relativePath: string
  lineCount: number
}

interface ComplexityMetrics {
  rootDir: string
  files: (ComplexityFileMetric & { absolutePath: string })[]
}

interface ComplexityCollectionOptions {
  rootDir?: string | undefined
  includeDirs?: readonly string[] | undefined
  extensions?: Iterable<string> | undefined
  ignoredSegments?: Iterable<string> | undefined
  ignoredSuffixes?: Iterable<string> | undefined
}

interface ComplexityFileRegistration {
  maxLines?: number | null | undefined
  refactorQueued?: boolean | null | undefined
  reason?: string | null | undefined
}

interface ComplexityBudget {
  softLineLimit?: number | null | undefined
  hardLineLimit?: number | null | undefined
  registeredLargeFiles?: Record<string, ComplexityFileRegistration> | null | undefined
}

interface ComplexityViolationReason {
  code:
    'unregistered-large-file' | 'registered-limit-exceeded' | 'hard-limit-without-refactor-queue'
  message: string
}

interface LargeComplexityFile {
  path: string
  lineCount: number
  severity: 'refactor-queue' | 'requires-note'
  registered: boolean
  refactorQueued: boolean
  maxLines: number
  reason: string | null
  violationReasons: ComplexityViolationReason[]
  violation: boolean
}

interface ComplexityBudgetResult {
  status: 'failed' | 'passed'
  softLineLimit: number
  hardLineLimit: number
  largeFiles: LargeComplexityFile[]
  violations: LargeComplexityFile[]
}

export function countLines(source: string): number
export function collectComplexityMetrics(options?: ComplexityCollectionOptions): ComplexityMetrics
export function analyzeComplexityBudget(
  metrics: { files: readonly ComplexityFileMetric[] },
  budget: ComplexityBudget
): ComplexityBudgetResult
export function formatComplexityBudgetReport(result: ComplexityBudgetResult): string
