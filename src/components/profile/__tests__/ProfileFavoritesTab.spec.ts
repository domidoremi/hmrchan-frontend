import { computed, nextTick, reactive, ref, toRefs, toValue } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { useRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  cachePreview: vi.fn(),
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

vi.mock('vue-router', () => {
  const router = {
    push: state.routerPush,
    currentRoute: ref({ fullPath: '/profile' }),
  }
  return { useRouter: () => router }
})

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

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => computed(() => 20),
}))

vi.mock('@/composables/useInfiniteScroll', () => ({
  useInfiniteScroll: vi.fn(),
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: { template: '<div class="profile-tab-header-stub" />' },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['count', 'errorMessage', 'sentinelRef'],
    emits: ['load-more'],
    template:
      '<button data-testid="load-more" :data-count="count" :data-error="errorMessage" :ref="el => sentinelRef?.(el)" @click="$emit(\'load-more\')">More</button>',
  },
}))
vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['variant'],
    emits: ['action'],
    template: `
      <div class="state-indicator-stub" :data-variant="variant">
        <button
          v-if="variant === 'error'"
          data-testid="retry-favorites"
          @click="$emit('action')"
        >Retry</button>
      </div>
    `,
  },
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

function createFavorites(count: number, start = 1) {
  return Array.from({ length: count }, (_, index) => ({
    id: `favorite-${start + index}`,
    post_id: `post-${start + index}`,
    created_at: '2026-12-01T00:00:00Z',
    post: { id: `post-${start + index}`, title: `Post ${start + index}` },
  }))
}

describe('ProfileFavoritesTab', () => {
  beforeEach(() => {
    transitionAuthSessionScope('alice')
    const router = useRouter()
    router.currentRoute.value = { ...router.currentRoute.value, fullPath: '/profile' }
    state.routerPush.mockReset()
    state.cachePreview.mockReset()
    state.ensureProtectedPageReady.mockReset()
    state.ensureProtectedPageReady.mockResolvedValue(true)
    state.favoritesStore.fetchFavorites.mockReset()
    state.favoritesStore.fetchFavorites.mockResolvedValue(true)
    state.favoritesStore.loadMore.mockReset()
    state.favoritesStore.loadMore.mockResolvedValue(false)
    state.favoritesStore.removeFavorite.mockReset()
    state.favoritesStore.removeFavorite.mockResolvedValue({ success: true })
    state.favoritesStore.restoreFavorite.mockReset()
    state.favoritesStore.restoreFavorite.mockResolvedValue({ success: true })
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
  })

  it('filters loaded favorites by author and switches to a list', async () => {
    state.favoritesStore.hasMore = true
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.collection-tools input').setValue('alice')
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(1)
    await wrapper.findAll('.collection-tools__layouts button')[1]!.trigger('click')
    expect(wrapper.find('.favorites-list').exists()).toBe(true)
    await wrapper.get('.collection-tools input').setValue('no match')
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('empty')
    expect(wrapper.find('[data-testid="load-more"]').exists()).toBe(true)
  })

  it.each([
    { query: 'unrelated title', title: undefined },
    { query: 'unrelated author', title: undefined },
    { query: 'saved folder', title: 'favorites.unknownPost' },
    { query: 'saved tag', title: 'favorites.unknownPost' },
    { query: 'linked TITLE', title: 'Linked title' },
    { query: 'linked author', title: 'Linked title' },
    { query: 'legacy author', title: 'Legacy title' },
  ])('uses only the linked post metadata when searching for $query', async ({ query, title }) => {
    state.favoritesStore.items = [
      {
        ...createFavorites(1)[0],
        folder_name: 'Saved folder',
        tags: ['Saved tag'],
        post: { id: 'unrelated-post', title: 'Unrelated title', author_name: 'Unrelated author' },
      },
      {
        ...createFavorites(1, 2)[0],
        post_id: '01900000-0000-7000-8000-000000000abc',
        post: {
          id: '01900000-0000-7000-8000-000000000ABC',
          title: 'Linked title',
          author_name: 'Linked author',
        },
      },
      {
        ...createFavorites(1, 3)[0],
        post_id: undefined,
        post: { id: 'legacy-post', title: 'Legacy title', author_name: 'Legacy author' },
      },
    ]
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.get('input[type="search"]').setValue(query)

    const cards = wrapper.findAll('.profile-post-preview-card-stub')
    expect(cards.map((card) => card.text().split('|')[0])).toEqual(title ? [title] : [])
  })

  it('only auto-reveals loaded matches while filtering favorites', async () => {
    const store = state.favoritesStore
    store.items = createFavorites(25)
    store.hasMore = true
    store.loadMore.mockImplementationOnce(async () => {
      store.items.push(...createFavorites(20, 26))
      return true
    })
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    const enabled = vi.mocked(useInfiniteScroll).mock.lastCall?.[2]?.enabled
    const sentinel = vi.mocked(useInfiniteScroll).mock.lastCall?.[0]
    const input = wrapper.get('input[type="search"]')
    const button = wrapper.get('[data-testid="load-more"]')

    await input.setValue(' POST ')
    expect(toValue(enabled)).toBe(true)
    await button.trigger('click')
    expect(wrapper.findAll('.favorite-card')).toHaveLength(25)
    expect(store.loadMore).not.toHaveBeenCalled()
    expect(toValue(enabled)).toBe(false)

    await input.setValue('  ')
    expect(toValue(enabled)).toBe(true)
    expect(toValue(sentinel)).toBe(button.element)

    await input.setValue('no match')
    expect(toValue(enabled)).toBe(false)
    expect(toValue(sentinel)).toBeNull()
    await button.trigger('click')
    await flushPromises()
    expect(store.loadMore).toHaveBeenCalledOnce()
    expect(toValue(enabled)).toBe(false)
  })

  it.each(['bob', 'alice'])(
    'clears the previous search when a new session starts for %s',
    async (owner) => {
      const wrapper = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await wrapper.get('input[type="search"]').setValue('alice')
      expect(wrapper.findAll('.favorite-card')).toHaveLength(1)

      state.favoritesStore.$reset.mockImplementationOnce(() => {
        state.favoritesStore.items = []
      })
      state.favoritesStore.fetchFavorites.mockImplementationOnce(async () => {
        state.favoritesStore.items = createFavorites(1, 42)
        return true
      })
      state.authStore.user.id = owner
      transitionAuthSessionScope(owner)
      await flushPromises()

      expect(state.favoritesStore.fetchFavorites).toHaveBeenLastCalledWith(true)
      expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('')
      expect(wrapper.get('.favorite-card').text()).toContain('Post 42')
    }
  )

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
      expect.objectContaining({ action: expect.any(Object) })
    )
    const action = state.toastStore.info.mock.calls[0]![2].action
    await action.onClick()
    await action.onClick()
    expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledTimes(1)
    expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledWith(original, 0, {
      skipErrorToast: true,
    })
  })

  it('offers one undo for repeat clicks and lets other removals fail and retry', async () => {
    const first = Promise.withResolvers<{ success: boolean }>()
    const second = Promise.withResolvers<{ success: boolean }>()
    const remove = state.favoritesStore.removeFavorite
    remove.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    const [firstButton, secondButton] = wrapper.findAll<HTMLButtonElement>('.remove-btn')
    await Promise.all([firstButton!.trigger('click'), firstButton!.trigger('click')])

    expect(remove).toHaveBeenCalledExactlyOnceWith('fav-1')
    expect(firstButton!.element.disabled).toBe(true)
    expect(secondButton!.element.disabled).toBe(false)
    expect(state.toastStore.info).not.toHaveBeenCalled()
    await secondButton!.trigger('click')
    expect(remove.mock.calls).toEqual([['fav-1'], ['fav-2']])

    first.resolve({ success: true })
    await flushPromises()
    expect(state.toastStore.info).toHaveBeenCalledOnce()
    expect(secondButton!.element.disabled).toBe(true)

    second.resolve({ success: false })
    await flushPromises()
    expect(secondButton!.element.disabled).toBe(false)
    expect(state.toastStore.info).toHaveBeenCalledOnce()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')

    await secondButton!.trigger('click')
    await flushPromises()
    expect(remove.mock.calls).toEqual([['fav-1'], ['fav-2'], ['fav-2']])
    expect(state.toastStore.info).toHaveBeenCalledTimes(2)
  })

  it('keeps the new same-ID removal pending when the previous session finishes', async () => {
    const previous = Promise.withResolvers<{ success: boolean }>()
    const current = Promise.withResolvers<{ success: boolean }>()
    const remove = state.favoritesStore.removeFavorite
    remove.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('.remove-btn')
    await button.trigger('click')

    transitionAuthSessionScope('alice')
    await flushPromises()
    expect(button.element.disabled).toBe(false)
    await button.trigger('click')
    expect(remove.mock.calls).toEqual([['fav-1'], ['fav-1']])

    previous.resolve({ success: true })
    await flushPromises()
    expect(button.element.disabled).toBe(true)
    expect(state.toastStore.info).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()

    current.resolve({ success: true })
    await flushPromises()
    expect(button.element.disabled).toBe(false)
    expect(state.toastStore.info).toHaveBeenCalledOnce()
  })

  it('does not restore a prior account favorite after switching users', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.remove-btn').trigger('click')
    await flushPromises()
    state.authStore.user.id = 'bob'
    await state.toastStore.info.mock.calls[0]![2].action.onClick()
    expect(state.favoritesStore.restoreFavorite).not.toHaveBeenCalled()
  })

  it('reuses the pending bootstrap when retry is clicked', async () => {
    let resolveAuth: ((ready: boolean) => void) | undefined
    state.ensureProtectedPageReady.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveAuth = resolve
        })
    )
    state.favoritesStore.items = []
    state.favoritesStore.error = 'common.error'

    const wrapper = mount(ProfileFavoritesTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await nextTick()

    expect(state.ensureProtectedPageReady).toHaveBeenCalledTimes(1)
    expect(state.favoritesStore.fetchFavorites).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="retry-favorites"]').trigger('click')
    expect(state.favoritesStore.fetchFavorites).not.toHaveBeenCalled()

    resolveAuth?.(true)
    await flushPromises()

    expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
    expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledWith(true)
  })

  it('does not run an undo action after the same account starts a new session', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.remove-btn').trigger('click')
    await flushPromises()

    const action = state.toastStore.info.mock.calls[0]![2].action
    transitionAuthSessionScope('alice')
    await action.onClick()

    expect(state.favoritesStore.restoreFavorite).not.toHaveBeenCalled()
  })

  it('reloads the new account when an earlier bootstrap is still pending', async () => {
    let resolveAliceReady: ((ready: boolean) => void) | undefined
    state.ensureProtectedPageReady
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveAliceReady = resolve
          })
      )
      .mockResolvedValue(true)

    mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await Promise.resolve()
    expect(state.favoritesStore.fetchFavorites).not.toHaveBeenCalled()

    state.favoritesStore.items = []
    state.authStore.user.id = 'bob'
    transitionAuthSessionScope('bob')
    await flushPromises()

    expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
    resolveAliceReady?.(true)
    await flushPromises()

    expect(state.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
  })

  it('ignores a completed removal from an earlier session with the same account', async () => {
    let resolveRemoval: ((result: { success: boolean }) => void) | undefined
    state.favoritesStore.removeFavorite.mockImplementationOnce(
      () =>
        new Promise<{ success: boolean }>((resolve) => {
          resolveRemoval = resolve
        })
    )
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()

    await wrapper.find('.remove-btn').trigger('click')
    transitionAuthSessionScope('alice')
    resolveRemoval?.({ success: true })
    await flushPromises()

    expect(state.toastStore.info).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('reports removal failure without showing an undo action', async () => {
    state.favoritesStore.removeFavorite.mockResolvedValue({ success: false })
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.find('.remove-btn').trigger('click')
    await flushPromises()
    expect(state.toastStore.info).not.toHaveBeenCalled()
    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
  })

  it('reveals one batch after network pagination succeeds', async () => {
    state.favoritesStore.items = createFavorites(20)
    state.favoritesStore.hasMore = true
    state.favoritesStore.loadMore.mockImplementation(async () => {
      state.favoritesStore.items.push(...createFavorites(40, 21))
      return true
    })
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()

    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(20)
    await wrapper.get('[data-testid="load-more"]').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(40)
    expect(state.favoritesStore.loadMore).toHaveBeenCalledTimes(1)
  })

  it.each([0, 20])('pauses auto-loading and retries with %i favorites', async (count) => {
    const store = state.favoritesStore
    store.items = createFavorites(count)
    store.hasMore = true
    store.loadMore
      .mockImplementationOnce(async () => {
        store.error = 'favorite.error.fetchFailed'
        return false
      })
      .mockImplementationOnce(async () => {
        store.error = null
        store.items.push(...createFavorites(20, count + 1))
        return true
      })
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    const enabled = vi.mocked(useInfiniteScroll).mock.lastCall?.[2]?.enabled
    const button = wrapper.get('[data-testid="load-more"]')
    expect(toValue(enabled)).toBe(true)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)

    await button.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(count)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
    expect(toValue(enabled)).toBe(false)

    await button.trigger('click')
    await flushPromises()
    expect(store.loadMore).toHaveBeenCalledTimes(2)
    expect(store.fetchFavorites).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(count + 20)
    expect(button.attributes('data-error')).toBeUndefined()
    expect(toValue(enabled)).toBe(true)
  })

  it('reveals local batches before offering a page retry', async () => {
    state.favoritesStore.items = createFavorites(60)
    state.favoritesStore.hasMore = true
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    const enabled = vi.mocked(useInfiniteScroll).mock.lastCall?.[2]?.enabled
    state.favoritesStore.error = 'favorite.error.fetchFailed'
    await flushPromises()
    const button = wrapper.get('[data-testid="load-more"]')
    expect(button.attributes('data-error')).toBeUndefined()
    expect(toValue(enabled)).toBe(true)

    await button.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(40)
    expect(button.attributes('data-error')).toBeUndefined()
    expect(toValue(enabled)).toBe(true)
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(60)
    expect(state.favoritesStore.loadMore).not.toHaveBeenCalled()
    expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
    expect(toValue(enabled)).toBe(false)
  })

  it('distinguishes an empty collection from a failed first page without a cursor', async () => {
    state.favoritesStore.items = []
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('empty')
    expect(wrapper.find('[data-testid="load-more"]').exists()).toBe(false)

    state.favoritesStore.error = 'favorite.error.fetchFailed'
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')
    expect(wrapper.find('[data-testid="load-more"]').exists()).toBe(false)
  })

  it.each(['search', 'route', 'owner'] as const)(
    'does not expand a pending page after the %s changes',
    async (change) => {
      state.favoritesStore.items = createFavorites(20)
      state.favoritesStore.hasMore = true
      let finishPage: (() => void) | undefined
      state.favoritesStore.loadMore.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            finishPage = () => {
              state.favoritesStore.items = createFavorites(60)
              resolve(true)
            }
          })
      )
      const wrapper = mount(ProfileFavoritesTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await wrapper.get('[data-testid="load-more"]').trigger('click')

      if (change === 'search') {
        await wrapper.get('.collection-tools input').setValue('Post')
      } else if (change === 'owner') {
        state.authStore.user.id = 'bob'
      } else {
        const router = useRouter()
        router.currentRoute.value = { ...router.currentRoute.value, fullPath: '/favorites' }
      }
      finishPage?.()
      await flushPromises()

      expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(20)
      expect(state.favoritesStore.loadMore).toHaveBeenCalledTimes(1)
    }
  )
  it('keeps undo available after leaving the view and allows a failed restore to retry', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.get('.remove-btn').trigger('click')
    await flushPromises()
    const action = state.toastStore.info.mock.calls[0]![2].action
    wrapper.unmount()
    state.favoritesStore.restoreFavorite
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce({ success: true })

    await expect(action.onClick()).rejects.toThrow('common.error')
    await action.onClick()
    await action.onClick()

    expect(state.favoritesStore.restoreFavorite).toHaveBeenCalledTimes(2)
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('spatial.favoriteRestored')
  })

  it('ignores a restore result after its session is replaced', async () => {
    const wrapper = mount(ProfileFavoritesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.get('.remove-btn').trigger('click')
    await flushPromises()
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.favoritesStore.restoreFavorite.mockReturnValueOnce(pending.promise)
    const action = state.toastStore.info.mock.calls[0]![2].action
    const restore = action.onClick()
    transitionAuthSessionScope('alice')
    pending.resolve({ success: true })
    await restore
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })
})
