import { normalizePostExternalLinks, type PostListItem } from '@/api/postService'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import { getRandomHex } from '@/utils/crypto'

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

type NavigationItem = { id: string; item: PostIdSource }
type StoredContext = PostNavigationContext & { postList?: string }
type PendingVisit = { context: StoredContext & { postList: string }; items: NavigationItem[] }
type CachedSummary = PostListItem & { cachedAt: number }

const STORAGE_KEY = 'post-navigation-context'
const SUMMARY_STORAGE_KEY = 'post-navigation-summaries'
const MAX_IDS = 200
const MAX_CONTEXTS = 4
// Reserve space for the current window and one previous window.
const MAX_SUMMARIES = MAX_IDS * 2
const EXPIRY_MS = 30 * 60 * 1000

// A cancelled navigation never reaches the detail page. Only a matching
// history entry may move this one pending visit into the four saved lists.
let pendingVisit: PendingVisit | undefined

function isFreshTimestamp(timestamp: unknown, now: number): timestamp is number {
  return (
    typeof timestamp === 'number' &&
    Number.isFinite(timestamp) &&
    timestamp <= now &&
    now - timestamp <= EXPIRY_MS
  )
}

function normalizeNavigationItems(items: PostIdSource[]): NavigationItem[] {
  const entries: NavigationItem[] = []
  for (const item of items) {
    const id = item.id ?? item.uuid ?? item.post_id
    if (typeof id === 'string' && id.trim()) entries.push({ id, item })
  }
  return entries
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

function normalizePostSummary({ id, item }: NavigationItem): PostListItem | null {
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

function readStoredPostNavigationSummaries(now: number): Map<string, CachedSummary> {
  const summaries = new Map<string, CachedSummary>()
  const raw = sessionStorage.getItem(SUMMARY_STORAGE_KEY)
  if (!raw) return summaries

  let parsed: {
    timestamp?: number
    items?: Record<string, PostListItem & { cachedAt?: number }>
  }
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    console.warn('[postNavigation] Discarding invalid summary cache')
    sessionStorage.removeItem(SUMMARY_STORAGE_KEY)
    return summaries
  }
  if (!isFreshTimestamp(parsed?.timestamp, now)) {
    sessionStorage.removeItem(SUMMARY_STORAGE_KEY)
    return summaries
  }

  if (!parsed.items || typeof parsed.items !== 'object' || Array.isArray(parsed.items))
    return summaries
  for (const [id, summary] of Object.entries(parsed.items)) {
    if (!matchesPublicId(summary?.id, id)) continue
    // Older sessions stored only a timestamp for the whole list.
    const cachedAt = summary.cachedAt ?? parsed.timestamp
    if (isFreshTimestamp(cachedAt, now)) {
      summaries.set(publicIdKey(id), { ...summary, cachedAt })
    }
  }
  return summaries
}

function storePostNavigationSummaries(items: NavigationItem[], timestamp: number): void {
  const history = readStoredPostNavigationSummaries(timestamp)
  const current = new Map<string, CachedSummary>()
  for (const entry of items) {
    const summary = normalizePostSummary(entry)
    const cached = history.get(publicIdKey(entry.id))
    if (summary) current.set(publicIdKey(entry.id), { ...summary, cachedAt: timestamp })
    else if (cached) current.set(publicIdKey(entry.id), cached)
    history.delete(publicIdKey(entry.id))
  }
  if (!current.size) return

  const recent = [...history.values()].sort((a, b) => b.cachedAt - a.cachedAt)
  for (const summary of recent) {
    if (current.size >= MAX_SUMMARIES) break
    current.set(publicIdKey(summary.id), summary)
  }

  sessionStorage.setItem(
    SUMMARY_STORAGE_KEY,
    JSON.stringify({ timestamp, items: Object.fromEntries(current) })
  )
}

function parseContext(value: unknown, now: number): StoredContext | null {
  if (!value || typeof value !== 'object') return null
  const { ids, index, source, timestamp, postList } = value as Partial<StoredContext>
  if (
    !Array.isArray(ids) ||
    ids.length > MAX_IDS ||
    !ids.every((id) => typeof id === 'string' && !!id.trim()) ||
    typeof index !== 'number' ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= ids.length ||
    !isFreshTimestamp(timestamp, now)
  )
    return null

  return {
    ids,
    index,
    timestamp,
    ...(typeof source === 'string' && source ? { source } : {}),
    ...(typeof postList === 'string' && postList ? { postList } : {}),
  }
}

function readContexts(now: number): StoredContext[] {
  const raw = sessionStorage.getItem(STORAGE_KEY)
  if (!raw) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    sessionStorage.removeItem(STORAGE_KEY)
    return []
  }

  // A previous client stored just the latest window, without a history key.
  const windows: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
  const contexts = windows
    .slice(0, MAX_CONTEXTS)
    .map((item) => parseContext(item, now))
    .filter((item) => item !== null)
  if (!contexts.length) sessionStorage.removeItem(STORAGE_KEY)
  return contexts
}

function findContext(contexts: StoredContext[], postList?: string) {
  return postList === undefined ? contexts[0] : contexts.find((item) => item.postList === postList)
}

export function storePostNavigationContext(
  items: PostIdSource[],
  currentId: string,
  source?: string
): { postList: string } | undefined {
  pendingVisit = undefined
  try {
    if (typeof sessionStorage === 'undefined') return

    const entries = normalizeNavigationItems(items)
    const currentIndex = entries.findIndex(({ id }) => matchesPublicId(id, currentId))
    if (currentIndex < 0) return

    let start = 0
    let end = entries.length

    if (entries.length > MAX_IDS) {
      const halfWindow = Math.floor(MAX_IDS / 2)
      start = Math.max(0, currentIndex - halfWindow)
      end = Math.min(entries.length, start + MAX_IDS)
      start = Math.max(0, end - MAX_IDS)
    }

    const trimmedItems = entries.slice(start, end)
    const timestamp = Date.now()

    const postList = getRandomHex(16)
    const context = {
      postList,
      ids: trimmedItems.map(({ id }) => id),
      index: currentIndex - start,
      ...(source ? { source } : {}),
      timestamp,
    }

    pendingVisit = { context, items: trimmedItems }
    return { postList }
  } catch (error) {
    console.warn('[postNavigation] Failed to store context:', error)
    return undefined
  }
}

function saveVisit({ context, items }: PendingVisit, now: number) {
  if (!isFreshTimestamp(context.timestamp, now)) return null
  const previous = readContexts(now).slice(0, MAX_CONTEXTS - 1)
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([context, ...previous]))
  } catch (error) {
    sessionStorage.removeItem(STORAGE_KEY)
    throw error
  }
  try {
    storePostNavigationSummaries(items, now)
  } catch (error) {
    console.warn('[postNavigation] Failed to store summaries:', error)
  }
  return context
}

export function getPostNavigationContext(postList?: string): PostNavigationContext | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const visit = pendingVisit
    if (visit && postList === visit.context.postList) {
      pendingVisit = undefined
      return saveVisit(visit, Date.now())
    }
    return findContext(readContexts(Date.now()), postList) ?? null
  } catch (error) {
    console.warn('[postNavigation] Failed to load context:', error)
    return null
  }
}

export function getPostNavigationSummary(postId: string): PostListItem | null {
  try {
    if (!postId || typeof sessionStorage === 'undefined') return null

    const item = readStoredPostNavigationSummaries(Date.now()).get(publicIdKey(postId))
    return item ? normalizePostSummary({ id: postId, item }) : null
  } catch (error) {
    console.warn('[postNavigation] Failed to load summary:', error)
    return null
  }
}

export function updatePostNavigationIndex(nextIndex: number, postList?: string): void {
  if (!Number.isInteger(nextIndex)) return
  try {
    if (typeof sessionStorage === 'undefined') return
    const now = Date.now()
    const contexts = readContexts(now)
    const context = findContext(contexts, postList)
    if (!context || nextIndex < 0 || nextIndex >= context.ids.length) return
    context.index = nextIndex
    context.timestamp = now
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(contexts))
  } catch (error) {
    console.warn('[postNavigation] Failed to update context:', error)
  }
}

export function clearPostNavigationContext(): void {
  pendingVisit = undefined
  try {
    if (typeof sessionStorage === 'undefined') return

    sessionStorage.removeItem(STORAGE_KEY)
    sessionStorage.removeItem(SUMMARY_STORAGE_KEY)
  } catch (error) {
    console.warn('[postNavigation] Failed to clear context:', error)
  }
}

registerPrivateSessionReset(clearPostNavigationContext)
