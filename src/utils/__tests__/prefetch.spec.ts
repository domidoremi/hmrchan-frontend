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
  exploreViewLoaded: vi.fn(),
  journalViewLoaded: vi.fn(),
  scheduleViewLoaded: vi.fn(),
  profileSectionLoaded: vi.fn(),
  communityLayoutLoaded: vi.fn(),
  profileLayoutLoaded: vi.fn(),
  discussionDetailViewLoaded: vi.fn(),
  notificationsViewLoaded: vi.fn(),
  securityViewLoaded: vi.fn(),
  searchViewLoaded: vi.fn(),
  postDetailViewLoaded: vi.fn(),
  authorsViewLoaded: vi.fn(),
  communityViewLoaded: vi.fn(),
  profileViewLoaded: vi.fn(),
  settingsViewLoaded: vi.fn(),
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

vi.mock('@/api/commentService', () => ({
  commentService: {
    getPostComments: (...args: Parameters<typeof mocks.getPostComments>) =>
      mocks.getPostComments(...args),
  },
}))

vi.mock('@/utils/cache', () => ({
  postCache: {
    getPostEntity: (...args: Parameters<typeof mocks.getPostEntity>) =>
      mocks.getPostEntity(...args),
    setPostEntity: (...args: Parameters<typeof mocks.setPostEntity>) =>
      mocks.setPostEntity(...args),
  },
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
vi.mock('@/views/ExplorePage.vue', () => {
  mocks.exploreViewLoaded()
  return { default: {} }
})
vi.mock('@/views/SchedulePage.vue', () => {
  mocks.scheduleViewLoaded()
  return { default: {} }
})
vi.mock('@/views/profile/ProfileSectionPage.vue', () => {
  mocks.profileSectionLoaded()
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
    vi.doMock('@/features/journal/JournalPage.vue', () => {
      mocks.journalViewLoaded()
      return { default: {} }
    })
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
    mocks.getPublicPostList.mockImplementation(async (params, fetcher) => fetcher(params))
    mocks.getPublicAuthorList.mockReset()
    mocks.getPublicAuthorList.mockImplementation(async (params, fetcher) => fetcher(params))
    mocks.getPublicPostDetail.mockReset()
    mocks.getPublicPostDetail.mockImplementation(async (postId, fetcher) => fetcher(postId))
    mocks.homeViewLoaded.mockClear()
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
    mocks.settingsViewLoaded.mockClear()
    setConnection({ effectiveType: '4g', saveData: false })
    Object.defineProperty(document, 'readyState', {
      configurable: true,
      value: 'complete',
    })
  })

  afterEach(() => {
    vi.doUnmock('@/features/journal/JournalPage.vue')
    vi.doUnmock('@/layouts/CommunityLayout.vue')
    vi.doUnmock('@/views/DiscussionDetailPage.vue')
    vi.doUnmock('@/layouts/ProfileLayout.vue')
    vi.doUnmock('@/views/ProfilePage.vue')
    vi.doUnmock('@/views/ProfileNotificationsPage.vue')
    vi.doUnmock('@/views/ProfileSecurityPage.vue')
    vi.doUnmock('@/views/ProfileSettingsPage.vue')
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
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

  it('still prefetches lists when explicitly requested', async () => {
    const { prefetchExploreData, prefetchAuthorsData } = await loadPrefetchModule()

    await prefetchExploreData()
    await prefetchAuthorsData()

    expect(mocks.exploreData).toHaveBeenCalledExactlyOnceWith(
      { limit: 20, cursor: null },
      { skipErrorToast: true }
    )
    expect(mocks.authorsData).toHaveBeenCalledExactlyOnceWith(
      { cursor: null, limit: 20 },
      { skipErrorToast: true }
    )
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

    expect(removeEventListenerSpy).toHaveBeenCalledWith('load', expect.any(Function))
    expect(idleCleanup).toHaveBeenCalled()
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
  })

  it('prefetches post detail using cache when available and comments when requested', async () => {
    const cachedPost = { id: 'post-cached' }
    mocks.getPublicPostDetail
      .mockResolvedValueOnce({ data: cachedPost, source: 'cache', stale: false, key: 'cached' })
      .mockImplementationOnce(async (postId, fetcher) => ({
        data: await fetcher(postId),
        source: 'network',
        stale: false,
        key: 'fresh',
      }))
    mocks.getPost.mockResolvedValue({ id: 'post-fresh' })
    mocks.getPostComments.mockResolvedValue({ items: [] })
    mocks.setPostEntity.mockResolvedValue(undefined)

    const { prefetchPostDetail } = await loadPrefetchModule()

    await prefetchPostDetail('post-cached')
    expect(mocks.getPost).not.toHaveBeenCalled()
    expect(mocks.getPostComments).not.toHaveBeenCalled()

    await prefetchPostDetail('post-fresh', { includeComments: true })

    expect(mocks.getPost).toHaveBeenCalledWith('post-fresh', { skipErrorToast: true })
    expect(mocks.setPostEntity).not.toHaveBeenCalled()
    expect(mocks.getPostComments).toHaveBeenCalledWith('post-fresh', { limit: 20 })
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
    await pending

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

    await prefetchPostDetail('post-stale', { canStart: () => current })

    expect(mocks.getPublicPostDetail).toHaveBeenCalledTimes(1)
    expect(mocks.getPost).not.toHaveBeenCalled()
  })
})
