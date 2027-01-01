import { apiClient, type CursorCollectionResponse, type RequestConfig } from './client'
import { buildQuery } from '@/utils/queryBuilder'
import { normalizeAuthorPage } from '@/utils/authorList'
import { normalizePostPage } from '@/utils/postList'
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
  platform?: string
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
      platform: params.platform,
    })

    const response = await apiClient.get<CursorCollectionResponse<PostListItem>>(
      `/search/posts${query}`,
      config
    )
    return normalizePostPage(response, params.cursor)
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

    const seen = new Set<string>()
    return suggestions
      .filter((item) => {
        if (typeof item?.label !== 'string' || !item.label.trim()) return false
        if (typeof item.id !== 'string' || !item.id.trim()) return false
        if (item.type !== 'post' && item.type !== 'author') return false
        const key = `${item.type}:${item.id}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .map((item) =>
        item.text === undefined || (typeof item.text === 'string' && item.text.trim())
          ? item
          : { ...item, text: item.label }
      )
  },
}
