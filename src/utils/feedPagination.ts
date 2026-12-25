// Release pagination even when reading a response body or writing a snapshot outlives the page.
export async function waitForFeedTask<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  let detach: (() => void) | undefined
  const cancelled = new Promise<never>((_, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    detach = () => signal.removeEventListener('abort', abort)
  })
  try {
    return await Promise.race([cancelled, task])
  } finally {
    detach?.()
  }
}

export function readFeedCursor(
  page: { has_more: boolean; next_cursor?: string | null },
  seen?: ReadonlySet<string>
) {
  if (!page.has_more) return null
  const next = page.next_cursor
  if (typeof next !== 'string' || !next.trim() || seen?.has(next)) {
    throw new Error('Invalid feed cursor')
  }
  return next
}

export function mergeById<T extends { id: string }>(existing: T[], incoming: T[]) {
  const seen = new Set(existing.map(({ id }) => id))
  const newItems: T[] = []
  for (const item of incoming) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    newItems.push(item)
  }
  return newItems.length ? [...existing, ...newItems] : existing
}
