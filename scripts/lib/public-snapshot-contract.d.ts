interface PublicSnapshotContractIssue {
  location: string
  value: string
  reason: 'retired-v4' | 'numeric' | 'non-v7-uuid'
}

export const UUID_V4_RE: RegExp
export const UUID_V7_RE: RegExp
export const UUID_V4_GLOBAL_RE: RegExp
export const NUMERIC_PUBLIC_ID_RE: RegExp

export function findPublicSnapshotIdContractIssues(data: unknown): PublicSnapshotContractIssue[]
export function findPublicSnapshotIdContractIssuesFromText(
  source: string
): PublicSnapshotContractIssue[]
export function hasRetiredPublicIdInText(source: string): boolean
export function hasNumericPublicDetailRouteInText(source: string): boolean
export function summarizePublicSnapshotContractIssues(
  issues: readonly PublicSnapshotContractIssue[],
  limit?: number
): string
export function assertPublicSnapshotIdContract(
  data: unknown,
  options?: { sourceName?: string | null | undefined }
): void
