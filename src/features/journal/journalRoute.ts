import type { LocationQuery, RouteLocationNormalizedLoaded } from 'vue-router'

export function journalFavoriteFilters(query: LocationQuery) {
  return {
    folder: typeof query['folder'] === 'string' && query['folder'] ? query['folder'] : undefined,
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
