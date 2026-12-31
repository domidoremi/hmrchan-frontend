import type { LocationQuery, RouteLocationNormalizedLoaded } from 'vue-router'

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
