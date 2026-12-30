export function parseRetryAfterSeconds(
  retryAfter: string | null,
  fallbackSeconds: number,
  now = Date.now()
): number {
  const value = retryAfter?.trim()
  if (!value) return fallbackSeconds

  if (/^\d+$/.test(value)) {
    const seconds = Number(value)
    if (Number.isFinite(seconds)) return seconds
  }

  const retryAt = Date.parse(value)
  if (!Number.isFinite(retryAt)) return fallbackSeconds

  return Math.max(0, Math.ceil((retryAt - now) / 1000))
}
