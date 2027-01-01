import { apiClient, type CursorCollectionResponse, type RequestConfig } from './client'
import {
  assertUuidV7String,
  isUuidV7String,
  matchesPublicId,
  type PublicResourceId,
} from '@/types/publicId'
import { captureAuthSessionSnapshot, createAuthSessionOperation } from '@/services/authSessionScope'
import {
  withHistoryMutation,
  type HistoryMutation,
  type HistoryPostTarget,
} from '@/services/historyViewTracking'
import { invalidateViewRecord, invalidateViewRecords } from '@/utils/cache/viewRecords'

export type SearchHistoryType = 'posts' | 'authors' | 'post' | 'author' | 'tag' | 'keyword'

export interface SearchHistoryItem {
  id: string
  query: string
  search_type?: string
  filters?: Record<string, unknown>
  result_count?: number
  created_at: string
}

export interface SearchHistoryListResponse {
  items: SearchHistoryItem[]
  next_cursor?: string | null
  has_more: boolean
  suggestions: string[]
}

export type BrowsingContentType = 'post' | 'author'

export interface BrowsingHistoryItem {
  id: string
  content_type: BrowsingContentType
  content_uuid: string
  source?: string
  duration_seconds?: number
  created_at: string
  content_preview?: {
    title?: string
    media_id?: string | null
    media_type?: string | null
    stream_url?: string | null
    thumbnail_url?: string | null
    author_name?: string | null
  } | null

  post_title?: string | null
  post_media_id?: string | null
  post_media_type?: string | null
  post_stream_url?: string | null
  post_thumbnail_url?: string | null
  author_name?: string | null

  post_id?: string
  viewed_at?: string
  view_duration?: number
}

export interface BrowsingHistoryListResponse {
  items: BrowsingHistoryItem[]
  next_cursor?: string | null
  has_more: boolean
}

export interface HistoryStats {
  search_history_count: number
  browsing_history_count: number
  top_searches: Array<{ query: string; count: number }>
  recent_browsing_trend: Array<{ date: string; count: number }>
}

export interface MyCommentHistoryItem {
  id: PublicResourceId
  content: string
  like_count: number
  reply_count: number
  created_at: string
  post_id?: string
  post_title?: string

  likes_count?: number
  replies_count?: number
  post_uuid?: string
  post_thumbnail_url?: string | null
  parent_id?: string | null
}

export interface MyLikeHistoryItem {
  comment_id: PublicResourceId
  liked_at: string
  comment_content?: string
  comment_author?: string
  post_id?: string
  post_title?: string

  id?: PublicResourceId
  uuid?: string
  content?: string
  like_count?: number
  reply_count?: number
  created_at?: string
  post_uuid?: string
}

export interface MyCommentFavoriteItem {
  comment_id: PublicResourceId
  favorited_at: string
  comment_content?: string
  comment_author?: string
  post_id?: string
  post_title?: string

  id?: PublicResourceId
  uuid?: string
  content?: string
  likes_count?: number
  created_at?: string
  author_username?: string
  post_uuid?: string
}

export interface HistoryCursorOptions {
  limit?: number
  cursor?: string | null
}

function buildCursorQuery(
  options: HistoryCursorOptions = {},
  extras: Record<string, string | undefined> = {}
): URLSearchParams {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 20),
  })
  if (options.cursor) params.set('cursor', options.cursor)
  for (const [key, value] of Object.entries(extras)) {
    if (value) params.set(key, value)
  }
  return params
}

async function mutateHistory(
  change: HistoryMutation,
  config: RequestConfig | undefined,
  send: (config?: RequestConfig) => Promise<void>
): Promise<void> {
  const { principalId } = captureAuthSessionSnapshot()
  if (!principalId) return send(config)

  const operation = createAuthSessionOperation(principalId)
  try {
    const signal = config?.signal
      ? AbortSignal.any([operation.signal, config.signal])
      : operation.signal
    await withHistoryMutation(
      principalId,
      change,
      async () => {
        await send({ ...config, signal })
        if (change.kind === 'remove') {
          signal.throwIfAborted()
          if (change.post) {
            await invalidateViewRecord(
              principalId,
              change.post.id,
              change.historyId,
              change.post.latest
            )
          }
        } else if (change.kind === 'clear' && change.scope !== 'search') {
          await invalidateViewRecords(principalId)
        }
      },
      signal
    )
  } finally {
    operation.dispose()
  }
}

function clearHistory(scope: HistoryMutation['scope'], config?: RequestConfig) {
  return mutateHistory({ kind: 'clear', scope }, config, (requestConfig) =>
    apiClient.delete(`/history/${scope}`, requestConfig)
  )
}

export const historyService = {
  async recordSearch(
    query: string,
    searchType: string = 'posts',
    resultCount?: number,
    filters?: Record<string, unknown>,
    config?: RequestConfig
  ): Promise<void> {
    const body = {
      query,
      search_type: searchType,
      ...(resultCount != null ? { result_count: resultCount } : {}),
      ...(filters ? { filters } : {}),
    }
    return mutateHistory({ kind: 'track', scope: 'search' }, config, (requestConfig) =>
      apiClient.post('/history/search', body, { skipErrorToast: true, ...requestConfig })
    )
  },

  async getSearchHistory(
    options: { limit?: number; cursor?: string | null; searchType?: string } = {},
    config?: RequestConfig
  ): Promise<SearchHistoryListResponse> {
    const params = new URLSearchParams({
      limit: String(options.limit ?? 20),
    })
    if (options.cursor) params.set('cursor', options.cursor)
    if (options.searchType) params.set('search_type', options.searchType)

    const path = `/history/search?${params.toString()}`
    const response = config
      ? await apiClient.get<SearchHistoryListResponse>(path, config)
      : await apiClient.get<SearchHistoryListResponse>(path)
    return {
      ...response,
      items: response.items ?? [],
      next_cursor: response.next_cursor ?? null,
      has_more: Boolean(response.has_more),
      suggestions: response.suggestions ?? [],
    }
  },

  async deleteSearchHistory(historyId: string, config?: RequestConfig): Promise<void> {
    return apiClient.delete(`/history/search/${historyId}`, config)
  },

  async clearSearchHistory(config?: RequestConfig): Promise<void> {
    return clearHistory('search', config)
  },

  async recordBrowsing(
    contentType: BrowsingContentType,
    contentUuid: string,
    options?: {
      source?: string
      duration_seconds?: number
    },
    config?: RequestConfig
  ): Promise<PublicResourceId | undefined> {
    const receipt = await apiClient.post<BrowsingHistoryItem>(
      '/history/browsing',
      {
        content_type: contentType,
        content_uuid: contentUuid,
        ...(options?.source ? { source: options.source } : {}),
        ...(options?.duration_seconds != null
          ? { duration_seconds: options.duration_seconds }
          : {}),
      },
      { ...config, skipErrorToast: true }
    )
    if (
      receipt?.content_type === contentType &&
      matchesPublicId(receipt.content_uuid, contentUuid) &&
      isUuidV7String(receipt.id)
    ) {
      return receipt.id
    }
    return undefined
  },

  async getBrowsingHistory(
    options: HistoryCursorOptions & {
      content_type?: BrowsingContentType
      include_preview?: boolean
    } = {},
    config?: RequestConfig
  ): Promise<BrowsingHistoryListResponse> {
    const params = buildCursorQuery(options, {
      content_type: options.content_type,
      include_preview: options.include_preview ? 'true' : undefined,
    })

    return apiClient.get<BrowsingHistoryListResponse>(
      `/history/browsing?${params.toString()}`,
      config
    )
  },

  async deleteBrowsingHistory(
    historyId: string,
    config?: RequestConfig,
    post?: HistoryPostTarget
  ): Promise<void> {
    const id = assertUuidV7String(historyId, 'browsing history id')
    return mutateHistory(
      { kind: 'remove', scope: 'browsing', historyId: id, post },
      config,
      (requestConfig) => apiClient.delete(`/history/browsing/${id}`, requestConfig)
    )
  },

  async clearBrowsingHistory(config?: RequestConfig): Promise<void> {
    return clearHistory('browsing', config)
  },

  async clearAllHistory(): Promise<void> {
    await clearHistory('all')
  },

  async getStats(config?: RequestConfig): Promise<HistoryStats> {
    return config
      ? apiClient.get<HistoryStats>('/history/stats', config)
      : apiClient.get<HistoryStats>('/history/stats')
  },

  async getSummary(config?: RequestConfig): Promise<Record<string, unknown>> {
    return apiClient.get<Record<string, unknown>>('/history/summary', config)
  },

  async getMyComments(
    options: HistoryCursorOptions = {},
    config?: RequestConfig
  ): Promise<CursorCollectionResponse<MyCommentHistoryItem>> {
    return apiClient.get<CursorCollectionResponse<MyCommentHistoryItem>>(
      `/history/my-comments?${buildCursorQuery(options).toString()}`,
      config
    )
  },

  async getMyLikes(
    options: HistoryCursorOptions = {},
    config?: RequestConfig
  ): Promise<CursorCollectionResponse<MyLikeHistoryItem>> {
    return apiClient.get<CursorCollectionResponse<MyLikeHistoryItem>>(
      `/history/my-likes?${buildCursorQuery(options).toString()}`,
      config
    )
  },

  async getMyCommentFavorites(
    options: HistoryCursorOptions = {},
    config?: RequestConfig
  ): Promise<CursorCollectionResponse<MyCommentFavoriteItem>> {
    return apiClient.get<CursorCollectionResponse<MyCommentFavoriteItem>>(
      `/history/my-comment-favorites?${buildCursorQuery(options).toString()}`,
      config
    )
  },
}
