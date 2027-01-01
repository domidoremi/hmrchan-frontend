import type { LocationQuery, LocationQueryRaw, RouteLocationNormalizedLoaded } from 'vue-router'
import { feedLayouts, feedSources } from '@/utils/browseState'
import { readQueryText } from '@/utils/queryBuilder'

function legacySource(query: LocationQueryRaw) {
  if (query['source'] === 'twitter') return 'x'
  return feedSources.find((source) => source === query['source'])
}

// Only remove recognized Explore aliases; source may also carry attribution.
export function clearExploreAlias(query: LocationQueryRaw, key: string) {
  if (key === 'platform' && legacySource(query)) delete query['source']
  if (key === 'view' && feedLayouts.some((view) => view === query['layout'])) delete query['layout']
}

export function journalBrowseFilters(query: LocationQuery, page: string) {
  const explore = page === 'explore'
  const source = explore ? legacySource(query) : undefined
  const platform =
    readQueryText(query['platform']) || (source && source !== 'latest' ? source : 'all')
  return {
    platform: platform === 'twitter' ? 'x' : platform,
    sort: query['sort'] === 'popular' ? 'popular' : 'latest',
    layout:
      feedLayouts.find((view) => view === query['view']) ??
      (explore ? feedLayouts.find((view) => view === query['layout']) : undefined),
  }
}

// Search results are sorted locally, so a sort change keeps the same cursor.
export function exploreFeedKey(query: string, platform: string, sort: string) {
  return JSON.stringify([query, platform, query ? null : sort])
}

export function journalFavoriteFilters(query: LocationQuery) {
  const folder = query['folder']
  return {
    // An empty folder name represents the unnamed group, not the legacy ?folder= query.
    folder:
      typeof folder === 'string' && folder
        ? folder
        : query['uncategorized'] === 'true'
          ? ''
          : undefined,
    tag: typeof query['tag'] === 'string' && query['tag'] ? query['tag'] : undefined,
  }
}

const pageByPath: Readonly<Record<string, string>> = {
  '/': 'home',
  '/explore': 'explore',
  '/schedule': 'schedule',
  '/community': 'community',
  '/profile/favorites': 'favorites',
}

export function resolveJournalPage(route: RouteLocationNormalizedLoaded) {
  if (import.meta.env.DEV && route.path.startsWith('/__journal/'))
    return String(route.params['page'])

  // Vue Router preserves the incoming case and trailing slash in route.path.
  const path = route.matched.at(-1)?.path ?? route.path
  return pageByPath[path]
}
