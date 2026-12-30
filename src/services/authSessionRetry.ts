export function isRetryableSessionStatus(status: number | undefined): boolean {
  return status === 0 || status === 408 || (status !== undefined && status >= 500 && status <= 599)
}
