import { enableAutoUnmount, flushPromises, shallowMount } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PostListItem } from '@/api/postService'

const mocks = vi.hoisted(() => ({
  getPublicPostList: vi.fn(),
  getFallbackPosts: vi.fn(),
  isUnavailable: vi.fn(),
  classifierStarted: vi.fn(),
  contentStarted: vi.fn(),
}))

let pageSize = ref(24)

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'en' } }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: { layout: 'grid' } }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))
vi.mock('@/api/client', () => ({ ApiError: class extends Error {} }))
vi.mock('@/api/postService', () => ({ postService: { listPosts: vi.fn() } }))
vi.mock('@/utils/cache', () => ({ getPublicPostList: mocks.getPublicPostList }))
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))
vi.mock('@/composables/useInfiniteScroll', () => ({ useInfiniteScroll: vi.fn() }))
vi.mock('@/utils/modernAPIs', () => ({ createResizeObserver: () => null }))
vi.mock('@/utils/postNavigation', () => ({ storePostNavigationContext: vi.fn() }))
vi.mock('@/utils/performance', () => ({
  throttleRAF: (callback: (...args: unknown[]) => unknown) => callback,
}))
vi.mock('@/components/business/post-card/postCardMediaQuality', () => ({
  resolveOriginalImageStream: vi.fn(),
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
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    name: 'LoadMoreSection',
    props: ['hasMore', 'loading', 'errorMessage'],
    emits: ['load-more'],
    template: '<div />',
  },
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

const visibleIds = (wrapper: Awaited<ReturnType<typeof render>>) =>
  wrapper.findAllComponents({ name: 'PostCard' }).map((card) => card.props('post').id)

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  pageSize = ref(24)
  mocks.isUnavailable.mockReturnValue(true)
  mocks.getFallbackPosts.mockReturnValue({
    items: [post('stale-fallback')],
    next_cursor: null,
    has_more: false,
  })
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
})
