import type { FavoriteResponse } from '@/api/favoriteService'
import type { BrowsingHistoryItem } from '@/api/historyService'
import { matchesPublicId } from '@/types/publicId'
import {
  isMediaStreamUrl,
  normalizeMediaUrl,
  resolveMediaSources,
  type MediaSourceLike,
} from '@/utils/mediaOptimizer'
import { postMediaPath } from '@/utils/postMediaLink'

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
  // A video's separate cover is useful for the card, not a link to the video.
  const posterOnly =
    resolved.kind === 'video' && !media.media_id?.trim() && !isMediaStreamUrl(media.stream_url)
  const mediaId = posterOnly ? null : resolved.mediaId
  return {
    target: postMediaPath(postId, mediaId),
    mediaId,
    mediaType: media.media_type ?? null,
    streamUrl: posterOnly ? normalizeMediaUrl(media.stream_url) : resolved.streamUrl,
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
  // Mixing two previews field by field can pair a new image with an old target.
  const preview = item.content_preview
  const media = {
    media_id: preview?.media_id?.trim(),
    media_type: preview?.media_type?.trim() || item.post_media_type,
    stream_url: preview?.stream_url?.trim(),
    thumbnail_url: preview?.thumbnail_url?.trim(),
  }
  const mediaTarget = buildPostTarget(
    postId,
    media.media_id || media.stream_url || media.thumbnail_url
      ? media
      : {
          media_id: item.post_media_id,
          media_type: media.media_type,
          stream_url: item.post_stream_url,
          thumbnail_url: item.post_thumbnail_url,
        }
  )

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
