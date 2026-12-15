import type { FavoriteResponse } from '@/api/favoriteService'
import type { BrowsingHistoryItem } from '@/api/historyService'
import { extractMediaIdFromUrl } from '@/utils/mediaOptimizer'

export interface ProfilePreviewModel {
  id: string
  title: string
  authorName?: string | undefined
  thumbnailUrl?: string | null
  target: string
}

export interface PostPreviewModel extends ProfilePreviewModel {
  postId: string
  mediaId?: string | null
}

interface AuthorPreviewModel extends ProfilePreviewModel {
  authorId: string
}

export interface HistoryPreviewRecord {
  id: string
  viewedAt: string
  preview: PostPreviewModel | AuthorPreviewModel
}

function buildPostTarget(
  postId: string,
  thumbnailUrl?: string | null
): { target: string; mediaId: string | null } {
  const mediaId = thumbnailUrl ? extractMediaIdFromUrl(thumbnailUrl) : null
  return {
    target: mediaId ? `/post/${postId}?mediaId=${mediaId}` : `/post/${postId}`,
    mediaId,
  }
}

function normalizeTitle(candidate?: string | null, fallbackTitle?: string): string {
  return candidate?.trim() || fallbackTitle || 'Untitled post'
}

export function buildFavoritePostPreview(
  favorite: FavoriteResponse,
  fallbackTitle?: string
): PostPreviewModel {
  const postId = favorite.post_id || favorite.post?.id || ''
  const thumbnailUrl = favorite.post?.thumbnail_url ?? null
  const { target, mediaId } = buildPostTarget(postId, thumbnailUrl)

  return {
    id: favorite.id,
    postId,
    title: normalizeTitle(favorite.post?.title, fallbackTitle),
    authorName: favorite.post?.author_name?.trim() || undefined,
    thumbnailUrl,
    mediaId,
    target,
  }
}

export function buildHistoryPostPreview(
  item: BrowsingHistoryItem,
  fallbackTitle?: string
): HistoryPreviewRecord {
  const id = String(item.id)
  const viewedAt =
    (typeof item.created_at === 'string' && item.created_at.trim()) || item.viewed_at || ''
  if (item.content_type === 'author') {
    const authorId = item.content_uuid
    return {
      id,
      viewedAt,
      preview: {
        id,
        authorId,
        title:
          item.content_preview?.author_name?.trim() ||
          item.author_name?.trim() ||
          item.content_preview?.title?.trim() ||
          fallbackTitle ||
          'Author',
        thumbnailUrl: item.content_preview?.thumbnail_url ?? null,
        target: `/author/${encodeURIComponent(authorId)}`,
      },
    }
  }

  const postId = item.content_uuid || item.post_id || ''
  const title = normalizeTitle(item.content_preview?.title ?? item.post_title, fallbackTitle)
  const thumbnailUrl = item.content_preview?.thumbnail_url ?? item.post_thumbnail_url ?? null
  const authorName = item.content_preview?.author_name ?? item.author_name ?? undefined
  const { target, mediaId } = buildPostTarget(postId, thumbnailUrl)

  return {
    id,
    viewedAt,
    preview: {
      id,
      postId,
      title,
      authorName: authorName?.trim() || undefined,
      thumbnailUrl,
      mediaId,
      target,
    },
  }
}
