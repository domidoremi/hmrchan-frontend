import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { AuthorListItem, AuthorResponse, ListAuthorsParams } from '@/api/authorService'
import type { ListPostsParams, PostDetailResponse, PostListItem } from '@/api/postService'
import { isCachedAuthorList } from '@/utils/authorList'
import { isCachedPostList } from '@/utils/postList'
import { authorCache } from './authorCache'
import { cacheStats } from './cacheStats'
import { CACHE_TTL, generateCacheKey } from './config'
import { getPublicSnapshot, setPublicSnapshot } from './publicSnapshotCache'
import { postCache } from './postCache'
import { isMissingPostDetail, trackPostEntityRefresh } from './postEntityRefresh'

export type PublicCacheSource = 'network' | 'cache' | 'snapshot' | 'fallback'

export interface PublicCacheResult<T> {
  data: T
  source: PublicCacheSource
  stale: boolean
  key: string
}

export interface PublicListCacheResult<T> extends PublicCacheResult<T[]> {
  total: number
  meta?: Record<string, unknown> | undefined
}

export interface PublicCursorListCacheResult<T> extends PublicListCacheResult<T> {
  next_cursor: string | null
  has_more: boolean
}

interface CachedLoadConfig {
  signal?: AbortSignal
}

const PUBLIC_CACHE_VERSION_PREFIX = 'public-content:v1'
const HOME_BOOTSTRAP_SCOPE = 'home/bootstrap'
const postListRefreshes = new Map<string, symbol>()
const postDetailRefreshes = new Map<string, symbol>()
const authorListRefreshes = new Map<string, symbol>()

const PRIVATE_PATH_PATTERNS = [
  /^\/api\/v1\/auth(?:\/|$)/i,
  /^\/api\/v1\/notifications(?:\/|$)/i,
  /^\/api\/v1\/favorites(?:\/|$)/i,
  /^\/api\/v1\/me(?:\/|$)/i,
  /^\/api\/v1\/profile(?:\/|$)/i,
  /^\/api\/v1\/users\/me(?:\/|$)/i,
] as const

function keyFor(scope: string, params: Record<string, unknown> = {}): string {
  return generateCacheKey(`${PUBLIC_CACHE_VERSION_PREFIX}:${scope}`, params)
}

function cursorMeta(meta: Record<string, unknown> | undefined): {
  next_cursor: string | null
  has_more: boolean
} {
  return {
    next_cursor:
      typeof meta?.['next_cursor'] === 'string' || meta?.['next_cursor'] === null
        ? (meta['next_cursor'] as string | null)
        : null,
    has_more: Boolean(meta?.['has_more']),
  }
}

function normalizeListParams(params: ListPostsParams | ListAuthorsParams) {
  return {
    ...params,
    cursor: params.cursor ?? null,
  }
}

function canPersistListPage(page: CursorCollectionResponse<unknown>, cursor: string | null) {
  if (!page.has_more) return true
  const next = page.next_cursor
  return typeof next === 'string' && next.trim() !== '' && next !== cursor
}

function canUseStale(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return false
  if (error instanceof Error && error.name === 'AbortError') return false
  return true
}

async function tryListWrite(write: Promise<void>): Promise<void> {
  try {
    await write
  } catch (error) {
    // Optional persistence must not replace a fresh network page with stale data.
    if (!canUseStale(error)) throw error
  }
}

function isCacheablePublicData(data: unknown): boolean {
  if (data === null || data === undefined) return false
  return typeof data !== 'object' || (!('token' in data) && !('session' in data))
}

export function isPublicCacheableUrl(input: string | URL): boolean {
  const origin = typeof window === 'undefined' ? 'https://hmrchan.local' : window.location.origin
  const url = typeof input === 'string' ? new URL(input, origin) : input
  if (!url.pathname.startsWith('/api/')) return false
  if (PRIVATE_PATH_PATTERNS.some((pattern) => pattern.test(url.pathname))) return false
  return (
    /^\/api\/v1\/posts(?:\/[0-9a-f-]+)?$/i.test(url.pathname) ||
    /^\/api\/v1\/authors(?:\/[0-9a-f-]+)?$/i.test(url.pathname) ||
    /^\/api\/v1\/home(?:\/|$)?/i.test(url.pathname) ||
    /^\/api\/v1\/trends\/summary$/i.test(url.pathname) ||
    /^\/api\/v1\/schedules\/highlights$/i.test(url.pathname) ||
    /^\/api\/v1\/community\/highlights$/i.test(url.pathname) ||
    /^\/api\/v1\/posts\/text\/latest$/i.test(url.pathname)
  )
}

export function shouldBypassPublicCache(config?: RequestConfig): boolean {
  const cacheControl =
    config?.headers instanceof Headers
      ? config.headers.get('Cache-Control')
      : typeof config?.headers === 'object' &&
          config.headers !== null &&
          !Array.isArray(config.headers)
        ? (config.headers as Record<string, string | undefined>)['Cache-Control']
        : null

  return (
    config?.cache === 'no-store' ||
    config?.skipAuth === false ||
    config?.credentials === 'include' ||
    cacheControl === 'no-store'
  )
}

export async function getPublicPostList(
  params: ListPostsParams,
  fetcher: (
    params: ListPostsParams,
    config?: CachedLoadConfig
  ) => Promise<CursorCollectionResponse<PostListItem>>,
  config?: CachedLoadConfig
): Promise<PublicCursorListCacheResult<PostListItem>> {
  config?.signal?.throwIfAborted()
  const normalizedParams = normalizeListParams(params)
  const key = keyFor('post-list', normalizedParams)
  const refreshToken = Symbol(key)
  postListRefreshes.set(key, refreshToken)

  try {
    const cached = await postCache.getList(normalizedParams)
    config?.signal?.throwIfAborted()

    try {
      const response = await fetcher(params, config)
      config?.signal?.throwIfAborted()
      const items = response.items ?? []
      const meta = {
        next_cursor: response.next_cursor ?? null,
        has_more: Boolean(response.has_more),
      }
      if (
        postListRefreshes.get(key) === refreshToken &&
        canPersistListPage(response, normalizedParams.cursor)
      ) {
        await tryListWrite(
          postCache.setList(normalizedParams, items, items.length, undefined, meta)
        )
        config?.signal?.throwIfAborted()
        if (postListRefreshes.get(key) === refreshToken) {
          await tryListWrite(setPublicSnapshot(key, normalizedParams, { items, ...meta }))
          config?.signal?.throwIfAborted()
        }
      }
      cacheStats.recordLayerHit('PUBLIC_POST_LIST', 'network')
      return {
        data: items,
        total: items.length,
        ...meta,
        meta,
        source: 'network',
        stale: false,
        key,
      }
    } catch (error) {
      config?.signal?.throwIfAborted()
      if (!canUseStale(error)) throw error
      if (cached && isCachedPostList(cached.data)) {
        cacheStats.recordStale('PUBLIC_POST_LIST')
        cacheStats.recordFallback('PUBLIC_POST_LIST')
        cacheStats.recordLayerHit('PUBLIC_POST_LIST', 'idb')
        const meta = cursorMeta(cached.meta)
        return {
          data: cached.data,
          total: cached.total,
          meta: cached.meta,
          next_cursor: meta.next_cursor,
          has_more: meta.has_more,
          source: 'cache',
          stale: true,
          key,
        }
      }

      const snapshot = await getPublicSnapshot<CursorCollectionResponse<PostListItem>>(
        key,
        normalizedParams
      )
      config?.signal?.throwIfAborted()
      if (snapshot && isCachedPostList(snapshot.items)) {
        cacheStats.recordFallback('PUBLIC_POST_LIST')
        cacheStats.recordLayerHit('PUBLIC_POST_LIST', 'snapshot')
        return {
          data: snapshot.items,
          total: snapshot.items.length,
          meta: {
            next_cursor: snapshot.next_cursor ?? null,
            has_more: Boolean(snapshot.has_more),
          },
          next_cursor: snapshot.next_cursor ?? null,
          has_more: Boolean(snapshot.has_more),
          source: 'snapshot',
          stale: true,
          key,
        }
      }

      throw error
    }
  } finally {
    if (postListRefreshes.get(key) === refreshToken) postListRefreshes.delete(key)
  }
}

export async function getPublicPostDetail(
  postId: string,
  fetcher: (postId: string, config?: CachedLoadConfig) => Promise<PostDetailResponse>,
  config?: CachedLoadConfig & { isCurrent?: () => boolean; waitForRefresh?: boolean }
): Promise<PublicCacheResult<PostDetailResponse>> {
  const { isCurrent, waitForRefresh = false, ...requestConfig } = config ?? {}
  const assertCurrent = () => {
    requestConfig.signal?.throwIfAborted()
    if (isCurrent && !isCurrent()) {
      throw new DOMException('Post detail request is no longer current', 'AbortError')
    }
  }
  assertCurrent()
  const key = keyFor('post-detail', { postId })
  const refreshToken = Symbol(postId)
  postDetailRefreshes.set(postId, refreshToken)
  const refresh = trackPostEntityRefresh(postId)
  const canUpdate = () => postDetailRefreshes.get(postId) === refreshToken && refresh.isCurrent()

  const refreshAndCache = async () => {
    if (postDetailRefreshes.get(postId) === refreshToken) refresh.start()
    try {
      let fresh: PostDetailResponse
      try {
        fresh = await fetcher(postId, requestConfig)
      } catch (error) {
        assertCurrent()
        if (isMissingPostDetail(error) && canUpdate()) {
          void postCache.deletePostEntity(postId).catch(() => undefined)
        }
        throw error
      }
      assertCurrent()
      if (canUpdate() && isCacheablePublicData(fresh)) {
        await postCache.setPostEntity(postId, fresh)
      }
      return fresh
    } finally {
      refresh.dispose()
      if (postDetailRefreshes.get(postId) === refreshToken) {
        postDetailRefreshes.delete(postId)
      }
    }
  }

  let cached: PostDetailResponse | undefined
  try {
    cached = (await postCache.getPostEntity(postId)) as PostDetailResponse | undefined
    assertCurrent()
  } catch (error) {
    refresh.dispose()
    if (postDetailRefreshes.get(postId) === refreshToken) {
      postDetailRefreshes.delete(postId)
    }
    throw error
  }

  if (cached) {
    cacheStats.recordLayerHit('PUBLIC_POST_DETAIL', 'idb')
    const pendingRefresh = refreshAndCache().catch((error: unknown) => {
      if (waitForRefresh && isMissingPostDetail(error)) throw error
    })
    if (waitForRefresh) await pendingRefresh
    return { data: cached, source: 'cache', stale: false, key }
  }

  const fresh = await refreshAndCache()
  assertCurrent()
  cacheStats.recordLayerHit('PUBLIC_POST_DETAIL', 'network')
  return { data: fresh, source: 'network', stale: false, key }
}

export async function getPublicAuthorList(
  params: ListAuthorsParams,
  fetcher: (
    params: ListAuthorsParams,
    config?: CachedLoadConfig
  ) => Promise<CursorCollectionResponse<AuthorListItem>>,
  config?: CachedLoadConfig
): Promise<PublicCursorListCacheResult<AuthorListItem>> {
  config?.signal?.throwIfAborted()
  const normalizedParams = normalizeListParams(params)
  const key = keyFor('author-list', normalizedParams)
  const refreshToken = Symbol(key)
  authorListRefreshes.set(key, refreshToken)

  try {
    const cached = await authorCache.getList(normalizedParams)
    config?.signal?.throwIfAborted()

    try {
      const response = await fetcher(params, config)
      config?.signal?.throwIfAborted()
      const items = response.items ?? []
      const meta = {
        next_cursor: response.next_cursor ?? null,
        has_more: Boolean(response.has_more),
      }
      if (
        authorListRefreshes.get(key) === refreshToken &&
        canPersistListPage(response, normalizedParams.cursor)
      ) {
        await tryListWrite(
          authorCache.setList(normalizedParams, items, items.length, undefined, meta)
        )
      }
      config?.signal?.throwIfAborted()
      cacheStats.recordLayerHit('PUBLIC_AUTHOR_LIST', 'network')
      return {
        data: items,
        total: items.length,
        ...meta,
        meta,
        source: 'network',
        stale: false,
        key,
      }
    } catch (error) {
      config?.signal?.throwIfAborted()
      if (!cached || !canUseStale(error) || !isCachedAuthorList(cached.data)) throw error
      const meta = cursorMeta(cached.meta)
      cacheStats.recordStale('PUBLIC_AUTHOR_LIST')
      cacheStats.recordFallback('PUBLIC_AUTHOR_LIST')
      cacheStats.recordLayerHit('PUBLIC_AUTHOR_LIST', 'idb')
      return {
        data: cached.data,
        total: cached.total,
        meta: cached.meta,
        next_cursor: meta.next_cursor,
        has_more: meta.has_more,
        source: 'cache',
        stale: true,
        key,
      }
    }
  } finally {
    if (authorListRefreshes.get(key) === refreshToken) {
      authorListRefreshes.delete(key)
    }
  }
}

export async function getPublicAuthorDetail(
  authorId: string,
  fetcher: (authorId: string, config?: CachedLoadConfig) => Promise<AuthorResponse>,
  config?: CachedLoadConfig
): Promise<PublicCacheResult<AuthorResponse>> {
  const key = keyFor('author-detail', { authorId })
  const cached = await authorCache.getAuthor(authorId)

  if (cached) {
    cacheStats.recordLayerHit('PUBLIC_AUTHOR_DETAIL', 'idb')
    if (!config?.signal?.aborted) {
      void fetcher(authorId, config)
        .then((fresh) => authorCache.setAuthor(authorId, fresh))
        .catch(() => undefined)
    }
    return { data: cached.data as AuthorResponse, source: 'cache', stale: false, key }
  }

  const fresh = await fetcher(authorId, config)
  await authorCache.setAuthor(authorId, fresh)
  cacheStats.recordLayerHit('PUBLIC_AUTHOR_DETAIL', 'network')
  return { data: fresh, source: 'network', stale: false, key }
}

export async function loadPublicSnapshotWithFallback<T>(
  scope: string,
  params: Record<string, unknown>,
  fetcher: () => Promise<T>,
  ttl = CACHE_TTL.PUBLIC_SNAPSHOT
): Promise<PublicCacheResult<T>> {
  const key = keyFor(scope, params)
  try {
    const data = await fetcher()
    if (isCacheablePublicData(data)) {
      try {
        await setPublicSnapshot(scope, params, data)
      } catch {
        // Snapshot persistence must not discard a successful network response.
      }
    }
    cacheStats.recordLayerHit('PUBLIC_SNAPSHOT', 'network')
    return { data, source: 'network', stale: false, key }
  } catch (error) {
    const cached = await getPublicSnapshot<T>(scope, params, ttl)
    if (cached && canUseStale(error)) {
      cacheStats.recordFallback('PUBLIC_SNAPSHOT')
      cacheStats.recordLayerHit('PUBLIC_SNAPSHOT', 'snapshot')
      return { data: cached, source: 'snapshot', stale: true, key }
    }
    throw error
  }
}

export function prewarmPublicMedia(urls: Array<string | null | undefined>, limit = 4): void {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return
  const uniqueUrls = Array.from(new Set(urls.filter((url): url is string => Boolean(url)))).slice(
    0,
    limit
  )
  for (const url of uniqueUrls) {
    const image = new Image()
    image.decoding = 'async'
    ;(image as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'low'
    image.src = url
  }
}

export async function prewarmPublicHomeContent(options: {
  explore?: () => Promise<unknown>
  authors?: () => Promise<unknown>
  mediaUrls?: Array<string | null | undefined>
  mediaLimit?: number
}): Promise<void> {
  await Promise.allSettled([options.explore?.(), options.authors?.()].filter(Boolean))
  prewarmPublicMedia(options.mediaUrls ?? [], options.mediaLimit ?? 4)
}

export const PUBLIC_CACHE_SCOPES = {
  HOME_BOOTSTRAP: HOME_BOOTSTRAP_SCOPE,
  POST_LIST: 'post-list',
  POST_DETAIL: 'post-detail',
  AUTHOR_LIST: 'author-list',
  AUTHOR_DETAIL: 'author-detail',
} as const
