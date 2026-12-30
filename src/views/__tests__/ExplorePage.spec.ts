import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h, KeepAlive, ref, toValue, watch, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import * as mediaOptimizer from '@/utils/mediaOptimizer'

const exploreMocks = vi.hoisted(() => ({
  getPublicPostList: vi.fn(),
  createResizeObserver: vi.fn(),
  storePostNavigationContext: vi.fn(),
  cachePostThumbnailPreview: vi.fn(),
  getFallbackExplorePosts: vi.fn(),
  isServiceUnavailableError: vi.fn(),
  preferredPageSize: null as Ref<number> | null,
  errorI18n: null as { locale: Ref<string>; t: (key: string) => string } | null,
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')

  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) =>
        key === 'common.error' && exploreMocks.errorI18n ? exploreMocks.errorI18n.t(key) : key,
      locale: exploreMocks.errorI18n?.locale,
    }),
  }
})

vi.mock('@/api/client', () => {
  class MockApiError extends Error {
    status: number

    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  }

  return {
    ApiError: MockApiError,
  }
})

vi.mock('@/api/postService', () => ({
  postService: {
    listPosts: vi.fn(),
  },
}))

vi.mock('@/utils/cache', () => {
  return {
    getPublicPostList: (...args: Parameters<typeof exploreMocks.getPublicPostList>) =>
      exploreMocks.getPublicPostList(...args),
  }
})

vi.mock('@/composables/useInfiniteScroll', () => ({
  useInfiniteScroll: vi.fn(),
}))

vi.mock('@/composables/usePreferredPageSize', async () => {
  const { ref } = await import('vue')
  return {
    usePreferredPageSize: () => {
      const pageSize = ref(24)
      exploreMocks.preferredPageSize = pageSize
      return pageSize
    },
  }
})

vi.mock('@/composables/useForwardedElementRef', async () => {
  const { ref } = await import('vue')
  return {
    useForwardedElementRef: () => {
      const elementRef = ref<HTMLElement | null>(null)
      return {
        elementRef,
        setElementRef: (element: HTMLElement | null) => {
          elementRef.value = element
        },
      }
    },
  }
})

vi.mock('@/composables/useMasonryColumns', async () => {
  const { ref } = await import('vue')

  return {
    useMasonryColumns: ({ initialColumnCount }: { initialColumnCount: number }) => {
      const columnCount = ref(initialColumnCount)
      const columns = ref<unknown[][]>(Array.from({ length: columnCount.value }, () => []))
      const columnHeights = ref<number[]>(Array.from({ length: columnCount.value }, () => 0))

      const initColumns = () => {
        columns.value = Array.from({ length: columnCount.value }, () => [])
        columnHeights.value = Array.from({ length: columnCount.value }, () => 0)
      }

      const fillColumns = (items: unknown[]) => {
        initColumns()
        items.forEach((item, index) => {
          columns.value[index % columnCount.value]!.push(item)
        })
      }

      return {
        columns,
        columnCount,
        columnHeights,
        distributePosts: (items: unknown[]) => {
          items.forEach((item, index) => {
            columns.value[index % columnCount.value]!.push(item)
          })
        },
        distributePostsRoundRobin: (items: unknown[], startIndex = 0) => {
          items.forEach((item, index) => {
            columns.value[(startIndex + index) % columnCount.value]!.push(item)
          })
        },
        redistribute: (items: unknown[]) => {
          fillColumns(items)
        },
        getColumnWidth: () => 320,
        initColumns,
      }
    },
  }
})

vi.mock('@/utils/performance', () => ({
  prefersReducedMotion: () => false,
  throttleRAF: (fn: (...args: unknown[]) => unknown) => {
    const wrapped = (...args: unknown[]) => fn(...args)
    ;(wrapped as typeof wrapped & { cancel?: () => void }).cancel = vi.fn()
    return wrapped
  },
}))

vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: exploreMocks.createResizeObserver,
}))

vi.mock('@/utils/postNavigation', () => ({
  storePostNavigationContext: exploreMocks.storePostNavigationContext,
}))

vi.mock('@/utils/thumbnailPresentation', () => ({
  cachePostThumbnailPreview: exploreMocks.cachePostThumbnailPreview,
}))

function mockFallbackModules(pendingModule?: 'public' | 'explore') {
  const started = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()

  vi.doMock('@/fallbacks/exploreFallback', async () => {
    if (pendingModule === 'explore') {
      started.resolve()
      await ready.promise
    }
    return { getFallbackExplorePosts: exploreMocks.getFallbackExplorePosts }
  })

  vi.doMock('@/fallbacks/publicPageFallback', async () => {
    if (pendingModule === 'public') {
      started.resolve()
      await ready.promise
    }
    return { isServiceUnavailableError: exploreMocks.isServiceUnavailableError }
  })

  return { started: started.promise, resolve: ready.resolve }
}

vi.mock('@/views/explore/exploreFeed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/views/explore/exploreFeed')>()),
  buildExploreListParams: (params: Record<string, unknown>) => params,
}))

vi.mock('@/components/ui/StateIndicator.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'StateIndicator',
      props: ['variant', 'description'],
      template:
        '<div data-testid="state-indicator" :data-variant="variant" :data-description="description" />',
    }),
  }
})

vi.mock('@/components/business/PostCard.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'PostCard',
      props: ['post', 'preferOriginalImage'],
      template:
        '<article class="post-card-stub" :data-original="String(preferOriginalImage)">{{ post.title }}</article>',
    }),
  }
})

vi.mock('@/components/business/PostCardSkeleton.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'PostCardSkeleton',
      template: '<div data-testid="post-card-skeleton" />',
    }),
  }
})

vi.mock('@/components/ui/LoadMoreSection.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'LoadMoreSection',
      props: ['count', 'total', 'hasMore', 'loading', 'errorMessage'],
      emits: ['load-more'],
      template:
        '<div data-testid="load-more-section" :data-count="count" :data-total="total" :data-has-more="String(hasMore)" :data-loading="String(loading)" :data-error-message="errorMessage ?? \'\'">' +
        '<p v-if="errorMessage" role="status">{{ errorMessage }}</p><button @click="$emit(\'load-more\')">{{ errorMessage ? \'common.retry\' : \'common.loadMore\' }}</button></div>',
    }),
  }
})

vi.mock('@/components/animation/AnimatedIcon.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'AnimatedIcon',
      template: '<span data-stub="animated-icon" />',
    }),
  }
})

vi.mock('@/components/appearance', async () => {
  const { defineComponent } = await import('vue')
  return {
    ControlButton: defineComponent({
      name: 'ControlButton',
      emits: ['click'],
      template:
        '<button type="button" @click="$emit(\'click\', $event)"><slot name="start" /><slot /><slot name="end" /></button>',
    }),
    ControlGroup: defineComponent({
      name: 'ControlGroup',
      template: '<div><slot /></div>',
    }),
    PageHeroShell: defineComponent({
      name: 'PageHeroShell',
      template:
        '<div><slot name="heading" /><slot name="actions" /><slot name="meta" /><slot /></div>',
    }),
    PageMetaChip: defineComponent({
      name: 'PageMetaChip',
      template: '<span><slot /></span>',
    }),
    PageMetaRow: defineComponent({
      name: 'PageMetaRow',
      template: '<div><slot /></div>',
    }),
    PageToolbar: defineComponent({
      name: 'PageToolbar',
      template: '<div><slot /></div>',
    }),
  }
})

import ExplorePage from '../ExplorePage.vue'

function createWrapper() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div>home</div>' } },
      { path: '/explore', name: 'explore', component: ExplorePage },
      { path: '/search', name: 'search', component: { template: '<div>search</div>' } },
      { path: '/post/:id', name: 'post-detail', component: { template: '<div>post</div>' } },
    ],
  })

  return { router }
}

async function mountExploreFeed() {
  const { router } = createWrapper()
  await router.push('/explore')
  const wrapper = mount(ExplorePage, {
    global: { plugins: [router], mocks: { $t: (key: string) => key } },
  })
  await flushPromises()
  return wrapper
}

function createPage(start = 1, count = 24) {
  return {
    data: Array.from({ length: count }, (_, index) => ({
      id: `post-${start + index}`,
      title: `Post ${start + index}`,
      platform: 'youtube',
      like_count: 0,
      view_count: 0,
    })),
    total: 72,
    meta: { next_cursor: `next-${start}`, has_more: true },
    source: 'network',
    stale: false,
    key: 'public-content:v1:post-list',
  }
}

describe('ExplorePage', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    })

    exploreMocks.getPublicPostList.mockReset()
    exploreMocks.createResizeObserver.mockReset()
    exploreMocks.createResizeObserver.mockReturnValue({
      observe: vi.fn(),
      disconnect: vi.fn(),
    })
    exploreMocks.storePostNavigationContext.mockReset()
    exploreMocks.cachePostThumbnailPreview.mockReset()
    exploreMocks.getFallbackExplorePosts.mockReset()
    exploreMocks.isServiceUnavailableError.mockReset()
    exploreMocks.isServiceUnavailableError.mockReturnValue(false)
    exploreMocks.preferredPageSize = null
    exploreMocks.errorI18n = null
    mockFallbackModules()
    vi.mocked(useInfiniteScroll).mockReset()
  })

  it.each([
    { layout: 'grid', count: 8 },
    { layout: 'list', count: 8 },
    { layout: 'wall', count: 2 },
    { layout: 'wall', count: 8 },
  ] as const)(
    'scrolls to the next loaded post after selecting $layout with $count posts',
    async ({ layout, count }) => {
      vi.useFakeTimers()
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(performance.now()), 16)
      )
      vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
      vi.stubGlobal('pageYOffset', 200)
      vi.stubGlobal('scrollY', 200)
      vi.stubGlobal('innerHeight', 800)
      const scrollBy = vi.fn()
      vi.stubGlobal('scrollBy', scrollBy)
      exploreMocks.getPublicPostList.mockResolvedValueOnce(createPage(1, count))
      const { router } = createWrapper()
      await router.push('/explore')
      await router.isReady()
      const wrapper = mount(ExplorePage, {
        attachTo: document.body,
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })

      try {
        await flushPromises()
        await router.push({ path: '/explore', query: { layout } })
        await flushPromises()
        await vi.advanceTimersByTimeAsync(32)
        await flushPromises()
        const nextPost =
          layout === 'wall' && count === 8
            ? wrapper.get('.post-card-stub')
            : wrapper.get('[data-post-id="post-2"]')
        vi.spyOn(nextPost.element, 'getBoundingClientRect').mockReturnValue(
          new DOMRect(0, 700, 320, 200)
        )
        const button = document.body.querySelector<HTMLButtonElement>('.next-post-fab')
        expect(button).not.toBeNull()
        button!.click()

        expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 400, behavior: 'smooth' })
      } finally {
        wrapper.unmount()
        await vi.runAllTimersAsync()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
        vi.useRealTimers()
      }
    }
  )

  it('reactivates the infinite-scroll enabled state when the cached page returns', async () => {
    const enabledChanges: boolean[] = []
    vi.mocked(useInfiniteScroll).mockImplementation((_sentinel, _loadMore, options) => {
      const enabled = options?.enabled
      if (enabled !== undefined) {
        watch(
          () => toValue(enabled),
          (value) => enabledChanges.push(value),
          { immediate: true }
        )
      }

      return {
        isObserving: ref(false),
        startObserving: vi.fn(),
        stopObserving: vi.fn(),
      }
    })
    exploreMocks.getPublicPostList.mockResolvedValueOnce(createPage())

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()

    const visible = ref(true)
    const CachedHost = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(ExplorePage) : null) }),
    })
    const wrapper = mount(CachedHost, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    expect(enabledChanges.at(-1)).toBe(true)
    const countBeforeDeactivation = enabledChanges.length

    visible.value = false
    await flushPromises()

    expect(enabledChanges.slice(countBeforeDeactivation)).toEqual([false])
    const countBeforeReactivation = enabledChanges.length

    visible.value = true
    await flushPromises()

    expect(enabledChanges.slice(countBeforeReactivation)).toEqual([true])
    wrapper.unmount()
  })

  it('retries an interrupted initial load once when the cached page returns', async () => {
    let finishInitialRequest: (() => void) | undefined
    exploreMocks.getPublicPostList
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishInitialRequest = () => resolve(createPage())
          })
      )
      .mockResolvedValueOnce({
        data: [],
        total: 0,
        meta: { next_cursor: null, has_more: false },
        source: 'network',
        stale: false,
        key: 'public-content:v1:post-list',
      })

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()

    const visible = ref(true)
    const CachedHost = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(ExplorePage) : null) }),
    })
    const wrapper = mount(CachedHost, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)

      visible.value = false
      await flushPromises()
      finishInitialRequest?.()
      await flushPromises()

      visible.value = true
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
      expect(wrapper.findAll('.post-card-stub')).toHaveLength(0)

      visible.value = false
      await flushPromises()
      visible.value = true
      await flushPromises()

      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it('retries an interrupted page-size refresh and restores pagination when the cached page returns', async () => {
    const interruptedRefresh = Promise.withResolvers<ReturnType<typeof createPage>>()
    const resumedRefresh = Promise.withResolvers<ReturnType<typeof createPage>>()
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce(createPage(1, 1))
      .mockReturnValueOnce(interruptedRefresh.promise)
      .mockReturnValueOnce(resumedRefresh.promise)
      .mockResolvedValueOnce(createPage(51, 1))

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const visible = ref(true)
    const CachedHost = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(ExplorePage) : null) }),
    })
    const wrapper = mount(CachedHost, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      exploreMocks.preferredPageSize!.value = 25
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
      const interruptedSignal = exploreMocks.getPublicPostList.mock.calls[1]?.[2]?.signal
      expect(interruptedSignal).toBeInstanceOf(AbortSignal)

      visible.value = false
      await flushPromises()
      expect(interruptedSignal.aborted).toBe(true)

      visible.value = true
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(3)
      expect(exploreMocks.getPublicPostList.mock.calls[2]?.[0]).toEqual({
        pageSize: 25,
        cursor: null,
      })

      interruptedRefresh.resolve(createPage(20, 1))
      await flushPromises()
      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['Post 1'])

      resumedRefresh.resolve(createPage(50, 1))
      await flushPromises()
      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['Post 50'])
      expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-has-more')).toBe(
        'true'
      )

      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(4)
      expect(exploreMocks.getPublicPostList.mock.calls[3]?.[0]).toEqual({
        pageSize: 25,
        cursor: 'next-50',
      })
      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
        'Post 50',
        'Post 51',
      ])

      visible.value = false
      await flushPromises()
      visible.value = true
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(4)
    } finally {
      interruptedRefresh.resolve(createPage(20, 1))
      resumedRefresh.resolve(createPage(50, 1))
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('keeps the current cursor when an interrupted pagination request is cancelled on deactivation', async () => {
    const interruptedPage = Promise.withResolvers<ReturnType<typeof createPage>>()
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce(createPage())
      .mockReturnValueOnce(interruptedPage.promise)
      .mockResolvedValueOnce(createPage(25))

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const visible = ref(true)
    const CachedHost = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(ExplorePage) : null) }),
    })
    const wrapper = mount(CachedHost, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()
      const requestSignal = exploreMocks.getPublicPostList.mock.calls[1]?.[2]?.signal
      expect(requestSignal).toBeInstanceOf(AbortSignal)
      expect(exploreMocks.getPublicPostList.mock.calls[1]?.[0]).toEqual({
        pageSize: 24,
        cursor: 'next-1',
      })

      visible.value = false
      await flushPromises()
      expect(requestSignal?.aborted).toBe(true)

      visible.value = true
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
      expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-has-more')).toBe(
        'true'
      )

      interruptedPage.resolve(createPage(99))
      await flushPromises()
      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(
        createPage().data.map((post) => post.title)
      )

      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(3)
      expect(exploreMocks.getPublicPostList.mock.calls[2]?.[0]).toEqual({
        pageSize: 24,
        cursor: 'next-1',
      })
      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toHaveLength(36)
    } finally {
      interruptedPage.resolve(createPage(99))
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('aborts the active feed request when a cached page is deactivated', async () => {
    const signals: AbortSignal[] = []
    const pendingResponses: Array<(value: ReturnType<typeof createPage>) => void> = []
    exploreMocks.getPublicPostList.mockImplementation(
      (_params, _listPosts, config) =>
        new Promise((resolve) => {
          if (config?.signal) signals.push(config.signal)
          pendingResponses.push(resolve)
        })
    )

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const visible = ref(true)
    const CachedHost = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(ExplorePage) : null) }),
    })
    const wrapper = mount(CachedHost, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      expect(signals).toHaveLength(1)

      exploreMocks.preferredPageSize!.value = 25
      await flushPromises()

      expect(signals).toHaveLength(2)
      expect(signals[0]?.aborted).toBe(true)
      expect(signals[1]?.aborted).toBe(false)

      visible.value = false
      await flushPromises()

      expect(signals[1]?.aborted).toBe(true)

      for (const resolve of pendingResponses) resolve(createPage())
      await flushPromises()
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps loaded posts and offers a manual retry after pagination fails', async () => {
    const { ApiError } = await import('@/api/client')
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce({
        data: [{ id: 'post-1', title: 'First post', platform: 'youtube' }],
        total: 2,
        meta: { next_cursor: 'next-1', has_more: true },
        source: 'network',
        stale: false,
        key: 'public-content:v1:post-list',
      })
      .mockRejectedValueOnce(new ApiError('next page unavailable', 500))
      .mockResolvedValueOnce({
        data: [{ id: 'post-2', title: 'Second post', platform: 'youtube' }],
        total: 3,
        meta: { next_cursor: 'next-2', has_more: true },
        source: 'network',
        stale: false,
        key: 'public-content:v1:post-list',
      })

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['First post'])
    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['First post'])
    expect(wrapper.get('[role="status"]').text()).toBe('journal.browse.moreRetryHint')
    expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-error-message')).toBe(
      'journal.browse.moreRetryHint'
    )
    const options = vi.mocked(useInfiniteScroll).mock.calls.at(-1)?.[2]
    expect(options?.enabled === undefined ? true : toValue(options.enabled)).toBe(false)

    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()

    expect(exploreMocks.getPublicPostList.mock.calls.map(([params]) => params)).toEqual([
      { cursor: null, pageSize: 24 },
      { cursor: 'next-1', pageSize: 24 },
      { cursor: 'next-1', pageSize: 24 },
    ])
    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
      'First post',
      'Second post',
    ])
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(options?.enabled === undefined ? true : toValue(options.enabled)).toBe(true)
    wrapper.unmount()
  })

  it('keeps an API-backed feed and retries its cursor when the next page is unavailable', async () => {
    const { ApiError } = await import('@/api/client')
    exploreMocks.isServiceUnavailableError.mockReturnValue(true)
    exploreMocks.getFallbackExplorePosts.mockReturnValue({
      items: [{ id: 'snapshot-1', title: 'Snapshot post', platform: 'youtube' }],
      next_cursor: null,
      has_more: false,
    })
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce({
        data: [{ id: 'post-1', title: 'First post', platform: 'youtube' }],
        total: 1,
        meta: { next_cursor: 'server-cursor', has_more: true },
        source: 'cache',
      })
      .mockRejectedValueOnce(new ApiError('Service unavailable', 503))
      .mockResolvedValueOnce({
        data: [{ id: 'post-2', title: 'Second post', platform: 'youtube' }],
        total: 1,
        meta: { next_cursor: null, has_more: false },
        source: 'network',
      })

    const { router } = createWrapper()
    await router.push('/explore')
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['First post'])
    expect(wrapper.get('[role="status"]').text()).toBe('journal.browse.moreRetryHint')
    expect(exploreMocks.getFallbackExplorePosts).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()

    expect(exploreMocks.getPublicPostList.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      'server-cursor',
      'server-cursor',
    ])
    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
      'First post',
      'Second post',
    ])
    wrapper.unmount()
  })

  it('continues the bundled feed locally even if the API has recovered', async () => {
    const { ApiError } = await import('@/api/client')
    exploreMocks.isServiceUnavailableError.mockReturnValue(true)
    exploreMocks.getPublicPostList
      .mockRejectedValueOnce(new ApiError('Service unavailable', 503))
      .mockResolvedValueOnce({
        data: [{ id: 'post-1', title: 'API post', platform: 'youtube' }],
        total: 1,
        meta: { next_cursor: null, has_more: false },
        source: 'network',
      })
    exploreMocks.getFallbackExplorePosts
      .mockReturnValueOnce({
        items: [{ id: 'snapshot-1', title: 'First snapshot post', platform: 'youtube' }],
        next_cursor: '24',
        has_more: true,
      })
      .mockReturnValueOnce({
        items: [{ id: 'snapshot-2', title: 'Second snapshot post', platform: 'youtube' }],
        next_cursor: null,
        has_more: false,
      })

    const { router } = createWrapper()
    await router.push('/explore')
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()

    expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)
    expect(exploreMocks.getFallbackExplorePosts.mock.calls).toEqual([
      [{ cursor: null, limit: 24 }],
      [{ cursor: '24', limit: 24 }],
    ])
    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
      'First snapshot post',
      'Second snapshot post',
    ])
    wrapper.unmount()
  })

  it.each(['offline', 'unavailable', 'missing cursor'])(
    'retries a failed page-size refresh from the start without losing loaded pages: %s',
    async (failure) => {
      exploreMocks.getPublicPostList
        .mockResolvedValueOnce(createPage(1, 1))
        .mockResolvedValueOnce(createPage(2, 1))
      if (failure === 'missing cursor') {
        exploreMocks.getPublicPostList.mockResolvedValueOnce({
          ...createPage(3, 0),
          meta: { has_more: true },
        })
      } else {
        exploreMocks.isServiceUnavailableError.mockReturnValue(failure === 'unavailable')
        exploreMocks.getPublicPostList.mockRejectedValueOnce(new Error(failure))
      }
      exploreMocks.getFallbackExplorePosts.mockReturnValue({
        items: createPage(100, 1).data,
        has_more: false,
      })
      exploreMocks.getPublicPostList
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValueOnce(createPage(50, 1))
        .mockResolvedValueOnce(createPage(51, 1))

      const wrapper = await mountExploreFeed()
      const cards = () => wrapper.findAll('.post-card-stub').map((card) => card.text())
      const section = wrapper.get('[data-testid="load-more-section"]')
      await section.get('button').trigger('click')
      await flushPromises()
      exploreMocks.preferredPageSize!.value = 12
      await flushPromises()
      exploreMocks.isServiceUnavailableError.mockReturnValue(true)
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(cards()).toEqual(['Post 1', 'Post 2'])
        expect(section.get('button').text()).toBe('common.retry')
        expect(section.attributes('data-has-more')).toBe('true')
        await section.get('button').trigger('click')
        await flushPromises()
      }
      expect(exploreMocks.getFallbackExplorePosts).not.toHaveBeenCalled()
      expect(cards()).toEqual(['Post 50'])
      expect(section.find('[role="status"]').exists()).toBe(false)
      await section.get('button').trigger('click')
      await flushPromises()
      expect(cards()).toEqual(['Post 50', 'Post 51'])
      expect(exploreMocks.getPublicPostList.mock.calls.map(([params]) => params)).toEqual([
        { cursor: null, pageSize: 24 },
        { cursor: 'next-1', pageSize: 24 },
        { cursor: null, pageSize: 12 },
        { cursor: null, pageSize: 12 },
        { cursor: null, pageSize: 12 },
        { cursor: 'next-50', pageSize: 12 },
      ])
      wrapper.unmount()
    }
  )

  it('reveals remaining cards after a failed page-size refresh before offering retry', async () => {
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce(createPage())
      .mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountExploreFeed()
    exploreMocks.preferredPageSize!.value = 30
    await flushPromises()
    const section = wrapper.get('[data-testid="load-more-section"]')
    expect(section.get('button').text()).toBe('common.loadMore')
    await section.get('button').trigger('click')
    await flushPromises()
    expect(section.attributes('data-count')).toBe('24')
    expect(section.get('button').text()).toBe('common.retry')
    expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it.each([null, '  ', 42])(
    'retries the first page without losing cards when the cursor is %j',
    async (cursor) => {
      exploreMocks.getPublicPostList
        .mockResolvedValueOnce({
          ...createPage(1, 1),
          meta: { next_cursor: cursor, has_more: true },
        })
        .mockResolvedValueOnce({ ...createPage(2, 1), meta: { has_more: true } })
        .mockResolvedValueOnce(createPage(3, 1))
        .mockResolvedValueOnce({ ...createPage(4, 1), meta: { has_more: false } })

      const wrapper = await mountExploreFeed()
      const cards = () => wrapper.findAll('.post-card-stub').map((card) => card.text())
      const section = wrapper.get('[data-testid="load-more-section"]')
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(cards()).toEqual(['Post 1'])
        expect(section.attributes('data-has-more')).toBe('true')
        expect(section.get('button').text()).toBe('common.retry')
        await section.get('button').trigger('click')
        await flushPromises()
      }
      expect(cards()).toEqual(['Post 3'])
      expect(section.find('[role="status"]').exists()).toBe(false)
      await section.get('button').trigger('click')
      await flushPromises()
      expect(cards()).toEqual(['Post 3', 'Post 4'])
      expect(section.attributes('data-has-more')).toBe('false')
      expect(exploreMocks.getPublicPostList.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        null,
        null,
        'next-3',
      ])
      wrapper.unmount()
    }
  )

  it('keeps an empty first page retryable across a network error', async () => {
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce({ ...createPage(1, 0), source: 'cache', meta: { has_more: true } })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(createPage(2, 1))
    const wrapper = await mountExploreFeed()
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
      const button = wrapper.get('[data-testid="load-more-section"] button')
      expect(button.text()).toBe('common.retry')
      await button.trigger('click')
      await flushPromises()
    }
    expect(wrapper.get('.post-card-stub').text()).toBe('Post 2')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('continues past an empty first page with a valid cursor', async () => {
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce(createPage(1, 0))
      .mockResolvedValueOnce(createPage(2, 1))
    const wrapper = await mountExploreFeed()
    expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
    const button = wrapper.get('[data-testid="load-more-section"] button')
    expect(button.text()).toBe('common.loadMore')
    await button.trigger('click')
    await flushPromises()
    expect(exploreMocks.getPublicPostList.mock.calls[1]?.[0].cursor).toBe('next-1')
    expect(wrapper.get('.post-card-stub').text()).toBe('Post 2')
    wrapper.unmount()
  })

  it('reveals loaded cards before offering to retry a missing first cursor', async () => {
    exploreMocks.getPublicPostList.mockResolvedValueOnce({
      ...createPage(),
      meta: { next_cursor: null, has_more: true },
    })
    const wrapper = await mountExploreFeed()
    const section = wrapper.get('[data-testid="load-more-section"]')
    expect(section.get('button').text()).toBe('common.loadMore')
    await section.get('button').trigger('click')
    await flushPromises()
    expect(section.attributes('data-count')).toBe('24')
    expect(section.get('button').text()).toBe('common.retry')
    expect(exploreMocks.getPublicPostList).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it.each([
    ['repeats the previous cursor', 'next-1'],
    ['returns no cursor', null],
  ])(
    'stops pagination when the next page %s while more pages are reported',
    async (_, nextCursor) => {
      exploreMocks.getPublicPostList
        .mockResolvedValueOnce(createPage(1, 1))
        .mockResolvedValueOnce({
          data: [],
          total: 1,
          meta: { next_cursor: nextCursor, has_more: true },
          source: 'network',
          stale: false,
          key: 'public-content:v1:post-list',
        })
        .mockResolvedValueOnce({
          data: [{ id: 'post-2', title: 'Second post', platform: 'youtube' }],
          total: 2,
          meta: { next_cursor: null, has_more: false },
          source: 'network',
          stale: false,
          key: 'public-content:v1:post-list',
        })

      const { router } = createWrapper()
      await router.push('/explore')
      await router.isReady()
      const wrapper = mount(ExplorePage, {
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })
      await flushPromises()

      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['Post 1'])
      expect(wrapper.get('[role="status"]').text()).toBe('journal.browse.moreRetryHint')
      expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-has-more')).toBe(
        'true'
      )

      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()

      expect(exploreMocks.getPublicPostList.mock.calls.map(([params]) => params)).toEqual([
        { cursor: null, pageSize: 24 },
        { cursor: 'next-1', pageSize: 24 },
        { cursor: 'next-1', pageSize: 24 },
      ])
      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
        'Post 1',
        'Second post',
      ])
      expect(wrapper.find('[role="status"]').exists()).toBe(false)
      wrapper.unmount()
    }
  )

  it('renders loaded posts, navigates with "/" shortcut, and requests cursor-based explore data', async () => {
    exploreMocks.getPublicPostList.mockResolvedValue({
      data: [
        { id: 'post-1', title: 'First post', platform: 'youtube' },
        { id: 'post-2', title: 'Second post', platform: 'twitter' },
      ],
      total: 2,
      meta: { next_cursor: 'next-1', has_more: true },
      source: 'network',
      stale: false,
      key: 'public-content:v1:post-list',
    })

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()

    const wrapper = mount(ExplorePage, {
      global: {
        plugins: [router],
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          transition: false,
        },
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('explore.title')
    expect(wrapper.text()).toContain('2 search.tab.posts')
    expect(wrapper.findAll('.post-card-stub')).toHaveLength(2)
    await wrapper.findAll('.collection-tools__layouts button')[1]!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query['layout']).toBe('wall')
    expect(wrapper.findAll('.explore-story')).toHaveLength(2)
    expect(wrapper.find('.explore-story--lead').text()).toContain('First post')
    expect(wrapper.find('.explore-story--supporting').text()).toContain('Second post')
    expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-total')).toBe('26')
    expect(exploreMocks.getPublicPostList).toHaveBeenCalledWith(
      {
        cursor: null,
        pageSize: 24,
      },
      expect.any(Function),
      expect.any(Object)
    )

    const shortcutEvent = new KeyboardEvent('keydown', {
      key: '/',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(shortcutEvent)
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('search')
    wrapper.unmount()
  })

  it.each([
    { label: 'generic error', message: null, marked: false },
    { label: 'API text', message: 'Server request failed', marked: false },
    { label: 'key-like API text', message: 'common.error', marked: false },
    { label: 'API whitespace', message: '  Server request failed  ', marked: false },
    { label: 'marked API text', message: 'Transport request failed', marked: true },
  ])('updates only generic error text on language changes: $label', async ({ message, marked }) => {
    const messages = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
    const i18n = createI18n({ legacy: false, locale: 'en', messages })
    exploreMocks.errorI18n = {
      locale: i18n.global.locale,
      t: (key) => i18n.global.t(key),
    }
    const { ApiError } = await import('@/api/client')
    const failure = message === null ? new Error('Request failed') : new ApiError(message, 400)
    if (marked) Object.assign(failure, { messageKey: 'common.error' })
    const retry = Promise.withResolvers<ReturnType<typeof createPage>>()
    exploreMocks.getPublicPostList.mockRejectedValueOnce(failure).mockReturnValueOnce(retry.promise)
    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const routeBefore = router.currentRoute.value
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      const errorSelector = '[data-testid="state-indicator"][data-variant="error"]'
      const originalIndicator = wrapper.get(errorSelector).element
      expect(wrapper.get(errorSelector).attributes('data-description')).toBe(
        message ?? en.common.error
      )
      for (const locale of ['zh-CN', 'zh-TW', 'ja', 'en', 'ja'] as const) {
        i18n.global.locale.value = locale
        await flushPromises()
        expect(wrapper.get(errorSelector).attributes('data-description')).toBe(
          message ?? messages[locale].common.error
        )
        expect(wrapper.get(errorSelector).element).toBe(originalIndicator)
        expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)
        expect(exploreMocks.getFallbackExplorePosts).not.toHaveBeenCalled()
        expect(exploreMocks.storePostNavigationContext).not.toHaveBeenCalled()
        expect(router.currentRoute.value).toBe(routeBefore)
      }

      wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
      await flushPromises()
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
      expect(wrapper.find(errorSelector).exists()).toBe(false)
      expect(wrapper.find('[data-testid="post-card-skeleton"]').exists()).toBe(true)
      retry.resolve(createPage(1, 2))
      await flushPromises()
      expect(wrapper.findAll('.post-card-stub')).toHaveLength(2)
      expect(wrapper.find(errorSelector).exists()).toBe(false)
    } finally {
      retry.resolve(createPage(1, 2))
      await flushPromises()
      wrapper.unmount()
      exploreMocks.errorI18n = null
      i18n.dispose()
    }
  })

  it('keeps an empty API message in the existing empty state after language changes', async () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW },
    })
    exploreMocks.errorI18n = {
      locale: i18n.global.locale,
      t: (key) => i18n.global.t(key),
    }
    const { ApiError } = await import('@/api/client')
    exploreMocks.getPublicPostList.mockRejectedValueOnce(new ApiError('', 400))
    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const routeBefore = router.currentRoute.value
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja', 'en'] as const) {
        i18n.global.locale.value = locale
        await flushPromises()
        expect(wrapper.find('[data-variant="error"]').exists()).toBe(false)
        expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-variant')).toBe(
          'empty'
        )
        expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)
        expect(router.currentRoute.value).toBe(routeBefore)
      }
    } finally {
      wrapper.unmount()
      exploreMocks.errorI18n = null
      i18n.dispose()
    }
  })

  it('renders an error state when loading fails outside fallback mode', async () => {
    const { ApiError } = await import('@/api/client')

    exploreMocks.getPublicPostList.mockRejectedValue(new ApiError('boom', 500))

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()

    const wrapper = mount(ExplorePage, {
      global: {
        plugins: [router],
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          transition: false,
        },
      },
    })

    await flushPromises()

    expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-variant')).toBe('error')
    expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-description')).toBe(
      'boom'
    )
  })

  it('restores a previous editorial cover after the same post changes media twice', async () => {
    const firstId = '123e4567-e89b-12d3-a456-426614174001'
    const secondId = '123e4567-e89b-12d3-a456-426614174002'
    for (const mediaId of [firstId, secondId, firstId]) {
      const page = createPage(1, 1)
      exploreMocks.getPublicPostList.mockResolvedValueOnce({
        ...page,
        data: page.data.map((post) => ({
          ...post,
          media_type: 'image',
          thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
        })),
      })
    }

    const { router } = createWrapper()
    await router.push('/explore?layout=wall')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    const cover = () => wrapper.get('.explore-story--lead img').attributes('src')

    try {
      await flushPromises()
      expect(cover()).toContain(firstId + '/stream')
      exploreMocks.preferredPageSize!.value = 25
      await flushPromises()
      expect(cover()).toContain(secondId + '/stream')
      exploreMocks.preferredPageSize!.value = 26
      await flushPromises()
      expect(cover()).toContain(firstId + '/stream')
      await wrapper.get('.explore-story--lead img').trigger('error')
      expect(cover()).toContain(firstId + '/thumbnail')
    } finally {
      wrapper.unmount()
    }
  })

  it('only probes unknown editorial media while the wall is shown', async () => {
    const mediaId = '123e4567-e89b-12d3-a456-426614174006'
    const page = createPage(1, 1)
    exploreMocks.getPublicPostList.mockResolvedValue({
      ...page,
      data: page.data.map((post) => ({
        ...post,
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
      })),
    })
    const response = Promise.withResolvers<Response>()
    const probe = vi.spyOn(globalThis, 'fetch').mockReturnValue(response.promise)
    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      expect(probe).not.toHaveBeenCalled()
      await router.push('/explore?layout=wall')
      await flushPromises()
      expect(probe).toHaveBeenCalledTimes(1)
      const cover = wrapper.get('.explore-story--lead img')
      expect(cover.attributes('src')).toContain(mediaId + '/thumbnail')
      await cover.trigger('error')
      const fallback = cover.attributes('src')
      expect(fallback).toContain('/snapshot-media/')
      response.resolve(new Response(null, { headers: { 'Content-Type': 'image/jpeg' } }))
      await flushPromises()
      expect(wrapper.get('.explore-story--lead img').attributes('src')).toContain(
        mediaId + '/stream'
      )
      await cover.trigger('error')
      expect(cover.attributes('src')).toBe(fallback)
    } finally {
      response.resolve(new Response(null, { status: 404 }))
      probe.mockRestore()
      wrapper.unmount()
    }
  })

  it('requests original media for editorial and archive images', async () => {
    const mediaId = '123e4567-e89b-12d3-a456-426614174000'
    exploreMocks.getPublicPostList.mockResolvedValue({
      data: Array.from({ length: 8 }, (_, index) => ({
        id: `post-${index + 1}`,
        title: `Post ${index + 1}`,
        platform: 'twitter',
        media_type: 'image',
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
        view_count: index,
        like_count: 0,
        comment_count: 0,
        media_count: 1,
      })),
      total: 8,
      meta: { next_cursor: null, has_more: false },
      source: 'network',
      stale: false,
      key: 'public-content:v1:post-list',
    })

    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: {
        plugins: [router],
        mocks: { $t: (key: string) => key },
      },
    })
    await flushPromises()

    await wrapper.findAll('.collection-tools__layouts button')[1]!.trigger('click')
    await flushPromises()

    expect(wrapper.get('.explore-story--lead img').attributes('src')).toContain(
      `/api/v1/media/${mediaId}/stream`
    )
    expect(wrapper.get('.post-card-stub').attributes('data-original')).toBe('true')
    wrapper.unmount()
  })

  it('keeps the latest editorial image when an older resolution finishes later', async () => {
    const oldCandidates = Promise.withResolvers<string[]>()
    const newCandidates = Promise.withResolvers<string[]>()
    const resolveImageCandidates = vi
      .spyOn(mediaOptimizer, 'resolveMediaImageCandidates')
      .mockImplementation((post) => {
        if (post?.media_id === 'old-media') return oldCandidates.promise
        if (post?.media_id === 'new-media') return newCandidates.promise
        return Promise.resolve([])
      })
    const createPost = (mediaId: string) => ({
      id: 'post-1',
      title: 'Editorial post',
      platform: 'twitter',
      media_type: 'image',
      media_id: mediaId,
      thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
      view_count: 0,
      like_count: 0,
      comment_count: 0,
      media_count: 1,
    })
    const createResponse = (mediaId: string) => ({
      data: [createPost(mediaId)],
      total: 1,
      meta: { next_cursor: null, has_more: false },
      source: 'network',
      stale: false,
      key: 'public-content:v1:post-list',
    })
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce(createResponse('old-media'))
      .mockResolvedValueOnce(createResponse('new-media'))

    const { router } = createWrapper()
    await router.push('/explore?layout=wall')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      expect(resolveImageCandidates).toHaveBeenCalledTimes(1)

      exploreMocks.preferredPageSize!.value = 25
      await flushPromises()
      expect(resolveImageCandidates).toHaveBeenCalledTimes(2)

      newCandidates.resolve(['/new-editorial-image.webp'])
      await flushPromises()
      expect(wrapper.get('.explore-story--lead img').attributes('src')).toBe(
        '/new-editorial-image.webp'
      )

      oldCandidates.resolve(['/old-editorial-image.webp'])
      await flushPromises()
      expect(wrapper.get('.explore-story--lead img').attributes('src')).toBe(
        '/new-editorial-image.webp'
      )
    } finally {
      oldCandidates.resolve([])
      newCandidates.resolve([])
      await flushPromises()
      resolveImageCandidates.mockRestore()
      wrapper.unmount()
    }
  })

  it('sorts sparse posts and excludes missing platforms from the X filter', async () => {
    exploreMocks.getPublicPostList.mockResolvedValueOnce({
      data: [
        { id: 'first', title: 'First', platform: 'Twitter', like_count: 1, view_count: 10 },
        { id: 'sparse' },
        { id: 'popular', title: 'Popular', platform: 'x', like_count: 20, view_count: 10 },
      ],
      meta: { next_cursor: null, has_more: false },
      source: 'network',
      stale: false,
    })
    const { router } = createWrapper()
    await router.push('/explore?sort=popular&layout=list')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    try {
      const titles = () => wrapper.findAll('.post-card-stub').map((card) => card.text())
      await flushPromises()
      expect.soft(titles()).toEqual(['Popular', 'First', ''])
      await router.replace('/explore?sort=popular&layout=list&source=x')
      await flushPromises()
      expect(titles()).toEqual(['Popular', 'First'])
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it('combines address filters, sorting and search without refetching the feed', async () => {
    exploreMocks.getPublicPostList.mockResolvedValue({
      data: [
        { id: 'post-a', title: 'Stage A', platform: 'youtube', like_count: 1, view_count: 1 },
        { id: 'post-b', title: 'Stage B', platform: 'youtube', like_count: 20, view_count: 10 },
        { id: 'post-c', title: 'Stage C', platform: 'instagram', like_count: 30, view_count: 20 },
      ],
      meta: { next_cursor: null, has_more: false },
      source: 'network',
      stale: false,
    })
    const { router } = createWrapper()
    await router.push('/explore?source=youtube&sort=popular&layout=list&q=Stage')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    expect(wrapper.find('.collection-feed--list').exists()).toBe(true)
    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
      'Stage B',
      'Stage A',
    ])
    await wrapper.find('.collection-tools input').setValue('missing')
    await flushPromises()
    expect(router.currentRoute.value.query['q']).toBe('missing')
    expect(router.currentRoute.value.query['source']).toBe('youtube')
    expect(wrapper.findAll('.post-card-stub')).toHaveLength(0)
    expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)
    await router.replace('/explore?layout=grid')
    await flushPromises()
    expect(wrapper.findAll('.post-card-stub')).toHaveLength(3)
    wrapper.unmount()
  })

  it.each(['grid', 'wall'])(
    'reveals one batch after network pagination succeeds in the %s layout',
    async (layout) => {
      exploreMocks.getPublicPostList
        .mockResolvedValueOnce(createPage())
        .mockResolvedValueOnce(createPage(25))
      const { router } = createWrapper()
      await router.push(`/explore?layout=${layout}`)
      await router.isReady()
      const wrapper = mount(ExplorePage, {
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })
      await flushPromises()

      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-count')).toBe('24')
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)

      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()

      expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-count')).toBe('36')
      expect(wrapper.findAll('.post-card-stub')).toHaveLength(layout === 'wall' ? 29 : 36)
      expect(wrapper.findAll('.post-card-stub').some((card) => card.text() === 'Post 25')).toBe(
        true
      )
      expect(wrapper.findAll('.post-card-stub').some((card) => card.text() === 'Post 37')).toBe(
        false
      )
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
      wrapper.unmount()
    }
  )

  it('preserves earlier wall cards when pagination precedes resize delivery', async () => {
    exploreMocks.getPublicPostList.mockResolvedValueOnce(createPage())
    const { router } = createWrapper()
    await router.push('/explore?layout=wall')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    try {
      await flushPromises()
      expect(wrapper.findAll('.masonry-column')).toHaveLength(3)
      vi.stubGlobal('innerWidth', 1023)
      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.masonry-column')).toHaveLength(2)
      const titles = wrapper.findAll('.post-card-stub').map((card) => card.text())
      expect(titles.sort()).toEqual(
        createPage(8, 17)
          .data.map((post) => post.title)
          .sort()
      )
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)

      vi.stubGlobal('innerWidth', 1024)
      const resize = exploreMocks.createResizeObserver.mock.calls.at(-1)?.[0]
      resize([{ contentRect: { width: 1 } }])
      await flushPromises()
      expect(wrapper.findAll('.masonry-column')).toHaveLength(3)
      expect(
        wrapper
          .findAll('.post-card-stub')
          .map((card) => card.text())
          .sort()
      ).toEqual(titles)
    } finally {
      vi.unstubAllGlobals()
      wrapper.unmount()
    }
  })

  it('moves displaced stories into the wall when a more popular page arrives', async () => {
    const page = createPage(19, 1)
    page.data = page.data.map((post) => ({ ...post, like_count: 100 }))
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce(createPage(1, 18))
      .mockResolvedValueOnce(page)
    const { router } = createWrapper()
    await router.push('/explore?layout=wall&sort=popular')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    try {
      await flushPromises()
      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()

      expect(wrapper.get('.explore-story--lead').attributes('data-post-id')).toBe('post-19')
      const titles = wrapper.findAll('.post-card-stub').map((card) => card.text())
      expect(titles.sort()).toEqual(
        createPage(7, 12)
          .data.map((post) => post.title)
          .sort()
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the visible count when network pagination fails', async () => {
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce(createPage())
      .mockRejectedValueOnce(new Error('Next page unavailable'))
    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.post-card-stub')).toHaveLength(24)
    expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-count')).toBe('24')
    expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('reveals already loaded items without requesting another page', async () => {
    exploreMocks.getPublicPostList.mockResolvedValueOnce(createPage(1, 48))
    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.post-card-stub')).toHaveLength(30)
    expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it.each(['q=Post', 'source=youtube', 'sort=popular', 'layout=list'])(
    'does not expand a pending page after the route changes to %s',
    async (query) => {
      let finishPage: (() => void) | undefined
      exploreMocks.getPublicPostList.mockResolvedValueOnce(createPage()).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPage = () => resolve(createPage(25))
          })
      )
      const { router } = createWrapper()
      await router.push('/explore')
      await router.isReady()
      const wrapper = mount(ExplorePage, {
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="load-more-section"] button').trigger('click')
      await router.replace(`/explore?${query}`)
      await flushPromises()
      finishPage?.()
      await flushPromises()

      expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-count')).toBe('24')
      expect(wrapper.findAll('.post-card-stub')).toHaveLength(24)
      expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
      wrapper.unmount()
    }
  )

  it.each([
    ['public', 'replacement', true],
    ['public', 'deactivation', true],
    ['explore', 'replacement', true],
    ['explore', 'deactivation', true],
    ['public', 'replacement', false],
    ['public', 'deactivation', false],
  ] as const)(
    'ignores an obsolete initial %s module after %s (fallback: %s)',
    async (pendingModule, invalidation, usesFallback) => {
      const pendingModuleLoad = mockFallbackModules(pendingModule)
      exploreMocks.isServiceUnavailableError.mockReturnValue(usesFallback)
      exploreMocks.getFallbackExplorePosts.mockReturnValue({
        items: createPage(100, 1).data,
        next_cursor: null,
        has_more: false,
      })
      exploreMocks.getPublicPostList
        .mockRejectedValueOnce(new Error('Service unavailable'))
        .mockResolvedValueOnce(createPage(50, 1))

      const { router } = createWrapper()
      await router.push('/explore')
      await router.isReady()
      const visible = ref(true)
      const CachedHost = defineComponent({
        setup: () => () =>
          h(KeepAlive, null, { default: () => (visible.value ? h(ExplorePage) : null) }),
      })
      const wrapper = mount(CachedHost, {
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })

      try {
        await flushPromises()
        expect(wrapper.findAll('.post-card-stub')).toHaveLength(0)
        await pendingModuleLoad.started

        if (invalidation === 'replacement') {
          exploreMocks.preferredPageSize!.value = 25
        } else {
          visible.value = false
        }
        await flushPromises()

        pendingModuleLoad.resolve()
        await flushPromises()
        visible.value = true
        await flushPromises()

        expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['Post 50'])
        expect(exploreMocks.getFallbackExplorePosts).not.toHaveBeenCalled()
        const loadMoreSection = wrapper.get('[data-testid="load-more-section"]')
        expect(loadMoreSection.attributes('data-has-more')).toBe('true')
        expect(loadMoreSection.attributes('data-loading')).toBe('false')
        expect(loadMoreSection.find('[role="status"]').exists()).toBe(false)
      } finally {
        pendingModuleLoad.resolve()
        await flushPromises()
        wrapper.unmount()
      }
    }
  )

  it('loads fallback posts when the request is still current', async () => {
    exploreMocks.getPublicPostList.mockRejectedValueOnce(new Error('Service unavailable'))
    exploreMocks.isServiceUnavailableError.mockReturnValue(true)
    exploreMocks.getFallbackExplorePosts.mockReturnValue({
      items: createPage(100, 1).data,
      next_cursor: null,
      has_more: false,
    })
    const { router } = createWrapper()
    await router.push('/explore')
    await router.isReady()
    const wrapper = mount(ExplorePage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })

    try {
      await flushPromises()
      expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['Post 100'])
      expect(wrapper.get('[data-testid="load-more-section"]').attributes('data-has-more')).toBe(
        'false'
      )
    } finally {
      wrapper.unmount()
    }
  })
})
