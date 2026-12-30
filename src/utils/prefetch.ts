import { reportClientError } from './clientReporter'
import { shouldPrefetch } from './modernAPIs'
import { runWhenIdle } from './performance'

interface PrefetchOptions {
  priority?: 'high' | 'low'
  timeout?: number
  canStart?: () => boolean
}

let cleanupHoverPrefetch: (() => void) | null = null
let prefetchController = new AbortController()
let prefetchScheduled = false
let prefetchLoadHandler: (() => void) | null = null
let prefetchLoadListenerAttached = false
let prefetchStartTimer: number | null = null
const pendingIdlePrefetchTasks = new Set<() => void>()
const DATA_PREFETCH_ENABLED = import.meta.env.VITE_ENABLE_DATA_PREFETCH !== 'false'

export function disposeHoverPrefetch(): void {
  cleanupHoverPrefetch?.()
  cleanupHoverPrefetch = null
}

export function disposePrefetch(): void {
  const previous = prefetchController
  prefetchController = new AbortController()
  disposeHoverPrefetch()

  if (prefetchLoadHandler) {
    window.removeEventListener('load', prefetchLoadHandler)
    prefetchLoadHandler = null
  }

  if (prefetchStartTimer !== null) {
    clearTimeout(prefetchStartTimer)
    prefetchStartTimer = null
  }
  for (const cancelTask of pendingIdlePrefetchTasks) {
    cancelTask()
  }
  pendingIdlePrefetchTasks.clear()
  pendingRouteImports.clear()

  prefetchScheduled = false
  prefetchLoadListenerAttached = false
  previous.abort()
}

// Configuration constants
const DEFAULT_TIMEOUT_MS = 2000 // 2 seconds for requestIdleCallback
const PREFETCH_DELAY_MS = 1000 // Delay after page load before prefetching

const prefetchedRoutes = new Set<string>()
const pendingRouteImports = new Map<string, Promise<unknown>>()

function getNetworkQuality(): 'slow' | 'fast' {
  if (typeof navigator === 'undefined') return 'fast'
  if ('connection' in navigator) {
    const conn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection
    const effectiveType = conn?.effectiveType
    return effectiveType === '4g' || effectiveType === 'wifi' ? 'fast' : 'slow'
  }
  return 'fast'
}

function networkAllowsPrefetch(priority?: PrefetchOptions['priority']): boolean {
  return shouldPrefetch() && (priority === 'high' || getNetworkQuality() === 'fast')
}

function scheduleIdlePrefetchTask(
  task: () => Promise<void> | void,
  timeout = DEFAULT_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    let cancelTask: (() => void) | null = null

    const settle = (callback: () => void) => {
      if (settled) return
      settled = true
      if (cancelTask) {
        pendingIdlePrefetchTasks.delete(cancelTask)
      }
      callback()
    }

    const idleCleanup = runWhenIdle(() => {
      void Promise.resolve(task()).then(
        () => settle(resolve),
        (error) => settle(() => reject(error))
      )
    }, timeout)

    cancelTask = () => {
      idleCleanup()
      settle(resolve)
    }

    pendingIdlePrefetchTasks.add(cancelTask)
  })
}

export async function prefetchRoute(
  routeName: string,
  importFn: () => Promise<unknown>,
  options: PrefetchOptions = {}
): Promise<void> {
  if (typeof window === 'undefined') return

  if (prefetchedRoutes.has(routeName)) {
    return
  }

  if (!networkAllowsPrefetch(options.priority)) return

  const pending = pendingRouteImports.get(routeName)
  if (pending) {
    const { signal } = prefetchController
    await new Promise<void>((resolve) => {
      const finish = () => {
        signal.removeEventListener('abort', finish)
        resolve()
      }
      signal.addEventListener('abort', finish, { once: true })
      void pending.then(finish, finish)
    })
    return
  }

  const { timeout = DEFAULT_TIMEOUT_MS } = options

  try {
    await scheduleIdlePrefetchTask(async () => {
      if (prefetchedRoutes.has(routeName)) return
      if (!networkAllowsPrefetch(options.priority)) return
      if (options.canStart && !options.canStart()) return

      const pending = pendingRouteImports.get(routeName)
      if (pending) {
        // Only the caller that started the import reports a failure.
        await pending.catch(() => undefined)
        return
      }

      const loading = importFn()
      pendingRouteImports.set(routeName, loading)
      try {
        await loading
        if (pendingRouteImports.get(routeName) === loading) prefetchedRoutes.add(routeName)
      } finally {
        if (pendingRouteImports.get(routeName) === loading) pendingRouteImports.delete(routeName)
      }
    }, timeout)
  } catch (error) {
    console.warn(`Failed to prefetch route: ${routeName}`, error)
    reportClientError(
      'prefetch.route_failed',
      error,
      {
        routeName,
      },
      { severity: 'warn' }
    )
  }
}

export async function prefetchRoutes(
  routes: Array<{ name: string; importFn: () => Promise<unknown>; priority?: 'high' | 'low' }>
): Promise<void> {
  const { signal } = prefetchController
  const sortedRoutes = routes.sort((a, b) => {
    if (a.priority === 'high' && b.priority !== 'high') return -1
    if (a.priority !== 'high' && b.priority === 'high') return 1
    return 0
  })

  for (const route of sortedRoutes) {
    if (signal.aborted) break
    const options: PrefetchOptions = route.priority ? { priority: route.priority } : {}
    await prefetchRoute(route.name, route.importFn, options)
  }
}

export function prefetchCriticalRoutes(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (prefetchScheduled) return

  if (document.readyState === 'complete') {
    executePrefetch()
  } else {
    if (prefetchLoadListenerAttached) return
    prefetchLoadHandler = executePrefetch
    window.addEventListener('load', prefetchLoadHandler, { once: true })
    prefetchLoadListenerAttached = true
  }
}

function executePrefetch(): void {
  if (prefetchScheduled) return
  prefetchScheduled = true

  prefetchStartTimer = window.setTimeout(() => {
    prefetchStartTimer = null

    prefetchRoutes([
      { name: 'explore', importFn: ROUTE_CONFIG.explore.importFn, priority: 'high' },
      { name: 'search', importFn: ROUTE_CONFIG.search.importFn, priority: 'high' },
      { name: 'post-detail', importFn: ROUTE_CONFIG['post-detail'].importFn, priority: 'high' },

      { name: 'authors', importFn: ROUTE_CONFIG.authors.importFn, priority: 'low' },
      { name: 'community', importFn: ROUTE_CONFIG.community.importFn, priority: 'low' },
      { name: 'profile', importFn: ROUTE_CONFIG.profile.importFn, priority: 'low' },
    ])
  }, PREFETCH_DELAY_MS)
}

export function setupHoverPrefetch(): void {
  if (typeof document === 'undefined' || cleanupHoverPrefetch) return

  let active: { link: HTMLAnchorElement; href: string } | null = null
  let timer: number | null = null
  const clearHover = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    active = null
  }

  const onMouseOver = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (active && active.link === link && active.href === active.link.href) return
    clearHover()
    if (!(link instanceof HTMLAnchorElement) || link.origin !== window.location.origin) return
    const routeName = getRouteNameFromPath(link.pathname)
    if (!routeName) return

    const intent = { link, href: link.href }
    active = intent
    const canStart = () =>
      active === intent && link.isConnected && link.href === intent.href && shouldPrefetch()
    timer = window.setTimeout(() => {
      timer = null
      if (!canStart()) return
      void prefetchRoute(routeName, ROUTE_CONFIG[routeName].importFn, {
        priority: 'high',
        canStart,
      })
    }, 100)
  }

  const onMouseOut = (event: MouseEvent) => {
    if (!active) return
    if (event.relatedTarget instanceof Node && active.link.contains(event.relatedTarget)) return
    clearHover()
  }

  document.addEventListener('mouseover', onMouseOver, { passive: true })
  document.addEventListener('mouseout', onMouseOut, { passive: true })
  cleanupHoverPrefetch = () => {
    clearHover()
    document.removeEventListener('mouseover', onMouseOver)
    document.removeEventListener('mouseout', onMouseOut)
  }
}

const ROUTE_CONFIG = {
  home: { path: '/', importFn: () => import('@/features/journal/JournalPage.vue') },
  explore: { path: '/explore', importFn: () => import('@/features/journal/JournalPage.vue') },
  schedule: { path: '/schedule', importFn: () => import('@/features/journal/JournalPage.vue') },
  search: { path: '/search', importFn: () => import('@/views/SearchPage.vue') },
  'post-detail': { pathPattern: /^\/post\//, importFn: () => import('@/views/PostDetailPage.vue') },
  authors: { path: '/authors', importFn: () => import('@/views/AuthorsPage.vue') },
  'author-detail': {
    pathPattern: /^\/author\//,
    importFn: () => import('@/views/AuthorDetailPage.vue'),
  },
  community: {
    path: '/community',
    importFn: () =>
      Promise.all([
        import('@/layouts/CommunityLayout.vue'),
        import('@/features/journal/JournalPage.vue'),
      ]),
  },
  'discussion-detail': {
    pathPattern: /^\/community\/discussions\//,
    importFn: () =>
      Promise.all([
        import('@/layouts/CommunityLayout.vue'),
        import('@/views/DiscussionDetailPage.vue'),
      ]),
  },
  profile: {
    path: '/profile',
    importFn: () =>
      Promise.all([import('@/layouts/ProfileLayout.vue'), import('@/views/ProfilePage.vue')]),
  },
  'profile-notifications': {
    path: '/profile/notifications',
    importFn: () =>
      Promise.all([
        import('@/layouts/ProfileLayout.vue'),
        import('@/views/ProfileNotificationsPage.vue'),
      ]),
  },
  'profile-security': {
    path: '/profile/security',
    importFn: () =>
      Promise.all([
        import('@/layouts/ProfileLayout.vue'),
        import('@/views/ProfileSecurityPage.vue'),
      ]),
  },
  'profile-favorites': {
    path: '/profile/favorites',
    importFn: () =>
      Promise.all([
        import('@/layouts/ProfileLayout.vue'),
        import('@/features/journal/JournalPage.vue'),
      ]),
  },
  'profile-settings': {
    path: '/profile/settings',
    importFn: () =>
      Promise.all([
        import('@/layouts/ProfileLayout.vue'),
        import('@/views/ProfileSettingsPage.vue'),
      ]),
  },
  login: { path: '/login', importFn: () => import('@/views/LoginPage.vue') },
  register: { path: '/register', importFn: () => import('@/views/RegisterPage.vue') },
  about: { path: '/about', importFn: () => import('@/views/AboutPage.vue') },
  contact: { path: '/contact', importFn: () => import('@/views/ContactPage.vue') },
} as const

type RouteName = keyof typeof ROUTE_CONFIG

function getRouteNameFromPath(path: string): RouteName | null {
  for (const [name, config] of Object.entries(ROUTE_CONFIG)) {
    if ('path' in config && config.path === path) {
      return name as RouteName
    }
  }

  for (const [name, config] of Object.entries(ROUTE_CONFIG)) {
    if ('pathPattern' in config && config.pathPattern.test(path)) {
      return name as RouteName
    }
  }

  return null
}

async function prefetchData(
  load: (checkCurrent: () => void, signal: AbortSignal, isCurrent: () => boolean) => Promise<void>,
  canStart?: () => boolean
): Promise<boolean> {
  if (!DATA_PREFETCH_ENABLED || typeof window === 'undefined') return false
  const parentSignal = prefetchController.signal
  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => controller.abort()
  if (parentSignal.aborted) return false
  parentSignal.addEventListener('abort', cancel, { once: true })
  const isCurrent = () => !signal.aborted && networkAllowsPrefetch() && (canStart?.() ?? true)

  const checkCurrent = () => {
    if (!isCurrent()) throw new DOMException('Data prefetch is no longer current', 'AbortError')
  }

  let completed = false
  try {
    if (!isCurrent()) return false
    await scheduleIdlePrefetchTask(async () => {
      if (!isCurrent()) return
      await load(checkCurrent, signal, isCurrent)
      completed = isCurrent()
    }, DEFAULT_TIMEOUT_MS)
    return completed
  } catch {
    // Cancellation and prefetch failures must not affect navigation.
    return false
  } finally {
    parentSignal.removeEventListener('abort', cancel)
    // Cancel unfinished sibling work without aborting successfully completed requests.
    if (!completed) controller.abort()
  }
}

export async function prefetchExploreData(): Promise<void> {
  await prefetchData(async (checkCurrent, signal) => {
    const { postService } = await import('@/api/postService')
    const { getPublicPostList } = await import('@/utils/cache')
    checkCurrent()

    await getPublicPostList(
      { limit: 20, cursor: null },
      (params, config) => {
        checkCurrent()
        return postService.listPosts(params, { ...config, skipErrorToast: true })
      },
      { signal }
    )
  }).catch((error) => {
    reportClientError('prefetch.explore_data_failed', error, undefined, { severity: 'warn' })
  })
}

export async function prefetchAuthorsData(): Promise<void> {
  await prefetchData(async (checkCurrent, signal) => {
    const { authorService } = await import('@/api/authorService')
    const { getPublicAuthorList } = await import('@/utils/cache')
    checkCurrent()

    await getPublicAuthorList(
      { cursor: null, limit: 20 },
      (params, config) => {
        checkCurrent()
        return authorService.listAuthors(params, { ...config, skipErrorToast: true })
      },
      { signal }
    )
  }).catch((error) => {
    reportClientError('prefetch.authors_data_failed', error, undefined, { severity: 'warn' })
  })
}

export async function prefetchPostDetail(
  postId: string,
  { includeComments, canStart }: { includeComments?: boolean; canStart?: () => boolean } = {}
): Promise<boolean> {
  if (!postId) return false

  return prefetchData(async (checkCurrent, signal, isCurrent) => {
    const [{ postService }, { getPublicPostDetail }, comments] = await Promise.all([
      import('@/api/postService'),
      import('@/utils/cache'),
      includeComments ? import('@/api/commentService') : undefined,
    ])
    checkCurrent()

    const postPromise = getPublicPostDetail(
      postId,
      async (id, config) => {
        checkCurrent()
        const post = await postService.getPost(id, { ...config, skipErrorToast: true })
        // A cache hit can leave this refresh running after the caller has gone away.
        checkCurrent()
        return post
      },
      { signal, isCurrent, waitForRefresh: true }
    )

    if (comments) {
      await Promise.all([
        postPromise,
        comments.commentService.getPostComments(
          postId,
          { limit: 20 },
          { signal, skipErrorToast: true }
        ),
      ])
    } else {
      await postPromise
    }
  }, canStart).catch((error) => {
    reportClientError(
      'prefetch.post_detail_failed',
      error,
      {
        postId,
        includeComments: includeComments === true,
      },
      { severity: 'warn' }
    )
    return false
  })
}
