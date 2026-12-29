export function readFeedCursor(
  page: { has_more: boolean; next_cursor?: string | null },
  seen: ReadonlySet<string>
) {
  if (!page.has_more) return null
  const next = page.next_cursor
  if (typeof next !== 'string' || !next.trim() || seen.has(next)) {
    throw new Error('Invalid Journal feed cursor')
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
