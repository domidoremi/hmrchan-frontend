import { flushPromises, shallowMount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Discussion } from '@/api'
import { getPublicSnapshot } from '@/utils/cache'
import CommunityPage from '../CommunityPage.vue'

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
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/api', () => ({
  discussionService: { search: mocks.discussionSearch },
  communityService: { getTrending: mocks.trending },
  ApiError: class extends Error {
    status?: number
  },
}))
vi.mock('@/stores', async () => {
  const { reactive } = await import('vue')
  return {
    useAuthStore: () => reactive(mocks.authState),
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

function setup() {
  return shallowMount(CommunityPage, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        PageHeroShell: {
          template: '<div><slot name="heading" /><slot name="actions" /><slot /></div>',
        },
        PageToolbar: { template: '<div><slot /></div>' },
        ControlButton: {
          emits: ['click'],
          template: '<button class="tab-btn" @click="$emit(\'click\')"><slot /></button>',
        },
      },
    },
  })
}

beforeEach(() => {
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
  mocks.getSnapshot.mockResolvedValue(undefined)
  mocks.setSnapshot.mockResolvedValue(undefined)
})

describe('community request lifecycle', () => {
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
