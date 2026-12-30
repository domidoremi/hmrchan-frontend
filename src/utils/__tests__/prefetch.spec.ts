import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPublicAuthorList,
  getPublicPostDetail,
  getPublicPostList,
} from '../cache/publicContentCache'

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
  getPostList: vi.fn(),
  setPostList: vi.fn(),
  getAuthorList: vi.fn(),
  setAuthorList: vi.fn(),
  getPublicSnapshot: vi.fn(),
  setPublicSnapshot: vi.fn(),
  getPublicPostList: vi.fn(),
  getPublicAuthorList: vi.fn(),
  getPublicPostDetail: vi.fn(),
  homeViewLoaded: vi.fn(),
  exploreViewLoaded: vi.fn(),
  scheduleViewLoaded: vi.fn(),
  communityLayoutLoaded: vi.fn(),
  profileLayoutLoaded: vi.fn(),
  discussionDetailViewLoaded: vi.fn(),
  notificationsViewLoaded: vi.fn(),
  securityViewLoaded: vi.fn(),
  journalViewLoaded: vi.fn(),
  searchViewLoaded: vi.fn(),
  postDetailViewLoaded: vi.fn(),
  authorsViewLoaded: vi.fn(),
  communityViewLoaded: vi.fn(),
  profileViewLoaded: vi.fn(),
  profileSectionViewLoaded: vi.fn(),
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

vi.mock('@/api/commentService', () => ({
  commentService: {
    getPostComments: (...args: Parameters<typeof mocks.getPostComments>) =>
      mocks.getPostComments(...args),
  },
}))

vi.mock('../cache/postCache', () => ({
  postCache: {
    getPostEntity: mocks.getPostEntity,
    setPostEntity: mocks.setPostEntity,
    getList: mocks.getPostList,
    setList: mocks.setPostList,
  },
}))

vi.mock('../cache/authorCache', () => ({
  authorCache: {
    getList: mocks.getAuthorList,
    setList: mocks.setAuthorList,
  },
}))

vi.mock('../cache/publicSnapshotCache', () => ({
  getPublicSnapshot: mocks.getPublicSnapshot,
  setPublicSnapshot: mocks.setPublicSnapshot,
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
    mocks.getPostList.mockReset()
    mocks.setPostList.mockReset()
    mocks.getAuthorList.mockReset()
    mocks.setAuthorList.mockReset()
    mocks.getPublicSnapshot.mockReset()
    mocks.setPublicSnapshot.mockReset()
    mocks.getPublicPostList.mockReset()
    mocks.getPublicPostList.mockImplementation(getPublicPostList)
    mocks.getPublicAuthorList.mockReset()
    mocks.getPublicAuthorList.mockImplementation(getPublicAuthorList)
    mocks.getPublicPostDetail.mockReset()
    mocks.getPublicPostDetail.mockImplementation(getPublicPostDetail)
    mocks.homeViewLoaded.mockClear()
    mocks.exploreViewLoaded.mockClear()
    mocks.scheduleViewLoaded.mockClear()
    mocks.communityLayoutLoaded.mockClear()
    mocks.profileLayoutLoaded.mockClear()
    mocks.discussionDetailViewLoaded.mockClear()
    mocks.notificationsViewLoaded.mockClear()
    mocks.securityViewLoaded.mockClear()
    mocks.journalViewLoaded.mockClear()
    mocks.searchViewLoaded.mockClear()
    mocks.postDetailViewLoaded.mockClear()
    mocks.authorsViewLoaded.mockClear()
    mocks.communityViewLoaded.mockClear()
    mocks.profileViewLoaded.mockClear()
    mocks.profileSectionViewLoaded.mockClear()
    mocks.settingsViewLoaded.mockClear()
    mocks.aboutViewLoaded.mockClear()
    vi.doMock('@/views/AboutPage.vue', () => {
      mocks.aboutViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/features/journal/JournalPage.vue', () => {
      mocks.journalViewLoaded()
      return { default: {} }
    })
    vi.doMock('@/views/profile/ProfileSectionPage.vue', () => {
      mocks.profileSectionViewLoaded()
      return { default: {} }
    })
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
    vi.doUnmock('@/views/AboutPage.vue')
    vi.doUnmock('@/views/profile/ProfileSectionPage.vue')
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
      expect(mocks.profileSectionViewLoaded).not.toHaveBeenCalled()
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
    const retry = vi.fn().mockResolvedValue({})
    await prefetchRoute('post-detail', retry)
    expect(retry).toHaveBeenCalledOnce()
  })

  it('shares one in-flight route import with a batch that waits for it', async () => {
    const { prefetchRoute, prefetchRoutes } = await loadPrefetchModule()
    const deferred = Promise.withResolvers<void>()
    const load = vi.fn(() => deferred.promise)
    const next = vi.fn().mockResolvedValue({})
    const hover = prefetchRoute('search', load, { priority: 'high' })
    const batch = prefetchRoutes([
      { name: 'search', importFn: load },
      { name: 'authors', importFn: next },
    ])
    await flushMicrotasks()
    expect(load).toHaveBeenCalledOnce()
    expect(mocks.runWhenIdle).toHaveBeenCalledOnce()
    expect(next).not.toHaveBeenCalled()

    deferred.resolve()
    await Promise.all([hover, batch])
    expect(next).toHaveBeenCalledOnce()
  })

  it('does not mark a late import from a disposed batch as prefetched', async () => {
    const { prefetchRoute, disposePrefetch } = await loadPrefetchModule()
    const deferred = Promise.withResolvers<void>()
    const old = prefetchRoute('search', () => deferred.promise)
    disposePrefetch()
    await old
    deferred.resolve()
    await flushMicrotasks()

    const replacement = vi.fn().mockResolvedValue({})
    await prefetchRoute('search', replacement)
    expect(replacement).toHaveBeenCalledOnce()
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

  it('still prefetches lists when explicitly requested', async () => {
    mocks.exploreData.mockResolvedValue({ items: [] })
    mocks.authorsData.mockResolvedValue({ items: [] })
    const { prefetchExploreData, prefetchAuthorsData } = await loadPrefetchModule()

    await prefetchExploreData()
    await prefetchAuthorsData()

    expect(mocks.exploreData).toHaveBeenCalledExactlyOnceWith(
      { limit: 20, cursor: null },
      expect.objectContaining({ skipErrorToast: true })
    )
    expect(mocks.authorsData).toHaveBeenCalledExactlyOnceWith(
      { cursor: null, limit: 20 },
      expect.objectContaining({ skipErrorToast: true })
    )
  })

  describe.each(['posts', 'authors'] as const)('%s list prefetch disposal', (kind) => {
    const readList = kind === 'posts' ? mocks.getPostList : mocks.getAuthorList
    const writeList = kind === 'posts' ? mocks.setPostList : mocks.setAuthorList
    const requestList = kind === 'posts' ? mocks.exploreData : mocks.authorsData
    const loadList = kind === 'posts' ? mocks.getPublicPostList : mocks.getPublicAuthorList
    let completed: ReturnType<typeof Promise.withResolvers<void>>

    beforeEach(() => {
      completed = Promise.withResolvers<void>()
      loadList.mockImplementation(async (params, fetcher, config) => {
        try {
          return kind === 'posts'
            ? await getPublicPostList(params, fetcher, config)
            : await getPublicAuthorList(params, fetcher, config)
        } finally {
          completed.resolve()
        }
      })
    })

    it('does not request a list after disposal during the cache read', async () => {
      const started = Promise.withResolvers<void>()
      const cached = Promise.withResolvers<undefined>()
      readList.mockImplementationOnce(() => {
        started.resolve()
        return cached.promise
      })
      requestList.mockResolvedValue({ items: [] })
      const prefetch = await loadPrefetchModule()
      const pending =
        kind === 'posts' ? prefetch.prefetchExploreData() : prefetch.prefetchAuthorsData()
      await started.promise

      prefetch.disposePrefetch()
      await pending
      cached.resolve(undefined)
      await completed.promise
      await vi.runAllTimersAsync()

      expect.soft(requestList).not.toHaveBeenCalled()
      expect.soft(writeList).not.toHaveBeenCalled()
      expect.soft(mocks.setPublicSnapshot).not.toHaveBeenCalled()
    })

    it('discards a list response received after disposal', async () => {
      const started = Promise.withResolvers<void>()
      const response = Promise.withResolvers<{ items: [] }>()
      requestList.mockImplementationOnce(() => {
        started.resolve()
        return response.promise
      })
      const prefetch = await loadPrefetchModule()
      const pending =
        kind === 'posts' ? prefetch.prefetchExploreData() : prefetch.prefetchAuthorsData()
      await started.promise

      prefetch.disposePrefetch()
      await pending
      response.resolve({ items: [] })
      await completed.promise
      await vi.runAllTimersAsync()

      expect(requestList).toHaveBeenCalledTimes(1)
      expect(requestList.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      expect.soft(writeList).not.toHaveBeenCalled()
      expect.soft(mocks.setPublicSnapshot).not.toHaveBeenCalled()
    })

    it('caches a new list prefetch after disposal', async () => {
      requestList.mockResolvedValue({ items: [] })
      const prefetch = await loadPrefetchModule()
      prefetch.disposePrefetch()

      await (kind === 'posts' ? prefetch.prefetchExploreData() : prefetch.prefetchAuthorsData())
      await completed.promise
      await vi.runAllTimersAsync()

      expect(requestList).toHaveBeenCalledExactlyOnceWith(
        { cursor: null, limit: 20 },
        expect.objectContaining({ skipErrorToast: true })
      )
      expect(requestList.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
      expect(requestList.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
      expect(writeList).toHaveBeenCalledExactlyOnceWith(
        { cursor: null, limit: 20 },
        [],
        0,
        undefined,
        { next_cursor: null, has_more: false }
      )
      expect(mocks.setPublicSnapshot).toHaveBeenCalledTimes(kind === 'posts' ? 1 : 0)
    })
  })

  it('cancels pending route imports when disposed before idle work runs', async () => {
    const idleCleanup = vi.fn()
    mocks.runWhenIdle.mockImplementationOnce(() => idleCleanup)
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
    await vi.dynamicImportSettled()
    await flushMicrotasks()

    expect(removeEventListenerSpy).toHaveBeenCalledWith('load', expect.any(Function))
    expect(idleCleanup).toHaveBeenCalled()
    expect(mocks.runWhenIdle).toHaveBeenCalledTimes(1)
    expect(mocks.journalViewLoaded).not.toHaveBeenCalled()
    expect(mocks.searchViewLoaded).not.toHaveBeenCalled()
    expect(mocks.postDetailViewLoaded).not.toHaveBeenCalled()
    expect(mocks.authorsViewLoaded).not.toHaveBeenCalled()
    expect(mocks.profileViewLoaded).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'stops an in-flight batch after disposal while allowing a new batch (rejected: %s)',
    async (reject) => {
      const { prefetchRoutes, disposePrefetch } = await loadPrefetchModule()
      const inFlight = Promise.withResolvers<void>()
      const firstImport = vi.fn(() => inFlight.promise)
      const abandonedImport = vi.fn().mockResolvedValue({})
      const replacementImport = vi.fn().mockResolvedValue({})
      const batch = prefetchRoutes([
        { name: 'in-flight', importFn: firstImport },
        { name: 'abandoned', importFn: abandonedImport },
      ])
      expect(firstImport).toHaveBeenCalledTimes(1)

      disposePrefetch()
      await prefetchRoutes([{ name: 'replacement', importFn: replacementImport }])
      if (reject) inFlight.reject(new Error('Import failed'))
      else inFlight.resolve()
      await batch

      expect(abandonedImport).not.toHaveBeenCalled()
      expect(replacementImport).toHaveBeenCalledTimes(1)
    }
  )

  it('allows a fresh batch after cancelling an idle batch', async () => {
    const { prefetchRoutes, disposePrefetch } = await loadPrefetchModule()
    mocks.runWhenIdle.mockImplementationOnce(() => vi.fn())
    const firstImport = vi.fn().mockResolvedValue({})
    const nextImport = vi.fn().mockResolvedValue({})
    const batch = prefetchRoutes([
      { name: 'cancelled', importFn: firstImport },
      { name: 'next', importFn: nextImport },
    ])

    disposePrefetch()
    await batch
    expect(firstImport).not.toHaveBeenCalled()
    expect(nextImport).not.toHaveBeenCalled()

    await prefetchRoutes([{ name: 'next', importFn: nextImport }])
    expect(nextImport).toHaveBeenCalledTimes(1)
  })

  it.each([
    { path: '/profile/settings', viewLoaded: mocks.settingsViewLoaded },
    { path: '/profile/favorites', viewLoaded: mocks.journalViewLoaded },
  ])('prefetches $path on hover and removes listeners on dispose', async ({ path, viewLoaded }) => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const removeEventListenerSpy = vi.spyOn(document, 'removeEventListener')

    document.body.innerHTML = `<a href="${window.location.origin}${path}">Profile</a>`

    setupHoverPrefetch()
    try {
      document.querySelector('a')?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(100)
      await vi.dynamicImportSettled()

      expect(mocks.profileSectionViewLoaded).not.toHaveBeenCalled()
      expect(viewLoaded).toHaveBeenCalledTimes(1)
    } finally {
      disposeHoverPrefetch()
    }
    expect(removeEventListenerSpy).toHaveBeenCalledWith('mouseover', expect.any(Function))
    expect(removeEventListenerSpy).toHaveBeenCalledWith('mouseout', expect.any(Function))
  })

  it.each(['button', 'external link'])(
    'cancels pending hover prefetch when moving to a %s',
    async (destinationType) => {
      const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
      const link = document.createElement('a')
      link.href = `${window.location.origin}/about`
      const destination = document.createElement(destinationType === 'button' ? 'button' : 'a')
      destination.setAttribute('href', 'https://elsewhere.invalid/')
      document.body.append(link, destination)

      setupHoverPrefetch()
      try {
        link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        await vi.advanceTimersByTimeAsync(50)
        destination.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        await vi.advanceTimersByTimeAsync(100)
        await vi.dynamicImportSettled()

        expect(mocks.runWhenIdle).not.toHaveBeenCalled()
        expect(mocks.aboutViewLoaded).not.toHaveBeenCalled()
      } finally {
        disposeHoverPrefetch()
      }
    }
  )

  it('cancels pending hover prefetch when the pointer leaves the document', async () => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const link = document.createElement('a')
    link.href = `${window.location.origin}/about`
    document.body.append(link)

    setupHoverPrefetch()
    try {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(50)
      link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null }))
      await vi.advanceTimersByTimeAsync(100)
      await vi.dynamicImportSettled()

      expect(mocks.runWhenIdle).not.toHaveBeenCalled()
      expect(mocks.aboutViewLoaded).not.toHaveBeenCalled()
    } finally {
      disposeHoverPrefetch()
    }
  })

  it('keeps the original hover delay when moving between a link label and its SVG icon', async () => {
    const { setupHoverPrefetch, disposeHoverPrefetch } = await loadPrefetchModule()
    const link = document.createElement('a')
    link.href = `${window.location.origin}/about`
    const label = document.createElement('span')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    svg.append(path)
    link.append(label, svg)
    document.body.append(link)

    setupHoverPrefetch()
    try {
      label.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(60)
      label.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: path }))
      path.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: label }))
      await vi.advanceTimersByTimeAsync(40)
      await vi.dynamicImportSettled()

      expect(mocks.aboutViewLoaded).toHaveBeenCalledTimes(1)
    } finally {
      disposeHoverPrefetch()
    }
  })

  it.each([
    { effectiveType: '4g', saveData: true },
    { effectiveType: '3g', saveData: false },
  ])('does not count a network-gated detail as prefetched: %o', async (connection) => {
    const { prefetchPostDetail } = await loadPrefetchModule()
    setConnection(connection)
    await expect(prefetchPostDetail('skipped')).resolves.toBe(false)
    expect(mocks.runWhenIdle).not.toHaveBeenCalled()
    expect(mocks.getPublicPostDetail).not.toHaveBeenCalled()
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

    await expect(prefetchPostDetail('post-cached')).resolves.toBe(true)
    expect(mocks.getPost).not.toHaveBeenCalled()
    expect(mocks.getPostComments).not.toHaveBeenCalled()

    await expect(prefetchPostDetail('post-fresh', { includeComments: true })).resolves.toBe(true)

    expect(mocks.getPost).toHaveBeenCalledWith('post-fresh', { skipErrorToast: true })
    expect(mocks.setPostEntity).not.toHaveBeenCalled()
    expect(mocks.getPostComments).toHaveBeenCalledWith(
      'post-fresh',
      { limit: 20 },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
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
    await expect(pending).resolves.toBe(false)

    expect(mocks.getPublicPostDetail).not.toHaveBeenCalled()
    expect(mocks.getPost).not.toHaveBeenCalled()
  })

  it('does not request a post when its session changes during the local detail read', async () => {
    let current = true
    mocks.getPostEntity.mockImplementationOnce(async () => {
      current = false
    })
    const { prefetchPostDetail } = await loadPrefetchModule()

    await prefetchPostDetail('post-stale', { canStart: () => current })

    expect(mocks.getPostEntity).toHaveBeenCalledTimes(1)
    expect(mocks.getPost).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'discards detail responses from an expired session (cache hit: %s)',
    async (cacheHit) => {
      const { prefetchPostDetail } = await loadPrefetchModule()
      const started = Promise.withResolvers<void>()
      const response = Promise.withResolvers<{ id: string }>()
      mocks.getPostEntity.mockResolvedValue(cacheHit ? { id: 'post-stale' } : undefined)
      mocks.getPost.mockImplementationOnce(() => {
        started.resolve()
        return response.promise
      })
      let current = true
      const pending = prefetchPostDetail('post-stale', { canStart: () => current })
      await started.promise
      current = false
      response.resolve({ id: 'post-stale' })
      await expect(pending).resolves.toBe(false)
      await flushMicrotasks()

      expect(mocks.setPostEntity).not.toHaveBeenCalled()
    }
  )

  it('does not request a post after disposal during the local detail read', async () => {
    const started = Promise.withResolvers<void>()
    const cached = Promise.withResolvers<undefined>()
    const completed = Promise.withResolvers<void>()
    mocks.getPostEntity.mockImplementationOnce(() => {
      started.resolve()
      return cached.promise
    })
    mocks.getPost.mockResolvedValue({ id: 'post-disposed-read' })
    mocks.getPublicPostDetail.mockImplementationOnce(
      async (...args: Parameters<typeof getPublicPostDetail>) => {
        try {
          return await getPublicPostDetail(...args)
        } finally {
          completed.resolve()
        }
      }
    )
    const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
    const pending = prefetchPostDetail('post-disposed-read')
    await started.promise

    disposePrefetch()
    await pending
    cached.resolve(undefined)
    await completed.promise
    await vi.runAllTimersAsync()

    expect(mocks.getPost).not.toHaveBeenCalled()
    expect(mocks.getPostComments).not.toHaveBeenCalled()
    expect(mocks.setPostEntity).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'discards detail responses after disposal even with a current callback (cache hit: %s)',
    async (cacheHit) => {
      const started = Promise.withResolvers<void>()
      const response = Promise.withResolvers<{ id: string }>()
      mocks.getPostEntity.mockResolvedValue(cacheHit ? { id: 'post-disposed-response' } : undefined)
      mocks.getPost.mockImplementationOnce(() => {
        started.resolve()
        return response.promise
      })
      const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
      const pending = prefetchPostDetail('post-disposed-response', { canStart: () => true })
      await started.promise

      disposePrefetch()
      await expect(pending).resolves.toBe(false)
      response.resolve({ id: 'post-disposed-response' })
      await flushMicrotasks()
      await vi.runAllTimersAsync()

      expect(mocks.getPost).toHaveBeenCalledExactlyOnceWith('post-disposed-response', {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      })
      expect(mocks.setPostEntity).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    'aborts pending detail requests on disposal (include comments: %s)',
    async (includeComments) => {
      const started = Promise.withResolvers<void>()
      const response = Promise.withResolvers<{ id: string }>()
      const commentsStarted = Promise.withResolvers<void>()
      const commentsResponse = Promise.withResolvers<{ items: [] }>()
      const completed = Promise.withResolvers<void>()
      mocks.getPost.mockImplementationOnce(() => {
        started.resolve()
        return response.promise
      })
      mocks.getPostComments.mockImplementationOnce(() => {
        commentsStarted.resolve()
        return commentsResponse.promise
      })
      mocks.getPublicPostDetail.mockImplementationOnce(
        async (...args: Parameters<typeof getPublicPostDetail>) => {
          try {
            return await getPublicPostDetail(...args)
          } finally {
            completed.resolve()
          }
        }
      )
      const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
      const pending = prefetchPostDetail('post-disposed-requests', { includeComments })
      await started.promise
      if (includeComments) await commentsStarted.promise

      disposePrefetch()
      await pending
      response.resolve({ id: 'post-disposed-requests' })
      commentsResponse.resolve({ items: [] })
      await completed.promise
      await flushMicrotasks()

      const detailSignal: AbortSignal | undefined = mocks.getPost.mock.calls[0]?.[1]?.signal
      expect(detailSignal).toBeInstanceOf(AbortSignal)
      expect(detailSignal?.aborted).toBe(true)
      const commentsSignal: AbortSignal | undefined =
        mocks.getPostComments.mock.calls[0]?.[2]?.signal
      expect(mocks.getPostComments).toHaveBeenCalledTimes(includeComments ? 1 : 0)
      expect(commentsSignal).toBe(includeComments ? detailSignal : undefined)
      expect(mocks.setPostEntity).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    'aborts a cached detail refresh after idle work settles (include comments: %s)',
    async (includeComments) => {
      const started = Promise.withResolvers<void>()
      const response = Promise.withResolvers<{ id: string }>()
      const post = { id: 'post-cached-refresh' }
      mocks.getPostEntity.mockResolvedValueOnce(post)
      mocks.getPost.mockImplementationOnce(() => {
        started.resolve()
        return response.promise
      })
      mocks.getPostComments.mockResolvedValueOnce({ items: [] })
      const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
      const pending = prefetchPostDetail(post.id, { includeComments })
      await started.promise
      await vi.runAllTimersAsync()

      const signal: AbortSignal | undefined = mocks.getPost.mock.calls[0]?.[1]?.signal
      expect(signal?.aborted).toBe(false)
      disposePrefetch()
      await pending
      expect.soft(signal?.aborted).toBe(true)
      response.resolve(post)
      await vi.runAllTimersAsync()

      expect(mocks.setPostEntity).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    'aborts a pending detail refresh when comments fail (cache hit: %s)',
    async (cacheHit) => {
      const started = Promise.withResolvers<void>()
      const response = Promise.withResolvers<{ id: string }>()
      const post = { id: 'post-comments-failed' }
      const error = new Error('Comments unavailable')
      mocks.getPostEntity.mockResolvedValueOnce(cacheHit ? post : undefined)
      mocks.getPost.mockImplementationOnce(() => {
        started.resolve()
        return response.promise
      })
      mocks.getPostComments.mockRejectedValueOnce(error)
      const { prefetchPostDetail } = await loadPrefetchModule()
      const pending = prefetchPostDetail(post.id, { includeComments: true })
      await started.promise
      await pending

      const signal: AbortSignal | undefined = mocks.getPost.mock.calls[0]?.[1]?.signal
      expect.soft(signal?.aborted).toBe(true)
      response.resolve(post)
      await vi.runAllTimersAsync()

      expect(mocks.setPostEntity).not.toHaveBeenCalled()
      expect(mocks.reportClientError).not.toHaveBeenCalled()
    }
  )

  it('aborts pending comments when an uncached detail request fails', async () => {
    const comments = Promise.withResolvers<{ items: [] }>()
    mocks.getPost.mockRejectedValueOnce(new Error('Post unavailable'))
    mocks.getPostComments.mockReturnValueOnce(comments.promise)
    const { prefetchPostDetail } = await loadPrefetchModule()

    await expect(prefetchPostDetail('post-detail-failed', { includeComments: true })).resolves.toBe(
      false
    )

    const signal: AbortSignal | undefined = mocks.getPostComments.mock.calls[0]?.[2]?.signal
    expect.soft(signal).toBeInstanceOf(AbortSignal)
    expect.soft(signal?.aborted).toBe(true)
    comments.reject(new DOMException('Request cancelled', 'AbortError'))
    await vi.runAllTimersAsync()

    expect(mocks.setPostEntity).not.toHaveBeenCalled()
    expect(mocks.reportClientError).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'releases cancellation after successful detail and comments prefetch (cache hit: %s)',
    async (cacheHit) => {
      const post = { id: 'post-completed' }
      mocks.getPostEntity.mockResolvedValueOnce(cacheHit ? post : undefined)
      mocks.getPost.mockResolvedValueOnce(post)
      mocks.getPostComments.mockResolvedValueOnce({ items: [] })
      const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()

      await prefetchPostDetail(post.id, { includeComments: true })
      const signal: AbortSignal | undefined = mocks.getPost.mock.calls[0]?.[1]?.signal
      disposePrefetch()

      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal?.aborted).toBe(false)
      expect(mocks.setPostEntity).toHaveBeenCalledExactlyOnceWith(post.id, post)
    }
  )

  it('caches a detail response from a new prefetch after disposal', async () => {
    const { prefetchPostDetail, disposePrefetch } = await loadPrefetchModule()
    const post = { id: 'post-current' }
    mocks.getPost.mockResolvedValueOnce(post)

    disposePrefetch()
    await prefetchPostDetail(post.id, { canStart: () => true })

    expect(mocks.getPost).toHaveBeenCalledExactlyOnceWith(post.id, {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
    expect(mocks.getPost.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    expect(mocks.setPostEntity).toHaveBeenCalledExactlyOnceWith(post.id, post)
  })

  it('releases callers sharing an active import on disposal and ignores its late failure', async () => {
    const { prefetchRoute, disposePrefetch } = await loadPrefetchModule()
    const oldModule = Promise.withResolvers<void>()
    const load = vi.fn(() => oldModule.promise)
    const first = prefetchRoute('search', load)
    const joined = prefetchRoute('search', load)

    disposePrefetch()
    await Promise.all([first, joined])

    const retry = vi.fn().mockResolvedValue({})
    await prefetchRoute('search', retry)
    oldModule.reject(new Error('Old import failed'))
    await flushMicrotasks()

    expect(load).toHaveBeenCalledOnce()
    expect(retry).toHaveBeenCalledOnce()
    expect(mocks.reportClientError).not.toHaveBeenCalled()
  })

  it('prefetches a post without loading the optional comments module', async () => {
    const loadComments = vi.fn(() => {
      throw new Error('Comments unavailable')
    })
    vi.doMock('@/api/commentService', loadComments)
    try {
      const { prefetchPostDetail } = await loadPrefetchModule()
      mocks.getPost.mockResolvedValue({ id: 'post-only' })

      await expect(prefetchPostDetail('post-only')).resolves.toBe(true)
      expect(mocks.getPost).toHaveBeenCalledOnce()
      expect(loadComments).not.toHaveBeenCalled()

      await expect(prefetchPostDetail('both', { includeComments: true })).resolves.toBe(false)
      expect(loadComments).toHaveBeenCalledOnce()
    } finally {
      vi.doMock('@/api/commentService', () => ({
        commentService: { getPostComments: mocks.getPostComments },
      }))
    }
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
})
