import { computed, reactive, ref, toRefs } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  cachePreview: vi.fn(),
  infiniteScroll: vi.fn(),
  progressive: { hasMore: false },
  revealNextBatch: vi.fn(),
  ensureProtectedPageReady: vi.fn().mockResolvedValue(true),
  authStore: {
    isAuthenticated: true,
    user: { id: 'alice' },
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
  favoritesStore: {
    items: [] as Array<Record<string, unknown>>,
    isLoading: false,
    error: null as string | null,
    total: 0,
    hasMore: false,
    fetchFavorites: vi.fn().mockResolvedValue(true),
    loadMore: vi.fn().mockResolvedValue(false),
    removeFavorite: vi.fn().mockResolvedValue({ success: true }),
    restoreFavorite: vi.fn().mockResolvedValue({ success: true }),
    $reset: vi.fn(),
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
    currentRoute: ref({ path: '/profile/favorites' }),
  }),
}))

vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  return {
    ...actual,
    storeToRefs: <T extends object>(store: T) => toRefs(store),
  }
})

vi.mock('@/stores', () => {
  const authStore = reactive(state.authStore)
  const favoritesStore = reactive(state.favoritesStore)
  state.authStore = authStore as typeof state.authStore
  state.favoritesStore = favoritesStore as typeof state.favoritesStore
  return {
    useAuthStore: () => authStore,
    useToastStore: () => state.toastStore,
    useFavoritesStore: () => favoritesStore,
  }
})

vi.mock('@/composables/useProtectedPageBootstrap', () => ({
  ensureProtectedPageReady: state.ensureProtectedPageReady,
}))

vi.mock('@/utils/date', () => ({
  formatDate: vi.fn((value: string) => value),
}))

vi.mock('@/utils/thumbnailPresentation', () => ({
  cachePostThumbnailPreview: state.cachePreview,
}))

vi.mock('@/composables/useForwardedElementRef', () => ({
  useForwardedElementRef: () => ({
    elementRef: ref<HTMLElement | null>(null),
    setElementRef: vi.fn(),
  }),
}))

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => computed(() => 20),
}))

vi.mock('@/composables/useProgressiveRender', () => ({
  useProgressiveRender: (items: { value: unknown[] }) => {
    const progressive = reactive(state.progressive)
    state.progressive = progressive
    return {
      visibleItems: computed(() => items.value),
      hasMoreToRender: computed(() => progressive.hasMore),
      revealNextBatch: state.revealNextBatch,
    }
  },
}))

vi.mock('@/composables/useInfiniteScroll', () => ({
  useInfiniteScroll: state.infiniteScroll,
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: { template: '<div class="profile-tab-header-stub" />' },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['errorMessage'],
    emits: ['load-more'],
    template:
      '<button class="load-more-section-stub" @click="$emit(\'load-more\')">{{ errorMessage }}</button>',
  },
}))
vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: { template: '<div class="state-indicator-stub" />' },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span class="animated-icon-stub" />' },
}))
vi.mock('@/components/profile/ProfilePostPreviewCard.vue', () => ({
  default: {
    props: ['preview', 'emptyLabel', 'emptyHint'],
    emits: ['select'],
    template: `
      <article
        class="profile-post-preview-card-stub"
        @click="$emit('select', preview)"
      >
        {{ preview.title }}|{{ preview.thumbnailUrl || 'empty' }}|{{ preview.target }}|{{ emptyLabel }}|{{ emptyHint }}
        <slot name="actions" />
      </article>
    `,
  },
}))

import ProfileFavoritesTab from '../ProfileFavoritesTab.vue'

describe('ProfileFavoritesTab', () => {
  beforeEach(() => {
    transitionAuthSessionScope('alice')
    state.routerPush.mockReset()
    state.cachePreview.mockReset()
    state.infiniteScroll.mockClear()
    state.progressive.hasMore = false
    state.revealNextBatch.mockClear()
    state.ensureProtectedPageReady.mockReset()
    state.ensureProtectedPageReady.mockResolvedValue(true)
    state.favoritesStore.fetchFavorites.mockReset()
    state.favoritesStore.fetchFavorites.mockResolvedValue(true)
    state.favoritesStore.loadMore.mockReset()
    state.favoritesStore.removeFavorite.mockReset()
    state.favoritesStore.removeFavorite.mockResolvedValue({ success: true })
    state.favoritesStore.restoreFavorite.mockReset()
    state.favoritesStore.restoreFavorite.mockResolvedValue({ success: true })
    state.toastStore.success.mockReset()
    state.toastStore.info.mockReset()
    state.toastStore.error.mockReset()
    state.authStore.user.id = 'alice'
    state.favoritesStore.$reset.mockReset()
    state.favoritesStore.isLoading = false
    state.favoritesStore.error = null
    state.favoritesStore.total = 2
    state.favoritesStore.hasMore = false
    state.favoritesStore.items = [
      {
        id: 'fav-1',
        created_at: '2026-04-14T00:00:00Z',
        post_id: 'post-1',
        post: {
          id: 'post-1',
          title: 'With thumb',
          thumbnail_url:
            'https://momichan.com/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
          author_name: 'alice',
        },
      },
      {
        id: 'fav-2',
        created_at: '2026-04-14T01:00:00Z',
        post_id: 'post-2',
        post: {
          id: 'post-2',
          title: '',
          thumbnail_url: null,
          author_name: '',
        },
      },
    ]
  })

  it('renders thumbnail and placeholder preview contracts and routes using the normalized preview target', async () => {
    const wrapper = mount(ProfileFavoritesTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })

    await flushPromises()

    expect(wrapper.attributes('data-testid')).toBe('profile-favorites-tab')
    expect(state.ensureProtectedPageReady).toHaveBeenCalledWith(expect.anything(), 'authenticated')
    expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledWith(false)

    const cards = wrapper.findAll('.profile-post-preview-card-stub')
    expect(cards).toHaveLength(2)
    expect(cards[0]?.text()).toContain(
      'With thumb|https://momichan.com/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium|/post/post-1?mediaId=123e4567-e89b-12d3-a456-426614174000'
    )
    expect(cards[1]?.text()).toContain(
      'favorites.unknownPost|empty|/post/post-2|favorites.unknownPost|favorites.organizeHint'
    )

    await cards[0]!.trigger('click')

    expect(state.cachePreview).toHaveBeenCalledWith(
      'post-1',
      'https://momichan.com/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium'
    )
    expect(state.routerPush).toHaveBeenCalledWith(
      '/post/post-1?mediaId=123e4567-e89b-12d3-a456-426614174000'
    )
    wrapper.unmount()
  })

  it('reports a failed preview navigation and allows retrying the same card', async () => {
    const pending = Promise.withResolvers<void>()
    void pending.promise.catch(() => {})
    state.routerPush.mockReturnValueOnce(pending.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    const card = wrapper.findAll('.profile-post-preview-card-stub')[0]!
    await card.trigger('click')
    pending.reject(new Error('Navigation failed'))
    await flushPromises()

    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith(
      'toast.actionFailed',
      undefined,
      {
        title: 'profile.tabs.favorites',
      }
    )
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
    await card.trigger('click')
    expect(state.routerPush).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it.each(['unmount', 'account', 'session'] as const)(
    'ignores a late preview navigation failure after %s changes',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      void pending.promise.catch(() => {})
      state.routerPush.mockReturnValueOnce(pending.promise)
      const wrapper = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await wrapper.find('.profile-post-preview-card-stub').trigger('click')
      if (change === 'unmount') wrapper.unmount()
      else if (change === 'account') state.authStore.user.id = 'bob'
      else {
        state.authStore.isAuthenticated = false
        state.authStore.isAuthenticated = true
      }
      pending.reject(new Error('Late navigation failure'))
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      if (change !== 'unmount') wrapper.unmount()
    }
  )

  it('filters loaded favorites by author and switches to a list', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.collection-tools input').setValue('alice')
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(1)
    await wrapper.findAll('.collection-tools__layouts button')[1]!.trigger('click')
    expect(wrapper.find('.favorites-list').exists()).toBe(true)
    wrapper.unmount()
  })

  it('clears the search and bootstraps again for a new session of the same owner', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.get('.collection-tools input').setValue('alice')

    transitionAuthSessionScope('alice')
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('.collection-tools input').element.value).toBe('')
    expect(state.favoritesStore.$reset).toHaveBeenCalledOnce()
    expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('does not let an earlier owner readiness block or refetch the new owner', async () => {
    const previous = Promise.withResolvers<boolean>()
    state.ensureProtectedPageReady.mockReturnValueOnce(previous.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })

    state.authStore.user.id = 'bob'
    transitionAuthSessionScope('bob')
    await flushPromises()
    const currentReads = state.favoritesStore.fetchFavorites.mock.calls.length
    expect(currentReads).toBeGreaterThan(0)
    previous.resolve(true)
    await flushPromises()

    expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(currentReads)
    wrapper.unmount()
  })

  it('only reveals loaded search matches automatically without requesting remote pages', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    state.favoritesStore.hasMore = true
    state.progressive.hasMore = true
    await wrapper.get('.collection-tools input').setValue('alice')
    const [sentinel, loadMore, options] = state.infiniteScroll.mock.lastCall!
    expect(sentinel).toBeDefined()
    expect(options.enabled()).toBe(true)
    await loadMore()
    expect(state.revealNextBatch).toHaveBeenCalledOnce()
    expect(state.favoritesStore.loadMore).not.toHaveBeenCalled()

    state.progressive.hasMore = false
    expect(options.enabled()).toBe(false)
    wrapper.unmount()
  })

  it.each([false, true])(
    'ignores readiness=%s from an unmounted favorites tab after a new tab loads',
    async (ready) => {
      const previousReadiness = Promise.withResolvers<boolean>()
      state.ensureProtectedPageReady.mockReturnValueOnce(previousReadiness.promise)
      state.favoritesStore.$reset.mockImplementationOnce(() => {
        state.favoritesStore.items = []
        state.favoritesStore.total = 0
      })
      const previous = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      previous.unmount()
      const current = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })

      try {
        await flushPromises()
        expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
        expect(current.findAll('.profile-post-preview-card-stub')).toHaveLength(2)

        previousReadiness.resolve(ready)
        await flushPromises()

        expect(state.favoritesStore.$reset).not.toHaveBeenCalled()
        expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
        expect(current.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
      } finally {
        previousReadiness.resolve(ready)
        current.unmount()
      }
    }
  )

  it('keeps loaded cards visible after a pagination failure and retries the next page', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    state.favoritesStore.hasMore = true
    const autoLoadEnabled = state.infiniteScroll.mock.lastCall![2].enabled
    expect(autoLoadEnabled()).toBe(true)
    state.favoritesStore.error = 'favorite.error.fetchFailed'
    await flushPromises()

    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.find('.load-more-section-stub').text()).toBe('favorite.error.fetchFailed')
    expect(autoLoadEnabled()).toBe(false)
    await wrapper.find('.load-more-section-stub').trigger('click')
    expect(state.favoritesStore.loadMore).toHaveBeenCalledTimes(1)
    state.favoritesStore.error = null
    expect(autoLoadEnabled()).toBe(true)
    wrapper.unmount()
  })

  it('keeps loaded cards and a refresh retry when the final page fails', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    state.favoritesStore.error = 'favorite.error.fetchFailed'
    await flushPromises()

    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
    await flushPromises()
    expect(state.favoritesStore.fetchFavorites).toHaveBeenLastCalledWith(true)
    wrapper.unmount()
  })

  it.each([false, true])(
    'retries the request before revealing cached cards with remote more=%s',
    async (hasMore) => {
      const wrapper = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      state.progressive.hasMore = true
      state.favoritesStore.hasMore = hasMore
      state.favoritesStore.error = 'favorite.error.fetchFailed'
      await flushPromises()

      await wrapper.find('.load-more-section-stub').trigger('click')
      expect(state.revealNextBatch).not.toHaveBeenCalled()
      expect(state.favoritesStore.loadMore).toHaveBeenCalledTimes(hasMore ? 1 : 0)
      expect(state.favoritesStore.fetchFavorites).toHaveBeenLastCalledWith(hasMore ? false : true)
      wrapper.unmount()
    }
  )

  it('keeps the full-page error when no favorites have loaded', async () => {
    state.favoritesStore.items = []
    state.favoritesStore.error = 'favorite.error.fetchFailed'
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(true)
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    wrapper.unmount()
  })

  it('prevents duplicate removal clicks while keeping other favorites available', async () => {
    const pendingRemoval = Promise.withResolvers<{ success: boolean }>()
    state.favoritesStore.removeFavorite.mockReturnValueOnce(pendingRemoval.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })

    try {
      await flushPromises()
      const [first, second] = wrapper.findAll<HTMLButtonElement>('.remove-btn')
      first!.element.click()
      first!.element.click()
      await flushPromises()

      expect(state.favoritesStore.removeFavorite).toHaveBeenCalledExactlyOnceWith('fav-1')
      expect(first!.element.disabled).toBe(true)
      expect(first!.attributes('aria-busy')).toBe('true')
      expect(second!.element.disabled).toBe(false)
      expect(state.toastStore.info).not.toHaveBeenCalled()

      await second!.trigger('click')
      await flushPromises()
      expect(state.favoritesStore.removeFavorite).toHaveBeenNthCalledWith(2, 'fav-2')
      expect(state.toastStore.info).toHaveBeenCalledTimes(1)

      pendingRemoval.resolve({ success: true })
      await flushPromises()
      expect(state.toastStore.info).toHaveBeenCalledTimes(2)
      expect(first!.element.disabled).toBe(false)
      expect(first!.attributes('aria-busy')).toBe('false')
    } finally {
      pendingRemoval.resolve({ success: true })
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('allows retrying a removal after it fails', async () => {
    const pendingRemoval = Promise.withResolvers<{ success: boolean }>()
    state.favoritesStore.removeFavorite.mockReturnValueOnce(pendingRemoval.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })

    try {
      await flushPromises()
      const button = wrapper.find<HTMLButtonElement>('.remove-btn')
      await button.trigger('click')
      expect(button.element.disabled).toBe(true)

      pendingRemoval.resolve({ success: false })
      await flushPromises()
      expect(button.element.disabled).toBe(false)
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(state.toastStore.info).not.toHaveBeenCalled()

      await button.trigger('click')
      await flushPromises()
      expect(state.favoritesStore.removeFavorite).toHaveBeenCalledTimes(2)
      expect(state.toastStore.info).toHaveBeenCalledTimes(1)
    } finally {
      pendingRemoval.resolve({ success: false })
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('keeps a new session removal pending when the previous session request settles', async () => {
    const previousRemoval = Promise.withResolvers<{ success: boolean }>()
    const currentRemoval = Promise.withResolvers<{ success: boolean }>()
    state.favoritesStore.removeFavorite
      .mockReturnValueOnce(previousRemoval.promise)
      .mockReturnValueOnce(currentRemoval.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })

    try {
      await flushPromises()
      const button = wrapper.find<HTMLButtonElement>('.remove-btn')
      await button.trigger('click')
      state.authStore.isAuthenticated = false
      await flushPromises()
      state.authStore.isAuthenticated = true
      await flushPromises()

      expect(button.element.disabled).toBe(false)
      await button.trigger('click')
      expect(state.favoritesStore.removeFavorite).toHaveBeenCalledTimes(2)
      expect(button.element.disabled).toBe(true)

      previousRemoval.resolve({ success: false })
      await flushPromises()
      expect(button.element.disabled).toBe(true)
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.toastStore.info).not.toHaveBeenCalled()

      currentRemoval.resolve({ success: false })
      await flushPromises()
      expect(button.element.disabled).toBe(false)
      expect(state.toastStore.error).toHaveBeenCalledTimes(1)
    } finally {
      previousRemoval.resolve({ success: false })
      currentRemoval.resolve({ success: false })
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('offers undo only after deletion succeeds and restores at the original position', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    const original = state.favoritesStore.items[0]
    await wrapper.find('.remove-btn').trigger('click')
    await flushPromises()
    expect(state.routerPush).not.toHaveBeenCalled()
    expect(state.toastStore.info).toHaveBeenCalledWith(
      'favorites.removed',
      8000,
      expect.objectContaining({ action: expect.objectContaining({ sessionScoped: true }) })
    )
    const action = state.toastStore.info.mock.calls[0]![2].action
    await action.onClick()
    await action.onClick()
    expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledTimes(1)
    expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledWith(original, 0, {
      skipErrorToast: true,
    })
    wrapper.unmount()
  })

  it.each(['unsuccessful result', 'rejected request'] as const)(
    'keeps the same undo action retryable after %s',
    async (failure) => {
      const message = failure === 'unsuccessful result' ? 'common.error' : 'Restore failed'
      if (failure === 'unsuccessful result') {
        state.favoritesStore.restoreFavorite.mockResolvedValueOnce({ success: false })
      } else {
        state.favoritesStore.restoreFavorite.mockRejectedValueOnce(new Error(message))
      }
      state.favoritesStore.restoreFavorite.mockResolvedValueOnce({ success: true })
      const wrapper = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })

      try {
        await flushPromises()
        const original = state.favoritesStore.items[0]
        await wrapper.find('.remove-btn').trigger('click')
        await flushPromises()
        const action = state.toastStore.info.mock.calls[0]![2].action

        await expect(action.onClick()).rejects.toThrow(message)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()

        await expect(action.onClick()).resolves.toBeUndefined()
        expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledTimes(2)
        for (const call of [1, 2]) {
          expect(state.favoritesStore.restoreFavorite).toHaveBeenNthCalledWith(call, original, 0, {
            skipErrorToast: true,
          })
        }
        expect(state.toastStore.info).toHaveBeenCalledTimes(1)
        expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('spatial.favoriteRestored')

        await action.onClick()
        expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledTimes(2)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('does not restore a prior account favorite after switching users', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.remove-btn').trigger('click')
    await flushPromises()
    state.authStore.user.id = 'bob'
    await state.toastStore.info.mock.calls[0]![2].action.onClick()
    expect(state.favoritesStore.restoreFavorite).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('ignores a removal result from an earlier session after the same user signs in again', async () => {
    const pendingRemoval = Promise.withResolvers<{ success: boolean }>()
    state.favoritesStore.removeFavorite.mockReturnValueOnce(pendingRemoval.promise)

    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.remove-btn').trigger('click')

    state.authStore.isAuthenticated = false
    await flushPromises()
    state.authStore.isAuthenticated = true
    await flushPromises()
    pendingRemoval.resolve({ success: false })
    await flushPromises()

    expect(state.toastStore.info).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not restore a prior-session favorite through an old undo action', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.remove-btn').trigger('click')
    await flushPromises()
    const undo = state.toastStore.info.mock.calls[0]![2].action

    state.authStore.isAuthenticated = false
    await flushPromises()
    state.authStore.isAuthenticated = true
    await flushPromises()
    await undo.onClick()

    expect(state.favoritesStore.restoreFavorite).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each([false, true])(
    'keeps undo after leaving the page only in the original session (signed in again: %s)',
    async (signedInAgain) => {
      const wrapper = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await wrapper.get('.remove-btn').trigger('click')
      await flushPromises()
      const undo = state.toastStore.info.mock.calls[0]![2].action
      wrapper.unmount()

      if (signedInAgain) {
        transitionAuthSessionScope(null)
        transitionAuthSessionScope('alice')
      }
      await undo.onClick()
      await undo.onClick()
      expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledTimes(signedInAgain ? 0 : 1)
      expect(state.toastStore.success).toHaveBeenCalledTimes(signedInAgain ? 0 : 1)
    }
  )

  it('ignores late removal feedback after unmount and sign-in by the same user', async () => {
    const removal = Promise.withResolvers<{ success: boolean }>()
    state.favoritesStore.removeFavorite.mockReturnValueOnce(removal.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.get('.remove-btn').trigger('click')
    wrapper.unmount()
    transitionAuthSessionScope(null)
    transitionAuthSessionScope('alice')
    removal.resolve({ success: false })
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    expect(state.toastStore.info).not.toHaveBeenCalled()
  })

  it('ignores an undo failure after unmount when the session has changed', async () => {
    const restore = Promise.withResolvers<{ success: boolean }>()
    state.favoritesStore.restoreFavorite.mockReturnValueOnce(restore.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.get('.remove-btn').trigger('click')
    await flushPromises()
    const action = state.toastStore.info.mock.calls[0]![2].action
    wrapper.unmount()
    const undo = action.onClick()
    expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledOnce()
    transitionAuthSessionScope(null)
    transitionAuthSessionScope('alice')
    restore.resolve({ success: false })
    await expect(undo).resolves.toBeUndefined()
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })

  it('reports removal failure without showing an undo action', async () => {
    state.favoritesStore.removeFavorite.mockResolvedValue({ success: false })
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.remove-btn').trigger('click')
    await flushPromises()
    expect(state.toastStore.info).not.toHaveBeenCalled()
    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    wrapper.unmount()
  })
})
