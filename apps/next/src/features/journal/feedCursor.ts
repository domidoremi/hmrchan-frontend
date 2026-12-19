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
