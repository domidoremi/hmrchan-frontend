export function readFeedCursor(
  page: { has_more: boolean; next_cursor?: string | null },
  seen: ReadonlySet<string>
) {
  if (page.has_more === false) return null
  const next = page.next_cursor
  if (page.has_more !== true || typeof next !== 'string' || !next.trim() || seen.has(next)) {
    throw new Error('Invalid feed cursor')
  }
  return next
}
