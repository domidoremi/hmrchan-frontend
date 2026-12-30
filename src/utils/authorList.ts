import type { AuthorListItem } from '@/api/authorService'
import type { CursorCollectionResponse } from '@/api/client'
import { normalizeFeedPage } from './feedCursor'

type AuthorSource = 'directory' | 'search'

function hasAuthorCardFields(author: AuthorListItem, source: AuthorSource) {
  // Search can return sparse rows. Supplied fields must still be safe for the same card.
  const sparse = source === 'search'
  return (
    (typeof author.platform === 'string' || (sparse && author.platform === undefined)) &&
    (typeof author.username === 'string' || (sparse && author.username === undefined)) &&
    (typeof author.is_verified === 'boolean' || (sparse && author.is_verified === undefined)) &&
    [author.avatar_url, author.display_name, author.name, author.description].every(
      (value) => value == null || typeof value === 'string'
    )
  )
}

export function normalizeAuthorPage(
  response: CursorCollectionResponse<AuthorListItem>,
  cursor: string | null | undefined,
  source: AuthorSource
) {
  const page = normalizeFeedPage(response, cursor)
  if (!page.items.every((item) => hasAuthorCardFields(item, source)))
    throw new Error('Invalid author item')
  return page
}

export function isCachedAuthorList(items: unknown): items is AuthorListItem[] {
  if (!Array.isArray(items)) return false
  for (const item of items) {
    if (
      typeof item?.id !== 'string' ||
      !item.id.trim() ||
      !hasAuthorCardFields(item, 'directory')
    ) {
      return false
    }
  }
  return true
}
