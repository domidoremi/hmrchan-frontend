import { apiClient, type CursorCollectionResponse, type RequestConfig } from './client'
import {
  assertUuidV7String,
  isUuidV7String,
  matchesPublicId,
  type PublicResourceId,
} from '@/types/publicId'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { readFeedCursor } from '@/utils/feedCursor'

export interface FavoriteCheckResponse {
  is_favorited: boolean
}

export interface FavoriteCreateRequest {
  post_id: PublicResourceId
  folder_name?: string
  tags?: string[]
  notes?: string
}

export interface FavoriteUpdateRequest {
  folder_name?: string | null
  tags?: string[] | null
  notes?: string | null
}

export interface FavoriteResponse {
  id: PublicResourceId
  post_id: PublicResourceId
  user_id?: PublicResourceId
  folder_name?: string | null
  tags?: string[] | null
  notes?: string | null
  created_at: string
  updated_at?: string
  post?: {
    id: PublicResourceId
    title: string
    platform?: string
    post_url?: string
    media_id?: string | null
    media_type?: string | null
    stream_url?: string | null
    thumbnail_url?: string | null
    author_name?: string
  }
  author?: {
    id: PublicResourceId
    username: string
  }
}

export interface FavoriteFolder {
  folder_name: string
  count: number
}

export interface FavoriteTagStats {
  tag: string
  count: number
}

export interface ListFavoritesParams {
  limit?: number
  cursor?: string | null
  folder_name?: string
  tag?: string
  tags?: string[]
}

function normalizeFavoritePost(favorite: FavoriteResponse): FavoriteResponse {
  // Legacy rows may only identify the post in the nested summary.
  if (favorite.post_id == null && isUuidV7String(favorite.post?.id)) {
    return { ...favorite, post_id: favorite.post.id }
  }
  if (!favorite.post || !favorite.post_id || matchesPublicId(favorite.post.id, favorite.post_id)) {
    return favorite
  }
  const row = { ...favorite }
  delete row.post
  return row
}

function matchFavoriteResponse(
  favorite: FavoriteResponse,
  expectedId: PublicResourceId
): FavoriteResponse {
  if (!favorite || !matchesPublicId(favorite.id, expectedId)) {
    throw new Error('Invalid favorite response')
  }
  // Editors and list rows use the requested ID as their key.
  return normalizeFavoritePost(
    favorite.id === expectedId ? favorite : { ...favorite, id: expectedId }
  )
}

export const favoriteService = {
  async check(postId: PublicResourceId, config?: RequestConfig): Promise<FavoriteCheckResponse> {
    const publicPostId = assertUuidV7String(postId, 'favorite post id')
    const status = await apiClient.get<FavoriteCheckResponse>(`/favorites/check/${publicPostId}`, {
      ...config,
      skipErrorToast: true,
    })
    if (typeof status?.is_favorited !== 'boolean') throw new Error('Invalid favorite status')
    return status
  },

  async create(
    postId: PublicResourceId,
    data: Omit<FavoriteCreateRequest, 'post_id'> = {},
    config?: RequestConfig
  ): Promise<FavoriteResponse> {
    const publicPostId = assertUuidV7String(postId, 'favorite post id')
    const payload = {
      post_id: publicPostId,
      ...data,
    }
    const favorite =
      config === undefined
        ? await apiClient.post<FavoriteResponse>('/favorites', payload)
        : await apiClient.post<FavoriteResponse>('/favorites', payload, config)
    if (
      !favorite ||
      !isUuidV7String(favorite.id) ||
      !matchesPublicId(favorite.post_id, publicPostId)
    ) {
      throw new Error('Invalid favorite creation response')
    }
    return normalizeFavoritePost(favorite)
  },

  async list(
    params: ListFavoritesParams = {},
    config?: RequestConfig
  ): Promise<CursorCollectionResponse<FavoriteResponse>> {
    const query = new URLSearchParams({
      limit: String(params.limit ?? 20),
    })

    if (params.cursor) {
      query.set('cursor', params.cursor)
    }

    if (params.folder_name) {
      query.set('folder', params.folder_name)
    }

    if (params.tag) {
      query.set('tag', params.tag)
    } else if (params.tags?.length) {
      query.set('tag', params.tags[0]!)
    }

    const page = await apiClient.get<CursorCollectionResponse<FavoriteResponse>>(
      `/favorites?${query.toString()}`,
      config
    )
    return { ...page, items: page.items.map(normalizeFavoritePost) }
  },

  async get(favoriteId: PublicResourceId, config?: RequestConfig): Promise<FavoriteResponse> {
    const publicFavoriteId = assertUuidV7String(favoriteId, 'favorite id')
    const favorite = await apiClient.get<FavoriteResponse>(`/favorites/${publicFavoriteId}`, config)
    return matchFavoriteResponse(favorite, publicFavoriteId)
  },

  async update(
    favoriteId: PublicResourceId,
    data: FavoriteUpdateRequest
  ): Promise<FavoriteResponse> {
    const publicFavoriteId = assertUuidV7String(favoriteId, 'favorite id')
    const favorite = await apiClient.patch<FavoriteResponse>(`/favorites/${publicFavoriteId}`, data)
    return matchFavoriteResponse(favorite, publicFavoriteId)
  },

  async remove(favoriteId: PublicResourceId, config: RequestConfig = {}): Promise<void> {
    const publicFavoriteId = assertUuidV7String(favoriteId, 'favorite id')
    await apiClient.delete(`/favorites/${publicFavoriteId}`, {
      ...config,
      skipErrorToast: true,
    })
  },

  async removeByPostId(postId: PublicResourceId, config: RequestConfig = {}): Promise<boolean> {
    return (await this.removeByPostIdWithSnapshot(postId, config)) !== null
  },

  async removeByPostIdWithSnapshot(
    postId: PublicResourceId,
    config: RequestConfig = {}
  ): Promise<FavoriteResponse | null> {
    const publicPostId = assertUuidV7String(postId, 'favorite post id')
    const seenCursors = new Set<string>()
    let cursor: string | null = null
    const limit = 100

    const session = new AbortController()
    const signal = config.signal ? AbortSignal.any([config.signal, session.signal]) : session.signal
    const request = { ...config, signal }
    const unsubscribe = subscribeAuthSessionScope(() => session.abort())
    try {
      signal.throwIfAborted()
      while (true) {
        const list = await this.list({ limit, cursor }, request)
        signal.throwIfAborted()
        const favorite = list.items.find((item) => matchesPublicId(item.post_id, publicPostId))

        if (favorite) {
          await this.remove(favorite.id, request)
          return favorite
        }

        const next = readFeedCursor(list, seenCursors)
        if (next === null) return null
        seenCursors.add(next)
        cursor = next
      }
    } finally {
      unsubscribe()
    }
  },

  async getSummary(config?: RequestConfig): Promise<Record<string, unknown>> {
    return apiClient.get<Record<string, unknown>>('/favorites/summary', config)
  },

  async getFolders(config?: RequestConfig): Promise<{ folders: FavoriteFolder[] }> {
    return apiClient.get<{ folders: FavoriteFolder[] }>('/favorites/folders/list', config)
  },

  async getTags(config?: RequestConfig): Promise<FavoriteTagStats[]> {
    return apiClient.get<FavoriteTagStats[]>('/favorites/tags/list', config)
  },
}
