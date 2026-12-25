import type { FavoriteResponse } from '@/api/favoriteService'
import type { BrowsingHistoryItem } from '@/api/historyService'
import { matchesPublicId } from '@/types/publicId'
import {
  extractMediaIdFromUrl,
  getMediaStreamUrl,
  getMediaThumbnailUrl,
} from '@/utils/mediaOptimizer'
import { normalizeToProxyPath } from '@/utils/url'

export interface PostPreviewModel {
  id: string
  postId: string
  title: string
  authorName?: string | undefined
  thumbnailUrl?: string | null
  mediaId?: string | null
  target: string
}

export interface HistoryPreviewRecord {
  id: string
  viewedAt: string
  preview: PostPreviewModel
}

function buildPostTarget(
  postId: string,
  media: {
    media_id?: string | null | undefined
    media_type?: string | null | undefined
    stream_url?: string | null | undefined
    thumbnail_url?: string | null | undefined
  }
): { target: string; mediaId: string | null; thumbnailUrl: string | null } {
  const kind = media.media_type?.trim().toLowerCase() ?? ''
  const streamUrl = normalizeToProxyPath(media.stream_url)
  const explicitThumbnail = normalizeToProxyPath(media.thumbnail_url)
  const isImage = kind === 'image' || kind.startsWith('image/')
  const isVideo = kind === 'video' || kind.startsWith('video/')
  const mediaId =
    media.media_id?.trim() ||
    extractMediaIdFromUrl(streamUrl) ||
    extractMediaIdFromUrl(explicitThumbnail) ||
    null
  const thumbnailUrl =
    explicitThumbnail ||
    (isImage ? (mediaId ? getMediaStreamUrl(mediaId) : streamUrl) : null) ||
    (isVideo && mediaId ? getMediaThumbnailUrl(mediaId, 'large') : null)
  return {
    target: mediaId ? `/post/${postId}?mediaId=${mediaId}` : `/post/${postId}`,
    mediaId,
    thumbnailUrl,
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
  const { target, mediaId, thumbnailUrl } = buildPostTarget(postId, {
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
    thumbnailUrl,
    mediaId,
    target,
  }
}

export function buildHistoryPostPreview(
  item: BrowsingHistoryItem & {
    content_preview?: {
      title?: string
      media_id?: string | null
      media_type?: string | null
      stream_url?: string | null
      thumbnail_url?: string | null
      author_name?: string | null
    } | null
  },
  fallbackTitle?: string
): HistoryPreviewRecord {
  const postId = item.content_uuid || item.post_id || ''
  const title = normalizeTitle(item.content_preview?.title ?? item.post_title, fallbackTitle)
  const authorName = item.content_preview?.author_name ?? item.author_name ?? undefined
  const { target, mediaId, thumbnailUrl } = buildPostTarget(postId, {
    media_id: item.content_preview?.media_id?.trim() || item.post_media_id,
    media_type: item.content_preview?.media_type?.trim() || item.post_media_type,
    stream_url: item.content_preview?.stream_url?.trim() || item.post_stream_url,
    thumbnail_url: item.content_preview?.thumbnail_url?.trim() || item.post_thumbnail_url,
  })

  return {
    id: String(item.id),
    viewedAt: item.created_at ?? item.viewed_at ?? '',
    preview: {
      id: String(item.id),
      postId,
      title,
      authorName: authorName?.trim() || undefined,
      thumbnailUrl,
      mediaId,
      target,
    },
  }
}
