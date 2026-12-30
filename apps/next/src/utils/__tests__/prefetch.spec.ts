import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  reportClientError: vi.fn(),
  runWhenIdle: vi.fn((task: () => void) => {
    task()
    return vi.fn()
  }),
  exploreData: vi.fn(),
  authorsData: vi.fn(),
  getPost: vi.fn(),
  getPostComments: vi.fn(),
  getPostEntity: vi.fn(),
  setPostEntity: vi.fn(),
  getPublicPostList: vi.fn(),
  getPublicAuthorList: vi.fn(),
  getPublicPostDetail: vi.fn(),
  homeViewLoaded: vi.fn(),
  journalViewLoaded: vi.fn(),
  scheduleViewLoaded: vi.fn(),
  communityLayoutLoaded: vi.fn(),
  profileLayoutLoaded: vi.fn(),
  discussionDetailViewLoaded: vi.fn(),
  notificationsViewLoaded: vi.fn(),
  securityViewLoaded: vi.fn(),
  exploreViewLoaded: vi.fn(),
  profileSectionLoaded: vi.fn(),
  searchViewLoaded: vi.fn(),
  postDetailViewLoaded: vi.fn(),
  authorsViewLoaded: vi.fn(),
  communityViewLoaded: vi.fn(),
  profileViewLoaded: vi.fn(),
  settingsViewLoaded: vi.fn(),
  aboutViewLoaded: vi.fn(),
}))

vi.mock('../clientReporter', () => ({
  reportClientError: (...args: Parameters<typeof mocks.reportClientError>) =>
    mocks.reportClientError(...args),
}))

vi.mock('../performance', () => ({
  runWhenIdle: (...args: Parameters<typeof mocks.runWhenIdle>) => mocks.runWhenIdle(...args),
}))

vi.mock('@/api/postService', () => ({
  postService: {
    listPosts: (...args: Parameters<typeof mocks.exploreData>) => mocks.exploreData(...args),
    getPost: (...args: Parameters<typeof mocks.getPost>) => mocks.getPost(...args),
  },
}))

vi.mock('@/api/authorService', () => ({
  authorService: {
    listAuthors: (...args: Parameters<typeof mocks.authorsData>) => mocks.authorsData(...args),
  },
}))

vi.mock('../cache/postCache', () => ({
  postCache: {
    getPostEntity: mocks.getPostEntity,
    setPostEntity: mocks.setPostEntity,
  },
}))

vi.mock('@/utils/cache', () => ({
  getPublicPostList: (...args: Parameters<typeof mocks.getPublicPostList>) =>
    mocks.getPublicPostList(...args),
  getPublicAuthorList: (...args: Parameters<typeof mocks.getPublicAuthorList>) =>
    mocks.getPublicAuthorList(...args),
  getPublicPostDetail: (...args: Parameters<typeof mocks.getPublicPostDetail>) =>
    mocks.getPublicPostDetail(...args),
}))

vi.mock('@/views/HomePage.vue', () => {
  mocks.homeViewLoaded()
  return { default: {} }
})
vi.mock('@/views/profile/ProfileSectionPage.vue', () => {
  mocks.profileSectionLoaded()
  return { default: {} }
})
vi.mock('@/views/ExplorePage.vue', () => {
  mocks.exploreViewLoaded()
  return { default: {} }
})
vi.mock('@/views/SchedulePage.vue', () => {
  mocks.scheduleViewLoaded()
  return { default: {} }
})
vi.mock('@/views/SearchPage.vue', () => {
  mocks.searchViewLoaded()
  return { default: {} }
})
vi.mock('@/views/PostDetailPage.vue', () => {
  mocks.postDetailViewLoaded()
  return { default: {} }
})
vi.mock('@/views/AuthorsPage.vue', () => {
  mocks.authorsViewLoaded()
  return { default: {} }
})
vi.mock('@/views/CommunityPage.vue', () => {
  mocks.communityViewLoaded()
  return { default: {} }
})
vi.mock('@/views/ProfilePage.vue', () => {
  mocks.profileViewLoaded()
  return { default: {} }
})
vi.mock('@/views/ProfileSettingsPage.vue', () => {
  mocks.settingsViewLoaded()
  return { default: {} }
})
vi.mock('@/views/AboutPage.vue', () => {
  mocks.aboutViewLoaded()
  return { default: {} }
})

type PrefetchModule = Awaited<typeof import('../prefetch')>

async function loadPrefetchModule(): Promise<PrefetchModule> {
  vi.resetModules()
  return import('../prefetch')
}

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

function setConnection(connection?: { effectiveType?: string; saveData?: boolean }) {
  Object.defineProperty(globalThis.navigator, 'connection', {
    configurable: true,
    value: connection,
  })
}

describe('prefetch utilities', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.doMock('@/layouts/CommunityLayout.vue', () => {
      mocks.communityLayoutLoaded()
      return { default: {} }
    })
    vi.doMock('@/views/DiscussionDetailPage.vue', () => {
      mocks.discussionDetailViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/layouts/ProfileLayout.vue', () => {
      mocks.profileLayoutLoaded()
      return { default: {} }
    })
    vi.doMock('@/views/ProfilePage.vue', () => {
      mocks.profileViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/views/ProfileNotificationsPage.vue', () => {
      mocks.notificationsViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/views/ProfileSecurityPage.vue', () => {
      mocks.securityViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/views/ProfileSettingsPage.vue', () => {
      mocks.settingsViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/features/journal/JournalPage.vue', () => {
      mocks.journalViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/api/commentService', () => ({
      commentService: { getPostComments: mocks.getPostComments },
    }))
    vi.stubEnv('VITE_ENABLE_DATA_PREFETCH', 'true')
    mocks.reportClientError.mockReset()
    mocks.runWhenIdle.mockReset()
    mocks.runWhenIdle.mockImplementation((task: () => void) => {
      task()
      return vi.fn()
    })
    mocks.exploreData.mockReset()
    mocks.authorsData.mockReset()
    mocks.getPost.mockReset()
    mocks.getPostComments.mockReset()
    mocks.getPostEntity.mockReset()
    mocks.setPostEntity.mockReset()
    mocks.getPublicPostList.mockReset()
    mocks.getPublicPostList.mockImplementation(async (params, fetcher, config) =>
      fetcher(params, config)
    )
    mocks.getPublicAuthorList.mockReset()
    mocks.getPublicAuthorList.mockImplementation(async (params, fetcher, config) =>
      fetcher(params, config)
    )
    mocks.getPublicPostDetail.mockReset()
    mocks.getPublicPostDetail.mockImplementation(async (postId, fetcher, config) =>
      fetcher(postId, { signal: config?.signal })
    )
    mocks.homeViewLoaded.mockClear()
    mocks.journalViewLoaded.mockClear()
    mocks.scheduleViewLoaded.mockClear()
    mocks.communityLayoutLoaded.mockClear()
    mocks.profileLayoutLoaded.mockClear()
    mocks.discussionDetailViewLoaded.mockClear()
    mocks.notificationsViewLoaded.mockClear()
    mocks.securityViewLoaded.mockClear()
    mocks.exploreViewLoaded.mockClear()
    mocks.journalViewLoaded.mockClear()
    mocks.scheduleViewLoaded.mockClear()
    mocks.profileSectionLoaded.mockClear()
    mocks.communityLayoutLoaded.mockClear()
    mocks.profileLayoutLoaded.mockClear()
    mocks.discussionDetailViewLoaded.mockClear()
    mocks.notificationsViewLoaded.mockClear()
    mocks.securityViewLoaded.mockClear()
    mocks.searchViewLoaded.mockClear()
    mocks.postDetailViewLoaded.mockClear()
    mocks.authorsViewLoaded.mockClear()
    mocks.communityViewLoaded.mockClear()
    mocks.profileViewLoaded.mockClear()
    mocks.profileSectionLoaded.mockClear()
    mocks.settingsViewLoaded.mockClear()
    mocks.aboutViewLoaded.mockClear()
    setConnection({ effectiveType: '4g', saveData: false })
    Object.defineProperty(document, 'readyState', {
      configurable: true,
      value: 'complete',
    })
  })

  afterEach(() => {
    vi.doUnmock('@/layouts/CommunityLayout.vue')
    vi.doUnmock('@/views/DiscussionDetailPage.vue')
    vi.doUnmock('@/layouts/ProfileLayout.vue')
    vi.doUnmock('@/views/ProfilePage.vue')
    vi.doUnmock('@/views/ProfileNotificationsPage.vue')
    vi.doUnmock('@/views/ProfileSecurityPage.vue')
    vi.doUnmock('@/views/ProfileSettingsPage.vue')
    vi.doUnmock('@/features/journal/JournalPage.vue')
    vi.doUnmock('@/api/commentService')
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it.each([
    { path: '/explore', view: mocks.journalViewLoaded },
    { path: '/schedule', view: mocks.journalViewLoaded },
    { path: '/community', view: mocks.journalViewLoaded },
    {
      path: '/community/discussions/discussion-one',
      view: mocks.discussionDetailViewLoaded,
    },
    { path: '/profile', view: mocks.profileViewLoaded },
    {
      path: '/profile/notifications',
      view: mocks.notificationsViewLoaded,
    },
    { path: '/profile/security', view: mocks.securityViewLoaded },
    { path: '/profile/favorites', view: mocks.journalViewLoaded },
    { path: '/profile/settings', view: mocks.settingsViewLoaded },
  ])('warms the active page and layout for $path', async ({ path, view }) => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const link = document.createElement('a')
    link.href = path + '?from=menu#saved'
    document.body.append(link)
    setupHoverPrefetch()
    try {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(100)
      await vi.dynamicImportSettled()
      expect(view).toHaveBeenCalledOnce()
      expect(mocks.communityLayoutLoaded).toHaveBeenCalledTimes(
        Number(path.startsWith('/community'))
      )
      expect(mocks.profileLayoutLoaded).toHaveBeenCalledTimes(Number(path.startsWith('/profile')))
      expect(mocks.exploreViewLoaded).not.toHaveBeenCalled()
      expect(mocks.scheduleViewLoaded).not.toHaveBeenCalled()
      expect(mocks.communityViewLoaded).not.toHaveBeenCalled()
      expect(mocks.profileSectionLoaded).not.toHaveBeenCalled()
    } finally {
      disposeHoverPrefetch()
    }
  })

  it('prefetches routes once, respects network gating, and reports route failures', async () => {
    const { prefetchRoute } = await loadPrefetchModule()
    const importFn = vi.fn().mockResolvedValue({})

    await prefetchRoute('search', importFn)
    await prefetchRoute('search', importFn)

    expect(importFn).toHaveBeenCalledTimes(1)

    setConnection({ effectiveType: '3g', saveData: false })
    const slowImport = vi.fn().mockResolvedValue({})
    await prefetchRoute('authors', slowImport, { priority: 'low' })
    expect(slowImport).not.toHaveBeenCalled()

    const highPriorityImport = vi.fn().mockResolvedValue({})
    await prefetchRoute('profile', highPriorityImport, { priority: 'high' })
    expect(highPriorityImport).toHaveBeenCalledTimes(1)

    setConnection({ effectiveType: '4g', saveData: true })
    const saveDataImport = vi.fn().mockResolvedValue({})
    await prefetchRoute('community', saveDataImport, { priority: 'high' })
    expect(saveDataImport).not.toHaveBeenCalled()

    setConnection({ effectiveType: '4g', saveData: false })
    const failure = new Error('boom')
    const failingImport = vi.fn().mockRejectedValue(failure)
    await prefetchRoute('post-detail', failingImport, { priority: 'high' })

    expect(mocks.reportClientError).toHaveBeenCalledWith(
      'prefetch.route_failed',
      failure,
      { routeName: 'post-detail' },
      { severity: 'warn' }
    )
  })

  it('shares a route import across queued cards and waits for the same result', async () => {
    const { prefetchRoute } = await loadPrefetchModule()
    const tasks: Array<() => void> = []
    mocks.runWhenIdle.mockImplementation((task) => {
      tasks.push(task)
      return vi.fn()
    })
    const module = Promise.withResolvers<void>()
    const load = vi.fn(() => module.promise)
    const done = vi.fn()
    const first = prefetchRoute('post-detail', load)
    const second = prefetchRoute('post-detail', load).then(done)
    const later = prefetchRoute('post-detail', load)

    tasks.shift()?.()
    tasks.shift()?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(done).not.toHaveBeenCalled()
    module.resolve()
    await Promise.all([first, second])
    tasks.shift()?.()
    await later

    expect(done).toHaveBeenCalledOnce()
    expect(load).toHaveBeenCalledOnce()
  })

  it('allows a second card to prefetch after the first one is no longer current', async () => {
    const { prefetchRoute } = await loadPrefetchModule()
    const stale = vi.fn().mockResolvedValue({})
    const current = vi.fn().mockResolvedValue({})
    await Promise.all([
      prefetchRoute('post-detail', stale, { canStart: () => false }),
      prefetchRoute('post-detail', current, { canStart: () => true }),
    ])
    expect(stale).not.toHaveBeenCalled()
    expect(current).toHaveBeenCalledOnce()
  })

  it('reports a shared route failure once and lets the next hover retry', async () => {
    const { prefetchRoute } = await loadPrefetchModule()
    const module = Promise.withResolvers<void>()
    const load = vi.fn(() => module.promise)
    const attempts = [prefetchRoute('post-detail', load), prefetchRoute('post-detail', load)]
    module.reject(new Error('Page unavailable'))
    await Promise.all(attempts)

    expect(load).toHaveBeenCalledOnce()
    expect(mocks.reportClientError).toHaveBeenCalledOnce()
    const retry = vi.fn().mockResolvedValue({})
    await prefetchRoute('post-detail', retry)
    expect(retry).toHaveBeenCalledOnce()
  })

  it('releases active route imports on disposal without disturbing the next session', async () => {
    const { prefetchRoute, disposePrefetch } = await loadPrefetchModule()
    const previous = Promise.withResolvers<void>()
    const first = prefetchRoute('post-detail', () => previous.promise)
    disposePrefetch()
    await first

    const current = Promise.withResolvers<void>()
    const load = vi.fn(() => current.promise)
    const second = prefetchRoute('post-detail', load)
    expect(load).toHaveBeenCalledOnce()
    previous.reject(new Error('Old import failed'))
    await vi.advanceTimersByTimeAsync(0)

    const third = prefetchRoute('post-detail', load)
    current.resolve()
    await Promise.all([second, third])
    expect(load).toHaveBeenCalledOnce()
    expect(mocks.reportClientError).not.toHaveBeenCalled()
  })

  it('skips high priority routes on 2G and all prefetch work while offline', async () => {
    const { prefetchRoute, prefetchAuthorsData } = await loadPrefetchModule()
    const importFn = vi.fn().mockResolvedValue({})
    setConnection({ effectiveType: '2g' })
    await prefetchRoute('search', importFn, { priority: 'high' })

    setConnection({ effectiveType: '4g' })
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await prefetchRoute('profile', importFn, { priority: 'high' })
    await prefetchAuthorsData()
    expect(mocks.runWhenIdle).not.toHaveBeenCalled()
    expect(importFn).not.toHaveBeenCalled()
    expect(mocks.authorsData).not.toHaveBeenCalled()
  })

  it('rechecks network limits before queued route and data imports and permits retry', async () => {
    const { prefetchRoute, prefetchAuthorsData } = await loadPrefetchModule()
    const importFn = vi.fn().mockResolvedValue({})
    const idleTasks: Array<() => void> = []
    mocks.runWhenIdle.mockImplementation((task) => {
      idleTasks.push(task)
      return vi.fn()
    })
    const prefetch = () => Promise.all([prefetchRoute('authors', importFn), prefetchAuthorsData()])
    const pending = prefetch()
    expect(idleTasks).toHaveLength(2)
    setConnection({ saveData: true, effectiveType: '4g' })
    for (const task of idleTasks.splice(0)) task()
    await pending
    expect(importFn).not.toHaveBeenCalled()
    expect(mocks.authorsData).not.toHaveBeenCalled()

    setConnection({ effectiveType: '4g' })
    const retry = prefetch()
    for (const task of idleTasks) task()
    await retry
    expect(importFn).toHaveBeenCalledOnce()
    expect(mocks.authorsData).toHaveBeenCalledOnce()
  })

  it('loads critical route modules without prefetching list data', async () => {
    Object.defineProperty(document, 'readyState', {
      configurable: true,
      value: 'loading',
    })
    const { prefetchCriticalRoutes } = await loadPrefetchModule()

    mocks.exploreData.mockResolvedValue({ items: [] })
    mocks.authorsData.mockResolvedValue({ items: [] })

    prefetchCriticalRoutes()

    expect(mocks.journalViewLoaded).not.toHaveBeenCalled()

    window.dispatchEvent(new Event('load'))
    await vi.runOnlyPendingTimersAsync()
    await flushMicrotasks()

    await vi.dynamicImportSettled()
    expect(mocks.journalViewLoaded).toHaveBeenCalledTimes(1)
    expect(mocks.searchViewLoaded).toHaveBeenCalledTimes(1)
    expect(mocks.postDetailViewLoaded).toHaveBeenCalledTimes(1)
    expect(mocks.authorsViewLoaded).toHaveBeenCalledTimes(1)
    expect(mocks.communityLayoutLoaded).toHaveBeenCalledTimes(1)
    expect(mocks.communityViewLoaded).not.toHaveBeenCalled()
    expect(mocks.exploreViewLoaded).not.toHaveBeenCalled()
    expect(mocks.profileViewLoaded).toHaveBeenCalledTimes(1)

    await vi.runOnlyPendingTimersAsync()
    await flushMicrotasks()

    expect({ posts: mocks.exploreData.mock.calls, authors: mocks.authorsData.mock.calls }).toEqual({
      posts: [],
      authors: [],
    })
  })

  it.each([
    { path: '/explore', view: mocks.journalViewLoaded },
    { path: '/schedule', view: mocks.journalViewLoaded },
    { path: '/community', view: mocks.journalViewLoaded },
    {
      path: '/community/discussions/discussion-one',
      view: mocks.discussionDetailViewLoaded,
    },
    { path: '/profile', view: mocks.profileViewLoaded },
    {
      path: '/profile/notifications',
      view: mocks.notificationsViewLoaded,
    },
    { path: '/profile/security', view: mocks.securityViewLoaded },
    { path: '/profile/favorites', view: mocks.journalViewLoaded },
    { path: '/profile/settings', view: mocks.settingsViewLoaded },
  ])('warms the active page and layout for $path', async ({ path, view }) => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const link = document.createElement('a')
    link.href = path + '?from=menu#saved'
    document.body.append(link)
    setupHoverPrefetch()
    try {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(100)
      await vi.dynamicImportSettled()
      expect(view).toHaveBeenCalledOnce()
      expect(mocks.communityLayoutLoaded).toHaveBeenCalledTimes(
        Number(path.startsWith('/community'))
      )
      expect(mocks.profileLayoutLoaded).toHaveBeenCalledTimes(Number(path.startsWith('/profile')))
      expect(mocks.exploreViewLoaded).not.toHaveBeenCalled()
      expect(mocks.scheduleViewLoaded).not.toHaveBeenCalled()
      expect(mocks.communityViewLoaded).not.toHaveBeenCalled()
      expect(mocks.profileSectionLoaded).not.toHaveBeenCalled()
    } finally {
      disposeHoverPrefetch()
    }
  })

  it('passes cancellation through both list caches when explicitly requested', async () => {
    const { prefetchExploreData, prefetchAuthorsData, disposePrefetch } = await loadPrefetchModule()

    await prefetchExploreData()
    await prefetchAuthorsData()

    expect(mocks.exploreData).toHaveBeenCalledExactlyOnceWith(
      { limit: 20, cursor: null },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    expect(mocks.authorsData).toHaveBeenCalledExactlyOnceWith(
      { cursor: null, limit: 20 },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    disposePrefetch()
    expect(mocks.exploreData.mock.calls[0]?.[1].signal.aborted).toBe(true)
    expect(mocks.authorsData.mock.calls[0]?.[1].signal.aborted).toBe(true)
  })

  it('does not schedule post or list requests when data prefetch is disabled', async () => {
    vi.stubEnv('VITE_ENABLE_DATA_PREFETCH', 'false')
    const { prefetchExploreData, prefetchAuthorsData, prefetchPostDetail } =
      await loadPrefetchModule()
    expect(await prefetchPostDetail('post-one', { includeComments: true })).toBe(false)
    await prefetchAuthorsData()
    await prefetchExploreData()
    expect(mocks.runWhenIdle).not.toHaveBeenCalled()
    expect(mocks.getPost).not.toHaveBeenCalled()
    expect(mocks.getPostComments).not.toHaveBeenCalled()
  })

  it('skips caches and comments if data saving starts during module loading', async () => {
    const { prefetchExploreData, prefetchAuthorsData, prefetchPostDetail } =
      await loadPrefetchModule()
    const pending = Promise.all([
      prefetchExploreData(),
      prefetchAuthorsData(),
      prefetchPostDetail('post-one', { includeComments: true }),
    ])
    expect(mocks.runWhenIdle).toHaveBeenCalledTimes(3)
    setConnection({ effectiveType: '4g', saveData: true })
    await pending

    expect(mocks.getPublicPostList).not.toHaveBeenCalled()
    expect(mocks.getPublicAuthorList).not.toHaveBeenCalled()
    expect(mocks.getPublicPostDetail).not.toHaveBeenCalled()
    expect(mocks.getPostComments).not.toHaveBeenCalled()
  })

  it.each([
    ['explore', mocks.getPublicPostList, mocks.exploreData],
    ['authors', mocks.getPublicAuthorList, mocks.authorsData],
    ['detail', mocks.getPublicPostDetail, mocks.getPost],
  ] as const)(
    'rechecks data saving after the %s cache read and allows retry',
    async (kind, cache, request) => {
      const { prefetchExploreData, prefetchAuthorsData, prefetchPostDetail } =
        await loadPrefetchModule()
      const prefetch = {
        explore: prefetchExploreData,
        authors: prefetchAuthorsData,
        detail: () => prefetchPostDetail('post-one'),
      }[kind]
      cache.mockImplementationOnce(async (key, fetcher) => {
        setConnection({ effectiveType: '4g', saveData: true })
        return fetcher(key)
      })
      await prefetch()
      expect(cache).toHaveBeenCalledOnce()
      expect(request).not.toHaveBeenCalled()
      setConnection({ effectiveType: '4g' })
      await prefetch()
      expect(request).toHaveBeenCalledOnce()
    }
  )

  it('skips a pending detail refresh after disposal and permits a new prefetch', async () => {
    const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
    mocks.getPublicPostDetail.mockImplementationOnce(async (id, fetcher) => {
      disposePrefetch()
      return fetcher(id)
    })
    expect(await prefetchPostDetail('old')).toBe(false)
    expect(mocks.getPost).not.toHaveBeenCalled()
    expect(await prefetchPostDetail('new')).toBe(true)
    expect(mocks.getPost).toHaveBeenCalledExactlyOnceWith('new', {
      signal: expect.objectContaining({ aborted: true }),
      skipErrorToast: true,
    })
  })

  it('distinguishes a skipped or failed detail prefetch from a successful retry', async () => {
    const { prefetchPostDetail } = await loadPrefetchModule()
    setConnection({ effectiveType: '3g' })
    expect(await prefetchPostDetail('post-one')).toBe(false)
    expect(mocks.runWhenIdle).not.toHaveBeenCalled()

    setConnection({ effectiveType: '4g' })
    mocks.getPost.mockRejectedValueOnce(new Error('Network unavailable'))
    expect(await prefetchPostDetail('post-one')).toBe(false)
    mocks.getPost.mockResolvedValueOnce({ id: 'post-one' })
    expect(await prefetchPostDetail('post-one')).toBe(true)
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

  it('does not count a cancelled idle task as a completed detail prefetch', async () => {
    const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
    const cancel = vi.fn()
    mocks.runWhenIdle.mockImplementationOnce(() => cancel)
    const pending = prefetchPostDetail('post-one')
    disposePrefetch()
    expect(await pending).toBe(false)
    expect(cancel).toHaveBeenCalledOnce()
    expect(mocks.getPublicPostDetail).not.toHaveBeenCalled()
  })

  it.each(['hit', 'miss'])(
    'discards late detail writes on a cache %s when inactive',
    async (kind) => {
      const { prefetchPostDetail } = await loadPrefetchModule()
      const { getPublicPostDetail } = await import('../cache/publicContentCache')
      mocks.getPublicPostDetail.mockImplementation(getPublicPostDetail)
      if (kind === 'hit') mocks.getPostEntity.mockResolvedValueOnce({ id: 'post-one' })
      const response = Promise.withResolvers<{ id: string }>()
      mocks.getPost.mockReturnValueOnce(response.promise)
      let current = true
      const pending = prefetchPostDetail('post-one', { canStart: () => current })
      await vi.dynamicImportSettled()
      expect(mocks.getPost).toHaveBeenCalledOnce()
      current = false
      response.resolve({ id: 'post-one' })
      expect(await pending).toBe(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.setPostEntity).not.toHaveBeenCalled()

      mocks.getPost.mockResolvedValueOnce({ id: 'post-one' })
      expect(await prefetchPostDetail('post-one')).toBe(true)
      expect(mocks.setPostEntity).toHaveBeenCalledExactlyOnceWith('post-one', { id: 'post-one' })
    }
  )

  it('aborts in-flight detail and comment requests on disposal without cancelling retries', async () => {
    const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
    const response = Promise.withResolvers<{ id: string }>()
    mocks.getPost.mockReturnValueOnce(response.promise)
    mocks.getPostComments.mockReturnValueOnce(response.promise)
    const pending = prefetchPostDetail('post-one', { includeComments: true })
    await vi.dynamicImportSettled()
    expect(mocks.getPost).toHaveBeenCalledOnce()
    expect(mocks.getPostComments).toHaveBeenCalledOnce()
    disposePrefetch()
    expect(await pending).toBe(false)
    response.resolve({ id: 'post-one' })
    expect(mocks.getPost.mock.calls[0]?.[1].signal?.aborted).toBe(true)
    expect(mocks.getPostComments.mock.calls[0]?.[2]?.signal.aborted).toBe(true)
    expect(await prefetchPostDetail('post-one')).toBe(true)
    expect(mocks.getPost.mock.calls[1]?.[1].signal.aborted).toBe(true)
    expect(mocks.reportClientError).not.toHaveBeenCalled()
  })

  it.each(['detail', 'comments'] as const)(
    'cancels only the failed task and its sibling requests after a %s failure',
    async (failed) => {
      const { prefetchPostDetail } = await loadPrefetchModule()
      const detail = Promise.withResolvers<{ id: string }>()
      const comments = Promise.withResolvers<unknown>()
      const unrelated = Promise.withResolvers<{ id: string }>()
      mocks.getPost.mockReturnValueOnce(detail.promise).mockReturnValueOnce(unrelated.promise)
      mocks.getPostComments.mockReturnValueOnce(comments.promise)
      const pending = prefetchPostDetail('failed', { includeComments: true })
      await vi.dynamicImportSettled()
      const other = prefetchPostDetail('unrelated')
      await vi.dynamicImportSettled()
      expect(mocks.getPost.mock.calls[0]?.[1].signal.aborted).toBe(false)
      expect(mocks.getPostComments.mock.calls[0]?.[2].signal.aborted).toBe(false)
      if (failed === 'detail') detail.reject(new Error('Detail failed'))
      else comments.reject(new Error('Comments failed'))
      expect(await pending).toBe(false)
      expect(mocks.getPost.mock.calls[0]?.[1].signal.aborted).toBe(true)
      expect(mocks.getPostComments.mock.calls[0]?.[2].signal.aborted).toBe(true)
      expect(mocks.getPost.mock.calls[1]?.[1].signal.aborted).toBe(false)
      detail.resolve({ id: 'failed' })
      comments.resolve({ items: [] })
      unrelated.resolve({ id: 'unrelated' })
      expect(await other).toBe(true)
    }
  )

  it('waits for a cached detail refresh instead of declaring an early prefetch success', async () => {
    const { prefetchPostDetail } = await loadPrefetchModule()
    const { getPublicPostDetail } = await import('../cache/publicContentCache')
    mocks.getPublicPostDetail.mockImplementation(getPublicPostDetail)
    mocks.getPostEntity.mockResolvedValueOnce({ id: 'cached' })
    const refresh = Promise.withResolvers<{ id: string }>()
    mocks.getPost.mockReturnValueOnce(refresh.promise)
    const done = vi.fn()
    const pending = prefetchPostDetail('cached').then(done)
    await vi.dynamicImportSettled()
    expect(mocks.getPublicPostDetail).toHaveBeenCalledWith(
      'cached',
      expect.any(Function),
      expect.objectContaining({ waitForRefresh: true, isCurrent: expect.any(Function) })
    )
    expect(done).not.toHaveBeenCalled()
    refresh.resolve({ id: 'cached' })
    await pending
    expect(done).toHaveBeenCalledExactlyOnceWith(true)
    expect(mocks.setPostEntity).toHaveBeenCalledExactlyOnceWith('cached', { id: 'cached' })
  })

  it('cancels pending route imports when disposed before idle work runs', async () => {
    const idleCleanup = vi.fn()
    mocks.runWhenIdle.mockImplementation(() => idleCleanup)
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener')

    Object.defineProperty(document, 'readyState', {
      configurable: true,
      value: 'loading',
    })

    const { prefetchCriticalRoutes, disposePrefetch } = await loadPrefetchModule()

    prefetchCriticalRoutes()
    window.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(1000)

    disposePrefetch()
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' })
    prefetchCriticalRoutes()
    await vi.advanceTimersByTimeAsync(999)

    expect(removeEventListenerSpy).toHaveBeenCalledWith('load', expect.any(Function))
    expect(idleCleanup).toHaveBeenCalled()
    expect(mocks.runWhenIdle).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.runWhenIdle).toHaveBeenCalledTimes(2)
    disposePrefetch()
  })

  it('prefetches hovered internal routes and removes listeners on dispose', async () => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const removeEventListenerSpy = vi.spyOn(document, 'removeEventListener')

    document.body.innerHTML = `<a id="profile-settings" href="${window.location.origin}/profile/settings">settings</a>`

    setupHoverPrefetch()
    document
      .getElementById('profile-settings')
      ?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(100)
    await flushMicrotasks()

    expect(mocks.settingsViewLoaded).toHaveBeenCalledTimes(1)

    disposeHoverPrefetch()
    expect(removeEventListenerSpy).toHaveBeenCalledWith('mouseover', expect.any(Function))
    expect(removeEventListenerSpy).toHaveBeenCalledWith('mouseout', expect.any(Function))
  })

  it('loads the journal for the favorites link', async () => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const link = document.createElement('a')
    link.href = '/profile/favorites?from=menu#saved'
    document.body.append(link)
    setupHoverPrefetch()
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(100)
    await vi.dynamicImportSettled()
    disposeHoverPrefetch()

    expect(mocks.profileSectionLoaded).not.toHaveBeenCalled()
    expect(mocks.journalViewLoaded).toHaveBeenCalledOnce()
    expect(mocks.profileLayoutLoaded).toHaveBeenCalledOnce()
    expect(mocks.exploreViewLoaded).not.toHaveBeenCalled()
  })

  it.each(['leave', 'remove', 'replace', '2g', 'dispose'])(
    'drops the delayed link prefetch on %s',
    async (change) => {
      const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
      const link = document.createElement('a')
      link.href = '/search'
      document.body.append(link)
      setupHoverPrefetch()
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      vi.advanceTimersByTime(90)
      if (change === 'leave') link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
      if (change === 'remove') link.remove()
      if (change === 'replace') link.href = 'https://example.org/profile'
      if (change === '2g') setConnection({ effectiveType: '2g' })
      if (change === 'dispose') disposeHoverPrefetch()
      await vi.advanceTimersByTimeAsync(10)
      disposeHoverPrefetch()

      expect(mocks.runWhenIdle).not.toHaveBeenCalled()
    }
  )

  it('counts time across child elements of the same link', async () => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const link = document.createElement('a')
    link.href = '/authors'
    const icon = document.createElement('span')
    link.append(icon)
    document.body.append(link)
    setupHoverPrefetch()
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(70)
    link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: icon }))
    icon.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: link }))
    await vi.advanceTimersByTimeAsync(30)
    disposeHoverPrefetch()

    expect(mocks.runWhenIdle).toHaveBeenCalledTimes(1)
  })

  it('rechecks hover intent and network before an idle import and allows a later retry', async () => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const link = document.createElement('a')
    link.href = '/about'
    document.body.append(link)
    const idleTasks: Array<() => void> = []
    mocks.runWhenIdle.mockImplementation((task) => {
      idleTasks.push(task)
      return vi.fn()
    })
    setupHoverPrefetch()
    const hover = () => {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      vi.advanceTimersByTime(100)
    }
    const leave = () => link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))

    hover()
    leave()
    hover()
    idleTasks.shift()?.()
    await vi.dynamicImportSettled()
    expect(mocks.aboutViewLoaded).not.toHaveBeenCalled()

    setConnection({ saveData: true })
    idleTasks.shift()?.()
    await vi.dynamicImportSettled()
    expect(mocks.aboutViewLoaded).not.toHaveBeenCalled()

    leave()
    setConnection({ effectiveType: '4g' })
    hover()
    idleTasks.shift()?.()
    await vi.dynamicImportSettled()
    disposeHoverPrefetch()
    expect(mocks.runWhenIdle).toHaveBeenCalledTimes(3)
    expect(mocks.aboutViewLoaded).toHaveBeenCalledOnce()
  })

  it('prefetches a post without loading the optional comments module', async () => {
    const loadComments = vi.fn(() => {
      throw new Error('Comments unavailable')
    })
    vi.doMock('@/api/commentService', loadComments)
    const { prefetchPostDetail } = await loadPrefetchModule()

    expect(await prefetchPostDetail('post-only')).toBe(true)
    expect(mocks.getPost).toHaveBeenCalledOnce()
    expect(loadComments).not.toHaveBeenCalled()

    expect(await prefetchPostDetail('both', { includeComments: true })).toBe(false)
    expect(loadComments).toHaveBeenCalledOnce()
  })

  it('prefetches post detail using cache when available and comments when requested', async () => {
    const cachedPost = { id: 'post-cached' }
    mocks.getPublicPostDetail
      .mockResolvedValueOnce({ data: cachedPost, source: 'cache', stale: false, key: 'cached' })
      .mockImplementationOnce(async (postId, fetcher, config) => ({
        data: await fetcher(postId, { signal: config?.signal }),
        source: 'network',
        stale: false,
        key: 'fresh',
      }))
    mocks.getPost.mockResolvedValue({ id: 'post-fresh' })
    mocks.getPostComments.mockResolvedValue({ items: [] })
    mocks.setPostEntity.mockResolvedValue(undefined)

    const { prefetchPostDetail } = await loadPrefetchModule()

    expect(await prefetchPostDetail('post-cached')).toBe(true)
    expect(mocks.getPost).not.toHaveBeenCalled()
    expect(mocks.getPostComments).not.toHaveBeenCalled()

    expect(await prefetchPostDetail('post-fresh', { includeComments: true })).toBe(true)

    const requestConfig = { signal: expect.any(AbortSignal), skipErrorToast: true }
    expect(mocks.getPost).toHaveBeenCalledWith('post-fresh', requestConfig)
    expect(mocks.setPostEntity).not.toHaveBeenCalled()
    expect(mocks.getPostComments).toHaveBeenCalledWith('post-fresh', { limit: 20 }, requestConfig)
  })

  it('does not read the detail cache when its session changes while waiting for idle', async () => {
    let runIdleTask = () => {}
    mocks.runWhenIdle.mockImplementation((task) => {
      runIdleTask = task
      return vi.fn()
    })

    const { prefetchPostDetail } = await loadPrefetchModule()
    let current = true
    const pending = prefetchPostDetail('post-stale', { canStart: () => current })
    current = false
    runIdleTask()
    expect(await pending).toBe(false)

    expect(mocks.getPublicPostDetail).not.toHaveBeenCalled()
    expect(mocks.getPost).not.toHaveBeenCalled()
  })

  it('does not request a post when its session changes during the local detail read', async () => {
    let current = true
    mocks.getPublicPostDetail.mockImplementationOnce(async (postId, fetcher) => {
      current = false
      return fetcher(postId)
    })
    const { prefetchPostDetail } = await loadPrefetchModule()

    expect(await prefetchPostDetail('post-stale', { canStart: () => current })).toBe(false)

    expect(mocks.getPublicPostDetail).toHaveBeenCalledTimes(1)
    expect(mocks.getPost).not.toHaveBeenCalled()
  })
})
