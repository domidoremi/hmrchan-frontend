import {
  enableAutoUnmount,
  flushPromises,
  mount,
  shallowMount,
  type VueWrapper,
} from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PostListItem } from '@/api/postService'

const mocks = vi.hoisted(() => ({
  layout: 'grid',
  query: '',
  sort: 'latest',
  getPublicPostList: vi.fn(),
  resolveOriginalImageStream: vi.fn(),
  getFallbackPosts: vi.fn(),
  isUnavailable: vi.fn(),
  classifierStarted: vi.fn(),
  contentStarted: vi.fn(),
  createResizeObserver: vi.fn(),
  useRealThrottleRAF: false,
}))

let pageSize = ref(24)

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = []

  observe = vi.fn<(target: Element) => void>()
  unobserve = vi.fn<(target: Element) => void>()
  disconnect = vi.fn<() => void>()

  constructor(private callback: IntersectionObserverCallback) {
    MockIntersectionObserver.instances.push(this)
  }

  notify(target: Element, isIntersecting = true) {
    this.callback(
      [{ target, isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver
    )
  }
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'en' } }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: { layout: mocks.layout, q: mocks.query, sort: mocks.sort } }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))
vi.mock('@/api/client', () => ({ ApiError: class extends Error {} }))
vi.mock('@/api/postService', () => ({ postService: { listPosts: vi.fn() } }))
vi.mock('@/utils/cache', () => ({ getPublicPostList: mocks.getPublicPostList }))
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))
vi.mock('@/utils/modernAPIs', () => ({ createResizeObserver: mocks.createResizeObserver }))
vi.mock('@/utils/postNavigation', () => ({ storePostNavigationContext: vi.fn() }))
vi.mock('@/utils/performance', async () => {
  const actual = await vi.importActual<typeof import('@/utils/performance')>('@/utils/performance')
  return {
    throttleRAF: <T extends unknown[]>(callback: (...args: T) => void) =>
      mocks.useRealThrottleRAF ? actual.throttleRAF(callback) : callback,
    prefersReducedMotion: () => true,
  }
})
vi.mock('@/components/business/post-card/postCardMediaQuality', () => ({
  resolveOriginalImageStream: mocks.resolveOriginalImageStream,
}))
vi.mock('@/components/business/PostCard.vue', () => ({
  default: { name: 'PostCard', props: ['post'], template: '<article>{{ post.title }}</article>' },
}))
vi.mock('@/components/business/PostCardSkeleton.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: { name: 'StateIndicator', props: ['variant'], template: '<div />' },
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span />' },
}))
vi.mock('@/components/ui/NextPostFab.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/appearance', () => ({
  ControlButton: { template: '<button><slot /></button>' },
  PageHeroShell: { template: '<header><slot name="heading" /><slot name="actions" /></header>' },
}))

function post(id: string): PostListItem {
  return {
    id,
    title: id,
    platform: 'youtube',
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    media_count: 0,
  }
}

function holdFallbackModule(stage: 'classifier' | 'content') {
  const ready = Promise.withResolvers<void>()
  vi.doMock('@/fallbacks/publicPageFallback', async () => {
    mocks.classifierStarted()
    if (stage === 'classifier') await ready.promise
    return { isServiceUnavailableError: mocks.isUnavailable }
  })
  vi.doMock('@/fallbacks/exploreFallback', async () => {
    mocks.contentStarted()
    if (stage === 'content') await ready.promise
    return { getFallbackExplorePosts: mocks.getFallbackPosts }
  })
  return ready
}

async function render() {
  const { default: ExplorePage } = await import('../ExplorePage.vue')
  return shallowMount(ExplorePage, { global: { mocks: { $t: (key: string) => key } } })
}

const visibleIds = (wrapper: VueWrapper) =>
  wrapper.findAllComponents({ name: 'PostCard' }).map((card) => card.props('post').id)

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  mocks.layout = 'grid'
  mocks.query = ''
  mocks.sort = 'latest'
  mocks.useRealThrottleRAF = false
  mocks.createResizeObserver.mockReturnValue(null)
  MockIntersectionObserver.instances = []
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver)
  pageSize = ref(24)
  mocks.isUnavailable.mockReturnValue(true)
  mocks.getFallbackPosts.mockReturnValue({
    items: [post('stale-fallback')],
    next_cursor: null,
    has_more: false,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('explore request lifecycle', () => {
  it.each(['classifier', 'content'] as const)(
    'preserves newer posts and pagination when the old fallback %s finishes loading',
    async (stage) => {
      const ready = holdFallbackModule(stage)
      mocks.getPublicPostList
        .mockRejectedValueOnce(new Error('service unavailable'))
        .mockResolvedValueOnce({
          data: [post('fresh')],
          total: 2,
          meta: { next_cursor: 'fresh-cursor', has_more: true },
          source: 'network',
        })
        .mockResolvedValueOnce({
          data: [post('next')],
          total: 2,
          meta: { next_cursor: null, has_more: false },
          source: 'network',
        })
      const wrapper = await render()

      try {
        await vi.waitFor(() => {
          expect(
            stage === 'classifier' ? mocks.classifierStarted : mocks.contentStarted
          ).toHaveBeenCalledOnce()
        })
        pageSize.value = 12
        await flushPromises()
        expect(visibleIds(wrapper)).toEqual(['fresh'])

        ready.resolve()
        await vi.dynamicImportSettled()
        await flushPromises()

        expect(visibleIds(wrapper)).toEqual(['fresh'])
        expect(mocks.getFallbackPosts).not.toHaveBeenCalled()
        const loadMore = wrapper.getComponent({ name: 'LoadMoreSection' })
        expect(loadMore.props('hasMore')).toBe(true)
        expect(loadMore.props('loading')).toBe(false)
        expect(loadMore.props('errorMessage')).toBeFalsy()
        loadMore.vm.$emit('load-more')
        await flushPromises()

        expect(mocks.getPublicPostList).toHaveBeenNthCalledWith(
          3,
          { cursor: 'fresh-cursor', limit: 12 },
          expect.any(Function),
          expect.any(Object)
        )
        expect(visibleIds(wrapper)).toEqual(['fresh', 'next'])
        expect(loadMore.props('hasMore')).toBe(false)
      } finally {
        ready.resolve()
        await vi.dynamicImportSettled()
      }
    }
  )

  it('still displays fallback posts for the current failed request', async () => {
    const ready = holdFallbackModule('content')
    mocks.getPublicPostList.mockRejectedValueOnce(new Error('service unavailable'))
    const wrapper = await render()

    try {
      await vi.waitFor(() => expect(mocks.contentStarted).toHaveBeenCalledOnce())
      ready.resolve()
      await vi.dynamicImportSettled()
      await flushPromises()

      expect(visibleIds(wrapper)).toEqual(['stale-fallback'])
      expect(mocks.getFallbackPosts).toHaveBeenCalledExactlyOnceWith({ cursor: null, limit: 24 })
      expect(wrapper.getComponent({ name: 'LoadMoreSection' }).props('hasMore')).toBe(false)
    } finally {
      ready.resolve()
      await vi.dynamicImportSettled()
    }
  })

  it('continues an offline snapshot using local offsets without calling the service', async () => {
    holdFallbackModule('content').resolve()
    mocks.getPublicPostList.mockRejectedValueOnce(new Error('service unavailable'))
    mocks.getFallbackPosts
      .mockReturnValueOnce({ items: [post('first')], next_cursor: '24', has_more: true })
      .mockReturnValueOnce({ items: [post('second')], next_cursor: null, has_more: false })
    const wrapper = await render()
    await vi.dynamicImportSettled()
    await flushPromises()

    expect(visibleIds(wrapper)).toEqual(['first'])
    const more = wrapper.getComponent({ name: 'LoadMoreSection' })
    more.vm.$emit('load-more')
    await flushPromises()

    expect(visibleIds(wrapper)).toEqual(['first', 'second'])
    expect(mocks.getFallbackPosts).toHaveBeenNthCalledWith(2, { cursor: '24', limit: 24 })
    expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
    expect(more.props('hasMore')).toBe(false)
  })
})

async function renderKeptAlive() {
  const { default: ExplorePage } = await import('../ExplorePage.vue')
  const active = ref(true)
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (active.value ? h(ExplorePage) : null) }),
    }),
    { global: { mocks: { $t: (key: string) => key } } }
  )
  const setActive = async (value: boolean) => {
    active.value = value
    await nextTick()
    await flushPromises()
  }
  return { wrapper, setActive }
}

function result(ids: string[], cursor: string | null = null) {
  return {
    data: ids.map(post),
    total: ids.length,
    meta: { next_cursor: cursor, has_more: cursor !== null },
    source: 'network',
  }
}

describe('explore editorial image resolution', () => {
  it('uses the current cover when a refreshed lead story returns to an earlier thumbnail', async () => {
    mocks.layout = 'wall'
    const first = '123e4567-e89b-12d3-a456-426614174000'
    const second = '123e4567-e89b-12d3-a456-426614174001'
    const withCover = (mediaId: string) => ({
      ...result(['lead']),
      data: [
        {
          ...post('lead'),
          media_type: 'image',
          thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
        },
      ],
    })
    mocks.getPublicPostList
      .mockResolvedValueOnce(withCover(first))
      .mockResolvedValueOnce(withCover(second))
      .mockResolvedValueOnce(withCover(first))
      .mockResolvedValueOnce(result(['lead']))
    const wrapper = await render()
    const leadImage = () => wrapper.get('.explore-story--lead img').attributes('src')
    await flushPromises()
    expect(leadImage()).toBe(`/api/v1/media/${first}/stream`)

    pageSize.value = 20
    await flushPromises()
    expect(leadImage()).toBe(`/api/v1/media/${second}/stream`)

    pageSize.value = 16
    await flushPromises()
    expect(leadImage()).toBe(`/api/v1/media/${first}/stream`)

    pageSize.value = 12
    await flushPromises()
    expect(leadImage()).toMatch(/^\/snapshot-media\/home\//)
  })

  it('retries an image discarded while a smaller page temporarily removes its post', async () => {
    mocks.layout = 'wall'
    mocks.query = 'late-photo'
    const mediaId = '123e4567-e89b-12d3-a456-426614174000'
    const thumbnail = `/api/v1/media/${mediaId}/thumbnail?size=small`
    const stream = `/api/v1/media/${mediaId}/stream`
    const pending = Promise.withResolvers<string | null>()
    mocks.resolveOriginalImageStream.mockReturnValueOnce(pending.promise).mockResolvedValue(stream)
    const initial = result([
      ...Array.from({ length: 12 }, (_, index) => `first-${index}`),
      'late-photo',
    ])
    initial.data[12] = { ...post('late-photo'), thumbnail_url: thumbnail, media_count: 1 }
    mocks.getPublicPostList
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({
        ...initial,
        data: initial.data.slice(0, 12),
        meta: { next_cursor: 'photo-page', has_more: true },
      })
      .mockResolvedValueOnce(initial)
    const wrapper = await render()
    await flushPromises()
    expect(mocks.resolveOriginalImageStream).toHaveBeenCalledExactlyOnceWith(thumbnail)
    expect(wrapper.get('.explore-story--lead').attributes('data-post-id')).toBe('late-photo')

    pageSize.value = 12
    await flushPromises()
    expect(wrapper.find('.explore-story--lead').exists()).toBe(false)
    pending.resolve(stream)
    await flushPromises()

    pageSize.value = 24
    await flushPromises()
    expect(wrapper.get('.explore-story--lead img').attributes('src')).toBe(stream)
    expect(mocks.resolveOriginalImageStream).toHaveBeenCalledTimes(2)
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(3)
  })
})

describe('explore popular masonry pagination', () => {
  it.each([8, 18])(
    'keeps the correct cards after pagination from %s initial posts',
    async (count) => {
      mocks.layout = 'wall'
      mocks.sort = 'popular'
      const initialPosts = Array.from({ length: count }, (_, index) => ({
        ...post(`p${index + 1}`),
        like_count: count - index,
      }))
      const incoming = { ...post('popular-new'), like_count: 1000 }
      mocks.getPublicPostList.mockResolvedValueOnce({
        data: initialPosts,
        total: count + 1,
        meta: { next_cursor: 'next-cursor', has_more: true },
        source: 'network',
      })
      mocks.getPublicPostList.mockResolvedValueOnce({
        data: [incoming],
        total: count + 1,
        meta: { next_cursor: null, has_more: false },
        source: 'network',
      })
      const wrapper = await render()
      await flushPromises()
      expect(visibleIds(wrapper).toSorted()).toEqual(
        initialPosts
          .slice(7)
          .map((item) => item.id)
          .toSorted()
      )

      const more = wrapper.getComponent({ name: 'LoadMoreSection' })
      more.vm.$emit('load-more')
      await vi.dynamicImportSettled()
      await flushPromises()

      const sortedPosts = [incoming, ...initialPosts]
      expect(visibleIds(wrapper).toSorted()).toEqual(
        sortedPosts
          .slice(7)
          .map((item) => item.id)
          .toSorted()
      )
      expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
      expect(more.props('hasMore')).toBe(false)
      if (count === 18) {
        more.vm.$emit('load-more')
        await flushPromises()
      }
      expect(visibleIds(wrapper).toSorted()).toEqual(
        sortedPosts
          .slice(7)
          .map((item) => item.id)
          .toSorted()
      )
      expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
      expect(more.props('hasMore')).toBe(false)
    }
  )
})

describe('explore masonry resizing', () => {
  it('cancels a queued resize while deactivated and resumes frame scheduling on activation', async () => {
    mocks.layout = 'wall'
    mocks.useRealThrottleRAF = true
    mocks.getPublicPostList.mockResolvedValue(
      result(Array.from({ length: 11 }, (_, i) => `post-${i}`))
    )
    let containerWidth = 932
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'clientWidth'
    )?.get
    const originalRect = Element.prototype.getBoundingClientRect
    const widthSpy = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: Element
    ) {
      return this.classList.contains('posts-masonry-js')
        ? containerWidth
        : (originalClientWidth?.call(this) ?? 0)
    })
    const rectSpy = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        return this.classList.contains('posts-masonry-js')
          ? new DOMRect(0, 0, containerWidth, 1000)
          : originalRect.call(this)
      })
    let nextFrameId = 0
    const frames = new Map<number, FrameRequestCallback>()
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
      const id = ++nextFrameId
      frames.set(id, callback)
      return id
    })
    const cancelFrame = vi.fn((id: number) => {
      frames.delete(id)
    })
    const advanceFrame = async () => {
      for (const [id, callback] of [...frames]) {
        if (frames.delete(id)) callback(16)
      }
      await nextTick()
    }
    vi.stubGlobal('requestAnimationFrame', requestFrame)
    vi.stubGlobal('cancelAnimationFrame', cancelFrame)
    vi.stubGlobal('innerWidth', 1280)
    const initialObserver = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
    const resumedObserver = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
    mocks.createResizeObserver
      .mockReturnValueOnce(initialObserver)
      .mockReturnValueOnce(resumedObserver)
    let wrapper: VueWrapper | undefined

    try {
      const view = await renderKeptAlive()
      wrapper = view.wrapper
      await flushPromises()
      const container = wrapper.get('.posts-masonry-js').element
      const columns = () => container.querySelectorAll('.masonry-column').length
      expect(container.querySelectorAll('article')).toHaveLength(4)
      expect(columns()).toBe(3)
      expect(initialObserver.observe).toHaveBeenCalledExactlyOnceWith(container)
      const notifyResize = (observer: typeof initialObserver) => {
        const onResize = mocks.createResizeObserver.mock.lastCall?.[0] as ResizeObserverCallback
        onResize(
          [
            {
              target: container,
              contentRect: new DOMRect(0, 0, containerWidth, 1000),
            } as ResizeObserverEntry,
          ],
          observer as unknown as ResizeObserver
        )
      }

      vi.stubGlobal('innerWidth', 1600)
      containerWidth = 1312
      const previousFrameRequests = requestFrame.mock.calls.length
      notifyResize(initialObserver)
      const resizeFrameId = nextFrameId
      expect(requestFrame).toHaveBeenCalledTimes(previousFrameRequests + 1)
      expect(frames.has(resizeFrameId)).toBe(true)
      expect(columns()).toBe(3)

      await view.setActive(false)
      expect(initialObserver.disconnect).toHaveBeenCalledOnce()
      expect(cancelFrame).toHaveBeenCalledWith(resizeFrameId)
      expect(frames.has(resizeFrameId)).toBe(false)
      await advanceFrame()
      expect(columns()).toBe(3)

      await view.setActive(true)
      expect(resumedObserver.observe).toHaveBeenCalledExactlyOnceWith(container)
      expect(columns()).toBe(3)
      notifyResize(resumedObserver)
      expect(frames.has(nextFrameId)).toBe(true)
      await advanceFrame()
      expect(columns()).toBe(4)
      expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
    } finally {
      wrapper?.unmount()
      widthSpy.mockRestore()
      rectSpy.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it.each([
    {
      resize: 'crossing breakpoints and returning',
      initialWidth: 932,
      changes: [
        { viewport: 1600, width: 1312, columns: [['A'], ['B'], ['C'], ['D']] },
        { viewport: 1400, width: 1262, columns: [['A'], ['B', 'D'], ['C']] },
      ],
      appendedColumns: [['A'], ['B', 'D', 'E'], ['C']],
    },
    {
      resize: 'changing width within the same breakpoint',
      initialWidth: 1262,
      changes: [{ viewport: 1280, width: 962, columns: [['A'], ['B', 'D'], ['C']] }],
      appendedColumns: [['A', 'E'], ['B', 'D'], ['C']],
    },
  ])(
    'appends to the current shortest column after $resize',
    async ({ initialWidth, changes, appendedColumns }) => {
      mocks.layout = 'wall'
      let containerWidth = initialWidth
      const originalClientWidth = Object.getOwnPropertyDescriptor(
        Element.prototype,
        'clientWidth'
      )?.get
      const originalRect = Element.prototype.getBoundingClientRect
      const widthSpy = vi
        .spyOn(Element.prototype, 'clientWidth', 'get')
        .mockImplementation(function (this: Element) {
          return this.classList.contains('posts-masonry-js')
            ? containerWidth
            : (originalClientWidth?.call(this) ?? 0)
        })
      const rectSpy = vi
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: Element) {
          return this.classList.contains('posts-masonry-js')
            ? new DOMRect(0, 0, containerWidth, 1000)
            : originalRect.call(this)
        })
      const observer = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
      mocks.createResizeObserver.mockReturnValue(observer)
      vi.stubGlobal('innerWidth', 1280)
      const masonryPost = (id: string, height: number) => ({
        ...post(id),
        thumbnail_width: 100,
        thumbnail_height: height,
      })
      const firstPage = [
        ...Array.from({ length: 7 }, (_, index) => post(`editorial-${index}`)),
        masonryPost('A', 120),
        masonryPost('B', 40),
        masonryPost('C', 200),
        masonryPost('D', 40),
      ]
      mocks.getPublicPostList
        .mockResolvedValueOnce({ ...result([], 'next-cursor'), data: firstPage })
        .mockResolvedValueOnce(result(['E']))
      let wrapper: VueWrapper | undefined

      try {
        const view = (await renderKeptAlive()).wrapper
        wrapper = view
        await flushPromises()
        const columns = () =>
          view
            .findAll('.masonry-column')
            .map((column) => column.findAll('article').map((card) => card.text()))
        expect(columns()).toEqual([['A'], ['B', 'D'], ['C']])
        const container = view.get('.posts-masonry-js').element
        expect(observer.observe).toHaveBeenCalledExactlyOnceWith(container)
        const onResize = mocks.createResizeObserver.mock.calls[0]![0] as ResizeObserverCallback
        const resize = async (viewportWidth: number, width: number) => {
          vi.stubGlobal('innerWidth', viewportWidth)
          containerWidth = width
          onResize(
            [
              {
                target: container,
                contentRect: new DOMRect(0, 0, width, 1000),
              } as ResizeObserverEntry,
            ],
            observer as unknown as ResizeObserver
          )
          await flushPromises()
        }

        for (const change of changes) {
          await resize(change.viewport, change.width)
          expect(columns()).toEqual(change.columns)
        }
        expect(mocks.getPublicPostList).toHaveBeenCalledOnce()

        await view.get('.load-more-btn').trigger('click')
        await flushPromises()

        expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
        expect(columns()).toEqual(appendedColumns)
      } finally {
        wrapper?.unmount()
        widthSpy.mockRestore()
        rectSpy.mockRestore()
        vi.unstubAllGlobals()
      }
    }
  )
})

describe('explore cursor pagination', () => {
  it('keeps an empty first page pageable and retries the original cursor after an error', async () => {
    holdFallbackModule('classifier').resolve()
    mocks.isUnavailable.mockReturnValue(false)
    const cursor = 'page+/=:%2B'
    mocks.getPublicPostList
      .mockResolvedValueOnce(result([], cursor))
      .mockRejectedValueOnce(new Error('Append failed'))
      .mockResolvedValueOnce(result(['next']))
    const { wrapper } = await renderKeptAlive()
    await flushPromises()

    expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(false)
    expect(wrapper.get('.load-more-btn').text()).toContain('common.loadMore')
    const sentinel = wrapper.get('.scroll-sentinel').element
    MockIntersectionObserver.instances[0]!.notify(sentinel)
    await vi.dynamicImportSettled()
    await flushPromises()

    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(mocks.getPublicPostList.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      cursor,
      cursor,
    ])
    expect(visibleIds(wrapper)).toEqual(['next'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  })

  it('shows the empty state without pagination when the first page has no cursor', async () => {
    mocks.getPublicPostList.mockResolvedValueOnce(result([]))
    const { wrapper } = await renderKeptAlive()
    await flushPromises()

    expect(wrapper.getComponent({ name: 'StateIndicator' }).props('variant')).toBe('empty')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
    expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
  })

  it('pauses automatic pagination at a cursor cycle and retries from the last good page', async () => {
    mocks.getPublicPostList
      .mockResolvedValueOnce(result(['first'], 'A'))
      .mockResolvedValueOnce(result([], 'B'))
      .mockResolvedValueOnce(result(['invalid'], 'A'))
      .mockResolvedValueOnce(result(['last']))
    const { wrapper } = await renderKeptAlive()
    await flushPromises()
    const sentinel = wrapper.get('.scroll-sentinel').element
    const observer = MockIntersectionObserver.instances[0]!
    observer.notify(sentinel)
    await flushPromises()
    observer.notify(sentinel)
    await flushPromises()

    expect(visibleIds(wrapper)).toEqual(['first'])
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    observer.notify(sentinel)
    await flushPromises()
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(3)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(mocks.getPublicPostList.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      'A',
      'B',
      'B',
    ])
    expect(visibleIds(wrapper)).toEqual(['first', 'last'])
  })
})

describe('explore KeepAlive requests', () => {
  it('resumes automatic pagination after a completed page is reactivated', async () => {
    mocks.getPublicPostList
      .mockResolvedValueOnce(result(['existing'], 'next-cursor'))
      .mockResolvedValueOnce(result(['next'], 'later-cursor'))
    const { wrapper, setActive } = await renderKeptAlive()
    await flushPromises()
    expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
    expect(visibleIds(wrapper)).toEqual(['existing'])
    const sentinel = wrapper.get('.scroll-sentinel').element
    const initialObserver = MockIntersectionObserver.instances[0]!
    expect(initialObserver.observe).toHaveBeenCalledExactlyOnceWith(sentinel)

    await setActive(false)
    expect(initialObserver.disconnect).toHaveBeenCalledOnce()
    initialObserver.notify(sentinel)
    await flushPromises()
    expect(mocks.getPublicPostList).toHaveBeenCalledOnce()

    await setActive(true)
    expect(visibleIds(wrapper)).toEqual(['existing'])
    expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
    expect(MockIntersectionObserver.instances).toHaveLength(2)
    const resumedObserver = MockIntersectionObserver.instances[1]!
    const resumedSentinel = wrapper.get('.scroll-sentinel').element
    expect(resumedObserver.observe).toHaveBeenCalledExactlyOnceWith(resumedSentinel)
    initialObserver.notify(sentinel)
    await flushPromises()
    expect(mocks.getPublicPostList).toHaveBeenCalledOnce()

    resumedObserver.notify(resumedSentinel)
    await flushPromises()
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
    expect(mocks.getPublicPostList).toHaveBeenNthCalledWith(
      2,
      { cursor: 'next-cursor', limit: 24 },
      expect.any(Function),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(visibleIds(wrapper)).toEqual(['existing', 'next'])

    wrapper.unmount()
    expect(resumedObserver.disconnect).toHaveBeenCalledOnce()
    resumedObserver.notify(resumedSentinel)
    await flushPromises()
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
  })

  it.each(['before', 'after'] as const)(
    'restarts an interrupted first page and ignores the old response resolving %s the replacement',
    async (order) => {
      const old = Promise.withResolvers<ReturnType<typeof result>>()
      const fresh = Promise.withResolvers<ReturnType<typeof result>>()
      mocks.getPublicPostList.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
      const { wrapper, setActive } = await renderKeptAlive()
      expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
      const signal = mocks.getPublicPostList.mock.calls[0]![2].signal as AbortSignal

      await setActive(false)
      expect(signal.aborted).toBe(true)
      await setActive(true)
      expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
      expect(mocks.getPublicPostList.mock.calls[1]![0]).toEqual({ cursor: null, limit: 24 })

      if (order === 'before') {
        old.resolve(result(['stale'], 'stale-cursor'))
        await flushPromises()
      }
      expect(visibleIds(wrapper)).toEqual([])
      fresh.resolve(result(['fresh'], 'fresh-cursor'))
      await flushPromises()
      if (order === 'after') {
        old.resolve(result(['stale'], 'stale-cursor'))
        await flushPromises()
      }
      expect(visibleIds(wrapper)).toEqual(['fresh'])
      expect(wrapper.getComponent({ name: 'LoadMoreSection' }).props('hasMore')).toBe(true)
      await setActive(false)
      await setActive(true)
      expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
    }
  )

  it.each([{ ids: [] }, { ids: ['loaded'] }])(
    'does not refetch a completed first page containing $ids',
    async ({ ids }) => {
      mocks.getPublicPostList.mockResolvedValueOnce(result(ids))
      const { wrapper, setActive } = await renderKeptAlive()
      await flushPromises()
      await setActive(false)
      await setActive(true)
      expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
      expect(visibleIds(wrapper)).toEqual(ids)
    }
  )

  it.each([
    { count: 1, cursor: 'old-cursor', hasBufferedCards: false },
    { count: 1, cursor: null, hasBufferedCards: false },
    { count: 24, cursor: 'old-cursor', hasBufferedCards: true },
  ])(
    'retries a failed page-size refresh without losing $count loaded cards (cursor: $cursor)',
    async ({ count, cursor, hasBufferedCards }) => {
      holdFallbackModule('classifier').resolve()
      mocks.isUnavailable.mockReturnValue(false)
      const ids = Array.from({ length: count }, (_, index) => `existing-${index}`)
      const retried = Promise.withResolvers<ReturnType<typeof result>>()
      mocks.getPublicPostList
        .mockResolvedValueOnce(result(ids, cursor))
        .mockRejectedValueOnce(new Error('Refresh failed'))
        .mockReturnValueOnce(retried.promise)
      const { wrapper } = await renderKeptAlive()
      await flushPromises()
      let previousIds = visibleIds(wrapper)

      pageSize.value = 12
      await vi.dynamicImportSettled()
      await flushPromises()

      expect(visibleIds(wrapper)).toEqual(previousIds)
      const more = wrapper.getComponent({ name: 'LoadMoreSection' })
      expect(more.props('hasMore')).toBe(true)
      expect(count > previousIds.length).toBe(hasBufferedCards)
      expect(Boolean(more.props('errorMessage'))).toBe(!hasBufferedCards)
      if (hasBufferedCards) {
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
      }
      expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
      previousIds = visibleIds(wrapper)
      expect(previousIds).toEqual(ids)
      expect(more.props('errorMessage')).toEqual(expect.stringMatching(/\S/))
      expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
      MockIntersectionObserver.instances.at(-1)?.notify(wrapper.get('.scroll-sentinel').element)
      await flushPromises()
      expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(visibleIds(wrapper)).toEqual(previousIds)
      expect(more.props('loading')).toBe(true)
      expect(more.props('hasMore')).toBe(true)
      expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
      more.vm.$emit('load-more')
      await flushPromises()
      expect(mocks.getPublicPostList).toHaveBeenCalledTimes(3)
      expect(mocks.getPublicPostList.mock.calls[2]![0]).toEqual({ cursor: null, limit: 12 })
      retried.resolve(result(['replacement'], 'new-cursor'))
      await flushPromises()
      expect(visibleIds(wrapper)).toEqual(['replacement'])
      expect(more.props('loading')).toBe(false)
      expect(more.props('errorMessage')).toBeFalsy()
      expect(more.props('hasMore')).toBe(true)
    }
  )

  it('restarts an interrupted page-size reset while retaining the existing cards', async () => {
    const old = Promise.withResolvers<ReturnType<typeof result>>()
    const fresh = Promise.withResolvers<ReturnType<typeof result>>()
    mocks.getPublicPostList
      .mockResolvedValueOnce(result(['existing'], 'old-cursor'))
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise)
    const { wrapper, setActive } = await renderKeptAlive()
    await flushPromises()
    pageSize.value = 12
    await flushPromises()
    const signal = mocks.getPublicPostList.mock.calls[1]![2].signal as AbortSignal
    await setActive(false)
    expect(signal.aborted).toBe(true)
    await setActive(true)
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(3)
    expect(mocks.getPublicPostList.mock.calls[2]![0]).toEqual({ cursor: null, limit: 12 })
    expect(visibleIds(wrapper)).toEqual(['existing'])
    fresh.resolve(result(['replacement'], 'new-cursor'))
    await flushPromises()
    old.resolve(result(['stale']))
    await flushPromises()
    expect(visibleIds(wrapper)).toEqual(['replacement'])
    expect(wrapper.getComponent({ name: 'LoadMoreSection' }).props('hasMore')).toBe(true)
  })

  it('defers page-size changes while inactive and reloads once using the latest size', async () => {
    mocks.getPublicPostList
      .mockResolvedValueOnce(result(['existing'], 'old-cursor'))
      .mockResolvedValueOnce(result(['replacement']))
    const { wrapper, setActive } = await renderKeptAlive()
    await flushPromises()
    await setActive(false)
    pageSize.value = 12
    await flushPromises()
    pageSize.value = 16
    await flushPromises()
    expect(mocks.getPublicPostList).toHaveBeenCalledOnce()
    await setActive(true)
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
    expect(mocks.getPublicPostList.mock.calls[1]![0]).toEqual({ cursor: null, limit: 16 })
    expect(visibleIds(wrapper)).toEqual(['replacement'])
    await setActive(false)
    await setActive(true)
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
  })

  it('retains cards and cursor after interrupted pagination without restarting the first page', async () => {
    const old = Promise.withResolvers<ReturnType<typeof result>>()
    mocks.getPublicPostList
      .mockResolvedValueOnce(result(['existing'], 'next-cursor'))
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(result(['next']))
    const { wrapper, setActive } = await renderKeptAlive()
    await flushPromises()
    wrapper.getComponent({ name: 'LoadMoreSection' }).vm.$emit('load-more')
    await flushPromises()
    const signal = mocks.getPublicPostList.mock.calls[1]![2].signal as AbortSignal
    await setActive(false)
    expect(signal.aborted).toBe(true)
    await setActive(true)
    expect(mocks.getPublicPostList).toHaveBeenCalledTimes(2)
    expect(visibleIds(wrapper)).toEqual(['existing'])
    old.resolve(result(['stale']))
    await flushPromises()
    expect(visibleIds(wrapper)).toEqual(['existing'])
    const more = wrapper.getComponent({ name: 'LoadMoreSection' })
    expect(more.props('loading')).toBe(false)
    expect(more.props('hasMore')).toBe(true)
    more.vm.$emit('load-more')
    await flushPromises()
    expect(mocks.getPublicPostList.mock.calls[2]![0]).toEqual({ cursor: 'next-cursor', limit: 24 })
    expect(visibleIds(wrapper)).toEqual(['existing', 'next'])
  })
})
