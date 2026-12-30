import { flushPromises, mount } from '@vue/test-utils'
import { ref, toValue } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'

const exploreMocks = vi.hoisted(() => ({
  getPublicPostList: vi.fn(),
  createResizeObserver: vi.fn(),
  storePostNavigationContext: vi.fn(),
  cachePostThumbnailPreview: vi.fn(),
  getFallbackExplorePosts: vi.fn(),
  isServiceUnavailableError: vi.fn(),
  useInfiniteScroll: vi.fn(),
}))

const i18nLocale = ref('en')
let i18nMessages: Record<string, Record<string, string>> = {}

function translate(key: string) {
  return i18nMessages[i18nLocale.value]?.[key] ?? key
}

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')

  return {
    ...actual,
    useI18n: () => ({
      t: translate,
      locale: i18nLocale,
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
  useInfiniteScroll: exploreMocks.useInfiniteScroll,
}))

vi.mock('@/composables/usePreferredPageSize', async () => {
  const { ref } = await import('vue')
  return {
    usePreferredPageSize: () => ref(24),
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

vi.mock('@/composables/useProgressiveRender', async () => {
  const { computed } = await import('vue')
  return {
    useProgressiveRender: (source: { value: unknown[] }) => ({
      visibleItems: computed(() => source.value),
      hasMoreToRender: computed(() => false),
      revealNextBatch: vi.fn(),
    }),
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

vi.mock('@/fallbacks/exploreFallback', () => ({
  getFallbackExplorePosts: exploreMocks.getFallbackExplorePosts,
}))

vi.mock('@/fallbacks/publicPageFallback', () => ({
  isServiceUnavailableError: exploreMocks.isServiceUnavailableError,
}))

vi.mock('@/views/explore/exploreFeed', () => ({
  buildExploreListParams: (params: Record<string, unknown>) => params,
  extractExploreCursorState: (meta: { next_cursor?: string | null; has_more?: boolean }) => ({
    nextCursor: meta.next_cursor ?? null,
    hasMore: Boolean(meta.has_more),
  }),
  mergeUniquePostsById: (current: Array<{ id: string }>, incoming: Array<{ id: string }>) => {
    const seen = new Set(current.map((item) => item.id))
    return [...current, ...incoming.filter((item) => !seen.has(item.id))]
  },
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
        '<div data-testid="load-more-section" :data-count="count" :data-total="total" :data-has-more="String(hasMore)" :data-loading="String(loading)"><p v-if="errorMessage" role="status">{{ errorMessage }}</p><button data-testid="load-more-action" @click="$emit(\'load-more\')">{{ errorMessage ? \'common.retry\' : \'common.loadMore\' }}</button></div>',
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

vi.mock('@/components/ui/NextPostFab.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'NextPostFab',
      template: '<div data-testid="next-post-fab" />',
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

describe('ExplorePage', () => {
  beforeEach(() => {
    i18nLocale.value = 'en'
    i18nMessages = {}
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
    exploreMocks.useInfiniteScroll.mockReset()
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

  it('keeps loaded posts visible after a page fails, pauses automatic loading, and allows retry', async () => {
    exploreMocks.getPublicPostList
      .mockResolvedValueOnce({
        data: [{ id: 'post-1', title: 'First post', platform: 'youtube' }],
        total: 2,
        meta: { next_cursor: 'next-1', has_more: true },
        source: 'network',
        stale: false,
        key: 'public-content:v1:post-list',
      })
      .mockRejectedValueOnce(new Error('Next page unavailable'))
      .mockResolvedValueOnce({
        data: [{ id: 'post-2', title: 'Second post', platform: 'twitter' }],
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
      global: {
        plugins: [router],
        mocks: { $t: (key: string) => key },
        stubs: { transition: false },
      },
    })
    await flushPromises()

    const firstCard = wrapper.get('.post-card-stub').element
    const loadMore = wrapper.get('[data-testid="load-more-action"]')
    await loadMore.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual(['First post'])
    expect(wrapper.get('.post-card-stub').element).toBe(firstCard)
    expect(wrapper.get('[role="status"]').text()).toBe('journal.browse.moreRetryHint')
    expect(wrapper.get('[data-testid="load-more-action"]').text()).toBe('common.retry')

    const observerOptions = exploreMocks.useInfiniteScroll.mock.calls[0]?.[2] as
      { enabled?: () => boolean } | undefined
    expect(observerOptions?.enabled?.()).toBe(false)
    expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)

    await wrapper.get('[data-testid="load-more-action"]').trigger('click')
    await flushPromises()

    expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(3)
    expect(exploreMocks.getPublicPostList).toHaveBeenLastCalledWith(
      { cursor: 'next-1', pageSize: 24 },
      expect.any(Function),
      expect.any(Object)
    )
    expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
      'First post',
      'Second post',
    ])
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    wrapper.unmount()
  })
  it.each(['generic', 'API'] as const)(
    'handles first-load error locale changes for %s errors without refetching',
    async (kind) => {
      const { ApiError } = await import('@/api/client')
      const apiMessage = 'Explore backend message'
      i18nMessages = {
        en: { 'common.error': 'Unable to load explore posts' },
        ja: { 'common.error': '投稿を読み込めませんでした' },
      }
      exploreMocks.getPublicPostList.mockRejectedValue(
        kind === 'API' ? new ApiError(apiMessage, 500) : new Error('Explore request failed')
      )

      const { router } = createWrapper()
      await router.push('/explore')
      await router.isReady()

      const wrapper = mount(ExplorePage, {
        global: {
          plugins: [router],
          mocks: { $t: translate },
          stubs: { transition: false },
        },
      })

      try {
        await flushPromises()
        const errorState = wrapper.get('[data-testid="state-indicator"]')
        expect(errorState.attributes('data-variant')).toBe('error')
        expect(errorState.attributes('data-description')).toBe(
          kind === 'API' ? apiMessage : 'Unable to load explore posts'
        )
        expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)

        i18nLocale.value = 'ja'
        await flushPromises()

        const localizedErrorState = wrapper.get('[data-testid="state-indicator"]')
        expect(localizedErrorState.attributes('data-variant')).toBe('error')
        expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(1)
        expect(localizedErrorState.attributes('data-description')).toBe(
          kind === 'API' ? apiMessage : '投稿を読み込めませんでした'
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([false, true])(
    'pauses pagination and retries the same cursor without losing posts (unavailable: %s)',
    async (unavailable) => {
      const { ApiError } = await import('@/api/client')
      exploreMocks.isServiceUnavailableError.mockReturnValue(unavailable)
      exploreMocks.getFallbackExplorePosts.mockReturnValue({
        items: [{ id: 'snapshot', title: 'Offline snapshot', platform: 'twitter' }],
        next_cursor: null,
        has_more: false,
      })
      exploreMocks.getPublicPostList
        .mockResolvedValueOnce({
          data: [
            { id: 'post-1', title: 'First post', platform: 'youtube' },
            { id: 'post-2', title: 'Second post', platform: 'twitter' },
          ],
          meta: { next_cursor: 'next-page', has_more: true },
          source: 'network',
        })
        .mockRejectedValueOnce(
          unavailable ? new ApiError('Unavailable', 503) : new Error('Pagination failed')
        )
        .mockResolvedValueOnce({
          data: [{ id: 'post-3', title: 'Third post', platform: 'twitter' }],
          meta: { next_cursor: 'following-page', has_more: true },
          source: 'network',
        })
      const { router } = createWrapper()
      await router.push('/explore?layout=grid')
      await router.isReady()
      const wrapper = mount(ExplorePage, {
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })

      try {
        await flushPromises()
        const registration = vi.mocked(useInfiniteScroll).mock.lastCall
        if (!registration) throw new Error('Missing infinite scroll registration')
        const [, loadMore, options] = registration
        const loadMoreSection = wrapper.getComponent({ name: 'LoadMoreSection' })
        expect(toValue(options?.enabled)).toBe(true)
        expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
          'First post',
          'Second post',
        ])

        expect(await loadMore()).toBe(false)
        await flushPromises()

        expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
          'First post',
          'Second post',
        ])
        expect(loadMoreSection.props('hasMore')).toBe(true)
        expect(loadMoreSection.props('loading')).toBe(false)
        expect(loadMoreSection.props('errorMessage')).toEqual(expect.stringMatching(/\S/))
        expect(toValue(options?.enabled)).toBe(false)
        expect(exploreMocks.getFallbackExplorePosts).not.toHaveBeenCalled()
        expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
        expect(exploreMocks.getPublicPostList).toHaveBeenNthCalledWith(
          2,
          { cursor: 'next-page', pageSize: 24 },
          expect.any(Function),
          expect.any(Object)
        )

        loadMoreSection.vm.$emit('load-more')
        await flushPromises()

        expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(3)
        expect(exploreMocks.getPublicPostList).toHaveBeenNthCalledWith(
          3,
          { cursor: 'next-page', pageSize: 24 },
          expect.any(Function),
          expect.any(Object)
        )
        expect(wrapper.findAll('.post-card-stub').map((card) => card.text())).toEqual([
          'First post',
          'Second post',
          'Third post',
        ])
        expect(loadMoreSection.props('errorMessage')).toBeFalsy()
        expect(loadMoreSection.props('hasMore')).toBe(true)
        expect(toValue(options?.enabled)).toBe(true)
      } finally {
        wrapper.unmount()
      }
    }
  )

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

  it.each([
    { width: 1280, columnCount: 3 },
    { width: 1600, columnCount: 4 },
    { width: 1920, columnCount: 5 },
  ])(
    'preserves earlier cards when loading more at width $width',
    async ({ width, columnCount }) => {
      const posts = Array.from({ length: 13 }, (_, index) => ({
        id: `post-${index + 1}`,
        title: `Post ${index + 1}`,
        platform: 'twitter',
      }))
      exploreMocks.getPublicPostList
        .mockResolvedValueOnce({
          data: posts.slice(0, 10),
          meta: { next_cursor: 'next-page', has_more: true },
          source: 'network',
        })
        .mockResolvedValueOnce({
          data: posts.slice(10),
          meta: { next_cursor: null, has_more: false },
          source: 'network',
        })
      const { router } = createWrapper()
      await router.push('/explore?layout=wall')
      await router.isReady()
      const wrapper = mount(ExplorePage, {
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })

      try {
        await flushPromises()
        expect(wrapper.findAll('.explore-archive .post-card-stub')).toHaveLength(3)

        window.innerWidth = width
        wrapper.findComponent({ name: 'LoadMoreSection' }).vm.$emit('load-more')
        await flushPromises()

        expect(exploreMocks.getPublicPostList).toHaveBeenCalledTimes(2)
        expect(wrapper.findAll('.explore-archive .masonry-column')).toHaveLength(columnCount)
        expect(
          wrapper
            .findAll('.explore-archive .post-card-stub')
            .map((card) => card.text())
            .sort()
        ).toEqual(
          posts
            .slice(7)
            .map((post) => post.title)
            .sort()
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([
    { initialWidth: 1023, nextWidth: 1024, initialColumns: 2, nextColumns: 3 },
    { initialWidth: 1024, nextWidth: 1023, initialColumns: 3, nextColumns: 2 },
  ])(
    'updates columns across the $initialWidth/$nextWidth breakpoint',
    async ({ initialWidth, nextWidth, initialColumns, nextColumns }) => {
      window.innerWidth = initialWidth
      const rectSpy = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 0, initialWidth, 800))
      exploreMocks.getPublicPostList.mockResolvedValue({
        data: Array.from({ length: 10 }, (_, index) => ({
          id: `post-${index + 1}`,
          title: `Post ${index + 1}`,
          platform: 'twitter',
        })),
        meta: { next_cursor: null, has_more: false },
        source: 'network',
      })
      const { router } = createWrapper()
      await router.push('/explore?layout=wall')
      await router.isReady()
      const wrapper = mount(ExplorePage, {
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })

      try {
        await flushPromises()
        expect(wrapper.findAll('.explore-archive .masonry-column')).toHaveLength(initialColumns)

        window.innerWidth = nextWidth
        const onResize = exploreMocks.createResizeObserver.mock.calls[0]![0]
        onResize([{ contentRect: { width: nextWidth } }])
        await flushPromises()

        expect(wrapper.findAll('.explore-archive .masonry-column')).toHaveLength(nextColumns)
        expect(wrapper.findAll('.explore-archive .post-card-stub')).toHaveLength(3)
      } finally {
        wrapper.unmount()
        rectSpy.mockRestore()
      }
    }
  )
})
