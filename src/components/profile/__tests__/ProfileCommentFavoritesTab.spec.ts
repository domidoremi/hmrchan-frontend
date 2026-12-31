import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { MyCommentFavoriteItem } from '@/api/historyService'
import { assertUuidV7String } from '@/types/publicId'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

type FavoritesSummary = { commentFavorites?: number | null }
type FavoritesPage = CursorCollectionResponse<MyCommentFavoriteItem>

const pageSize = ref(20)
const locale = ref('en')
const translate = (key: string) => (locale.value === 'en' ? key : `${locale.value}:${key}`)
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
  authStore: { user: null as null | { id: string } },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale,
    t: translate,
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: state.routerPush,
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => state.authStore,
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

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    template: '<div class="profile-tab-header-stub" />',
  },
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['count', 'total', 'loading', 'errorMessage'],
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" :disabled="loading" :data-total="total" :data-error="errorMessage" @click="$emit(\'load-more\')" />',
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
      mocks: { $t: translate },
      stubs: {
        Heart: true,
        Bookmark: true,
        BookmarkMinus: true,
        ConfirmDialog: {
          name: 'ConfirmDialog',
          props: ['isOpen', 'confirmDisabled'],
          emits: ['update:isOpen', 'confirm'],
          template: `
            <div class="confirm-dialog-stub" :data-open="String(isOpen)">
              <button v-if="isOpen" class="confirm-dialog-confirm" :disabled="confirmDisabled"
                @click="$emit('confirm'); $emit('update:isOpen', false)" />
            </div>
          `,
        },
      },
    },
  })
}

function publishedState(wrapper: ReturnType<typeof mountFavoritesTab>) {
  const items: MyCommentFavoriteItem[] = Reflect.get(wrapper.vm, 'items')
  const pending: MyCommentFavoriteItem | null = Reflect.get(wrapper.vm, 'pendingUnfavoriteItem')
  return {
    items: items.map((item) => item.id ?? item.comment_id),
    total: Reflect.get(wrapper.vm, 'total') as unknown,
    error: Reflect.get(wrapper.vm, 'error') as unknown,
    cursor: Reflect.get(wrapper.vm, 'nextCursor') as unknown,
    loading: Reflect.get(wrapper.vm, 'isLoading') as unknown,
    loadingMore: Reflect.get(wrapper.vm, 'isLoadingMore') as unknown,
    action: Reflect.get(wrapper.vm, 'unfavoritingId') as unknown,
    confirm: Reflect.get(wrapper.vm, 'showConfirmDialog') as unknown,
    pending: pending?.id ?? null,
  }
}

describe('ProfileCommentFavoritesTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    locale.value = 'en'
    state.routerPush.mockReset()
    state.apiDelete.mockReset()
    state.getMyCommentFavorites.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore = reactive({ user: { id: 'self-user' } })
    transitionAuthSessionScope('self-user')
  })

  it('renders favorited comments, routes back to the post, and updates local state after unfavorite', async () => {
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: 'fav-comment-1',
          created_at: '2026-04-14T05:00:00.000Z',
          content: 'Favorited reply',
          author_username: 'alice',
          post_uuid: '0195fe30-6f9d-7f31-9e6f-c9a5c478b088',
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
    expect(state.routerPush).toHaveBeenCalledWith('/post/0195fe30-6f9d-7f31-9e6f-c9a5c478b088')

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

  it('updates existing favorite actions and relative dates when the locale changes', async () => {
    const page = favoritePage('initial', null)
    state.getMyCommentFavorites.mockResolvedValue({
      ...page,
      items: page.items.map((item) => ({ ...item, favorited_at: new Date().toISOString() })),
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    const wrapper = mountFavoritesTab()
    await flushPromises()
    expect(wrapper.get('.unfav-btn').text()).toBe('profile.unfavorite')
    expect(wrapper.get('.card-date').text()).toBe('common.justNow')

    locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.get('.unfav-btn').text()).toBe('zh-CN:profile.unfavorite')
    expect(wrapper.get('.card-date').text()).toBe('zh-CN:common.justNow')
    expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(1)
    expect(state.getSummary).toHaveBeenCalledTimes(1)
  })

  it('uses the updated source post UUID after refreshing the same favorite', async () => {
    const page = favoritePage('initial', null)
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478b001'
    const postUuid = '0195fe30-6f9d-7f31-9e6f-c9a5c478b002'
    const sourcePage = (uuid: string) => ({
      ...page,
      items: page.items.map((item) => ({
        ...item,
        post_title: 'Source post',
        post_id: postId,
        post_uuid: uuid,
      })),
    })
    state.getMyCommentFavorites
      .mockResolvedValueOnce(sourcePage(''))
      .mockResolvedValueOnce(sourcePage(postUuid))
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    const wrapper = mountFavoritesTab()
    await flushPromises()

    await wrapper.get('.post-link').trigger('click')
    pageSize.value = 30
    await flushPromises()
    await wrapper.get('.post-link').trigger('click')
    expect(state.routerPush.mock.calls).toEqual([
      [`/post/${postId}#comment-${favoriteIds.initial}`],
      [`/post/${postUuid}#comment-${favoriteIds.initial}`],
    ])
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
      expect(config?.signal?.aborted).toBe(false)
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

  it.each([false, true])(
    'retries a failed page from the same cursor after removing the last visible favorite: %s',
    async (removeLast) => {
      const retry = deferred<FavoritesPage>()
      state.getMyCommentFavorites
        .mockResolvedValueOnce(favoritePage())
        .mockRejectedValueOnce(new Error('Page failed'))
        .mockReturnValueOnce(retry.promise)
      state.getSummary
        .mockResolvedValueOnce({ commentFavorites: 2 })
        .mockResolvedValue({ commentFavorites: 1 })
      const wrapper = mountFavoritesTab()
      await flushPromises()
      if (removeLast) {
        state.apiDelete.mockResolvedValueOnce(undefined)
        await wrapper.get('.unfav-btn').trigger('click')
        await wrapper.get('.confirm-dialog-confirm').trigger('click')
        await flushPromises()
      }

      expect(wrapper.find('.timeline-item').exists()).toBe(!removeLast)
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      const button = wrapper.get('.load-more-section-stub')
      await button.trigger('click')
      await flushPromises()

      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      expect(publishedState(wrapper).items).toEqual(removeLast ? [] : [favoriteIds.initial])
      expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
      expect(button.attributes('disabled')).toBeUndefined()
      await button.trigger('click')
      expect(button.attributes('data-error')).toBeUndefined()
      expect(button.attributes('disabled')).toBe('')
      expect(state.getMyCommentFavorites.mock.calls.slice(1).map(([options]) => options)).toEqual([
        { limit: 20, cursor: 'next-page' },
        { limit: 20, cursor: 'next-page' },
      ])

      retry.resolve(favoritePage('last', null))
      await flushPromises()
      expect(wrapper.findAll('.card-text').map((item) => item.text())).toEqual(
        removeLast ? ['Favorite last'] : ['Favorite initial', 'Favorite last']
      )
      expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    }
  )

  it('hides pagination during refresh and ignores a late failure from the old page', async () => {
    const older = deferred<FavoritesPage>()
    const refresh = deferred<FavoritesPage>()
    state.getMyCommentFavorites
      .mockResolvedValueOnce(favoritePage())
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(refresh.promise)
    state.getSummary.mockResolvedValue({ commentFavorites: 2 })
    const wrapper = mountFavoritesTab()
    await flushPromises()
    await wrapper.get('.load-more-section-stub').trigger('click')
    const config: RequestConfig | undefined = state.getMyCommentFavorites.mock.lastCall?.[1]

    pageSize.value = 30
    await nextTick()
    expect(config?.signal?.aborted).toBe(true)
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    refresh.resolve(favoritePage('remaining', 'current-next'))
    await flushPromises()
    older.reject(new Error('Old page failed'))
    await flushPromises()

    expect(wrapper.get('.card-text').text()).toBe('Favorite remaining')
    expect(publishedState(wrapper).cursor).toBe('current-next')
    expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()
  })

  it('continues from the loaded cursor with the new page size after a failed refresh', async () => {
    state.getMyCommentFavorites
      .mockResolvedValueOnce(favoritePage())
      .mockRejectedValueOnce(new Error('Refresh failed'))
      .mockResolvedValueOnce(favoritePage('last', null))
    state.getSummary.mockResolvedValue({ commentFavorites: 2 })
    const wrapper = mountFavoritesTab()
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-text').text()).toBe('Favorite initial')
    expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()

    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls.map(([options]) => options)).toEqual([
      { limit: 20, cursor: null },
      { limit: 30, cursor: null },
      { limit: 30, cursor: 'next-page' },
    ])
    expect(wrapper.findAll('.card-text').map((item) => item.text())).toEqual([
      'Favorite initial',
      'Favorite last',
    ])
  })

  it('keeps the next page accessible after refreshing an empty visible list fails', async () => {
    state.getMyCommentFavorites
      .mockResolvedValueOnce(favoritePage())
      .mockRejectedValueOnce(new Error('Page failed'))
      .mockRejectedValueOnce(new Error('Refresh failed'))
      .mockResolvedValueOnce(favoritePage('last', null))
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    state.apiDelete.mockResolvedValueOnce(undefined)
    const wrapper = mountFavoritesTab()
    await flushPromises()
    await wrapper.get('.unfav-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.lastCall?.[0]).toEqual({ limit: 30, cursor: null })
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    const button = wrapper.get('.load-more-section-stub')
    expect(button.attributes('data-error')).toBeUndefined()

    await button.trigger('click')
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.lastCall?.[0]).toEqual({
      limit: 30,
      cursor: 'next-page',
    })
    expect(wrapper.get('.card-text').text()).toBe('Favorite last')
  })

  it.each(['success', 'failure'] as const)(
    'keeps the next confirmation usable after the previous unfavorite ends in %s',
    async (outcome) => {
      const previous = deferred<void>()
      state.apiDelete.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(undefined)
      state.getMyCommentFavorites.mockResolvedValue({
        ...favoritePage('initial', null),
        items: [...favoritePage().items, ...favoritePage('remaining').items],
      })
      state.getSummary
        .mockResolvedValueOnce({ commentFavorites: 2 })
        .mockResolvedValueOnce({ commentFavorites: 1 })
        .mockResolvedValueOnce({ commentFavorites: 0 })
      const wrapper = mountFavoritesTab()
      await flushPromises()

      const first = wrapper.get<HTMLButtonElement>('.unfav-btn')
      const second = wrapper.get<HTMLButtonElement>('.timeline-item:nth-child(2) .unfav-btn')
      await first.trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      expect.soft(first.attributes('aria-disabled')).toBe('true')
      expect(first.element.disabled).toBe(false)
      expect(second.attributes('aria-disabled')).toBeUndefined()
      expect(wrapper.find('.confirm-dialog-confirm').exists()).toBe(false)

      await second.trigger('click')
      const confirm = wrapper.get<HTMLButtonElement>('.confirm-dialog-confirm')
      expect.soft(confirm.element.disabled).toBe(true)
      await confirm.trigger('click')
      wrapper.getComponent({ name: 'ConfirmDialog' }).vm.$emit('confirm')
      await nextTick()
      expect.soft(state.apiDelete).toHaveBeenCalledTimes(1)
      expect.soft(state.apiDelete.mock.calls[0]?.[1].signal.aborted).toBe(false)
      if (outcome === 'success') previous.resolve()
      else previous.reject(new Error('Unfavorite failed'))
      await flushPromises()
      expect(wrapper.find('.unfav-btn[aria-disabled="true"]').exists()).toBe(false)
      expect(state.apiDelete).toHaveBeenCalledTimes(1)

      expect(wrapper.get<HTMLButtonElement>('.confirm-dialog-confirm').element.disabled).toBe(false)
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()
      expect(state.apiDelete.mock.calls.map(([id]) => id)).toEqual([
        favoriteIds.initial,
        favoriteIds.remaining,
      ])
      const remaining = outcome === 'success' ? [] : ['Favorite initial']
      expect(wrapper.findAll('.card-text').map((item) => item.text())).toEqual(remaining)
      expect(publishedState(wrapper).total).toBe(remaining.length)
      expect(state.toastStore.success).toHaveBeenCalledTimes(outcome === 'success' ? 2 : 1)
      expect(state.toastStore.error).toHaveBeenCalledTimes(outcome === 'success' ? 0 : 1)
    }
  )

  describe('summary counts while an unfavorite is pending', () => {
    beforeEach(() => {
      state.getMyCommentFavorites.mockResolvedValue({
        ...favoritePage(),
        items: [...favoritePage().items, ...favoritePage('remaining').items],
      })
      state.getSummary.mockResolvedValue({ commentFavorites: 40 })
    })

    it('keeps the confirmed total when a reset finishes before the unfavorite response', async () => {
      const pendingUnfavorite = deferred<void>()
      let writeStarted = false
      let writeSettled = false
      state.apiDelete.mockImplementationOnce(async () => {
        writeStarted = true
        await pendingUnfavorite.promise
        writeSettled = true
      })
      state.getSummary.mockImplementation(async () => {
        if (writeSettled) throw new Error('Final summary unavailable')
        return { commentFavorites: writeStarted ? 39 : 40 }
      })
      const wrapper = mountFavoritesTab()
      await flushPromises()
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

      await wrapper.get('.unfav-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      state.getMyCommentFavorites.mockResolvedValueOnce(favoritePage('remaining'))
      pageSize.value = 30
      await flushPromises()

      expect(wrapper.findAll('.card-text').map((item) => item.text())).toEqual([
        'Favorite remaining',
      ])
      expect(state.getMyCommentFavorites).toHaveBeenLastCalledWith(
        { limit: 30, cursor: null },
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect.soft(state.getSummary).toHaveBeenCalledTimes(1)
      expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
      expect(state.getStats).not.toHaveBeenCalled()
      expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith(favoriteIds.initial, {
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(state.apiDelete.mock.calls[0]?.[1].signal.aborted).toBe(false)

      pendingUnfavorite.resolve()
      await flushPromises()

      expect.soft(state.getSummary).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('39')
      expect(wrapper.get('.card-text').text()).toBe('Favorite remaining')
      expect(state.apiDelete).toHaveBeenCalledTimes(1)
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.unfavoriteSuccess')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it.each(['summary', 'stats'] as const)(
      'resumes a cancelled %s read after unfavoriting fails',
      async (stage) => {
        const pendingCount = deferred<FavoritesSummary>()
        const pendingUnfavorite = deferred<void>()
        let refreshing = false
        let writeSettled = false
        state.getSummary.mockImplementation(async () => {
          if (!refreshing || writeSettled) return { commentFavorites: 40 }
          return stage === 'summary' ? pendingCount.promise : {}
        })
        state.getStats.mockImplementation(() => pendingCount.promise)
        state.apiDelete.mockImplementationOnce(async () => {
          try {
            await pendingUnfavorite.promise
          } finally {
            writeSettled = true
          }
        })
        const wrapper = mountFavoritesTab()
        await flushPromises()
        refreshing = true
        pageSize.value = 30
        await flushPromises()
        const previousConfig =
          stage === 'summary'
            ? state.getSummary.mock.lastCall?.[0]
            : state.getStats.mock.lastCall?.[0]
        expect(previousConfig).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
        expect(previousConfig?.signal?.aborted).toBe(false)

        await wrapper.get('.unfav-btn').trigger('click')
        await wrapper.get('.confirm-dialog-confirm').trigger('click')
        expect.soft(previousConfig?.signal?.aborted).toBe(true)
        pendingCount.resolve({ commentFavorites: 999 })
        await flushPromises()
        expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

        pendingUnfavorite.reject(new Error('Unfavorite failed'))
        await flushPromises()

        expect.soft(state.getSummary).toHaveBeenCalledTimes(3)
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'stats' ? 1 : 0)
        expect(state.getSummary.mock.lastCall?.[0]?.signal).not.toBe(previousConfig?.signal)
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
        expect(wrapper.findAll('.card-text').map((item) => item.text())).toEqual([
          'Favorite initial',
          'Favorite remaining',
        ])
        expect(state.apiDelete).toHaveBeenCalledTimes(1)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).toHaveBeenCalledTimes(1)
      }
    )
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

        expect(Reflect.get(wrapper.vm, 'total')).toBeNull()
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('1')
        expect(wrapper.get('.card-text').text()).toBe('Favorite initial')
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )
  })

  it('renders and refreshes the comment author from the history response field', async () => {
    const comment: MyCommentFavoriteItem = {
      comment_id: favoriteIds.initial,
      favorited_at: '2026-04-14T05:00:00.000Z',
      comment_content: 'A saved reply',
      comment_author: 'original-author',
    }
    const page: FavoritesPage = { items: [comment], has_more: false, next_cursor: null }
    state.getMyCommentFavorites.mockResolvedValueOnce(page).mockResolvedValueOnce({
      ...page,
      items: [{ ...comment, comment_author: 'updated-author' }],
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    const wrapper = mountFavoritesTab()
    await flushPromises()
    const row = wrapper.get('.timeline-item').element

    expect(wrapper.get('.card-author').text()).toBe('@original-author')

    pageSize.value = 30
    await flushPromises()

    expect(wrapper.get('.timeline-item').element).toBe(row)
    expect(wrapper.get('.card-author').text()).toBe('@updated-author')
  })

  it.each(['explicit-author', ''])(
    'preserves an explicit author_username value of %j',
    async (author) => {
      const comment: MyCommentFavoriteItem = {
        comment_id: favoriteIds.initial,
        favorited_at: '2026-04-14T05:00:00.000Z',
        comment_author: 'fallback-author',
        author_username: author,
      }
      state.getMyCommentFavorites.mockResolvedValue({
        items: [comment],
        has_more: false,
        next_cursor: null,
      })
      state.getSummary.mockResolvedValue({ commentFavorites: 1 })
      const wrapper = mountFavoritesTab()
      await flushPromises()

      expect(wrapper.findAll('.card-author').map((node) => node.text())).toEqual(
        author ? [`@${author}`] : []
      )
    }
  )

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

  describe('session changes', () => {
    beforeEach(() => {
      state.getMyCommentFavorites.mockResolvedValue(favoritePage())
      state.getSummary.mockResolvedValue({ commentFavorites: 12 })
      state.apiDelete.mockResolvedValue(undefined)
    })

    function changeSession(transition: 'another account' | 'same account session') {
      const owner = transition === 'another account' ? 'another-user' : 'self-user'
      transitionAuthSessionScope(owner)
      state.authStore.user = { id: owner }
    }

    it('clears the pagination retry hint on a new session', async () => {
      const wrapper = mountFavoritesTab()
      await flushPromises()
      state.getMyCommentFavorites.mockRejectedValueOnce(new Error('Page failed'))
      await wrapper.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeTruthy()

      changeSession('same account session')
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()
    })

    describe.each(['another account', 'same account session'] as const)(
      'after %s',
      (transition) => {
        it('clears old favorites, pagination, count and confirmation before loading again', async () => {
          const wrapper = mountFavoritesTab()
          await flushPromises()
          await wrapper.get('.unfav-btn').trigger('click')
          const current = deferred<FavoritesPage>()
          state.getMyCommentFavorites.mockReturnValueOnce(current.promise)

          changeSession(transition)
          await nextTick()

          expect(publishedState(wrapper)).toEqual({
            items: [],
            total: null,
            error: null,
            cursor: null,
            loading: true,
            loadingMore: false,
            action: null,
            confirm: false,
            pending: null,
          })
          expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('false')
          expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
          expect(state.getMyCommentFavorites).toHaveBeenLastCalledWith(
            { limit: 20, cursor: null },
            { signal: expect.any(AbortSignal), skipErrorToast: true }
          )

          current.resolve(favoritePage('remaining'))
          await flushPromises()
          expect(wrapper.get('.card-text').text()).toBe('Favorite remaining')
          expect(publishedState(wrapper).total).toBe(12)
          expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2)
        })

        describe.each(['initial list', 'pagination', 'summary', 'stats'] as const)(
          'with a pending %s',
          (stage) => {
            it.each(['success', 'failure'] as const)('ignores its old %s', async (outcome) => {
              const oldList = deferred<FavoritesPage>()
              const oldCount = deferred<FavoritesSummary>()
              if (stage === 'initial list')
                state.getMyCommentFavorites.mockReturnValueOnce(oldList.promise)
              if (stage === 'summary') state.getSummary.mockReturnValueOnce(oldCount.promise)
              if (stage === 'stats') {
                state.getSummary.mockResolvedValueOnce({})
                state.getStats.mockReturnValueOnce(oldCount.promise)
              }
              const wrapper = mountFavoritesTab()
              await flushPromises()
              if (stage === 'pagination') {
                state.getMyCommentFavorites.mockReturnValueOnce(oldList.promise)
                await wrapper.get('.load-more-section-stub').trigger('click')
              }
              const oldSignal =
                stage === 'summary'
                  ? state.getSummary.mock.lastCall?.[0]?.signal
                  : stage === 'stats'
                    ? state.getStats.mock.lastCall?.[0]?.signal
                    : state.getMyCommentFavorites.mock.lastCall?.[1]?.signal
              const current = deferred<FavoritesPage>()
              state.getMyCommentFavorites.mockReturnValueOnce(current.promise)
              changeSession(transition)
              await nextTick()
              const previous = publishedState(wrapper)

              const old = stage === 'summary' || stage === 'stats' ? oldCount : oldList
              if (outcome === 'failure') old.reject(new Error('Old request failed'))
              else if (stage === 'summary' || stage === 'stats')
                oldCount.resolve({ commentFavorites: 99 })
              else oldList.resolve(favoritePage('last'))
              await flushPromises()

              expect(publishedState(wrapper)).toEqual(previous)
              expect(previous.items).toEqual([])
              expect(previous.loading).toBe(true)
              expect(oldSignal?.aborted).toBe(true)
              expect(state.getSummary).toHaveBeenCalledTimes(stage === 'initial list' ? 0 : 1)
              expect(state.toastStore.error).not.toHaveBeenCalled()
              current.resolve(favoritePage('remaining'))
              await flushPromises()
              expect(wrapper.get('.card-text').text()).toBe('Favorite remaining')
              expect(publishedState(wrapper).total).toBe(12)
            })
          }
        )

        it.each(['success', 'failure'] as const)(
          'ignores an old unfavorite %s while a current unfavorite is pending',
          async (outcome) => {
            const wrapper = mountFavoritesTab()
            await flushPromises()
            const pending = deferred<void>()
            state.apiDelete.mockReturnValueOnce(pending.promise)
            await wrapper.get('.unfav-btn').trigger('click')
            await wrapper.get('.confirm-dialog-confirm').trigger('click')
            const oldSignal = state.apiDelete.mock.lastCall?.[1]?.signal

            changeSession(transition)
            await flushPromises()
            const current = deferred<void>()
            state.apiDelete.mockReturnValueOnce(current.promise)
            await wrapper.get('.unfav-btn').trigger('click')
            await wrapper.get('.confirm-dialog-confirm').trigger('click')
            const previous = publishedState(wrapper)
            if (outcome === 'success') pending.resolve()
            else pending.reject(new Error('Old unfavorite failed'))
            await flushPromises()

            expect(publishedState(wrapper)).toEqual(previous)
            expect(previous.action).toBe(favoriteIds.initial)
            expect(oldSignal?.aborted).toBe(true)
            expect(state.apiDelete).toHaveBeenCalledTimes(2)
            expect(state.getSummary).toHaveBeenCalledTimes(2)
            expect(state.toastStore.success).not.toHaveBeenCalled()
            expect(state.toastStore.error).not.toHaveBeenCalled()

            state.getSummary.mockResolvedValue({ commentFavorites: 11 })
            current.resolve()
            await flushPromises()
            expect(publishedState(wrapper).items).toEqual([])
            expect(publishedState(wrapper).action).toBeNull()
            expect(publishedState(wrapper).total).toBe(11)
            expect(state.toastStore.success).toHaveBeenCalledTimes(1)
          }
        )

        it('does not submit a confirmation captured before the session changes in the same tick', async () => {
          const wrapper = mountFavoritesTab()
          await flushPromises()
          await wrapper.get('.unfav-btn').trigger('click')

          changeSession(transition)
          Reflect.get(wrapper.vm, 'confirmUnfavorite')()
          await flushPromises()

          expect(state.apiDelete).not.toHaveBeenCalled()
          expect(state.toastStore.success).not.toHaveBeenCalled()
        })
      }
    )

    it('clears private state on logout and cancels a pending unfavorite', async () => {
      const wrapper = mountFavoritesTab()
      await flushPromises()
      const pending = deferred<void>()
      state.apiDelete.mockReturnValueOnce(pending.promise)
      await wrapper.get('.unfav-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      const signal = state.apiDelete.mock.lastCall?.[1]?.signal

      transitionAuthSessionScope(null)
      state.authStore.user = null
      await nextTick()
      pending.resolve()
      await flushPromises()
      pageSize.value = 30
      await flushPromises()

      expect(publishedState(wrapper)).toEqual({
        items: [],
        total: null,
        error: null,
        cursor: null,
        loading: false,
        loadingMore: false,
        action: null,
        confirm: false,
        pending: null,
      })
      expect(signal?.aborted).toBe(true)
      expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(1)
      expect(state.getSummary).toHaveBeenCalledTimes(1)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it.each(['another account', 'same account session', 'account only'] as const)(
      'rejects old rows and pagination before the %s watcher runs',
      async (transition) => {
        const wrapper = mountFavoritesTab()
        await flushPromises()
        const oldItem: MyCommentFavoriteItem = Reflect.get(wrapper.vm, 'items')[0]
        const current = deferred<FavoritesPage>()
        state.getMyCommentFavorites.mockReturnValueOnce(current.promise)

        if (transition === 'account only') state.authStore.user = { id: 'another-user' }
        else changeSession(transition)
        Reflect.get(wrapper.vm, 'handleUnfavorite')(oldItem)
        void Reflect.get(wrapper.vm, 'confirmUnfavorite')()
        const pagination: Promise<boolean> = Reflect.get(wrapper.vm, 'fetchFavorites')(false)

        expect(state.apiDelete).not.toHaveBeenCalled()
        expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(1)
        expect(await pagination).toBe(false)
        await flushPromises()
        expect(publishedState(wrapper).pending).toBeNull()
        current.resolve(favoritePage('remaining'))
        await flushPromises()
        expect(wrapper.get('.card-text').text()).toBe('Favorite remaining')
      }
    )

    it('does not read private favorites without an account', async () => {
      state.authStore.user = null
      transitionAuthSessionScope(null)
      const wrapper = mountFavoritesTab()
      await flushPromises()

      expect(publishedState(wrapper).items).toEqual([])
      expect(publishedState(wrapper).loading).toBe(false)
      expect(state.getMyCommentFavorites).not.toHaveBeenCalled()
      expect(state.getSummary).not.toHaveBeenCalled()
    })

    it.each(['success', 'failure'] as const)(
      'ignores an initial list %s queued before an account-only change is observed',
      async (outcome) => {
        const pending = deferred<FavoritesPage>()
        state.getMyCommentFavorites.mockReturnValueOnce(pending.promise)
        const wrapper = mountFavoritesTab()
        const current = deferred<FavoritesPage>()
        state.getMyCommentFavorites.mockReturnValueOnce(current.promise)

        if (outcome === 'success') pending.resolve(favoritePage('last'))
        else pending.reject(new Error('Old list failed'))
        state.authStore.user = { id: 'another-user' }
        await flushPromises()

        expect(publishedState(wrapper).items).toEqual([])
        expect(publishedState(wrapper).loading).toBe(true)
        expect(publishedState(wrapper).error).toBeNull()
        expect(state.getSummary).not.toHaveBeenCalled()
        current.resolve(favoritePage('remaining'))
        await flushPromises()
        expect(wrapper.get('.card-text').text()).toBe('Favorite remaining')
      }
    )
  })

  describe('loaded row estimates after count failures', () => {
    const loadedRows: MyCommentFavoriteItem[] = Array.from({ length: 4 }, (_, index) => ({
      comment_id: assertUuidV7String(
        `019cdb39-1000-7000-8000-${String(index + 1).padStart(12, '0')}`
      ),
      favorited_at: '2026-04-14T05:00:00.000Z',
      comment_content: `Loaded favorite ${index + 1}`,
    }))

    beforeEach(() => {
      state.getMyCommentFavorites
        .mockResolvedValueOnce({
          items: loadedRows.slice(0, 2),
          has_more: true,
          next_cursor: 'before-count-reset',
        })
        .mockResolvedValue({
          items: loadedRows,
          has_more: true,
          next_cursor: 'after-count-reset',
        })
    })

    describe.each(['summary', 'stats'] as const)('after the first %s fails', (initialStage) => {
      it.each(['summary failure', 'stats failure', 'missing count'] as const)(
        'uses all refreshed rows while the next count is pending and after %s',
        async (outcome) => {
          const pendingCount = Promise.withResolvers<FavoritesSummary>()
          if (initialStage === 'summary') {
            state.getSummary.mockRejectedValueOnce(new Error('Initial summary unavailable'))
          } else {
            state.getSummary.mockResolvedValueOnce({})
            state.getStats.mockRejectedValueOnce(new Error('Initial stats unavailable'))
          }
          if (outcome === 'summary failure') {
            state.getSummary.mockReturnValueOnce(pendingCount.promise)
          } else {
            state.getSummary.mockResolvedValueOnce({})
            state.getStats.mockReturnValueOnce(pendingCount.promise)
          }
          const wrapper = mountFavoritesTab()
          await flushPromises()

          expect(wrapper.findAll('.card-text')).toHaveLength(2)
          expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')
          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect(state.getSummary).toHaveBeenCalledTimes(1)
          expect(state.getStats).toHaveBeenCalledTimes(initialStage === 'stats' ? 1 : 0)
          const initialStatsConfig = state.getStats.mock.lastCall?.[0]

          pageSize.value = 30
          await flushPromises()

          expect(wrapper.findAll('.card-text').map((row) => row.text())).toEqual([
            'Loaded favorite 1',
            'Loaded favorite 2',
            'Loaded favorite 3',
            'Loaded favorite 4',
          ])
          expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2)
          expect(state.getMyCommentFavorites).toHaveBeenLastCalledWith(
            { limit: 30, cursor: null },
            { signal: expect.any(AbortSignal), skipErrorToast: true }
          )
          expect(state.getSummary).toHaveBeenCalledTimes(2)
          expect(state.getStats).toHaveBeenCalledTimes(
            (initialStage === 'stats' ? 1 : 0) + (outcome === 'summary failure' ? 0 : 1)
          )
          expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect(state.getStats.mock.lastCall?.[0]).toBe(
            outcome === 'summary failure' ? initialStatsConfig : state.getSummary.mock.lastCall?.[0]
          )

          if (outcome === 'missing count') pendingCount.resolve({})
          else pendingCount.reject(new Error('Refreshed count unavailable'))
          await flushPromises()

          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
          expect(wrapper.findAll('.card-text')).toHaveLength(4)
          expect(state.apiDelete).not.toHaveBeenCalled()
          expect(state.toastStore.error).not.toHaveBeenCalled()
          expect(state.toastStore.success).not.toHaveBeenCalled()
        }
      )
    })
  })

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
