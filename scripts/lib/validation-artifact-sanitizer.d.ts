export const ARTIFACT_PRESENT_VALUE: '[present]'
export const ARTIFACT_REDACTED_VALUE: '[redacted]'

export function isSensitiveArtifactKey(key: unknown): boolean
export function sanitizeValidationArtifact(payload: unknown): unknown
