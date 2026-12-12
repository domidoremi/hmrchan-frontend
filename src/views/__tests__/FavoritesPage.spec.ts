import { computed, reactive, ref, toRefs } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const testState = vi.hoisted(() => {
  let resolveFreshAuthz: ((value: boolean) => void) | null = null

  return {
    routerPush: vi.fn(),
    favoriteServiceGet: vi.fn(),
    toastStore: {
      success: vi.fn(),
      error: vi.fn(),
    },
    authStore: {
      isAuthenticated: true,
      ensureAuthInitialized: vi.fn().mockResolvedValue(undefined),
      ensureFreshAuthz: vi.fn().mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFreshAuthz = resolve
          })
      ),
    },
    favoritesStore: {
      items: [] as Array<Record<string, unknown>>,
      folders: [] as Array<Record<string, unknown>>,
      tags: [] as Array<Record<string, unknown>>,
      isLoading: false,
      error: null as string | null,
      total: 0,
      hasMore: false,
      fetchFavorites: vi.fn().mockResolvedValue(true),
      fetchFolders: vi.fn().mockResolvedValue(undefined),
      fetchTags: vi.fn().mockResolvedValue(undefined),
      loadMore: vi.fn().mockResolvedValue(false),
      setFilter: vi.fn(),
      updateFavorite: vi.fn(),
      removeFavorite: vi.fn(),
      $reset: vi.fn(),
    },
    resolveFreshAuthz: () => {
      resolveFreshAuthz?.(true)
      resolveFreshAuthz = null
    },
  }
})

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
    }),
  }
})

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: testState.routerPush,
  }),
}))

vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  return {
    ...actual,
    storeToRefs: <T extends object>(store: T) => toRefs(store),
  }
})

vi.mock('@/stores', async () => {
  const authStore = reactive(testState.authStore)
  const favoritesStore = reactive(testState.favoritesStore)
  testState.authStore = authStore as typeof testState.authStore
  testState.favoritesStore = favoritesStore as typeof testState.favoritesStore

  return {
    useAuthStore: () => authStore,
    useToastStore: () => testState.toastStore,
    useFavoritesStore: () => favoritesStore,
  }
})

vi.mock('@/api/favoriteService', () => ({
  favoriteService: {
    get: testState.favoriteServiceGet,
  },
}))

vi.mock('@/utils/date', () => ({
  formatDate: (value: string) => value,
}))

vi.mock('@/utils/postNavigation', () => ({
  storePostNavigationContext: vi.fn(),
}))

vi.mock('@/utils/thumbnailPresentation', () => ({
  cachePostThumbnailPreview: vi.fn(),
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
  useProgressiveRender: (items: { value: unknown[] }) => ({
    visibleItems: computed(() => items.value),
    hasMoreToRender: computed(() => false),
    revealNextBatch: vi.fn(),
  }),
}))

vi.mock('@/composables/useInfiniteScroll', () => ({
  useInfiniteScroll: vi.fn(),
}))

const stubFactories = vi.hoisted(() => ({
  controlButton: { name: 'ControlButton', template: '<button type="button"><slot /></button>' },
  pageHeroShell: { name: 'PageHeroShell', template: '<section><slot /></section>' },
  pageMetaChip: { name: 'PageMetaChip', template: '<span><slot /></span>' },
  pageMetaRow: { name: 'PageMetaRow', template: '<div><slot /></div>' },
  pageToolbar: { name: 'PageToolbar', template: '<div><slot /></div>' },
  button: {
    name: 'Button',
    props: ['disabled', 'loading'],
    template: '<button type="button" :disabled="disabled || loading"><slot /></button>',
  },
  dialog: {
    name: 'Dialog',
    props: ['description', 'isOpen'],
    template:
      '<div v-if="isOpen" data-testid="favorite-dialog"><p>{{ description }}</p><slot /><slot name="footer" /><button data-testid="close-editor" @click="$emit(\'update:isOpen\', false)">close</button></div>',
  },
  input: { name: 'Input', template: '<input />' },
  loadMoreSection: { name: 'LoadMoreSection', template: '<div />' },
  select: { name: 'Select', template: '<select><slot /></select>' },
  stateIndicator: { name: 'StateIndicator', template: '<div><slot /></div>' },
  skeleton: { name: 'Skeleton', template: '<div />' },
  textarea: { name: 'Textarea', template: '<textarea />' },
  thumbnailImage: {
    name: 'ThumbnailImage',
    template: '<div><slot /><slot name="fallback" /></div>',
  },
  profilePostPreviewCard: {
    name: 'ProfilePostPreviewCard',
    template: '<article><slot name="actions" /></article>',
  },
  animatedIcon: { name: 'AnimatedIcon', template: '<span />' },
}))

vi.mock('@/components/appearance', () => ({
  ControlButton: stubFactories.controlButton,
  PageHeroShell: stubFactories.pageHeroShell,
  PageMetaChip: stubFactories.pageMetaChip,
  PageMetaRow: stubFactories.pageMetaRow,
  PageToolbar: stubFactories.pageToolbar,
}))
vi.mock('@/components/ui/Button.vue', () => ({ default: stubFactories.button }))
vi.mock('@/components/ui/Dialog.vue', () => ({ default: stubFactories.dialog }))
vi.mock('@/components/ui/Input.vue', () => ({ default: stubFactories.input }))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({ default: stubFactories.loadMoreSection }))
vi.mock('@/components/ui/Select.vue', () => ({ default: stubFactories.select }))
vi.mock('@/components/ui/StateIndicator.vue', () => ({ default: stubFactories.stateIndicator }))
vi.mock('@/components/ui/Skeleton.vue', () => ({ default: stubFactories.skeleton }))
vi.mock('@/components/ui/Textarea.vue', () => ({ default: stubFactories.textarea }))
vi.mock('@/components/ui/ThumbnailImage.vue', () => ({ default: stubFactories.thumbnailImage }))
vi.mock('@/components/profile/ProfilePostPreviewCard.vue', () => ({
  default: stubFactories.profilePostPreviewCard,
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: stubFactories.animatedIcon }))

import FavoritesPage from '../FavoritesPage.vue'

const globalConfig = {
  mocks: {
    $t: (key: string) => key,
  },
  stubs: {
    Transition: {
      template: '<div><slot /></div>',
    },
  },
}

describe('FavoritesPage', () => {
  beforeEach(() => {
    testState.favoriteServiceGet.mockReset()
    testState.routerPush.mockReset()
    testState.toastStore.success.mockReset()
    testState.toastStore.error.mockReset()

    testState.authStore.isAuthenticated = true
    testState.authStore.ensureAuthInitialized.mockClear()
    testState.authStore.ensureAuthInitialized.mockResolvedValue(undefined)
    testState.authStore.ensureFreshAuthz.mockClear()
    testState.authStore.ensureFreshAuthz.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          testState.resolveFreshAuthz = () => resolve(true)
        })
    )

    testState.favoritesStore.items = []
    testState.favoritesStore.folders = []
    testState.favoritesStore.tags = []
    testState.favoritesStore.isLoading = false
    testState.favoritesStore.error = null
    testState.favoritesStore.total = 0
    testState.favoritesStore.hasMore = false
    testState.favoritesStore.fetchFavorites.mockClear()
    testState.favoritesStore.fetchFavorites.mockResolvedValue(true)
    testState.favoritesStore.fetchFolders.mockClear()
    testState.favoritesStore.fetchTags.mockClear()
    testState.favoritesStore.loadMore.mockClear()
    testState.favoritesStore.setFilter.mockClear()
    testState.favoritesStore.updateFavorite.mockClear()
    testState.favoritesStore.removeFavorite.mockClear()
    testState.favoritesStore.$reset.mockClear()
  })

  it('waits for auth bootstrap before loading protected favorites data', async () => {
    mount(FavoritesPage, {
      global: globalConfig,
    })

    await Promise.resolve()

    expect(testState.authStore.ensureAuthInitialized).toHaveBeenCalledTimes(1)
    expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledWith('authenticated')
    expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()

    testState.resolveFreshAuthz()
    await flushPromises()

    expect(testState.favoritesStore.fetchFolders).toHaveBeenCalledTimes(1)
    expect(testState.favoritesStore.fetchTags).toHaveBeenCalledTimes(1)
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledWith(true)
  })

  it('resets favorites state immediately when auth becomes unavailable', async () => {
    mount(FavoritesPage, {
      global: globalConfig,
    })

    testState.authStore.isAuthenticated = false
    await flushPromises()

    expect(testState.favoritesStore.$reset).toHaveBeenCalled()
  })

  it('keeps the newest favorite editor when detail requests resolve out of order', async () => {
    const firstId = '01900000-0000-7000-8000-000000000010'
    const secondId = '01900000-0000-7000-8000-000000000020'
    const firstPostId = '01900000-0000-7000-8000-000000000001'
    const secondPostId = '01900000-0000-7000-8000-000000000002'
    const firstFavorite = {
      id: firstId,
      post_id: firstPostId,
      created_at: '2026-12-12',
      post: { id: firstPostId, title: 'First favorite' },
    }
    const secondFavorite = {
      id: secondId,
      post_id: secondPostId,
      created_at: '2026-12-12',
      post: { id: secondPostId, title: 'Second favorite' },
    }
    let resolveFirst!: (favorite: typeof firstFavorite) => void
    let resolveSecond!: (favorite: typeof secondFavorite) => void
    testState.favoriteServiceGet
      .mockReturnValueOnce(
        new Promise<typeof firstFavorite>((resolve) => {
          resolveFirst = resolve
        })
      )
      .mockReturnValueOnce(
        new Promise<typeof secondFavorite>((resolve) => {
          resolveSecond = resolve
        })
      )
    testState.favoritesStore.items = [firstFavorite, secondFavorite]

    const wrapper = mount(FavoritesPage, { global: globalConfig })
    const editButtons = wrapper.findAll('button[title="common.edit"]')

    expect(editButtons).toHaveLength(2)
    await editButtons[0]!.trigger('click')
    await editButtons[1]!.trigger('click')

    expect(testState.favoriteServiceGet.mock.calls[0]![1].signal.aborted).toBe(true)
    expect(testState.favoriteServiceGet.mock.calls[1]![1].signal.aborted).toBe(false)

    resolveFirst({ ...firstFavorite, post: { ...firstFavorite.post, title: 'First detail' } })
    await flushPromises()
    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('common.save'))
    expect(saveButton?.attributes('disabled')).toBeDefined()

    resolveSecond({ ...secondFavorite, post: { ...secondFavorite.post, title: 'Second detail' } })
    await flushPromises()

    expect(saveButton?.attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[data-testid="favorite-dialog"]').text()).toContain('Second detail')
  })

  it('aborts favorite detail loading when the editor closes', async () => {
    const favoriteId = '01900000-0000-7000-8000-000000000010'
    const favorite = {
      id: favoriteId,
      post_id: '01900000-0000-7000-8000-000000000001',
      created_at: '2026-12-12',
      post: { id: '01900000-0000-7000-8000-000000000001', title: 'Favorite' },
    }
    testState.favoriteServiceGet.mockReturnValueOnce(new Promise(() => {}))
    testState.favoritesStore.items = [favorite]

    const wrapper = mount(FavoritesPage, { global: globalConfig })
    await wrapper.get('button[title="common.edit"]').trigger('click')
    const signal = testState.favoriteServiceGet.mock.calls[0]![1].signal as AbortSignal
    await wrapper.get('[data-testid="close-editor"]').trigger('click')

    expect(signal.aborted).toBe(true)
  })

  it('closes and clears a pending favorite editor when authentication ends', async () => {
    const favoriteId = '01900000-0000-7000-8000-000000000010'
    const favorite = {
      id: favoriteId,
      post_id: '01900000-0000-7000-8000-000000000001',
      created_at: '2026-12-12',
      post: { id: '01900000-0000-7000-8000-000000000001', title: 'Private favorite' },
    }
    testState.favoriteServiceGet.mockReturnValueOnce(new Promise(() => {}))
    testState.favoritesStore.items = [favorite]

    const wrapper = mount(FavoritesPage, { global: globalConfig })
    await wrapper.get('button[title="common.edit"]').trigger('click')
    const signal = testState.favoriteServiceGet.mock.calls[0]![1].signal as AbortSignal

    testState.authStore.isAuthenticated = false
    await flushPromises()

    expect(signal.aborted).toBe(true)
    expect(wrapper.find('[data-testid="favorite-dialog"]').exists()).toBe(false)
  })
})
