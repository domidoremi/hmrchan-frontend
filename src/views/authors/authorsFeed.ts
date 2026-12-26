import type { CursorCollectionResponse } from '@/api'
import type { AuthorListItem, ListAuthorsParams } from '@/api/authorService'
import { publicIdKey } from '@/types/publicId'
import { mergeById } from '@/utils/mergeById'

export interface AuthorsCursorState {
  nextCursor: string | null
  hasMore: boolean
}

export function buildAuthorsListParams(options: {
  cursor?: string | null
  pageSize: number
}): ListAuthorsParams {
  return {
    cursor: options.cursor ?? null,
    limit: options.pageSize,
  }
}

export function extractAuthorsCursorState(
  response: Pick<CursorCollectionResponse<AuthorListItem>, 'next_cursor' | 'has_more'>
): AuthorsCursorState {
  const nextCursor = response.next_cursor ?? null
  return {
    nextCursor,
    hasMore: Boolean(response.has_more && nextCursor),
  }
}

export function isCachedAuthorList(items: unknown): items is AuthorListItem[] {
  if (!Array.isArray(items)) return false
  for (const item of items) {
    if (
      typeof item?.id !== 'string' ||
      !item.id.trim() ||
      typeof item.platform !== 'string' ||
      typeof item.username !== 'string' ||
      typeof item.is_verified !== 'boolean'
    ) {
      return false
    }
  }
  return true
}

export function mergeUniqueAuthorsById(
  existing: AuthorListItem[],
  incoming: AuthorListItem[]
): AuthorListItem[] {
  return mergeById(existing, incoming, publicIdKey)
}
