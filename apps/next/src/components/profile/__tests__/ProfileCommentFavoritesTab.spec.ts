import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { MyCommentFavoriteItem } from '@/api/historyService'
import { assertUuidV7String } from '@/types/publicId'

enableAutoUnmount(afterEach)

type FavoritesSummary = { commentFavorites?: number | null }
type FavoritesPage = CursorCollectionResponse<MyCommentFavoriteItem>

const pageSize = ref(20)
const favoriteIds = {
  initial: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001'),
  remaining: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002'),
  last: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a003'),
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  apiDelete: vi.fn(),
  getMyCommentFavorites: vi.fn(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<FavoritesSummary>>(),
  getStats: vi.fn<(config?: RequestConfig) => Promise<FavoritesSummary>>(),
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: state.routerPush,
  }),
}))

vi.mock('@/stores', () => ({
  useToastStore: () => state.toastStore,
}))

vi.mock('@/api', () => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    commentService: {
      unfavoriteComment: state.apiDelete,
    },
    historyService: {
      getMyCommentFavorites: state.getMyCommentFavorites,
      getSummary: state.getSummary,
      getStats: state.getStats,
    },
  }
})

vi.mock('@/api/summaryCounts', () => ({
  normalizeHistorySummaryCounts: vi.fn((value: { commentFavorites?: number | null }) => ({
    commentFavorites: value.commentFavorites ?? null,
  })),
}))

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    template: '<div class="profile-tab-header-stub" />',
  },
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['count', 'total', 'loading'],
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" @click="$emit(\'load-more\')" />',
  },
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['variant', 'description'],
    emits: ['action'],
    template:
      '<button type="button" class="state-indicator-stub" :data-variant="variant" :data-description="description" @click="$emit(\'action\')" />',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    template: '<div class="skeleton-stub" />',
  },
}))

import ProfileCommentFavoritesTab from '../ProfileCommentFavoritesTab.vue'

function favoritePage(
  id: keyof typeof favoriteIds = 'initial',
  cursor: string | null = 'next-page'
): FavoritesPage {
  return {
    items: [
      {
        comment_id: favoriteIds[id],
        favorited_at: '2026-04-14T05:00:00.000Z',
        comment_content: `Favorite ${id}`,
      },
    ],
    has_more: Boolean(cursor),
    next_cursor: cursor,
  }
}

function mountFavoritesTab() {
  return mount(ProfileCommentFavoritesTab, {
    props: { showHeader: false },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        Heart: true,
        Bookmark: true,
        BookmarkMinus: true,
        ConfirmDialog: {
          props: ['isOpen'],
          emits: ['update:isOpen', 'confirm'],
          template:
            '<div><button class="confirm-dialog-confirm" @click="$emit(\'confirm\')" /></div>',
        },
      },
    },
  })
}

describe('ProfileCommentFavoritesTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    state.routerPush.mockReset()
    state.apiDelete.mockReset()
    state.getMyCommentFavorites.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
  })

  it('renders favorited comments, routes back to the post, and updates local state after unfavorite', async () => {
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: 'fav-comment-1',
          created_at: '2026-04-14T05:00:00.000Z',
          content: 'Favorited reply',
          author_username: 'alice',
          post_uuid: 'post-88',
          post_title: 'Thread source',
          likes_count: 6,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 3 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mount(ProfileCommentFavoritesTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template: `
              <div class="confirm-dialog-stub" :data-open="String(isOpen)">
                <button type="button" class="confirm-dialog-confirm" @click="$emit('confirm')" />
              </div>
            `,
          },
        },
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('Favorited reply')
    expect(wrapper.text()).toContain('@alice')
    expect(wrapper.text()).toContain('Thread source')

    await wrapper.get('.post-link').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/post/post-88')

    await wrapper.get('.unfav-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledWith(
      'fav-comment-1',
      expect.objectContaining({ skipErrorToast: true })
    )
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unfavoriteSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('reports unfavorite failures through the error toast only', async () => {
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: 'fav-comment-2',
          created_at: '2026-04-14T06:00:00.000Z',
          content: 'Unfavorite failure',
          author_username: 'bob',
          post_id: 'post-99',
          post_title: 'Fallback post',
          likes_count: 0,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    state.apiDelete.mockRejectedValue(new Error('unfavorite-failed'))

    const wrapper = mount(ProfileCommentFavoritesTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template: `
              <div class="confirm-dialog-stub" :data-open="String(isOpen)">
                <button type="button" class="confirm-dialog-confirm" @click="$emit('confirm')" />
              </div>
            `,
          },
        },
      },
    })

    await flushPromises()
    await wrapper.get('.unfav-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores a pending unfavorite after unmount when it %ss',
    async (outcome) => {
      const pending = deferred<void>()
      state.getMyCommentFavorites.mockResolvedValue({
        items: [
          {
            id: 'unmount-favorite',
            created_at: '2026-04-14T06:00:00.000Z',
            content: 'Pending unfavorite',
          },
        ],
        has_more: false,
        next_cursor: null,
      })
      state.getSummary.mockResolvedValue({ commentFavorites: 1 })
      state.apiDelete.mockReturnValueOnce(pending.promise)

      const wrapper = mount(ProfileCommentFavoritesTab, {
        props: { showHeader: false },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: {
            Heart: true,
            Bookmark: true,
            BookmarkMinus: true,
            ConfirmDialog: {
              props: ['isOpen'],
              emits: ['update:isOpen', 'confirm'],
              template:
                '<div><button class="confirm-dialog-confirm" @click="$emit(\'confirm\')" /></div>',
            },
          },
        },
      })

      await flushPromises()
      await wrapper.get('.unfav-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      const config = state.apiDelete.mock.calls[0]?.[1]
      expect(config?.signal?.aborted).toBe(false)

      wrapper.unmount()
      expect(config?.signal?.aborted).toBe(true)
      if (outcome === 'resolve') pending.resolve()
      else pending.reject(new Error('late unfavorite failure'))
      await flushPromises()

      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(Reflect.get(wrapper.vm, 'items')).toHaveLength(1)
    }
  )

  it('refreshes the summary after unfavorite and ignores a superseded summary response', async () => {
    const staleSummary = deferred<FavoritesSummary>()
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: 'summary-race-favorite',
          created_at: '2026-04-14T06:00:00.000Z',
          content: 'Summary race',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary
      .mockReturnValueOnce(staleSummary.promise)
      .mockResolvedValueOnce({ commentFavorites: 0 })
    state.apiDelete.mockResolvedValueOnce(undefined)

    const wrapper = mount(ProfileCommentFavoritesTab, {
      props: { showHeader: false },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template:
              '<div><button class="confirm-dialog-confirm" @click="$emit(\'confirm\')" /></div>',
          },
        },
      },
    })

    await flushPromises()
    await wrapper.get('.unfav-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(Reflect.get(wrapper.vm, 'total')).toBe(0)
    staleSummary.resolve({ commentFavorites: 99 })
    await flushPromises()
    expect(Reflect.get(wrapper.vm, 'total')).toBe(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unfavoriteSuccess')
    wrapper.unmount()
  })

  describe('confirmed unfavorites during list requests', () => {
    beforeEach(() => {
      state.getMyCommentFavorites.mockResolvedValue(favoritePage())
      state.getSummary.mockResolvedValue({ commentFavorites: 12 })
      state.apiDelete.mockResolvedValue(undefined)
    })

    it.each(['reset', 'pagination'] as const)(
      'filters a removed favorite from an older %s response and keeps its pagination cursor',
      async (stage) => {
        const wrapper = mountFavoritesTab()
        await flushPromises()
        const pending = deferred<FavoritesPage>()
        state.getMyCommentFavorites.mockReturnValueOnce(pending.promise)
        if (stage === 'reset') {
          pageSize.value = 30
          await nextTick()
        } else {
          await wrapper.get('.load-more-section-stub').trigger('click')
        }

        state.getSummary.mockResolvedValue({ commentFavorites: 11 })
        await wrapper.get('.unfav-btn').trigger('click')
        await wrapper.get('.confirm-dialog-confirm').trigger('click')
        await flushPromises()
        expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith(favoriteIds.initial, {
          signal: expect.any(AbortSignal),
          skipErrorToast: true,
        })
        expect(wrapper.findAll('.timeline-item')).toHaveLength(0)

        pending.resolve({
          items: [...favoritePage().items, ...favoritePage('remaining').items],
          has_more: true,
          next_cursor: 'after-pending',
        })
        await flushPromises()

        expect(wrapper.findAll('.card-text').map((item) => item.text())).toEqual([
          'Favorite remaining',
        ])
        expect(Reflect.get(wrapper.vm, 'total')).toBe(11)
        state.getMyCommentFavorites.mockResolvedValueOnce(favoritePage('last', null))
        await wrapper.get('.load-more-section-stub').trigger('click')
        await flushPromises()

        expect(state.getMyCommentFavorites).toHaveBeenLastCalledWith(
          { limit: stage === 'reset' ? 30 : 20, cursor: 'after-pending' },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )
        expect(wrapper.findAll('.card-text').map((item) => item.text())).toEqual([
          'Favorite remaining',
          'Favorite last',
        ])
        expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)

        state.getMyCommentFavorites.mockResolvedValueOnce(favoritePage('initial', null))
        pageSize.value = 40
        await flushPromises()
        expect(wrapper.get('.card-text').text()).toBe('Favorite initial')
        expect(state.toastStore.success).toHaveBeenCalledTimes(1)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it('keeps a favorite in a pending reload when unfavoriting fails', async () => {
      const wrapper = mountFavoritesTab()
      await flushPromises()
      const pending = deferred<FavoritesPage>()
      state.getMyCommentFavorites.mockReturnValueOnce(pending.promise)
      pageSize.value = 30
      await nextTick()
      state.apiDelete.mockRejectedValueOnce(new Error('Unfavorite failed'))

      await wrapper.get('.unfav-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()
      pending.resolve(favoritePage())
      await flushPromises()

      expect(wrapper.get('.card-text').text()).toBe('Favorite initial')
      expect(Reflect.get(wrapper.vm, 'total')).toBe(12)
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(state.toastStore.success).not.toHaveBeenCalled()
    })

    it.each(['summary', 'stats'] as const)(
      'preserves the confirmed count when the fresh %s request fails',
      async (stage) => {
        state.getMyCommentFavorites.mockResolvedValue({
          ...favoritePage(),
          items: [...favoritePage().items, ...favoritePage('remaining').items],
        })
        const wrapper = mountFavoritesTab()
        await flushPromises()
        expect(Reflect.get(wrapper.vm, 'total')).toBe(12)
        if (stage === 'summary') state.getSummary.mockRejectedValueOnce(new Error('No summary'))
        else {
          state.getSummary.mockResolvedValueOnce({})
          state.getStats.mockRejectedValueOnce(new Error('No stats'))
        }

        await wrapper.findAll('.unfav-btn')[0]!.trigger('click')
        await wrapper.get('.confirm-dialog-confirm').trigger('click')
        await flushPromises()

        expect(wrapper.get('.card-text').text()).toBe('Favorite remaining')
        expect(Reflect.get(wrapper.vm, 'total')).toBe(11)
        expect(state.getSummary).toHaveBeenCalledTimes(2)
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'stats' ? 1 : 0)
        expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith(
          'profile.unfavoriteSuccess'
        )
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it('preserves the confirmed count while fallback stats are pending or have no count', async () => {
      const stats = deferred<FavoritesSummary>()
      const wrapper = mountFavoritesTab()
      await flushPromises()
      state.getSummary.mockResolvedValueOnce({})
      state.getStats.mockReturnValueOnce(stats.promise)

      await wrapper.get('.unfav-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()
      expect(state.getStats).toHaveBeenCalledTimes(1)
      expect(Reflect.get(wrapper.vm, 'total')).toBe(11)

      stats.resolve({})
      await flushPromises()

      expect(Reflect.get(wrapper.vm, 'total')).toBe(11)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it.each(['summary', 'stats'] as const)(
      'falls back to the loaded count when the first %s request fails',
      async (stage) => {
        if (stage === 'summary') state.getSummary.mockRejectedValueOnce(new Error('No summary'))
        else {
          state.getSummary.mockResolvedValueOnce({})
          state.getStats.mockRejectedValueOnce(new Error('No stats'))
        }
        const wrapper = mountFavoritesTab()
        await flushPromises()

        expect(Reflect.get(wrapper.vm, 'total')).toBe(1)
        expect(wrapper.get('.card-text').text()).toBe('Favorite initial')
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )
  })

  it.each(['content', 'comment_content'] as const)(
    'updates the rendered %s for the same favorited comment after a page-size reset',
    async (contentField) => {
      const comment = {
        comment_id: 'fav-comment-1',
        favorited_at: '2026-04-14T05:00:00.000Z',
        [contentField]: 'Original favorited comment',
        post_id: 'post-favorite',
      }
      const page = { items: [comment], has_more: false, next_cursor: null }
      state.getMyCommentFavorites.mockResolvedValueOnce(page).mockResolvedValueOnce({
        ...page,
        items: [{ ...comment, [contentField]: 'Updated favorited comment' }],
      })
      state.getSummary.mockResolvedValue({ commentFavorites: 1 })
      const wrapper = mount(ProfileCommentFavoritesTab, {
        props: { showHeader: false },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
      await flushPromises()
      const row = wrapper.get('.timeline-item').element
      expect(wrapper.get('.card-text').text()).toBe('Original favorited comment')

      pageSize.value = 30
      await flushPromises()

      expect(wrapper.get('.timeline-item').element).toBe(row)
      expect(wrapper.get('.card-text').text()).toBe('Updated favorited comment')
    }
  )

  describe('summary requests', () => {
    beforeEach(() => {
      state.getMyCommentFavorites.mockResolvedValue({
        items: [
          {
            id: 'summary-favorite',
            content: 'Summary favorite',
            created_at: '2026-04-14T05:00:00.000Z',
            post_uuid: 'post-summary',
          },
        ],
        has_more: true,
        next_cursor: 'summary-next',
      })
      state.getSummary.mockResolvedValue({ commentFavorites: 12 })
    })

    function mountCommentFavoritesTab() {
      return mount(ProfileCommentFavoritesTab, {
        props: { showHeader: false },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
    }

    describe.each(['page size reset', 'unmount'] as const)('after %s', (transition) => {
      it.each([
        { stage: 'summary', outcome: 'count' },
        { stage: 'summary', outcome: 'failure' },
        { stage: 'stats', outcome: 'count' },
        { stage: 'stats', outcome: 'failure' },
      ] as const)('ignores the old $stage request with $outcome', async ({ stage, outcome }) => {
        const pending = Promise.withResolvers<FavoritesSummary>()
        if (stage === 'summary') {
          state.getSummary
            .mockReturnValueOnce(pending.promise)
            .mockResolvedValueOnce({ commentFavorites: 12 })
        } else {
          state.getSummary.mockResolvedValueOnce({}).mockResolvedValueOnce({ commentFavorites: 12 })
          state.getStats.mockReturnValueOnce(pending.promise)
        }

        const wrapper = mountCommentFavoritesTab()
        await flushPromises()
        const config =
          stage === 'summary'
            ? state.getSummary.mock.calls[0]?.[0]
            : state.getStats.mock.calls[0]?.[0]
        const initialSummaryCalls = state.getSummary.mock.calls.length

        if (transition === 'page size reset') {
          pageSize.value = 30
          await nextTick()
          await flushPromises()
        } else {
          wrapper.unmount()
        }

        const publishedTotal: unknown = Reflect.get(wrapper.vm, 'total')
        expect.soft(config?.signal?.aborted).toBe(true)
        expect(publishedTotal).toBe(transition === 'page size reset' ? 12 : null)

        if (outcome === 'failure') {
          pending.reject(new Error('Old request failed'))
        } else {
          pending.resolve({ commentFavorites: 99 })
        }
        await flushPromises()

        expect(Reflect.get(wrapper.vm, 'total')).toBe(publishedTotal)
        expect(state.getSummary).toHaveBeenCalledTimes(
          transition === 'page size reset' ? initialSummaryCalls + 1 : initialSummaryCalls
        )
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'stats' ? 1 : 0)
        expect(config?.signal?.aborted).toBe(true)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      })
    })
  })
})
