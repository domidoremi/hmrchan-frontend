import { apiClient, type CursorCollectionResponse, type RequestConfig } from './client'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import {
  assertUuidV7String,
  isUuidV7String,
  matchesPublicId,
  publicIdKey,
  type PublicResourceId,
} from '@/types/publicId'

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

// PATCH returns metadata, not a list item. Older servers can include the linked post.
export type FavoriteUpdateResponse = Omit<FavoriteResponse, 'post_id'> & {
  post_id?: PublicResourceId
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
  uncategorized?: boolean
  tag?: string
  tags?: string[]
}

function normalizeFavoritePost<T extends FavoriteUpdateResponse>(favorite: T): T {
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

function matchFavoriteResponse<T extends FavoriteUpdateResponse>(
  favorite: T,
  expectedId: PublicResourceId
): T {
  if (!favorite || !matchesPublicId(favorite.id, expectedId)) {
    throw new Error('Invalid favorite response')
  }
  return normalizeFavoritePost(
    favorite.id === expectedId ? favorite : { ...favorite, id: expectedId }
  )
}

function nextLookupCursor(
  page: CursorCollectionResponse<FavoriteResponse>,
  seen: Set<string>
): string | null {
  if (
    !Array.isArray(page?.items) ||
    !page.items.every((item) => isUuidV7String(item?.post_id)) ||
    typeof page.has_more !== 'boolean'
  ) {
    throw new Error('Invalid favorite lookup response')
  }
  if (!page.has_more) return null

  const next = page.next_cursor
  if (typeof next !== 'string' || !next.trim() || seen.has(next)) {
    throw new Error('Invalid favorite lookup cursor')
  }
  seen.add(next)
  return next
}

export const favoriteService = {
  async check(postId: PublicResourceId, config?: RequestConfig): Promise<FavoriteCheckResponse> {
    const publicPostId = assertUuidV7String(postId, 'favorite post id')
    const result = await apiClient.get<FavoriteCheckResponse>(`/favorites/check/${publicPostId}`, {
      ...config,
      skipErrorToast: true,
    })
    if (typeof result?.is_favorited !== 'boolean') throw new Error('Invalid favorite status')
    return result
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

    if (params.uncategorized) {
      if (params.folder_name) throw new Error('Conflicting favorite folder filters')
      query.set('uncategorized', 'true')
    } else if (params.folder_name) {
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
    if (params.uncategorized && page.items.some((item) => item.folder_name)) {
      throw new Error('Unexpected folder in uncategorized favorites')
    }
    return { ...page, items: page.items.map(normalizeFavoritePost) }
  },

  async get(favoriteId: PublicResourceId, config?: RequestConfig): Promise<FavoriteResponse> {
    const publicFavoriteId = assertUuidV7String(favoriteId, 'favorite id')
    const favorite =
      config === undefined
        ? await apiClient.get<FavoriteResponse>(`/favorites/${publicFavoriteId}`)
        : await apiClient.get<FavoriteResponse>(`/favorites/${publicFavoriteId}`, config)
    return matchFavoriteResponse(favorite, publicFavoriteId)
  },

  async update(
    favoriteId: PublicResourceId,
    data: FavoriteUpdateRequest,
    config?: RequestConfig
  ): Promise<FavoriteUpdateResponse> {
    const publicFavoriteId = assertUuidV7String(favoriteId, 'favorite id')
    const favorite = await apiClient.patch<FavoriteUpdateResponse>(
      `/favorites/${publicFavoriteId}`,
      data,
      config
    )
    if (
      typeof favorite?.created_at !== 'string' ||
      !Number.isFinite(Date.parse(favorite.created_at)) ||
      (favorite.tags != null &&
        (!Array.isArray(favorite.tags) || favorite.tags.some((tag) => typeof tag !== 'string'))) ||
      (favorite.post_id !== undefined && !isUuidV7String(favorite.post_id)) ||
      (favorite.notes != null && typeof favorite.notes !== 'string') ||
      (favorite.folder_name != null && typeof favorite.folder_name !== 'string')
    )
      throw new Error('Invalid favorite response')
    return matchFavoriteResponse(favorite, publicFavoriteId)
  },

  async remove(favoriteId: PublicResourceId, config: RequestConfig = {}): Promise<void> {
    const publicFavoriteId = assertUuidV7String(favoriteId, 'favorite id')
    await apiClient.delete(`/favorites/${publicFavoriteId}`, {
      ...config,
      skipErrorToast: true,
    })
  },

  /** Returns the deleted favorite, or undefined when a complete lookup confirms its absence. */
  async removeByPostId(
    postId: PublicResourceId,
    config: RequestConfig = {},
    expectedFavoriteId?: PublicResourceId
  ): Promise<FavoriteResponse | undefined> {
    const key = publicIdKey(assertUuidV7String(postId, 'favorite post id'))
    config.signal?.throwIfAborted()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    const unsubscribe = subscribeAuthSessionScope(cancel)
    config.signal?.addEventListener('abort', cancel, { once: true })

    try {
      const request = { ...config, signal: controller.signal }
      const seen = new Set<string>()
      let cursor: string | null = null
      do {
        const page = await this.list({ limit: 100, cursor }, request)
        controller.signal.throwIfAborted()
        cursor = nextLookupCursor(page, seen)
        const favorite = page.items.find((item) => publicIdKey(item.post_id) === key)
        if (favorite) {
          if (
            expectedFavoriteId !== undefined &&
            publicIdKey(favorite.id) !== publicIdKey(expectedFavoriteId)
          ) {
            throw new Error('Favorite changed before undo')
          }
          await this.remove(favorite.id, request)
          return favorite
        }
      } while (cursor !== null)
      return undefined
    } finally {
      unsubscribe()
      config.signal?.removeEventListener('abort', cancel)
    }
  },

  async getSummary(config?: RequestConfig): Promise<Record<string, unknown>> {
    return apiClient.get<Record<string, unknown>>('/favorites/summary', config)
  },

  async getFolders(config?: RequestConfig): Promise<{ folders: FavoriteFolder[] }> {
    const result = await apiClient.get<{ folders: FavoriteFolder[] }>(
      '/favorites/folders/list',
      config
    )
    if (
      !Array.isArray(result?.folders) ||
      result.folders.some((item) => typeof item?.folder_name !== 'string')
    ) {
      throw new Error('Invalid favorite folders')
    }
    return result
  },

  async getTags(config?: RequestConfig): Promise<FavoriteTagStats[]> {
    const tags = await apiClient.get<FavoriteTagStats[]>('/favorites/tags/list', config)
    if (!Array.isArray(tags) || tags.some((item) => typeof item?.tag !== 'string')) {
      throw new Error('Invalid favorite tags')
    }
    return tags
  },
}
