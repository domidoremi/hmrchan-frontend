import { normalizePostExternalLinks, type PostListItem } from '@/api/postService'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import { optionalSessionStorage } from '@/utils/optionalStorage'

export interface PostNavigationContext {
  ids: string[]
  index: number
  source?: string
  timestamp: number
}

type PostIdSource = {
  id?: string | null
  uuid?: string | null
  post_id?: string | null
}

const STORAGE_KEY = 'post-navigation-context-v2'
const SUMMARY_STORAGE_KEY = 'post-navigation-summaries-v2'
const MAX_IDS = 200
const EXPIRY_MS = 30 * 60 * 1000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPostId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isNavigationIndex(index: unknown, length: number): index is number {
  return typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 && index < length
}

function extractPostId(item: PostIdSource): string | null {
  const id = item.id ?? item.uuid ?? item.post_id
  return isPostId(id) ? id : null
}

function normalizeNavigationItems(items: PostIdSource[]) {
  return items.flatMap((item) => {
    const id = extractPostId(item)
    return id ? [{ id, item }] : []
  })
}

function normalizeNullableString(value: unknown): string | null | undefined {
  if (typeof value === 'string') return value
  if (value === null) return null
  return undefined
}

function normalizeOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function normalizeOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function normalizeTags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((tag): tag is string => typeof tag === 'string')
}

function hasSummaryShape(candidate: Partial<PostListItem>): boolean {
  return Boolean(
    typeof candidate.platform === 'string' ||
    typeof candidate.title === 'string' ||
    typeof candidate.content === 'string' ||
    typeof candidate.description === 'string' ||
    typeof candidate.media_id === 'string' ||
    typeof candidate.media_type === 'string' ||
    typeof candidate.stream_url === 'string' ||
    typeof candidate.thumbnail_url === 'string' ||
    typeof candidate.author_name === 'string'
  )
}

function normalizePostSummary(item: PostIdSource): PostListItem | null {
  const id = extractPostId(item)
  if (!id) return null

  const candidate = item as Partial<PostListItem>
  if (!hasSummaryShape(candidate)) return null

  const summary: PostListItem = {
    id,
    platform: normalizeOptionalString(candidate.platform) ?? 'unknown',
    view_count: normalizeOptionalNumber(candidate.view_count) ?? 0,
    like_count: normalizeOptionalNumber(candidate.like_count) ?? 0,
    comment_count: normalizeOptionalNumber(candidate.comment_count) ?? 0,
    media_count: normalizeOptionalNumber(candidate.media_count) ?? 0,
    duration:
      typeof candidate.duration === 'number' && Number.isFinite(candidate.duration)
        ? candidate.duration
        : null,
    external_links: normalizePostExternalLinks(candidate.external_links, id),
  }

  const optionalValues = {
    platform_post_id: normalizeOptionalString(candidate.platform_post_id),
    post_url: normalizeOptionalString(candidate.post_url),
    post_type: normalizeOptionalString(candidate.post_type),
    media_id: normalizeNullableString(candidate.media_id),
    media_type: normalizeNullableString(candidate.media_type),
    stream_url: normalizeNullableString(candidate.stream_url),
    title: normalizeNullableString(candidate.title),
    content: normalizeNullableString(candidate.content),
    thumbnail_url: normalizeNullableString(candidate.thumbnail_url),
    thumbnail_width: normalizeOptionalNumber(candidate.thumbnail_width) ?? null,
    thumbnail_height: normalizeOptionalNumber(candidate.thumbnail_height) ?? null,
    published_at: normalizeNullableString(candidate.published_at),
    file_count: normalizeOptionalNumber(candidate.file_count),
    author_name: normalizeNullableString(candidate.author_name),
    author_id: normalizeNullableString(candidate.author_id),
    description: normalizeOptionalString(candidate.description),
    url: normalizeOptionalString(candidate.url),
    author_username: normalizeOptionalString(candidate.author_username),
    author_avatar_url: normalizeNullableString(candidate.author_avatar_url),
    original_author_id: normalizeNullableString(candidate.original_author_id),
    original_author_name: normalizeNullableString(candidate.original_author_name),
    original_author_username: normalizeNullableString(candidate.original_author_username),
    original_author_avatar_url: normalizeNullableString(candidate.original_author_avatar_url),
    scraped_at: normalizeOptionalString(candidate.scraped_at),
    created_at: normalizeOptionalString(candidate.created_at),
    tags: normalizeTags(candidate.tags),
  } satisfies { [K in keyof PostListItem]?: Required<PostListItem>[K] | undefined }

  Object.assign(
    summary,
    Object.fromEntries(Object.entries(optionalValues).filter(([, value]) => value !== undefined))
  )
  return summary
}

function readStoredHint(key: string) {
  const raw = optionalSessionStorage.getItem(key)
  if (raw === null) return null

  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    value = null
  }
  if (isRecord(value)) {
    const timestamp = value['timestamp']
    const now = Date.now()
    if (typeof timestamp === 'number' && timestamp <= now && now - timestamp <= EXPIRY_MS) {
      return { value, timestamp }
    }
  }
  optionalSessionStorage.removeItem(key)
  return null
}

function readStoredPostNavigationSummaries(requestedId?: string): Map<string, PostListItem> | null {
  const hint = readStoredHint(SUMMARY_STORAGE_KEY)
  if (!hint) return null
  const items = hint.value['items']
  if (!isRecord(items)) {
    optionalSessionStorage.removeItem(SUMMARY_STORAGE_KEY)
    return null
  }

  // Older sessions used the original spelling of each UUID as the storage key.
  const summaries = new Map<string, PostListItem>()
  for (const [id, value] of Object.entries(items)) {
    if (requestedId !== undefined && !matchesPublicId(id, requestedId)) continue
    if (!isRecord(value) || !matchesPublicId(value['id'], id)) continue
    const summary = normalizePostSummary(value)
    if (summary) summaries.set(publicIdKey(id), summary)
  }
  return summaries
}

function storePostNavigationSummaries(items: PostIdSource[], timestamp: number): void {
  const recentSummaries = readStoredPostNavigationSummaries() ?? new Map<string, PostListItem>()
  let changed = false
  for (const item of items) {
    const summary = normalizePostSummary(item)
    if (!summary) continue
    const key = publicIdKey(summary.id)
    recentSummaries.delete(key)
    recentSummaries.set(key, summary)
    changed = true
  }
  if (!changed) return

  optionalSessionStorage.setItem(
    SUMMARY_STORAGE_KEY,
    JSON.stringify({
      timestamp,
      items: Object.fromEntries([...recentSummaries].slice(-MAX_IDS)),
    })
  )
}

export function storePostNavigationContext(
  items: PostIdSource[],
  currentId: string,
  source?: string
): void {
  try {
    const navigationItems = normalizeNavigationItems(items)
    const ids = navigationItems.map(({ id }) => id)
    if (ids.length === 0) return

    const currentIndex = ids.findIndex((id) => matchesPublicId(id, currentId))
    if (currentIndex < 0) return

    let start = 0
    let end = ids.length

    if (ids.length > MAX_IDS) {
      const halfWindow = Math.floor(MAX_IDS / 2)
      start = Math.max(0, currentIndex - halfWindow)
      end = Math.min(ids.length, start + MAX_IDS)
      start = Math.max(0, end - MAX_IDS)
    }

    const trimmedIds = ids.slice(start, end)
    const trimmedItems = navigationItems.slice(start, end).map(({ item }) => item)
    const timestamp = Date.now()

    const context: PostNavigationContext = {
      ids: trimmedIds,
      index: currentIndex - start,
      ...(source ? { source } : {}),
      timestamp,
    }

    optionalSessionStorage.setItem(STORAGE_KEY, JSON.stringify(context))
    storePostNavigationSummaries(trimmedItems, timestamp)
  } catch (error) {
    console.warn('[postNavigation] Failed to store context:', error)
  }
}

export function getPostNavigationContext(): PostNavigationContext | null {
  const hint = readStoredHint(STORAGE_KEY)
  if (!hint) return null
  const { ids, index, source } = hint.value
  if (
    !Array.isArray(ids) ||
    ids.length > MAX_IDS ||
    !ids.every(isPostId) ||
    !isNavigationIndex(index, ids.length)
  ) {
    optionalSessionStorage.removeItem(STORAGE_KEY)
    return null
  }
  return {
    ids,
    index,
    ...(typeof source === 'string' && source ? { source } : {}),
    timestamp: hint.timestamp,
  }
}

export function getPostNavigationSummary(postId: string): PostListItem | null {
  if (!postId) return null

  try {
    const summary = readStoredPostNavigationSummaries(postId)?.get(publicIdKey(postId))
    return summary ? { ...summary, id: postId } : null
  } catch (error) {
    console.warn('[postNavigation] Failed to load summary:', error)
    return null
  }
}

export function updatePostNavigationIndex(nextIndex: number): void {
  const context = getPostNavigationContext()
  if (!context || !isNavigationIndex(nextIndex, context.ids.length)) return

  try {
    const updated: PostNavigationContext = {
      ...context,
      index: nextIndex,
      timestamp: Date.now(),
    }
    optionalSessionStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
  } catch (error) {
    console.warn('[postNavigation] Failed to update context:', error)
  }
}

export function clearPostNavigationContext(): void {
  optionalSessionStorage.removeItem(STORAGE_KEY)
  optionalSessionStorage.removeItem(SUMMARY_STORAGE_KEY)
}
