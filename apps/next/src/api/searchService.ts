import { apiClient, type CursorCollectionResponse, type RequestConfig } from './client'
import { normalizeAuthorPage } from '@/utils/authorList'
import { normalizeFeedPage } from '@/utils/feedCursor'
import { buildQuery } from '@/utils/queryBuilder'
import type { PostListItem } from './postService'
import type { AuthorListItem } from './authorService'

export interface SearchSuggestion {
  type: 'post' | 'author'
  id: string
  label: string
  subtitle?: string
  avatar_url?: string | null
  platform?: string

  text?: string
  score?: number
}

export interface SearchSuggestionResponse {
  query: string
  results: SearchSuggestion[]
}

export interface SearchSuggestionsConfig extends RequestConfig {
  limit?: number
}

export interface SearchPostsParams {
  q: string
  cursor?: string | null
  limit?: number
}

export interface SearchAuthorsParams {
  q: string
  cursor?: string | null
  limit?: number
}

export const searchService = {
  async searchPosts(
    params: SearchPostsParams,
    config?: RequestConfig
  ): Promise<CursorCollectionResponse<PostListItem>> {
    const query = buildQuery({
      q: params.q,
      limit: params.limit ?? 20,
      cursor: params.cursor ?? null,
    })

    const response = await apiClient.get<CursorCollectionResponse<PostListItem>>(
      `/search/posts${query}`,
      config
    )
    return normalizeFeedPage(response, params.cursor)
  },

  async searchAuthors(
    params: SearchAuthorsParams,
    config?: RequestConfig
  ): Promise<CursorCollectionResponse<AuthorListItem>> {
    const query = buildQuery({
      q: params.q,
      limit: params.limit ?? 20,
      cursor: params.cursor ?? null,
    })

    const response = await apiClient.get<CursorCollectionResponse<AuthorListItem>>(
      `/search/authors${query}`,
      config
    )
    return normalizeAuthorPage(response, params.cursor, 'search')
  },

  async getSuggestions(q: string, config?: SearchSuggestionsConfig): Promise<SearchSuggestion[]> {
    if (!q.trim() || q.trim().length < 2) {
      return []
    }
    const { limit, ...requestConfig } = config ?? {}
    const result = await apiClient.get<SearchSuggestion[] | SearchSuggestionResponse>(
      `/search/suggestions?q=${encodeURIComponent(q)}${typeof limit === 'number' ? `&limit=${limit}` : ''}`,
      {
        skipErrorToast: true,
        ...requestConfig,
      }
    )

    const suggestions = Array.isArray(result) ? result : result?.results
    if (!Array.isArray(suggestions)) return []

    const valid: SearchSuggestion[] = []
    for (const item of suggestions) {
      if (typeof item?.label !== 'string' || !item.label.trim()) continue
      const { text } = item
      valid.push(
        text === undefined || (typeof text === 'string' && text.trim())
          ? item
          : { ...item, text: item.label }
      )
    }
    return valid
  },
}
