import type { CursorCollectionResponse } from '@/api/client'

export function normalizeFeedPage<T extends { id: string }>(
  page: Partial<CursorCollectionResponse<T>>,
  cursor?: string | null
): CursorCollectionResponse<T> {
  if (!Array.isArray(page?.items)) throw new Error('Invalid feed page')
  for (const item of page.items) {
    if (typeof item?.id !== 'string' || !item.id.trim()) throw new Error('Invalid feed page')
  }

  const next = page.next_cursor ?? null
  // Only a first request without pagination metadata can be a legacy single-page list.
  const legacy = cursor == null && next === null && !Object.hasOwn(page, 'has_more')
  const more = legacy ? false : page.has_more
  if (typeof more !== 'boolean' || (next !== null && typeof next !== 'string')) {
    throw new Error('Invalid feed page')
  }
  return { ...page, items: page.items, next_cursor: next, has_more: more }
}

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

// Profile and inbox pages can omit the final cursor even when has_more is true.
export function readOptionalFeedCursor(
  page: CursorCollectionResponse<unknown>,
  seen: ReadonlySet<string>
) {
  if (!Array.isArray(page.items) || typeof page.has_more !== 'boolean') {
    throw new Error('Invalid feed page')
  }
  return page.next_cursor == null ? null : readFeedCursor(page, seen)
}
