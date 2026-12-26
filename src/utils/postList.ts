import type { CursorCollectionResponse } from '@/api/client'
import type { PostListItem, RawPostListItem } from '@/api/postService'
import { normalizeFeedPage } from './feedCursor'

function hasPostCardFields(post: RawPostListItem): boolean {
  // Older and search results may be sparse. Check supplied values before rendering or sorting.
  return (
    [
      post.platform,
      post.post_type,
      post.media_type,
      post.stream_url,
      post.thumbnail_url,
      post.author_avatar_url,
      post.author_name,
      post.author_username,
      post.title,
      post.content,
      post.description,
      post.published_at,
    ].every((value) => value == null || typeof value === 'string') &&
    [post.like_count, post.view_count].every((value) => value == null || Number.isFinite(value)) &&
    (post.tags == null ||
      (Array.isArray(post.tags) && post.tags.every((tag) => typeof tag === 'string')))
  )
}

export function normalizePostPage<T extends RawPostListItem>(
  response: Partial<CursorCollectionResponse<T>>,
  cursor: string | null | undefined
) {
  const page = normalizeFeedPage(response, cursor)
  if (!page.items.every(hasPostCardFields)) throw new Error('Invalid post item')
  return page
}

export function isCachedPostList(items: unknown): items is PostListItem[] {
  if (!Array.isArray(items)) return false
  for (const item of items) {
    if (typeof item?.id !== 'string' || !item.id.trim() || !hasPostCardFields(item)) return false
  }
  return true
}
