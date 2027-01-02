import type { MediaFile, PostListItem, PostDetailResponse } from '@/api/postService'
import type { FavoriteResponse } from '@/api/favoriteService'
import type { Discussion } from '@/api/discussionService'
import type { ScheduleResponse } from '@/api/scheduleService'
import { formatRelativeTime as relativeTime } from '@/utils/date'
import i18n from '@/i18n'
const formatRelativeTime = (date: string) => relativeTime(date, i18n.global.t)
import {
  extractMediaIdFromUrl,
  getMediaStreamUrl,
  getMediaThumbnailUrl,
  isMediaThumbnailUrl,
  normalizeMediaKind,
  normalizeToThumbnailUrl,
  resolveMediaSources,
} from '@/utils/mediaOptimizer'
import { normalizePostDetailGallery } from '@/utils/mediaGallery'
import { normalizeHttpUrl } from '@/utils/security'
import { normalizeToProxyPath } from '@/utils/url'
import { matchesPublicId } from '@/types/publicId'

export interface JournalPost {
  id: string
  title: string
  text: string
  image: string | null
  mediaId?: string | null
  originalImage?: string | null
  videoSrc?: string | null
  author: string
  authorId: string | null
  avatar: string | null
  time: string
  publishedAt?: string
  likes: number | null
  communityLikes?: number | undefined
  liked?: boolean | undefined
  platform: string
  type: string
  tags: string[]
  favoriteId?: string
  editorial?: boolean
}
export interface JournalDiscussion {
  id: string
  title: string
  text: string
  reference?: { id: string; title: string }
  author: string
  category: string
  replies: number
  time: string
  pinned?: boolean
  closed?: boolean
  avatar: string
  tone: string
}
export interface JournalEvent {
  id: string
  // Display labels omit the end time and source time zone. Fixtures have no source.
  readonly calendarSource?: ScheduleResponse
  title: string
  day: number
  month: number
  date: string
  week: string
  time: string
  allDay?: boolean
  venue: string
  type: string
  tone: string
  description: string
  url: string | null
}
export const platforms: Record<string, string> = {
  all: '全部',
  instagram: 'Instagram',
  youtube: 'YouTube',
  x: 'X',
  official: '官方',
  tiktok: 'TikTok',
  bilibili: 'Bilibili',
}
export const contentTypes = ['全部', '写真', '文字', '节目', '出演', '应援']

export function journalFileSources(file: MediaFile) {
  const sources = resolveMediaSources({ ...file, media_id: file.id })
  return {
    streamUrl: sources.streamUrl ?? getMediaStreamUrl(file.id),
    posterUrl: sources.posterUrl ?? getMediaThumbnailUrl(file.id, 'large'),
  }
}

function journalMedia(post: PostListItem | PostDetailResponse | FavoriteResponse['post']) {
  const files =
    post && 'media_files' in post ? normalizePostDetailGallery(post).media_files : undefined
  const primaryKind = normalizeMediaKind(post?.media_type)
  const stream = normalizeHttpUrl(normalizeToProxyPath(post?.stream_url))
  const sourceStream = stream && !isMediaThumbnailUrl(stream) ? stream : null
  const streamId = extractMediaIdFromUrl(sourceStream)
  const declaredId = post?.media_id?.trim()
  const requestedId = streamId || declaredId
  // A refreshed album may no longer contain the item advertised by its summary.
  const file =
    (streamId && files?.find(({ id }) => matchesPublicId(id, streamId))) ||
    (declaredId && files?.find(({ id }) => matchesPublicId(id, declaredId))) ||
    (!requestedId && files?.find((item) => item.file_type === primaryKind)) ||
    files?.[0]
  const kind = file?.file_type ?? primaryKind
  const mediaId = file?.id || requestedId
  const sources = file && journalFileSources(file)
  const matchesSummary =
    !file ||
    ((!requestedId || matchesPublicId(file.id, requestedId)) &&
      (primaryKind === 'unknown' || primaryKind === kind))
  // A standalone thumbnail can have its own ID unrelated to any video file.
  const sourceId = mediaId || (kind === 'image' ? extractMediaIdFromUrl(post?.thumbnail_url) : null)
  const source =
    (matchesSummary && sourceStream) ||
    sources?.streamUrl ||
    (sourceId ? getMediaStreamUrl(sourceId) : null)
  const image =
    (matchesSummary && normalizeToThumbnailUrl(post?.thumbnail_url, 'large')) ||
    sources?.posterUrl ||
    (mediaId ? getMediaThumbnailUrl(mediaId, 'large') : null)
  return {
    image,
    mediaId: kind !== 'unknown' && mediaId ? mediaId : null,
    originalImage: kind === 'image' ? source : null,
    videoSrc: kind === 'video' ? source : null,
    type: kind === 'video' ? '节目' : image ? '写真' : '文字',
  }
}

export function postModel(post: PostListItem | PostDetailResponse): JournalPost {
  const content = 'content' in post ? post.content : post.description
  return {
    id: post.id,
    title: post.title || content?.slice(0, 100) || '动态',
    text: content || post.description || '',
    ...journalMedia(post),
    author: post.author_name || post.author_username || '',
    authorId: post.author_id || null,
    avatar: post.author_avatar_url ?? null,
    time: post.published_at ? formatRelativeTime(post.published_at) : '',
    publishedAt: post.published_at || post.created_at || '',
    likes: post.like_count || 0,
    communityLikes: post.community_like_count,
    liked: post.is_liked,
    platform: post.platform === 'twitter' ? 'x' : post.platform,
    tags: post.tags || [],
  }
}
export function favoriteModel(
  favorite: FavoriteResponse,
  detail?: PostDetailResponse
): JournalPost {
  const post = favorite.post
  if (detail) {
    return {
      ...postModel(detail),
      favoriteId: favorite.id,
      text: favorite.notes || detail.description || '',
      tags: favorite.tags ?? detail.tags ?? [],
      time: formatRelativeTime(favorite.created_at),
      publishedAt: favorite.created_at,
    }
  }
  return {
    id: favorite.post_id,
    favoriteId: favorite.id,
    title: post?.title || '已收藏动态',
    text: favorite.notes || '',
    ...journalMedia(post),
    author: post?.author_name || favorite.author?.username || '',
    authorId: favorite.author?.id || null,
    avatar: null,
    time: formatRelativeTime(favorite.created_at),
    publishedAt: favorite.created_at,
    likes: null,
    platform: post?.platform === 'twitter' ? 'x' : post?.platform || 'official',
    tags: favorite.tags || [],
  }
}
export const discussionCategories: ReadonlyMap<string, string> = new Map(
  Object.entries({
    general: '日常闲聊',
    question: '提问',
    sharing: '分享',
    feedback: '反馈',
  } satisfies Record<Discussion['category'], string>)
)

export function discussionModel(item: Discussion): JournalDiscussion {
  const reference = item.referenced_post
  return {
    id: item.id,
    title: item.title,
    text: item.content,
    ...(reference ? { reference: { id: reference.id, title: reference.title.trim() } } : {}),
    author: item.author.username,
    category: discussionCategories.get(item.category) ?? '日常闲聊',
    replies: item.comments_count,
    time: formatRelativeTime(item.created_at),
    pinned: Boolean(item.is_pinned),
    closed: Boolean(item.is_closed),
    avatar: item.author.username.slice(0, 1),
    tone: '',
  }
}
export function eventModel(item: ScheduleResponse): JournalEvent {
  const date = new Date(item.start_date)
  const day =
    item.display_day ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(date)
  return {
    id: item.id,
    calendarSource: item,
    title: item.title,
    day: Number(day.slice(-2)),
    month: Number(day.slice(5, 7)),
    date: day,
    week: new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', weekday: 'short' }).format(
      new Date(day)
    ),
    time: item.is_all_day
      ? '全天'
      : new Intl.DateTimeFormat('zh-CN', {
          timeZone: 'Asia/Taipei',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(date),
    allDay: item.is_all_day,
    venue: item.venue || '',
    type: { live: 'LIVE', media: 'MEDIA', birth: 'BIRTHDAY', other: 'EVENT' }[item.category],
    tone: item.category === 'live' ? 'purple' : 'green',
    description: (item.description || '').replace(/<\/?br\s*\/?>/gi, '\n').trim(),
    url: item.event_url || item.source_url || null,
  }
}
