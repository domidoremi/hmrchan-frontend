import { flushPromises, shallowMount } from '@vue/test-utils'
import { ref, toValue } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { communityService } from '@/api/communityService'
import type { discussionService, Discussion } from '@/api/discussionService'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Button from '@/components/ui/Button.vue'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import {
  getFallbackHotTopics,
  searchFallbackDiscussionsCursor,
} from '@/fallbacks/communityFallback'
import { isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import CommunityPage from '../CommunityPage.vue'

const services = vi.hoisted(() => ({
  trending: vi.fn<typeof communityService.getTrending>(),
  search: vi.fn<typeof discussionService.search>(),
}))
const authSession = vi.hoisted(() => ({ authenticated: false }))

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/api', () => ({
  communityService: { getTrending: services.trending },
  discussionService: { search: services.search },
  ApiError: class MockApiError extends Error {},
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({ isAuthenticated: ref(authSession.authenticated) }),
  useDiscussionsStore: () => ({
    items: [],
    isLoading: false,
    error: null,
    total: 0,
    hasMore: false,
    source: 'live',
    fetchDiscussions: vi.fn().mockResolvedValue(true),
    loadMore: vi.fn().mockResolvedValue(true),
  }),
}))
vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: vi.fn(),
  setPublicSnapshot: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/fallbacks/communityFallback', () => ({
  getFallbackHotTopics: vi.fn(),
  searchFallbackDiscussionsCursor: vi.fn(),
}))
vi.mock('@/fallbacks/publicPageFallback', () => ({
  isServiceUnavailableError: vi.fn(() => true),
}))
vi.mock('@/composables/useInfiniteScroll', () => ({ useInfiniteScroll: vi.fn() }))
vi.mock('@/components/community/DiscussionComposer.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/components/community/ReferencedPostPreview.vue', () => ({
  default: { template: '<div />' },
}))

type HotTopicCard = {
  id: string
  title: string
  commentsCount: number
  platformLabel: string
  route: string
}

type CommunityState = {
  hotTopics: HotTopicCard[]
  hotTopicsSource: string
  hotTopicsError: string | null
  isLoadingHot: boolean
  searchResults: Discussion[]
  searchSource: string
  searchNextCursor: string | null
  searchHasMore: boolean
  searchError: string | null
  isSearching: boolean
  isSearchingMore: boolean
}

const wrappers: ReturnType<typeof shallowMount<typeof CommunityPage>>[] = []

function discussion(id: string): Discussion {
  return {
    id,
    title: `Discussion ${id}`,
    content: `Content ${id}`,
    category: 'general',
    author: { id: 'author-1', username: 'Author' },
    tags: [],
    view_count: 0,
    likes_count: 0,
    comments_count: 1,
    created_at: '2026-12-01T00:00:00Z',
  }
}

function hotTopic(id: string): HotTopicCard {
  return {
    id,
    title: `Topic ${id}`,
    commentsCount: 2,
    platformLabel: 'fixture',
    route: `/post/${id}`,
  }
}

const oldSearchPage = {
  items: [discussion('old-cached')],
  next_cursor: 'old-cursor',
  has_more: true,
}
const currentSearchPage = {
  items: [discussion('current-live')],
  next_cursor: 'current-cursor',
  has_more: true,
}

async function mountCommunity() {
  const wrapper = shallowMount(CommunityPage, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        PageHeroShell: {
          template: '<div><slot name="heading" /><slot name="actions" /><slot /></div>',
        },
        PageToolbar: { template: '<div><slot /></div>' },
        ControlButton: {
          emits: ['click'],
          template: '<button @click="$emit(\'click\')"><slot /></button>',
        },
        LoadMoreSection: {
          props: ['errorMessage', 'loading'],
          emits: ['load-more'],
          template: '<button class="load-more" @click="$emit(\'load-more\')">More</button>',
        },
      },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, state: wrapper.vm as unknown as CommunityState }
}

async function query(wrapper: (typeof wrappers)[number], value: string) {
  await wrapper.get('input[type="search"]').setValue(value)
  await vi.advanceTimersByTimeAsync(350)
  await flushPromises()
}

async function requestHotTopics(wrapper: (typeof wrappers)[number]) {
  const button = wrapper
    .findAll('.community-tabs button')
    .find((item) => item.text() === 'community.hotTopics')
  expect(button).toBeDefined()
  await button!.trigger('click')
  await flushPromises()
}

beforeEach(() => {
  authSession.authenticated = false
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  services.trending.mockReset().mockResolvedValue({ items: [], next_cursor: null, has_more: false })
  services.search.mockReset().mockResolvedValue(currentSearchPage)
  vi.mocked(isServiceUnavailableError).mockReset().mockReturnValue(true)
  vi.mocked(useInfiniteScroll).mockClear()
  vi.mocked(getPublicSnapshot).mockReset().mockResolvedValue(undefined)
  vi.mocked(setPublicSnapshot).mockReset().mockResolvedValue(undefined)
  vi.mocked(getFallbackHotTopics)
    .mockReset()
    .mockReturnValue([discussion('hot-fallback')])
  vi.mocked(searchFallbackDiscussionsCursor)
    .mockReset()
    .mockReturnValue({ items: [discussion('search-fallback')], next_cursor: null, has_more: false })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
})

describe('CommunityPage shortcut scrolling', () => {
  it.each([false, true])(
    'uses the current motion preference for every shortcut (initial reduced motion: %s)',
    async (initialReducedMotion) => {
      let reducedMotion = initialReducedMotion
      const originalScroll = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'scrollIntoView'
      )
      const scroll = vi.fn()
      try {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
          configurable: true,
          value: scroll,
        })
        vi.stubGlobal(
          'matchMedia',
          vi.fn((query: string) => ({
            matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
          }))
        )
        authSession.authenticated = true
        const { wrapper } = await mountCommunity()
        const labels = [
          'community.newDiscussion',
          'community.recentDiscussions',
          'community.hotTopics',
        ]
        for (const [index, label] of labels.entries()) {
          if (label === 'community.newDiscussion') wrapper.findComponent(Button).vm.$emit('click')
          else {
            const button = wrapper
              .findAll('.community-priority-card__actions button')
              .find((item) => item.text() === label)
            if (!button) throw new Error(`Missing shortcut: ${label}`)
            await button.trigger('click')
          }
          await flushPromises()
          expect(scroll).toHaveBeenNthCalledWith(index + 1, {
            behavior: reducedMotion ? 'instant' : 'smooth',
            block: 'start',
          })
          const selector =
            label === 'community.newDiscussion' ? '.composer-section' : 'section.community-section'
          expect(scroll.mock.contexts[index]).toBe(wrapper.get(selector).element)
          reducedMotion = !reducedMotion
        }
        expect(scroll).toHaveBeenCalledTimes(3)
      } finally {
        if (originalScroll)
          Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
        else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
        vi.unstubAllGlobals()
      }
    }
  )
})

describe('CommunityPage snapshot request ownership', () => {
  it('writes cloneable hot-topic cards without replacing live topics', async () => {
    services.trending.mockResolvedValueOnce({
      items: [{ post_id: 'live-hot', title: 'Live topic', comment_count: 3, platform: 'live' }],
      next_cursor: null,
      has_more: false,
    })
    vi.mocked(setPublicSnapshot).mockImplementationOnce(async (_scope, _params, data) => {
      structuredClone(data)
    })

    const { wrapper, state } = await mountCommunity()

    expect(state.hotTopics.map((topic) => topic.id)).toEqual(['live-hot'])
    expect(state.hotTopicsSource).toBe('live')
    expect(state.hotTopicsError).toBeNull()
    expect(state.isLoadingHot).toBe(false)
    expect(wrapper.text()).toContain('Live topic')
    expect(setPublicSnapshot).toHaveBeenCalledWith('community/hot-topics', { limit: 6 }, [
      {
        id: 'live-hot',
        title: 'Live topic',
        commentsCount: 3,
        platformLabel: 'live',
        route: '/post/live-hot',
      },
    ])
    expect(getPublicSnapshot).not.toHaveBeenCalled()
    expect(getFallbackHotTopics).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'keeps live hot topics when their snapshot write rejects (empty: %s)',
    async (empty) => {
      services.trending.mockResolvedValueOnce({
        items: empty
          ? []
          : [{ post_id: 'live-hot', title: 'Live topic', comment_count: 3, platform: 'live' }],
        next_cursor: null,
        has_more: false,
      })
      vi.mocked(setPublicSnapshot).mockRejectedValueOnce(new Error('Snapshot write failed'))

      const { state } = await mountCommunity()

      expect(state.hotTopics.map((topic) => topic.id)).toEqual(empty ? [] : ['live-hot'])
      expect(state.hotTopicsSource).toBe('live')
      expect(state.hotTopicsError).toBeNull()
      expect(state.isLoadingHot).toBe(false)
      expect(getPublicSnapshot).not.toHaveBeenCalled()
      expect(getFallbackHotTopics).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    'keeps initial live search results when their snapshot write rejects (empty: %s)',
    async (empty) => {
      const { wrapper, state } = await mountCommunity()
      services.search.mockResolvedValueOnce({
        items: empty ? [] : currentSearchPage.items,
        next_cursor: empty ? null : 'current-cursor',
        has_more: !empty,
      })
      vi.mocked(setPublicSnapshot).mockRejectedValueOnce(new Error('Snapshot write failed'))

      await query(wrapper, 'topic')

      expect(state.searchResults.map((item) => item.id)).toEqual(empty ? [] : ['current-live'])
      expect(state.searchSource).toBe('live')
      expect(state.searchNextCursor).toBe(empty ? null : 'current-cursor')
      expect(state.searchHasMore).toBe(!empty)
      expect(state.searchError).toBeNull()
      expect(state.isSearching).toBe(false)
      expect(getPublicSnapshot).not.toHaveBeenCalled()
      expect(searchFallbackDiscussionsCursor).not.toHaveBeenCalled()
    }
  )

  it('accepts a live search page when its snapshot write rejects', async () => {
    const { wrapper, state } = await mountCommunity()
    await query(wrapper, 'topic')
    services.search.mockResolvedValueOnce({
      items: [discussion('second-live')],
      next_cursor: 'second-cursor',
      has_more: true,
    })
    vi.mocked(setPublicSnapshot).mockRejectedValueOnce(new Error('Snapshot write failed'))
    vi.mocked(isServiceUnavailableError).mockReturnValue(false)

    const result = await vi.mocked(useInfiniteScroll).mock.lastCall?.[1]()
    await flushPromises()

    expect(result).toBe(true)
    expect(state.searchResults.map((item) => item.id)).toEqual(['current-live', 'second-live'])
    expect(state.searchSource).toBe('live')
    expect(state.searchNextCursor).toBe('second-cursor')
    expect(state.searchHasMore).toBe(true)
    expect(state.searchError).toBeNull()
    expect(state.isSearchingMore).toBe(false)
    expect(wrapper.getComponent(LoadMoreSection).props('errorMessage')).toBeFalsy()
    expect(getPublicSnapshot).not.toHaveBeenCalled()
    expect(searchFallbackDiscussionsCursor).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'])(
    'returns false for a replaced search page after its snapshot write %ss',
    async (outcome) => {
      const { wrapper, state } = await mountCommunity()
      await query(wrapper, 'first')
      const write = Promise.withResolvers<void>()
      const nextPage = {
        items: [discussion('next-page')],
        next_cursor: 'next-page-cursor',
        has_more: true,
      }
      expect(state.isSearching).toBe(false)
      expect(state.searchHasMore).toBe(true)
      services.search.mockResolvedValueOnce(nextPage)
      vi.mocked(setPublicSnapshot).mockReturnValueOnce(write.promise)
      const pendingPage = vi.mocked(useInfiniteScroll).mock.lastCall?.[1]()
      await flushPromises()
      expect(services.search).toHaveBeenCalledTimes(2)
      expect(setPublicSnapshot).toHaveBeenLastCalledWith(
        'community/search',
        { q: 'first', cursor: 'current-cursor', limit: 20 },
        nextPage
      )
      expect(state.isSearchingMore).toBe(true)

      services.search.mockResolvedValueOnce({
        items: [discussion('second-search')],
        next_cursor: 'second-search-cursor',
        has_more: true,
      })
      await query(wrapper, 'second')
      if (outcome === 'resolve') write.resolve()
      else write.reject(new Error('Snapshot write failed'))

      expect(await pendingPage).toBe(false)
      expect(state.searchResults.map((item) => item.id)).toEqual(['second-search'])
      expect(state.searchSource).toBe('live')
      expect(state.searchNextCursor).toBe('second-search-cursor')
      expect(state.searchHasMore).toBe(true)
      expect(state.searchError).toBeNull()
      expect(state.isSearchingMore).toBe(false)
      expect(getPublicSnapshot).not.toHaveBeenCalled()
      expect(searchFallbackDiscussionsCursor).not.toHaveBeenCalled()
    }
  )

  it('keeps a newer composer jump when an older hot-topic request finishes', async () => {
    authSession.authenticated = true
    const { wrapper } = await mountCommunity()
    const trending =
      Promise.withResolvers<Awaited<ReturnType<typeof communityService.getTrending>>>()
    services.trending.mockReturnValueOnce(trending.promise)
    const hotButton = wrapper
      .findAll('.community-priority-card__actions button')
      .find((button) => button.text() === 'community.hotTopics')
    expect(hotButton).toBeDefined()
    const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    const scroll = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    try {
      await hotButton!.trigger('click')
      await flushPromises()
      const hotSection = wrapper.get('section.community-section').element
      expect(scroll).toHaveBeenCalledOnce()
      expect(scroll.mock.contexts.at(-1)).toBe(hotSection)
      expect(wrapper.findAll('.hot-topics-grid .topic-card')).toHaveLength(6)

      wrapper.findComponent(Button).vm.$emit('click')
      await flushPromises()
      expect(scroll).toHaveBeenCalledTimes(2)
      expect(scroll.mock.contexts.at(-1)).toBe(wrapper.get('.composer-section').element)

      trending.resolve({ items: [], next_cursor: null, has_more: false })
      await flushPromises()
      expect(scroll).toHaveBeenCalledTimes(2)

      await hotButton!.trigger('click')
      await flushPromises()
      expect(scroll).toHaveBeenCalledTimes(3)
      expect(scroll.mock.contexts.at(-1)).toBe(hotSection)
    } finally {
      if (originalScroll)
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  it('keeps loaded search pages and retries the same cursor after a pagination error', async () => {
    const retry = Promise.withResolvers<typeof currentSearchPage>()
    services.search
      .mockResolvedValueOnce({
        items: [discussion('first-page')],
        next_cursor: 'second-cursor',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [discussion('second-page')],
        next_cursor: 'third-cursor',
        has_more: true,
      })
      .mockRejectedValueOnce(new Error('Request failed'))
      .mockReturnValueOnce(retry.promise)
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(false)
    const { wrapper } = await mountCommunity()
    await query(wrapper, 'topic')
    await wrapper.get('.load-more').trigger('click')
    await flushPromises()

    const loadedTitles = ['Discussion first-page', 'Discussion second-page']
    expect(wrapper.findAll('.discussion-title').map((item) => item.text())).toEqual(loadedTitles)
    await wrapper.get('.load-more').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.discussion-title').map((item) => item.text())).toEqual(loadedTitles)
    expect(wrapper.getComponent(LoadMoreSection).props('errorMessage')).toBe('common.error')
    await wrapper.get('.load-more').trigger('click')
    await flushPromises()

    expect(wrapper.getComponent(LoadMoreSection).props('errorMessage')).toBeFalsy()
    expect(wrapper.getComponent(LoadMoreSection).props('loading')).toBe(true)
    expect(services.search.mock.calls.map(([, params]) => params?.cursor)).toEqual([
      null,
      'second-cursor',
      'third-cursor',
      'third-cursor',
    ])
    retry.resolve({
      items: [discussion('third-page')],
      next_cursor: 'fourth-cursor',
      has_more: true,
    })
    await flushPromises()

    expect(wrapper.findAll('.discussion-title').map((item) => item.text())).toEqual([
      ...loadedTitles,
      'Discussion third-page',
    ])
    expect(wrapper.getComponent(LoadMoreSection).props('errorMessage')).toBeFalsy()
    const enabled = vi.mocked(useInfiniteScroll).mock.lastCall?.[2]?.enabled
    expect(toValue(enabled)).toBe(true)
  })

  it('pauses automatic search pagination after a page fails', async () => {
    const { wrapper } = await mountCommunity()
    await query(wrapper, 'topic')
    const enabled = vi.mocked(useInfiniteScroll).mock.lastCall?.[2]?.enabled
    expect(toValue(enabled)).toBe(true)
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(false)
    services.search.mockRejectedValueOnce(new Error('Request failed'))

    await wrapper.get('.load-more').trigger('click')
    await flushPromises()

    expect(toValue(enabled)).toBe(false)
    expect(services.search).toHaveBeenCalledTimes(2)
  })

  it.each(['initial', 'replacement'])(
    'shows a full error without stale pagination when the %s search fails',
    async (search) => {
      const { wrapper } = await mountCommunity()
      if (search === 'replacement') await query(wrapper, 'previous')
      services.search.mockRejectedValueOnce(new Error('Request failed'))
      vi.mocked(isServiceUnavailableError).mockReturnValueOnce(false)

      await query(wrapper, 'next')

      expect(wrapper.getComponent(StateIndicator).props('variant')).toBe('error')
      expect(wrapper.getComponent(StateIndicator).props('description')).toBe('common.error')
      expect(wrapper.findAll('.discussion-title')).toHaveLength(0)
      expect(wrapper.find('.load-more').exists()).toBe(false)
    }
  )

  it.each([false, true])(
    'clears a pagination error when a new search starts (clear first: %s)',
    async (clearFirst) => {
      const { wrapper } = await mountCommunity()
      await query(wrapper, 'previous')
      services.search.mockRejectedValueOnce(new Error('Request failed'))
      vi.mocked(isServiceUnavailableError).mockReturnValueOnce(false)
      await wrapper.get('.load-more').trigger('click')
      await flushPromises()
      expect(wrapper.getComponent(LoadMoreSection).props('errorMessage')).toBe('common.error')

      if (clearFirst) {
        await wrapper.get('input[type="search"]').setValue('')
        await flushPromises()
      }
      expect(wrapper.find('.load-more').exists()).toBe(!clearFirst)
      services.search.mockResolvedValueOnce({
        items: [discussion('new-search')],
        next_cursor: 'new-search-cursor',
        has_more: true,
      })
      await wrapper.get('input[type="search"]').setValue('next')
      expect(
        wrapper.findAllComponents(LoadMoreSection).some((section) => section.props('errorMessage'))
      ).toBe(false)
      await vi.advanceTimersByTimeAsync(350)
      await flushPromises()

      expect(services.search).toHaveBeenLastCalledWith(
        'next',
        { limit: 20, cursor: null },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.findAll('.discussion-title').map((item) => item.text())).toEqual([
        'Discussion new-search',
      ])
      expect(wrapper.getComponent(LoadMoreSection).props('errorMessage')).toBeFalsy()
      const enabled = vi.mocked(useInfiniteScroll).mock.lastCall?.[2]?.enabled
      expect(toValue(enabled)).toBe(true)
    }
  )

  it.each([true, false])('accepts the current hot-topic snapshot (cached: %s)', async (cached) => {
    services.trending.mockRejectedValueOnce(new Error('Unavailable'))
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce(cached ? [hotTopic('cached')] : undefined)
    const { wrapper, state } = await mountCommunity()

    expect(state.hotTopics.map((topic) => topic.id)).toEqual([cached ? 'cached' : 'hot-fallback'])
    expect(state.hotTopicsSource).toBe(cached ? 'cached' : 'fallback')
    expect(state.isLoadingHot).toBe(false)
    expect(wrapper.text()).toContain(cached ? 'Topic cached' : 'Discussion hot-fallback')
  })

  it.each([true, false])(
    'keeps newer live hot topics after an older snapshot (cached: %s)',
    async (cached) => {
      const snapshot = Promise.withResolvers<HotTopicCard[] | undefined>()
      services.trending.mockRejectedValueOnce(new Error('Unavailable'))
      vi.mocked(getPublicSnapshot).mockReturnValueOnce(snapshot.promise)
      const { wrapper, state } = await mountCommunity()
      expect(getPublicSnapshot).toHaveBeenCalledWith('community/hot-topics', { limit: 6 })
      expect(state.isLoadingHot).toBe(true)

      services.trending.mockResolvedValueOnce({
        items: [
          { post_id: 'new-live', title: 'Current topic', comment_count: 3, platform: 'live' },
        ],
        next_cursor: null,
        has_more: false,
      })
      await requestHotTopics(wrapper)
      expect(state.hotTopics[0]?.id).toBe('new-live')
      expect(services.trending.mock.calls[0]?.[2]?.signal?.aborted).toBe(true)

      snapshot.resolve(cached ? [hotTopic('old-cached')] : undefined)
      await flushPromises()

      expect(state.hotTopics.map((topic) => topic.id)).toEqual(['new-live'])
      expect(state.hotTopicsSource).toBe('live')
      expect(state.hotTopicsError).toBeNull()
      expect(state.isLoadingHot).toBe(false)
      expect(wrapper.text()).toContain('Current topic')
      expect(wrapper.text()).not.toContain('old-cached')
      expect(getFallbackHotTopics).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'does not publish hot topics after unmount (cached: %s)',
    async (cached) => {
      const snapshot = Promise.withResolvers<HotTopicCard[] | undefined>()
      services.trending.mockRejectedValueOnce(new Error('Unavailable'))
      vi.mocked(getPublicSnapshot).mockReturnValueOnce(snapshot.promise)
      const { wrapper, state } = await mountCommunity()
      expect(getPublicSnapshot).toHaveBeenCalledTimes(1)
      const topics = state.hotTopics

      wrapper.unmount()
      expect(services.trending.mock.calls[0]?.[2]?.signal?.aborted).toBe(true)
      snapshot.resolve(cached ? [hotTopic('old-cached')] : undefined)
      await flushPromises()

      expect(state.hotTopics).toBe(topics)
      expect(state.hotTopicsSource).toBe('live')
      expect(state.isLoadingHot).toBe(false)
      expect(getFallbackHotTopics).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])('accepts the current search snapshot (cached: %s)', async (cached) => {
    services.search.mockRejectedValueOnce(new Error('Unavailable'))
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce(cached ? oldSearchPage : undefined)
    const { wrapper, state } = await mountCommunity()
    await query(wrapper, 'first')

    expect(state.searchResults.map((item) => item.id)).toEqual([
      cached ? 'old-cached' : 'search-fallback',
    ])
    expect(state.searchSource).toBe(cached ? 'cached' : 'fallback')
    expect(state.searchHasMore).toBe(cached)
    expect(state.isSearching).toBe(false)
    expect(wrapper.findAll('.discussion-title').map((item) => item.text())).toEqual([
      cached ? 'Discussion old-cached' : 'Discussion search-fallback',
    ])
  })

  it.each([true, false])(
    'keeps the newer search after an older snapshot (cached: %s)',
    async (cached) => {
      const snapshot = Promise.withResolvers<typeof oldSearchPage | undefined>()
      services.search.mockRejectedValueOnce(new Error('Unavailable'))
      vi.mocked(getPublicSnapshot).mockReturnValueOnce(snapshot.promise)
      const { wrapper, state } = await mountCommunity()
      await query(wrapper, 'first')
      expect(getPublicSnapshot).toHaveBeenCalledWith('community/search', {
        q: 'first',
        cursor: null,
        limit: 20,
      })
      expect(state.isSearching).toBe(true)

      await query(wrapper, 'second')
      expect(services.search.mock.calls[0]?.[2]?.signal?.aborted).toBe(true)
      snapshot.resolve(cached ? oldSearchPage : undefined)
      await flushPromises()

      expect(state.searchResults.map((item) => item.id)).toEqual(['current-live'])
      expect(state.searchSource).toBe('live')
      expect(state.searchNextCursor).toBe('current-cursor')
      expect(state.searchHasMore).toBe(true)
      expect(state.searchError).toBeNull()
      expect(state.isSearching).toBe(false)
      expect(wrapper.findAll('.discussion-title').map((item) => item.text())).toEqual([
        'Discussion current-live',
      ])
      expect(searchFallbackDiscussionsCursor).not.toHaveBeenCalled()
    }
  )

  it('does not expose the previous search cursor while a new query is debouncing', async () => {
    const { wrapper, state } = await mountCommunity()
    await query(wrapper, 'first')
    expect(state.searchResults.map((item) => item.id)).toEqual(['current-live'])
    expect(state.searchNextCursor).toBe('current-cursor')
    expect(state.searchHasMore).toBe(true)

    await wrapper.get('input[type="search"]').setValue('second')

    expect(state.searchResults).toEqual([])
    expect(state.searchNextCursor).toBeNull()
    expect(state.searchHasMore).toBe(false)
    expect(state.isSearching).toBe(true)
    expect(wrapper.find('.load-more').exists()).toBe(false)
    expect(services.search).toHaveBeenCalledTimes(1)

    services.search.mockResolvedValueOnce({
      items: [discussion('second-live')],
      next_cursor: null,
      has_more: false,
    })
    await vi.advanceTimersByTimeAsync(350)
    await flushPromises()

    expect(services.search).toHaveBeenLastCalledWith(
      'second',
      { limit: 20, cursor: null },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(state.searchResults.map((item) => item.id)).toEqual(['second-live'])
    expect(state.isSearching).toBe(false)
  })

  it.each([true, false])(
    'ignores a pending pagination snapshot after a new query (cached: %s)',
    async (cached) => {
      const snapshot = Promise.withResolvers<typeof oldSearchPage | undefined>()
      const { wrapper, state } = await mountCommunity()
      await query(wrapper, 'first')
      services.search.mockRejectedValueOnce(new Error('Unavailable'))
      vi.mocked(getPublicSnapshot).mockReturnValueOnce(snapshot.promise)

      await wrapper.get('.load-more').trigger('click')
      await flushPromises()
      const paginationSignal = services.search.mock.calls[1]?.[2]?.signal
      expect(paginationSignal).toBeInstanceOf(AbortSignal)
      expect(paginationSignal?.aborted).toBe(false)
      expect(getPublicSnapshot).toHaveBeenCalledWith('community/search', {
        q: 'first',
        cursor: 'current-cursor',
        limit: 20,
      })
      expect(state.isSearchingMore).toBe(true)

      await query(wrapper, 'second')
      expect(paginationSignal?.aborted).toBe(true)
      snapshot.resolve(cached ? oldSearchPage : undefined)
      await flushPromises()

      expect(state.searchResults.map((item) => item.id)).toEqual(['current-live'])
      expect(state.searchSource).toBe('live')
      expect(state.searchNextCursor).toBe('current-cursor')
      expect(state.searchHasMore).toBe(true)
      expect(state.isSearchingMore).toBe(false)
      expect(searchFallbackDiscussionsCursor).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'keeps cleared search state after an older snapshot (cached: %s)',
    async (cached) => {
      const snapshot = Promise.withResolvers<typeof oldSearchPage | undefined>()
      services.search.mockRejectedValueOnce(new Error('Unavailable'))
      vi.mocked(getPublicSnapshot).mockReturnValueOnce(snapshot.promise)
      const { wrapper, state } = await mountCommunity()
      await query(wrapper, 'first')
      expect(getPublicSnapshot).toHaveBeenCalledTimes(1)

      await wrapper.get('input[type="search"]').setValue('')
      snapshot.resolve(cached ? oldSearchPage : undefined)
      await flushPromises()

      expect(state.searchResults).toEqual([])
      expect(state.searchSource).toBe('live')
      expect(state.searchNextCursor).toBeNull()
      expect(state.searchHasMore).toBe(false)
      expect(state.isSearching).toBe(false)
      expect(searchFallbackDiscussionsCursor).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'does not publish search results after unmount (cached: %s)',
    async (cached) => {
      const snapshot = Promise.withResolvers<typeof oldSearchPage | undefined>()
      services.search.mockRejectedValueOnce(new Error('Unavailable'))
      vi.mocked(getPublicSnapshot).mockReturnValueOnce(snapshot.promise)
      const { wrapper, state } = await mountCommunity()
      await query(wrapper, 'first')
      expect(getPublicSnapshot).toHaveBeenCalledTimes(1)
      const results = state.searchResults

      wrapper.unmount()
      expect(services.search.mock.calls[0]?.[2]?.signal?.aborted).toBe(true)
      snapshot.resolve(cached ? oldSearchPage : undefined)
      await flushPromises()

      expect(state.searchResults).toBe(results)
      expect(state.searchSource).toBe('live')
      expect(state.searchNextCursor).toBeNull()
      expect(state.searchHasMore).toBe(false)
      expect(state.isSearching).toBe(false)
      expect(searchFallbackDiscussionsCursor).not.toHaveBeenCalled()
    }
  )
})
