interface BuildArtifactLockOptions {
  lockRoot?: string
  timeoutMs?: number
  pollMs?: number
  staleAfterMs?: number
  onWait?: () => void
}

export function withBuildArtifactLock<T>(
  name: string,
  task: () => T,
  options?: BuildArtifactLockOptions
): Promise<Awaited<T>>
