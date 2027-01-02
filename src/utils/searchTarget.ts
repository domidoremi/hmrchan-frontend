export type SearchTabId = 'posts' | 'authors'

export interface SearchTerm {
  term: string
  tab?: SearchTabId | undefined
}

export function searchTab(value: unknown): SearchTabId | undefined {
  if (value === 'post' || value === 'posts') return 'posts'
  if (value === 'author' || value === 'authors') return 'authors'
  return undefined
}

export function searchTarget(q: string, tab?: SearchTabId) {
  return { name: 'search', query: tab ? { q, tab } : { q } }
}

export function searchTermKey({ term, tab }: SearchTerm) {
  return `${tab ?? ''}:${term}`
}
