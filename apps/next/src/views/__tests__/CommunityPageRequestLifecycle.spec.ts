import { flushPromises, mount, shallowMount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Discussion } from '@/api'
import { getPublicSnapshot } from '@/utils/cache'
import CommunityPage from '../CommunityPage.vue'

const i18nLocale = ref('en')
let i18nMessages: Record<string, Record<string, string>> = {}

function translate(key: string) {
  return i18nMessages[i18nLocale.value]?.[key] ?? key
}

const mocks = vi.hoisted(() => ({
  discussionSearch: vi.fn(),
  trending: vi.fn(),
  getSnapshot: vi.fn(),
  setSnapshot: vi.fn(),
  authState: { isAuthenticated: false },
  discussionState: {
    items: [] as Discussion[],
    isLoading: false,
    error: null as string | null,
    total: 0 as number | null,
    hasMore: false,
    source: 'live',
    fetchDiscussions: vi.fn(),
    loadMore: vi.fn(),
  },
}))

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: translate, locale: i18nLocale }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/api', () => ({
  discussionService: { search: mocks.discussionSearch },
  communityService: { getTrending: mocks.trending },
  ApiError: class extends Error {
    status: number

    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  },
}))
vi.mock('@/stores', async () => {
  const { reactive, toRef } = await import('vue')
  return {
    useAuthStore: () => ({ isAuthenticated: toRef(reactive(mocks.authState), 'isAuthenticated') }),
    useDiscussionsStore: () => reactive(mocks.discussionState),
  }
})
vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: mocks.getSnapshot,
  setPublicSnapshot: mocks.setSnapshot,
}))
vi.mock('@/composables/useInfiniteScroll', () => ({ useInfiniteScroll: vi.fn() }))
vi.mock('@/composables/useForwardedElementRef', async () => {
  const { ref } = await import('vue')
  return {
    useForwardedElementRef: () => ({ elementRef: ref(null), setElementRef: vi.fn() }),
  }
})

function discussion(id: string): Discussion {
  return {
    id,
    title: id,
    content: id,
    category: 'general',
    author: { id: 'author', username: 'reader' },
    tags: [],
    view_count: 0,
    likes_count: 0,
    comments_count: 0,
    created_at: '2026-11-08T00:00:00Z',
  }
}

const globalOptions = {
  mocks: { $t: translate },
  stubs: {
    Button: true,
    LoadMoreSection: true,
    StateIndicator: true,
    Skeleton: true,
    ThumbnailImage: true,
    Avatar: true,
    DiscussionComposer: true,
    ReferencedPostPreview: true,
    AnimatedIcon: true,
    PageHeroShell: {
      template: '<div><slot name="heading" /><slot name="actions" /><slot /></div>',
    },
    PageToolbar: { template: '<div><slot /></div>' },
    ControlButton: {
      emits: ['click'],
      template: '<button class="tab-btn" @click="$emit(\'click\')"><slot /></button>',
    },
  },
}

function setup() {
  return shallowMount(CommunityPage, { global: globalOptions })
}

function setupKeptAlive() {
  const active = ref(true)
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (active.value ? h(CommunityPage) : null) }),
    }),
    { global: globalOptions }
  )
  const setActive = async (value: boolean) => {
    active.value = value
    await nextTick()
    await flushPromises()
  }
  return { wrapper, setActive }
}

async function enterSearch(wrapper: VueWrapper, query = 'reader') {
  await wrapper.get('.discussion-search-input').setValue(query)
  await vi.advanceTimersByTimeAsync(350)
  await flushPromises()
}

beforeEach(() => {
  i18nLocale.value = 'en'
  i18nMessages = {}
  vi.clearAllMocks()
  mocks.authState.isAuthenticated = false
  mocks.discussionState.items = []
  mocks.discussionState.isLoading = false
  mocks.discussionState.error = null
  mocks.discussionState.total = 0
  mocks.discussionState.hasMore = false
  mocks.discussionState.source = 'live'
  mocks.discussionState.fetchDiscussions.mockResolvedValue(true)
  mocks.discussionState.loadMore.mockResolvedValue(false)
  mocks.discussionSearch.mockReset()
  mocks.trending.mockResolvedValue({ items: [] })
  mocks.getSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.setSnapshot.mockResolvedValue(undefined)
})

describe('community anchor scrolling', () => {
  const scrollIntoView = vi.fn()
  let reducedMotion = false
  let page: VueWrapper | undefined
  let restoreEnvironment: (() => void)[] = []

  beforeEach(() => {
    reducedMotion = false
    scrollIntoView.mockClear()
    const originalScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    restoreEnvironment.push(() => {
      if (originalScroll) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScroll)
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    })
    for (const [element, attribute] of [
      [document.documentElement, 'data-motion'],
      [document.documentElement, 'data-smooth-scroll'],
      [document.body, 'data-motion'],
    ] as const) {
      const original = element.getAttribute(attribute)
      element.removeAttribute(attribute)
      restoreEnvironment.push(() => {
        if (original === null) element.removeAttribute(attribute)
        else element.setAttribute(attribute, original)
      })
    }
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
      }))
    )
  })

  afterEach(() => {
    page?.unmount()
    page = undefined
    vi.unstubAllGlobals()
    for (const restore of restoreEnvironment.reverse()) restore()
    restoreEnvironment = []
  })

  it.each([
    { name: 'composer', index: 0, target: '.composer-section' },
    { name: 'recent discussions', index: 1, target: '.community-section' },
    { name: 'hot topics', index: 2, target: '.community-section' },
  ])('uses the current motion preference when locating $name', async ({ index, target }) => {
    mocks.authState.isAuthenticated = true
    page = shallowMount(CommunityPage, {
      global: {
        ...globalOptions,
        stubs: {
          ...globalOptions.stubs,
          Button: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
        },
      },
    })
    await flushPromises()
    const action = page.findAll('.community-priority-card')[index]!.get('button')
    await action.trigger('click')
    await flushPromises()

    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' })
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(page.get(target).element)

    reducedMotion = true
    await action.trigger('click')
    await flushPromises()

    expect(scrollIntoView).toHaveBeenCalledTimes(2)
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'instant', block: 'start' })
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(page.get(target).element)
  })
})

describe('community whitespace searches', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it.each([
    { tab: 'recent', tabIndex: 0, afterSearch: false },
    { tab: 'hot', tabIndex: 1, afterSearch: false },
    { tab: 'recent', tabIndex: 0, afterSearch: true },
    { tab: 'hot', tabIndex: 1, afterSearch: true },
  ])(
    'restores $tab when the query is whitespace (after search: $afterSearch)',
    async (testCase) => {
      mocks.discussionState.items = [discussion('Recent feed')]
      mocks.trending.mockResolvedValue({
        items: [{ post_id: 'hot-feed', title: 'Hot feed', comment_count: 3, platform: 'general' }],
      })
      mocks.discussionSearch.mockResolvedValue({
        items: [discussion('Search result')],
        has_more: false,
      })
      const wrapper = setup()
      try {
        await flushPromises()
        await wrapper.findAll('.community-tabs .tab-btn')[testCase.tabIndex]!.trigger('click')
        await flushPromises()
        const titleSelector = testCase.tab === 'recent' ? '.discussion-title' : '.topic-title'
        const expectedTitle = testCase.tab === 'recent' ? 'Recent feed' : 'Hot feed'
        expect(wrapper.get(titleSelector).text()).toBe(expectedTitle)

        if (testCase.afterSearch) {
          await enterSearch(wrapper, 'reader ')
        }
        expect(wrapper.find('.community-tabs').exists()).toBe(!testCase.afterSearch)
        expect(wrapper.get(testCase.afterSearch ? '.discussion-title' : titleSelector).text()).toBe(
          testCase.afterSearch ? 'Search result' : expectedTitle
        )

        const input = wrapper.get<HTMLInputElement>('.discussion-search-input')
        await input.setValue('   ')
        await vi.advanceTimersByTimeAsync(350)
        await flushPromises()

        expect(input.element.value).toBe('   ')
        expect(wrapper.find('.community-tabs').exists()).toBe(true)
        expect(wrapper.get(titleSelector).text()).toBe(expectedTitle)
        expect(wrapper.find('.community-priority-grid').exists()).toBe(true)
        expect(wrapper.find('.search-clear-btn').exists()).toBe(true)
        expect(wrapper.findAll('.discussion-title').map((title) => title.text())).not.toContain(
          'Search result'
        )
        expect(mocks.discussionSearch).toHaveBeenCalledTimes(testCase.afterSearch ? 1 : 0)
      } finally {
        wrapper.unmount()
      }
    }
  )
})

describe('community request lifecycle', () => {
  it('continues from the previous cursor when the last visible discussion was removed', async () => {
    const discussionState = reactive(mocks.discussionState)
    discussionState.items = [discussion('deleted')]
    discussionState.hasMore = true
    const { wrapper, setActive } = setupKeptAlive()
    try {
      await setActive(false)
      discussionState.items = []
      await setActive(true)

      const pagination = wrapper.getComponent({ name: 'LoadMoreSection' })
      expect(pagination.props('hasMore')).toBe(true)
      pagination.vm.$emit('load-more')
      await flushPromises()
      expect(discussionState.fetchDiscussions).not.toHaveBeenCalled()
      expect(discussionState.loadMore).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it('shows a fallback pagination error and retries the recent feed from its first page', async () => {
    const discussionState = reactive(mocks.discussionState)
    discussionState.items = [discussion('fallback-discussion')]
    discussionState.hasMore = true
    discussionState.source = 'fallback'
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.findComponent({ name: 'LoadMoreSection' }).exists()).toBe(true)

      discussionState.error = 'community.error.fetchFailed'
      await nextTick()

      const errorState = wrapper
        .findAllComponents({ name: 'StateIndicator' })
        .find((state) => state.props('description') === 'community.error.fetchFailed')
      expect(errorState).toBeDefined()
      expect(errorState!.props('variant')).toBe('error')
      expect(wrapper.findComponent({ name: 'LoadMoreSection' }).exists()).toBe(false)

      errorState!.vm.$emit('action')
      await flushPromises()
      expect(mocks.discussionState.fetchDiscussions).toHaveBeenCalledExactlyOnceWith(true)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    {
      name: 'generic errors',
      error: new Error('search failed'),
      initialMessage: 'Unable to search discussions',
      localizedMessage: 'ディスカッションを検索できませんでした',
    },
    {
      name: 'API errors',
      error: new ApiError('Search backend message', 400),
      initialMessage: 'Search backend message',
      localizedMessage: 'Search backend message',
    },
  ])(
    'updates search error descriptions for $name without refetching',
    async ({ error, initialMessage, localizedMessage }) => {
      vi.useFakeTimers()
      i18nMessages = {
        en: { 'common.error': 'Unable to search discussions' },
        ja: { 'common.error': 'ディスカッションを検索できませんでした' },
      }
      mocks.discussionSearch.mockRejectedValue(error)
      const wrapper = setup()
      try {
        await enterSearch(wrapper)
        expect(wrapper.getComponent({ name: 'StateIndicator' }).props()).toMatchObject({
          variant: 'error',
          description: initialMessage,
        })
        expect(mocks.discussionSearch).toHaveBeenCalledTimes(1)

        i18nLocale.value = 'ja'
        await vi.advanceTimersByTimeAsync(350)
        await flushPromises()

        expect(wrapper.getComponent({ name: 'StateIndicator' }).props()).toMatchObject({
          variant: 'error',
          description: localizedMessage,
        })
        expect(mocks.discussionSearch).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it('ignores an older search snapshot after a newer query completes', async () => {
    vi.useFakeTimers()
    const staleSnapshot = Promise.withResolvers<{
      items: Discussion[]
      next_cursor?: string | null
      has_more: boolean
    }>()
    mocks.discussionSearch
      .mockRejectedValueOnce(new Error('service unavailable'))
      .mockResolvedValueOnce({ items: [discussion('fresh')], has_more: false })
    mocks.getSnapshot.mockReturnValueOnce(staleSnapshot.promise)

    const wrapper = setup()
    try {
      await flushPromises()
      const input = wrapper.get<HTMLInputElement>('.discussion-search-input')

      await input.setValue('older query')
      await vi.advanceTimersByTimeAsync(350)
      await flushPromises()
      expect(getPublicSnapshot).toHaveBeenCalledOnce()

      await input.setValue('fresh query')
      await vi.advanceTimersByTimeAsync(350)
      await flushPromises()
      expect(wrapper.find('.discussion-title').text()).toBe('fresh')

      staleSnapshot.resolve({ items: [discussion('stale')], has_more: false })
      await flushPromises()

      expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual(['fresh'])
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('aborts an in-flight search when the query changes', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<{ items: Discussion[]; has_more: boolean }>()
    mocks.discussionSearch.mockReturnValueOnce(pending.promise)

    const wrapper = setup()
    try {
      await flushPromises()
      const input = wrapper.get<HTMLInputElement>('.discussion-search-input')

      await input.setValue('older query')
      await vi.advanceTimersByTimeAsync(350)
      await flushPromises()

      const signal = mocks.discussionSearch.mock.calls[0]![2].signal as AbortSignal
      expect(signal.aborted).toBe(false)

      await input.setValue('newer query')
      expect(signal.aborted).toBe(true)

      pending.resolve({ items: [discussion('stale')], has_more: false })
      await flushPromises()
      expect(wrapper.find('.discussion-title').exists()).toBe(false)
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it.each([
    {
      name: 'generic errors',
      error: new Error('Trending request failed'),
      initialMessage: 'Unable to load hot topics',
      localizedMessage: '人気のトピックを読み込めませんでした',
    },
    {
      name: 'API errors',
      error: new ApiError('Trending backend message', 400),
      initialMessage: 'Trending backend message',
      localizedMessage: 'Trending backend message',
    },
  ])(
    'updates cached empty hot-topic errors for $name without refetching',
    async ({ error, initialMessage, localizedMessage }) => {
      i18nMessages = {
        en: { 'common.error': 'Unable to load hot topics' },
        ja: { 'common.error': '人気のトピックを読み込めませんでした' },
      }
      let cachedTopics: unknown
      mocks.setSnapshot.mockImplementation(
        async (_scope: string, _params: unknown, value: unknown) => {
          cachedTopics = value
        }
      )
      mocks.getSnapshot.mockImplementation(async () => cachedTopics)
      mocks.trending.mockResolvedValueOnce({ items: [] }).mockRejectedValueOnce(error)

      const wrapper = setup()
      try {
        await flushPromises()
        expect(mocks.trending).toHaveBeenCalledTimes(1)
        expect(mocks.setSnapshot).toHaveBeenCalledExactlyOnceWith(
          'community/hot-topics',
          { limit: 6 },
          []
        )
        expect(mocks.getSnapshot).not.toHaveBeenCalled()

        await wrapper.findAll('.tab-btn')[1]!.trigger('click')
        await flushPromises()
        expect(mocks.getSnapshot).toHaveBeenCalledExactlyOnceWith('community/hot-topics', {
          limit: 6,
        })
        expect(wrapper.getComponent({ name: 'StateIndicator' }).props()).toMatchObject({
          variant: 'error',
          description: initialMessage,
        })
        expect(mocks.trending).toHaveBeenCalledTimes(2)

        i18nLocale.value = 'ja'
        await flushPromises()

        const errorState = wrapper.getComponent({ name: 'StateIndicator' })
        expect(errorState.props()).toMatchObject({
          variant: 'error',
          description: localizedMessage,
        })
        expect(mocks.trending).toHaveBeenCalledTimes(2)
        expect(mocks.getSnapshot).toHaveBeenCalledTimes(1)

        mocks.trending.mockResolvedValueOnce({
          items: [
            {
              post_id: 'retried-topic',
              title: 'Retried topic',
              comment_count: 3,
              platform: 'general',
            },
          ],
        })
        errorState.vm.$emit('action')
        await flushPromises()

        expect(mocks.trending).toHaveBeenCalledTimes(3)
        expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(false)
        expect(wrapper.get('.topic-title').text()).toBe('Retried topic')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('ignores an older hot-topic snapshot after a refreshed request completes', async () => {
    const staleSnapshot = Promise.withResolvers<
      Array<{
        id: string
        title: string
        commentsCount: number
        platformLabel: string
        route: string
      }>
    >()
    mocks.trending.mockRejectedValueOnce(new Error('service unavailable')).mockResolvedValueOnce({
      items: [
        {
          post_id: 'fresh-topic',
          title: 'Fresh topic',
          comment_count: 3,
          platform: 'general',
        },
      ],
    })
    mocks.getSnapshot.mockReturnValueOnce(staleSnapshot.promise)

    const wrapper = setup()
    try {
      await flushPromises()
      expect(getPublicSnapshot).toHaveBeenCalledOnce()

      await wrapper.findAll('.tab-btn')[1]!.trigger('click')
      await flushPromises()
      expect(wrapper.find('.topic-title').text()).toBe('Fresh topic')

      staleSnapshot.resolve([
        {
          id: 'stale-topic',
          title: 'Stale topic',
          commentsCount: 0,
          platformLabel: 'general',
          route: '/community',
        },
      ])
      await flushPromises()

      expect(wrapper.findAll('.topic-title').map((title) => title.text())).toEqual(['Fresh topic'])
    } finally {
      wrapper.unmount()
    }
  })
})

describe.each(['live', 'cached'] as const)('community %s search pagination', (source) => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function respondWith(
    pages: Array<{ items: Discussion[]; next_cursor?: string | null; has_more: boolean }>
  ) {
    if (source === 'live') {
      pages.forEach((page) => mocks.discussionSearch.mockResolvedValueOnce(page))
    } else {
      mocks.discussionSearch.mockRejectedValue(new Error('service unavailable'))
      pages.forEach((page) => mocks.getSnapshot.mockResolvedValueOnce(page))
    }
  }

  it.each(['page-two', 'page-three'])(
    'rejects repeated cursor %s and retries the same page without losing confirmed rows',
    async (repeated) => {
      respondWith([
        { items: [discussion('first')], next_cursor: 'page-two', has_more: true },
        { items: [discussion('second')], next_cursor: 'page-three', has_more: true },
        { items: [discussion('invalid')], next_cursor: repeated, has_more: true },
        { items: [discussion('refreshed')], next_cursor: 'page-four', has_more: true },
        { items: [discussion('last')], next_cursor: 'page-two', has_more: false },
      ])
      const wrapper = setup()
      try {
        await enterSearch(wrapper)
        wrapper.getComponent({ name: 'LoadMoreSection' }).vm.$emit('load-more')
        await flushPromises()
        expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual([
          'first',
          'second',
        ])
        const savedPages = mocks.setSnapshot.mock.calls.length

        wrapper.getComponent({ name: 'LoadMoreSection' }).vm.$emit('load-more')
        await flushPromises()

        const pagination = wrapper.getComponent({ name: 'LoadMoreSection' })
        expect(pagination.props()).toMatchObject({
          errorMessage: 'common.error',
          hasMore: true,
          loading: false,
        })
        expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(false)
        expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual([
          'first',
          'second',
        ])
        expect(mocks.setSnapshot).toHaveBeenCalledTimes(savedPages)

        pagination.vm.$emit('load-more')
        await flushPromises()
        expect(mocks.discussionSearch.mock.calls[3]?.[1]).toEqual({
          limit: 20,
          cursor: 'page-three',
        })
        expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual([
          'first',
          'second',
          'refreshed',
        ])
        expect(pagination.props('errorMessage')).toBeNull()
        wrapper.getComponent({ name: 'LoadMoreSection' }).vm.$emit('load-more')
        await flushPromises()
        expect(mocks.discussionSearch.mock.calls[4]?.[1]).toEqual({
          limit: 20,
          cursor: 'page-four',
        })
        expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual([
          'first',
          'second',
          'refreshed',
          'last',
        ])
        expect(wrapper.getComponent({ name: 'LoadMoreSection' }).props('hasMore')).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([undefined, '   '])('rejects a missing or blank cursor %j', async (next_cursor) => {
    respondWith([
      {
        items: [discussion('invalid')],
        ...(next_cursor === undefined ? {} : { next_cursor }),
        has_more: true,
      },
    ])
    const wrapper = setup()
    try {
      await flushPromises()
      const savedPages = mocks.setSnapshot.mock.calls.length
      await enterSearch(wrapper)

      const errorState = wrapper.getComponent({ name: 'StateIndicator' })
      expect(errorState.props('variant')).toBe('error')
      expect(errorState.props('description')).toBe('common.error')
      expect(wrapper.find('.discussion-title').exists()).toBe(false)
      expect(wrapper.findComponent({ name: 'LoadMoreSection' }).exists()).toBe(false)
      expect(mocks.setSnapshot).toHaveBeenCalledTimes(savedPages)
    } finally {
      wrapper.unmount()
    }
  })
})

describe('community search KeepAlive lifecycle', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('preserves completed search results and their cursor when returning', async () => {
    mocks.discussionSearch
      .mockResolvedValueOnce({
        items: [discussion('first')],
        next_cursor: 'next-search-page',
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [discussion('second')], has_more: false })
    const { wrapper, setActive } = setupKeptAlive()
    try {
      await enterSearch(wrapper)
      await setActive(false)
      await setActive(true)

      expect(mocks.discussionSearch).toHaveBeenCalledTimes(1)
      expect(wrapper.get('.discussion-title').text()).toBe('first')
      const pagination = wrapper.getComponent({ name: 'LoadMoreSection' })
      expect(pagination.props('hasMore')).toBe(true)
      pagination.vm.$emit('load-more')
      await flushPromises()

      expect(mocks.discussionSearch).toHaveBeenNthCalledWith(
        2,
        'reader',
        { limit: 20, cursor: 'next-search-page' },
        { signal: expect.any(AbortSignal) }
      )
      expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual([
        'first',
        'second',
      ])
    } finally {
      wrapper.unmount()
    }
  })

  it('does not repeat a completed empty search when returning', async () => {
    mocks.discussionSearch.mockResolvedValue({ items: [], has_more: false })
    const { wrapper, setActive } = setupKeptAlive()
    try {
      await enterSearch(wrapper)
      await setActive(false)
      await setActive(true)
      await vi.advanceTimersByTimeAsync(500)

      expect(mocks.discussionSearch).toHaveBeenCalledTimes(1)
      expect(wrapper.find('.loading-state').exists()).toBe(false)
      expect(wrapper.find('.discussion-title').exists()).toBe(false)
      expect(wrapper.getComponent({ name: 'StateIndicator' }).props('variant')).toBe('empty')
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['before', 'after'] as const)(
    'resumes an interrupted search and ignores its old response %s the replacement',
    async (order) => {
      const oldSearch = Promise.withResolvers<{ items: Discussion[]; has_more: boolean }>()
      const replacement = Promise.withResolvers<{ items: Discussion[]; has_more: boolean }>()
      mocks.discussionSearch
        .mockReturnValueOnce(oldSearch.promise)
        .mockReturnValueOnce(replacement.promise)
      const { wrapper, setActive } = setupKeptAlive()
      try {
        await enterSearch(wrapper)
        const signal = mocks.discussionSearch.mock.calls[0]![2].signal as AbortSignal
        await setActive(false)
        expect(signal.aborted).toBe(true)
        await setActive(true)
        expect(mocks.discussionSearch).toHaveBeenCalledTimes(2)

        if (order === 'before') {
          oldSearch.resolve({ items: [discussion('stale')], has_more: false })
          await flushPromises()
        }
        expect(wrapper.find('.discussion-title').exists()).toBe(false)
        expect(wrapper.find('.loading-state').exists()).toBe(true)
        replacement.resolve({ items: [discussion('fresh')], has_more: false })
        await flushPromises()
        if (order === 'after') {
          oldSearch.resolve({ items: [discussion('stale')], has_more: false })
          await flushPromises()
        }
        expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual(['fresh'])
        expect(wrapper.find('.loading-state').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('resumes a search whose debounce was interrupted without requesting while inactive', async () => {
    mocks.discussionSearch.mockResolvedValue({ items: [discussion('fresh')], has_more: false })
    const { wrapper, setActive } = setupKeptAlive()
    try {
      await wrapper.get('.discussion-search-input').setValue('latest query')
      await vi.advanceTimersByTimeAsync(100)
      await setActive(false)
      await vi.advanceTimersByTimeAsync(500)
      expect(mocks.discussionSearch).not.toHaveBeenCalled()

      await setActive(true)
      expect(mocks.discussionSearch).toHaveBeenCalledExactlyOnceWith(
        'latest query',
        { limit: 20, cursor: null },
        { signal: expect.any(AbortSignal) }
      )
      await vi.advanceTimersByTimeAsync(500)
      expect(mocks.discussionSearch).toHaveBeenCalledTimes(1)
      expect(wrapper.get('.discussion-title').text()).toBe('fresh')
    } finally {
      wrapper.unmount()
    }
  })

  it('aborts interrupted pagination and retains its cards and cursor for retry', async () => {
    const oldPage = Promise.withResolvers<{ items: Discussion[]; has_more: boolean }>()
    mocks.discussionSearch
      .mockResolvedValueOnce({
        items: [discussion('first')],
        next_cursor: 'next-search-page',
        has_more: true,
      })
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValueOnce({ items: [discussion('second')], has_more: false })
    const { wrapper, setActive } = setupKeptAlive()
    try {
      await enterSearch(wrapper)
      wrapper.getComponent({ name: 'LoadMoreSection' }).vm.$emit('load-more')
      await flushPromises()
      const signal = mocks.discussionSearch.mock.calls[1]![2]?.signal as AbortSignal | undefined
      expect(signal).toBeInstanceOf(AbortSignal)
      await setActive(false)
      expect(signal?.aborted).toBe(true)
      await setActive(true)

      expect(mocks.discussionSearch).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.discussion-title').text()).toBe('first')
      const pagination = wrapper.getComponent({ name: 'LoadMoreSection' })
      expect(pagination.props('hasMore')).toBe(true)
      expect(pagination.props('loading')).toBe(false)
      pagination.vm.$emit('load-more')
      await flushPromises()
      expect(mocks.discussionSearch.mock.calls[2]![1]).toEqual({
        limit: 20,
        cursor: 'next-search-page',
      })
      oldPage.resolve({ items: [discussion('stale')], has_more: false })
      await flushPromises()
      expect(wrapper.findAll('.discussion-title').map((title) => title.text())).toEqual([
        'first',
        'second',
      ])
    } finally {
      wrapper.unmount()
    }
  })

  it('consumes a pending debounce when the current query is retried immediately', async () => {
    mocks.discussionSearch
      .mockRejectedValueOnce(new Error('search failed'))
      .mockResolvedValue({ items: [discussion('fresh')], has_more: false })
    const { wrapper } = setupKeptAlive()
    try {
      await enterSearch(wrapper, 'earlier query')
      const errorState = wrapper.getComponent({ name: 'StateIndicator' })
      expect(errorState.props('variant')).toBe('error')
      const updateQuery = wrapper.get('.discussion-search-input').setValue('latest query')
      errorState.vm.$emit('action')
      await updateQuery
      await flushPromises()
      await vi.advanceTimersByTimeAsync(350)

      expect(mocks.discussionSearch).toHaveBeenCalledTimes(2)
      expect(mocks.discussionSearch.mock.calls[1]![0]).toBe('latest query')
      expect(wrapper.get('.discussion-title').text()).toBe('fresh')
    } finally {
      wrapper.unmount()
    }
  })
})
