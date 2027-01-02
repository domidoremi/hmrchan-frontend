import type { AuthorListItem, PostListItem, PublicVisibilityScope } from '@/api'
import type { HistoryStats, SearchHistoryItem } from '@/api/historyService'
import { searchTab, searchTermKey, type SearchTabId, type SearchTerm } from '@/utils/searchTarget'

export function historyTab(item: SearchHistoryItem) {
  return searchTab(item.search_type) ?? searchTab(item.filters?.['tab'])
}

export function historyTerms(history: SearchHistoryItem[]): SearchTerm[] {
  const terms = new Map<string, SearchTerm>()
  for (const item of history) {
    const entry = { term: item.query.trim(), tab: historyTab(item) }
    terms.set(searchTermKey(entry), entry)
  }
  return [...terms.values()]
}

export interface SearchQueryCount {
  query: string
  count: number
  tab?: SearchTabId
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

export function assertSearchInsights(history: SearchHistoryItem[], stats: HistoryStats | null) {
  const top = stats?.top_searches ?? []
  if (!Array.isArray(history) || !Array.isArray(top)) throw new Error('Invalid search insights')
  for (const item of history) {
    if (
      !hasText(item?.id) ||
      !hasText(item.query) ||
      (item.created_at != null && typeof item.created_at !== 'string')
    ) {
      throw new Error('Invalid search history item')
    }
  }
  for (const item of top) {
    if (!hasText(item?.query) || (item.count != null && !Number.isFinite(item.count))) {
      throw new Error('Invalid top search')
    }
  }
}

export function buildTopSearchQueries(
  searchStats: HistoryStats | null,
  searchHistory: SearchHistoryItem[]
): SearchQueryCount[] {
  const combined = new Map<string, SearchQueryCount>()

  for (const item of searchStats?.top_searches ?? []) {
    combined.set(item.query, { query: item.query, count: item.count })
  }

  // Only history can supply a category. Never split server counts or guess for mixed terms.
  for (const item of searchHistory) {
    const query = item.query
    const tab = historyTab(item)
    const previous = combined.get(query)
    if (!previous) combined.set(query, tab ? { query, count: 0, tab } : { query, count: 0 })
    else if (previous.tab !== tab) delete previous.tab
  }

  return Array.from(combined.values()).slice(0, 5)
}

export function computeMayHaveMoreResults(options: {
  isAuthenticated: boolean
  resultsLength: number
  hasMore: boolean
  searchVisibility: PublicVisibilityScope
}): boolean {
  const { isAuthenticated, resultsLength, hasMore, searchVisibility } = options

  if (isAuthenticated || resultsLength === 0) return false
  if (hasMore) return true

  const visibleLimit = searchVisibility.limit
  if (searchVisibility.tier === 'guest' && visibleLimit !== null) {
    return resultsLength >= visibleLimit
  }

  return false
}

export function buildSearchRecordKey(query: string): string {
  return query.trim().toLowerCase()
}

export function buildSearchHistoryFilters(activeTab: SearchTabId): Record<string, unknown> {
  return {
    tab: activeTab,
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

export function getPostMemo(post: PostListItem): (string | number)[] {
  return [
    post.id,
    post.created_at ?? post.published_at ?? '',
    post.view_count ?? 0,
    post.like_count ?? 0,
    post.comment_count ?? 0,
    post.thumbnail_url ?? '',
  ]
}

export function getAuthorMemo(
  author: AuthorListItem
): (string | number | boolean | null | undefined)[] {
  return [
    author.id,
    author.platform,
    author.is_verified,
    author.updated_at ?? author.created_at ?? '',
    author.post_count ?? 0,
    author.follower_count ?? 0,
    author.avatar_url ?? '',
    author.display_name ?? author.name ?? author.username,
  ]
}
