import type { CursorCollectionResponse } from '@/api'
import type { AuthorListItem, ListAuthorsParams } from '@/api/authorService'
import { publicIdKey } from '@/types/publicId'
import { mergeById } from '@/utils/mergeById'
export { isCachedAuthorList } from '@/utils/authorList'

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
  const cursor = response.next_cursor
  const nextCursor =
    response.has_more && typeof cursor === 'string' && cursor.trim() ? cursor : null
  return {
    nextCursor,
    hasMore: nextCursor !== null,
  }
}

export function mergeUniqueAuthorsById(
  existing: AuthorListItem[],
  incoming: AuthorListItem[]
): AuthorListItem[] {
  return mergeById(existing, incoming, publicIdKey)
}
