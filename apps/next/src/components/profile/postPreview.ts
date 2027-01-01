import type { FavoriteResponse } from '@/api/favoriteService'
import type { BrowsingHistoryItem } from '@/api/historyService'
import { matchesPublicId } from '@/types/publicId'
import { resolveMediaSources, type MediaSourceLike } from '@/utils/mediaOptimizer'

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
  mediaType?: string | null
  streamUrl?: string | null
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
  media: MediaSourceLike
): Pick<PostPreviewModel, 'target' | 'mediaId' | 'mediaType' | 'streamUrl' | 'thumbnailUrl'> {
  const resolved = resolveMediaSources(media)
  const { mediaId } = resolved
  const query = mediaId ? '?' + new URLSearchParams({ mediaId }).toString() : ''
  return {
    target: `/post/${postId}${query}`,
    mediaId,
    mediaType: media.media_type ?? null,
    streamUrl: resolved.streamUrl,
    thumbnailUrl: resolved.displayUrl,
  }
}

function normalizeTitle(candidate?: string | null, fallbackTitle?: string): string {
  return candidate?.trim() || fallbackTitle || 'Untitled post'
}

export function getLinkedFavoritePost(favorite: FavoriteResponse): FavoriteResponse['post'] {
  const post = favorite.post
  return matchesPublicId(post?.id, favorite.post_id || post?.id || '') ? post : undefined
}

export function buildFavoritePostPreview(
  favorite: FavoriteResponse,
  fallbackTitle?: string
): PostPreviewModel {
  const post = getLinkedFavoritePost(favorite)
  const postId = favorite.post_id || post?.id || ''
  const mediaTarget = buildPostTarget(postId, {
    media_id: post?.media_id,
    media_type: post?.media_type,
    stream_url: post?.stream_url,
    thumbnail_url: post?.thumbnail_url,
  })

  return {
    id: favorite.id,
    postId,
    title: normalizeTitle(post?.title, fallbackTitle),
    authorName: post?.author_name?.trim() || undefined,
    ...mediaTarget,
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
  const authorName = item.content_preview?.author_name ?? item.author_name ?? undefined
  const mediaTarget = buildPostTarget(postId, {
    media_id: item.content_preview?.media_id?.trim() || item.post_media_id,
    media_type: item.content_preview?.media_type?.trim() || item.post_media_type,
    stream_url: item.content_preview?.stream_url?.trim() || item.post_stream_url,
    thumbnail_url: item.content_preview?.thumbnail_url?.trim() || item.post_thumbnail_url,
  })

  return {
    id,
    viewedAt,
    preview: {
      id,
      postId,
      title,
      authorName: authorName?.trim() || undefined,
      ...mediaTarget,
    },
  }
}
