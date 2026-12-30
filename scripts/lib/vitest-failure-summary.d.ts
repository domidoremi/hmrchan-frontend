export interface VitestFailureSummary {
  failedFileCount: number
  totalFileCount: number
  failedFiles: string[]
}

export function buildVitestFailureSummary(
  report: unknown,
  cwd?: string
): VitestFailureSummary | null
