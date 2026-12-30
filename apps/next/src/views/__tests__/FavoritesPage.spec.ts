import { computed, defineComponent, h, KeepAlive, reactive, ref, toRefs, toValue } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRouter } from 'vue-router'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { favoriteService, type FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { useFavoritesStore as useRealFavoritesStore } from '@/stores/favorites'

const testState = vi.hoisted(() => {
  let resolveFreshAuthz: ((value: boolean) => void) | null = null

  return {
    routerPush: vi.fn(),
    favoriteServiceGet: vi.fn(),
    favoriteServiceList: vi.fn(),
    favoriteServiceGetFolders: vi.fn(),
    favoriteServiceGetTags: vi.fn(),
    favoriteServiceGetSummary: vi.fn(),
    favoriteServiceRemove: vi.fn(),
    realFavoritesStore: null as ReturnType<typeof useRealFavoritesStore> | null,
    toastStore: {
      success: vi.fn(),
      error: vi.fn(),
    },
    authStore: {
      isAuthenticated: true,
      user: { id: 'owner-one' } as { id: string } | null,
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
      currentFolder: undefined as string | undefined,
      currentTag: undefined as string | undefined,
      isLoading: false,
      error: null as string | null,
      hasPaginationError: false,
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

vi.mock('vue-router', () => {
  const router = {
    push: testState.routerPush,
    currentRoute: ref({ fullPath: '/favorites' }),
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

vi.mock('@/stores', async () => {
  const authStore = reactive(testState.authStore)
  const favoritesStore = reactive(testState.favoritesStore)
  testState.authStore = authStore as typeof testState.authStore
  testState.favoritesStore = favoritesStore as typeof testState.favoritesStore

  return {
    useAuthStore: () => authStore,
    useToastStore: () => testState.toastStore,
    useFavoritesStore: () => testState.realFavoritesStore ?? favoritesStore,
  }
})

vi.mock('@/api/favoriteService', () => ({
  favoriteService: {
    get: testState.favoriteServiceGet,
    list: testState.favoriteServiceList,
    getFolders: testState.favoriteServiceGetFolders,
    getTags: testState.favoriteServiceGetTags,
    getSummary: testState.favoriteServiceGetSummary,
    remove: testState.favoriteServiceRemove,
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
  resolvePreferredPageSize: () => 20,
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
  input: {
    name: 'Input',
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template:
      '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  loadMoreSection: {
    name: 'LoadMoreSection',
    props: ['count', 'total', 'hasMore', 'loading', 'errorMessage'],
    emits: ['load-more'],
    template: '<button data-testid="load-more" @click="$emit(\'load-more\')">More</button>',
  },
  stateIndicator: {
    name: 'StateIndicator',
    props: ['variant', 'description'],
    emits: ['action'],
    template: '<div><slot /></div>',
  },
  skeleton: { name: 'Skeleton', template: '<div />' },
  textarea: {
    name: 'Textarea',
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template:
      '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  thumbnailImage: {
    name: 'ThumbnailImage',
    template: '<div><slot /><slot name="fallback" /></div>',
  },
  profilePostPreviewCard: {
    name: 'ProfilePostPreviewCard',
    template:
      '<article class="favorite-preview-stub"><slot name="meta" /><slot name="actions" /></article>',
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
vi.mock('@/components/ui/StateIndicator.vue', () => ({ default: stubFactories.stateIndicator }))
vi.mock('@/components/ui/Skeleton.vue', () => ({ default: stubFactories.skeleton }))
vi.mock('@/components/ui/Textarea.vue', () => ({ default: stubFactories.textarea }))
vi.mock('@/components/ui/ThumbnailImage.vue', () => ({ default: stubFactories.thumbnailImage }))
vi.mock('@/components/profile/ProfilePostPreviewCard.vue', () => ({
  default: stubFactories.profilePostPreviewCard,
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: stubFactories.animatedIcon }))

import FavoritesPage from '../FavoritesPage.vue'

enableAutoUnmount(afterEach)

function createFavorites(count: number, start = 1) {
  return Array.from({ length: count }, (_, index) => ({
    id: `favorite-${start + index}`,
    post_id: `post-${start + index}`,
    created_at: '2026-12-01T00:00:00Z',
    post: { id: `post-${start + index}`, title: `Post ${start + index}` },
  }))
}

const editorFavorite = {
  id: assertUuidV7String('01900000-0000-7000-8000-000000000001'),
  post_id: assertUuidV7String('01900000-0000-7000-8000-000000000002'),
  created_at: '2026-12-01T00:00:00Z',
} satisfies FavoriteResponse

async function mountReadyFavorites() {
  const wrapper = mount(FavoritesPage, { global: globalConfig })
  await Promise.resolve()
  testState.resolveFreshAuthz()
  await flushPromises()
  return wrapper
}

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

function mountWithRealFavoritesStore() {
  const pinia = createPinia()
  const store = useRealFavoritesStore(pinia)
  testState.realFavoritesStore = store
  testState.authStore.ensureFreshAuthz.mockResolvedValue(true)
  testState.favoriteServiceGetFolders.mockResolvedValue({ folders: [] })
  testState.favoriteServiceGetTags.mockResolvedValue([])
  testState.favoriteServiceGetSummary.mockResolvedValue({ total: 2 })
  const wrapper = mount(FavoritesPage, { global: { ...globalConfig, plugins: [pinia] } })

  return {
    store,
    wrapper,
    cleanup() {
      wrapper.unmount()
      disposePinia(pinia)
      testState.realFavoritesStore = null
    },
  }
}

describe('FavoritesPage', () => {
  it.each([
    { field: 'notes', draft: 'my note', folderName: 'remote folder', notes: 'my note' },
    { field: 'folder', draft: '', folderName: '', notes: 'remote note' },
  ])('keeps edits to $field while loading the other field', async (scenario) => {
    testState.favoritesStore.items = [editorFavorite]
    const detail = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.get).mockReturnValueOnce(detail.promise)
    testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success: true })
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[title="common.edit"]').trigger('click')
    const field = wrapper.get('#favorite-' + scenario.field)
    await field.setValue('draft')
    await field.setValue(scenario.draft)
    detail.resolve({ ...editorFavorite, folder_name: 'remote folder', notes: 'remote note' })
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#favorite-folder').element.value).toBe(
      scenario.folderName
    )
    expect(wrapper.get<HTMLTextAreaElement>('#favorite-notes').element.value).toBe(scenario.notes)
    const saveButton = wrapper.findAll('button').find((button) => button.text() === 'common.save')
    expect(saveButton).toBeDefined()
    await saveButton?.trigger('click')
    expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledWith(editorFavorite.id, {
      folder_name: scenario.folderName || null,
      notes: scenario.notes,
    })
  })

  it('keeps the editor form when details belong to a different post', async () => {
    testState.favoritesStore.items = [
      { ...editorFavorite, folder_name: 'list folder', notes: 'list note' },
    ]
    const detail = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.get).mockReturnValueOnce(detail.promise)
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[title="common.edit"]').trigger('click')
    const folder = wrapper.get<HTMLInputElement>('#favorite-folder')
    const notes = wrapper.get<HTMLTextAreaElement>('#favorite-notes')
    await notes.setValue('my draft')

    detail.resolve({
      ...editorFavorite,
      post_id: assertUuidV7String('01900000-0000-7000-8000-000000000003'),
      folder_name: 'unrelated folder',
      notes: 'unrelated note',
    })
    await flushPromises()

    expect(folder.element.value).toBe('list folder')
    expect(notes.element.value).toBe('my draft')
    const saveButton = wrapper.findAll('button').find((button) => button.text() === 'common.save')
    expect(saveButton?.element.disabled).toBe(false)
    expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith('favorites.loadDetailFailed')
  })

  it('accepts details when the post UUID differs only by case', async () => {
    testState.favoritesStore.items = [
      { ...editorFavorite, post_id: assertUuidV7String('01900000-0000-7000-8000-00000000000a') },
    ]
    vi.mocked(favoriteService.get).mockResolvedValueOnce({
      ...editorFavorite,
      post_id: assertUuidV7String('01900000-0000-7000-8000-00000000000A'),
      notes: 'loaded note',
    })
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[title="common.edit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get<HTMLTextAreaElement>('#favorite-notes').element.value).toBe('loaded note')
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('reveals one batch after network pagination succeeds', async () => {
    testState.favoritesStore.items = createFavorites(20)
    testState.favoritesStore.hasMore = true
    testState.favoritesStore.loadMore.mockImplementation(async () => {
      testState.favoritesStore.items.push(...createFavorites(40, 21))
      return true
    })
    const wrapper = await mountReadyFavorites()

    expect(wrapper.findAll('.favorite-preview-stub')).toHaveLength(20)
    await wrapper.get('[data-testid="load-more"]').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.favorite-preview-stub')).toHaveLength(40)
    expect(testState.favoritesStore.loadMore).toHaveBeenCalledTimes(1)
  })

  it('ignores a superseded metadata check without losing removal feedback', async () => {
    const store = testState.favoritesStore
    store.items = createFavorites(3)
    const wrapper = await mountReadyFavorites()
    const earlier = Promise.withResolvers<boolean>()
    testState.authStore.ensureFreshAuthz
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce(true)
    store.removeFavorite
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false })

    for (const button of wrapper.findAll('button[title="favorites.remove"]')) {
      await button.trigger('click')
      await flushPromises()
    }
    earlier.resolve(false)
    await flushPromises()
    expect(testState.toastStore.success).toHaveBeenCalledTimes(2)
    expect(testState.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(store.fetchFolders).toHaveBeenCalledTimes(2)
    expect(store.fetchTags).toHaveBeenCalledTimes(2)
    expect(store.$reset).not.toHaveBeenCalled()
  })

  it('finishes bootstrap when a cached favorite is removed while refreshing the list', async () => {
    const store = testState.favoritesStore
    store.items = createFavorites(2)
    const list = Promise.withResolvers<boolean>()
    store.fetchFavorites.mockReturnValueOnce(list.promise)
    store.removeFavorite.mockResolvedValueOnce({ success: true })
    const wrapper = await mountReadyFavorites()
    expect(store.fetchFavorites).toHaveBeenCalledOnce()
    await wrapper.get('button[title="favorites.remove"]').trigger('click')
    await flushPromises()
    testState.resolveFreshAuthz()
    await flushPromises()
    expect(testState.toastStore.success).toHaveBeenCalledWith('favorites.removed')
    expect(store.fetchFolders).toHaveBeenCalledTimes(2)
    expect(store.fetchTags).toHaveBeenCalledTimes(2)
    list.resolve(true)
    await flushPromises()
    expect(wrapper.get('select').attributes('disabled')).toBeUndefined()
  })

  it.each(['switch', 'logout'])('discards both filters after account %s', async (change) => {
    const store = testState.favoritesStore
    store.folders = [{ folder_name: 'work', count: 1 }]
    store.tags = [{ tag: 'later', count: 1 }]
    const wrapper = await mountReadyFavorites()
    await wrapper.get('select[aria-label="favorites.allFolders"]').setValue('work')
    await wrapper.get('select[aria-label="favorites.allTags"]').setValue('later')
    expect(store.setFilter).toHaveBeenLastCalledWith({ folder: 'work', tag: 'later' }, true)

    if (change === 'logout') {
      testState.authStore.isAuthenticated = false
      await flushPromises()
    }
    testState.authStore.user!.id = 'bob'
    testState.authStore.isAuthenticated = true
    await flushPromises()
    testState.resolveFreshAuthz()
    await flushPromises()
    expect(store.setFilter).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('select').map(({ element }) => element.value)).toEqual(['', ''])
    await wrapper.get('select[aria-label="favorites.allFolders"]').setValue('work')
    expect(store.setFilter).toHaveBeenLastCalledWith({ folder: 'work', tag: undefined }, true)
  })

  it.each(['folder', 'tag', 'route', 'owner', 'session'] as const)(
    'does not expand a pending page after the %s changes',
    async (change) => {
      testState.favoritesStore.items = createFavorites(20)
      testState.favoritesStore.hasMore = true
      testState.favoritesStore.folders = [{ folder_name: 'saved', count: 20 }]
      testState.favoritesStore.tags = [{ tag: 'saved', count: 20 }]
      let finishPage: (() => void) | undefined
      testState.favoritesStore.loadMore.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            finishPage = () => {
              testState.favoritesStore.items = createFavorites(60)
              resolve(true)
            }
          })
      )
      const wrapper = await mountReadyFavorites()
      await wrapper.get('[data-testid="load-more"]').trigger('click')

      if (change === 'route') {
        const router = useRouter()
        router.currentRoute.value = { ...router.currentRoute.value, fullPath: '/profile' }
      } else if (change === 'session') {
        transitionAuthSessionScope('owner-one')
      } else if (change === 'owner') {
        testState.authStore.user!.id = 'bob'
      } else {
        await wrapper.findAll('select')[change === 'folder' ? 0 : 1]!.setValue('saved')
      }
      await flushPromises()
      finishPage?.()
      await flushPromises()

      expect(wrapper.findAll('.favorite-preview-stub')).toHaveLength(20)
      expect(testState.favoritesStore.loadMore).toHaveBeenCalledTimes(1)
    }
  )

  beforeEach(() => {
    const router = useRouter()
    router.currentRoute.value = { ...router.currentRoute.value, fullPath: '/favorites' }
    transitionAuthSessionScope('owner-one')
    testState.realFavoritesStore = null
    testState.favoriteServiceGet.mockReset()
    testState.favoriteServiceList.mockReset()
    testState.favoriteServiceGetFolders.mockReset()
    testState.favoriteServiceGetTags.mockReset()
    testState.favoriteServiceGetSummary.mockReset()
    testState.favoriteServiceRemove.mockReset()
    vi.mocked(useInfiniteScroll).mockClear()
    testState.routerPush.mockReset()
    testState.toastStore.success.mockReset()
    testState.toastStore.error.mockReset()

    testState.authStore.isAuthenticated = true
    testState.authStore.user = { id: 'owner-one' }
    testState.authStore.ensureAuthInitialized.mockClear()
    testState.authStore.ensureAuthInitialized.mockResolvedValue(undefined)
    testState.authStore.ensureFreshAuthz.mockReset()
    testState.authStore.ensureFreshAuthz.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          testState.resolveFreshAuthz = () => resolve(true)
        })
    )

    testState.favoritesStore.items = []
    testState.favoritesStore.folders = []
    testState.favoritesStore.tags = []
    testState.favoritesStore.currentFolder = undefined
    testState.favoritesStore.currentTag = undefined
    testState.favoritesStore.isLoading = false
    testState.favoritesStore.error = null
    testState.favoritesStore.hasPaginationError = false
    testState.favoritesStore.total = 0
    testState.favoritesStore.hasMore = false
    testState.favoritesStore.fetchFavorites.mockClear()
    testState.favoritesStore.fetchFavorites.mockResolvedValue(true)
    testState.favoritesStore.fetchFolders.mockClear()
    testState.favoritesStore.fetchTags.mockClear()
    testState.favoritesStore.loadMore.mockReset().mockResolvedValue(false)
    testState.favoritesStore.setFilter.mockReset().mockImplementation(({ folder, tag }) => {
      testState.favoritesStore.currentFolder = folder
      testState.favoritesStore.currentTag = tag
    })
    testState.favoritesStore.updateFavorite.mockReset()
    testState.favoritesStore.removeFavorite.mockReset()
    testState.favoritesStore.$reset.mockReset().mockImplementation(() => {
      testState.favoritesStore.currentFolder = undefined
      testState.favoritesStore.currentTag = undefined
    })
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

  it('does not continue bootstrap after a direct unmount', async () => {
    const wrapper = mount(FavoritesPage, {
      global: globalConfig,
    })

    await Promise.resolve()
    wrapper.unmount()

    testState.resolveFreshAuthz()
    await flushPromises()

    expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()
  })

  it('applies a folder selected while metadata is still bootstrapping', async () => {
    const tags = Promise.withResolvers<{ tag: string; count: number }[]>()
    const selected = {
      id: '01900000-0000-7000-8000-000000000010',
      post_id: '01900000-0000-7000-8000-000000000001',
      created_at: '2026-12-18T00:00:00Z',
      folder_name: 'A',
    }
    const other = { ...selected, id: '01900000-0000-7000-8000-000000000020', folder_name: 'B' }
    testState.favoriteServiceList.mockImplementation((params: { folder_name?: string }) =>
      Promise.resolve({
        items: params.folder_name === 'A' ? [selected] : [selected, other],
        next_cursor: null,
        has_more: false,
      })
    )

    const pinia = createPinia()
    const store = useRealFavoritesStore(pinia)
    testState.realFavoritesStore = store
    testState.authStore.ensureFreshAuthz.mockResolvedValue(true)
    testState.favoriteServiceGetFolders.mockResolvedValue({
      folders: [{ folder_name: 'A', count: 1 }],
    })
    testState.favoriteServiceGetTags.mockReturnValue(tags.promise)
    const wrapper = mount(FavoritesPage, { global: { ...globalConfig, plugins: [pinia] } })
    try {
      await flushPromises()
      expect(testState.favoriteServiceList).not.toHaveBeenCalled()

      await wrapper.get('select[aria-label="favorites.allFolders"]').setValue('A')
      tags.resolve([])
      await flushPromises()

      expect(testState.favoriteServiceList).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ folder_name: 'A', cursor: null }),
        expect.any(Object)
      )
      expect(store.items).toEqual([selected])
      expect(wrapper.findAll('.favorite-card')).toHaveLength(1)
      expect(wrapper.get('.favorite-card .favorite-chip').text()).toBe('A')
    } finally {
      tags.resolve([])
      wrapper.unmount()
      disposePinia(pinia)
      testState.realFavoritesStore = null
    }
  })

  it('resets favorites state immediately when auth becomes unavailable', async () => {
    mount(FavoritesPage, {
      global: globalConfig,
    })

    testState.authStore.isAuthenticated = false
    await flushPromises()

    expect(testState.favoritesStore.$reset).toHaveBeenCalled()
  })

  it('keeps the current session favorites when an older readiness check fails', async () => {
    const oldReadiness = Promise.withResolvers<boolean>()
    const currentReadiness = Promise.withResolvers<boolean>()
    const favorite = {
      id: '01900000-0000-7000-8000-000000000010',
      post_id: '01900000-0000-7000-8000-000000000001',
      created_at: '2026-12-18T00:00:00Z',
      folder_name: 'New folder',
    }
    testState.favoriteServiceList.mockResolvedValue({
      items: [favorite],
      next_cursor: null,
      has_more: false,
    })
    const { store, wrapper, cleanup } = mountWithRealFavoritesStore()
    const reset = vi.spyOn(store, '$reset')
    testState.authStore.ensureFreshAuthz
      .mockReturnValueOnce(oldReadiness.promise)
      .mockReturnValueOnce(currentReadiness.promise)

    try {
      await flushPromises()
      expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledTimes(1)

      testState.authStore.isAuthenticated = false
      await flushPromises()
      expect(reset).toHaveBeenCalledTimes(1)

      testState.authStore.isAuthenticated = true
      await flushPromises()
      expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledTimes(2)

      currentReadiness.resolve(true)
      await flushPromises()
      expect(store.items).toEqual([favorite])
      expect(wrapper.findAll('.favorite-card')).toHaveLength(1)

      oldReadiness.resolve(false)
      await flushPromises()
      expect(store.items).toEqual([favorite])
      expect(wrapper.findAll('.favorite-card')).toHaveLength(1)
      expect(reset).toHaveBeenCalledTimes(1)

      store.folders = [{ folder_name: favorite.folder_name, count: 1 }]
      await flushPromises()
      await wrapper.get('select[aria-label="favorites.allFolders"]').setValue(favorite.folder_name)
      await flushPromises()
      expect(testState.favoriteServiceList).toHaveBeenCalledTimes(2)
      expect(testState.favoriteServiceList).toHaveBeenLastCalledWith(
        expect.objectContaining({ folder_name: favorite.folder_name, cursor: null }),
        expect.any(Object)
      )
    } finally {
      oldReadiness.resolve(false)
      currentReadiness.resolve(true)
      cleanup()
    }
  })

  it.each([false, true])(
    'preserves the current bootstrap across reactivation when old readiness returns %s',
    async (oldReady) => {
      const oldReadiness = Promise.withResolvers<boolean>()
      const currentReadiness = Promise.withResolvers<boolean>()
      const extraReadiness = Promise.withResolvers<boolean>()
      testState.authStore.ensureFreshAuthz
        .mockReturnValueOnce(oldReadiness.promise)
        .mockReturnValueOnce(currentReadiness.promise)
        .mockReturnValue(extraReadiness.promise)
      const active = ref(true)
      const host = defineComponent({
        setup: () => () =>
          h(KeepAlive, null, { default: () => (active.value ? h(FavoritesPage) : null) }),
      })
      const wrapper = mount(host, { global: globalConfig })

      try {
        await flushPromises()
        expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledTimes(1)
        testState.authStore.isAuthenticated = false
        await flushPromises()
        testState.authStore.isAuthenticated = true
        await flushPromises()
        expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledTimes(2)

        oldReadiness.resolve(oldReady)
        await flushPromises()
        expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()
        active.value = false
        await flushPromises()
        active.value = true
        await flushPromises()

        expect.soft(testState.authStore.ensureFreshAuthz).toHaveBeenCalledTimes(2)
        currentReadiness.resolve(true)
        await flushPromises()
        expect.soft(testState.favoritesStore.fetchFolders).toHaveBeenCalledTimes(1)
        expect.soft(testState.favoritesStore.fetchTags).toHaveBeenCalledTimes(1)
        expect.soft(testState.favoritesStore.fetchFavorites).toHaveBeenCalledExactlyOnceWith(true)
      } finally {
        oldReadiness.resolve(false)
        currentReadiness.resolve(true)
        extraReadiness.resolve(false)
        await flushPromises()
        wrapper.unmount()
      }
    }
  )

  it('keeps loaded favorites after a pagination failure and retries the same cursor manually', async () => {
    const first = {
      id: '01900000-0000-7000-8000-000000000010',
      post_id: '01900000-0000-7000-8000-000000000001',
      created_at: '2026-12-18T00:00:00Z',
    }
    const second = {
      ...first,
      id: '01900000-0000-7000-8000-000000000020',
      post_id: '01900000-0000-7000-8000-000000000002',
    }
    testState.favoriteServiceList
      .mockResolvedValueOnce({ items: [first], next_cursor: 'favorites-page-2', has_more: true })
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce({ items: [second], next_cursor: 'favorites-page-3', has_more: true })
    const { store, wrapper, cleanup } = mountWithRealFavoritesStore()

    try {
      await flushPromises()
      const registration = vi.mocked(useInfiniteScroll).mock.lastCall
      if (!registration) throw new Error('Missing infinite scroll registration')
      const [, loadMore, options] = registration
      expect(wrapper.findAll('.favorite-card')).toHaveLength(1)
      expect(toValue(options?.enabled)).toBe(true)

      expect(await loadMore()).toBe(false)
      await flushPromises()

      expect(store.items).toEqual([first])
      expect(store.nextCursor).toBe('favorites-page-2')
      expect(wrapper.findAll('.favorite-card')).toHaveLength(1)
      const loadMoreSection = wrapper.getComponent({ name: 'LoadMoreSection' })
      expect(loadMoreSection.props('hasMore')).toBe(true)
      expect(loadMoreSection.props('errorMessage')).toEqual(expect.stringMatching(/\S/))
      expect(toValue(options?.enabled)).toBe(false)
      expect(testState.favoriteServiceList).toHaveBeenCalledTimes(2)

      loadMoreSection.vm.$emit('load-more')
      await flushPromises()

      expect(testState.favoriteServiceList.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        'favorites-page-2',
        'favorites-page-2',
      ])
      expect(store.items).toEqual([first, second])
      expect(wrapper.findAll('.favorite-card')).toHaveLength(2)
      expect(loadMoreSection.props('errorMessage')).toBeFalsy()
      expect(store.error).toBeNull()
      expect(toValue(options?.enabled)).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('removes the previous folder cards and actions while the new folder is loading', async () => {
    const previous = {
      id: '01900000-0000-7000-8000-000000000010',
      post_id: '01900000-0000-7000-8000-000000000001',
      created_at: '2026-12-18T00:00:00Z',
      folder_name: 'Old folder',
    }
    const replacement = {
      ...previous,
      id: '01900000-0000-7000-8000-000000000020',
      post_id: '01900000-0000-7000-8000-000000000002',
      folder_name: 'New folder',
    }
    const nextPage = Promise.withResolvers<{
      items: (typeof replacement)[]
      next_cursor: string | null
      has_more: boolean
    }>()
    testState.favoriteServiceList
      .mockResolvedValueOnce({ items: [previous], next_cursor: 'previous-page-2', has_more: true })
      .mockReturnValueOnce(nextPage.promise)
    const { store, wrapper, cleanup } = mountWithRealFavoritesStore()

    try {
      await flushPromises()
      store.folders = [{ folder_name: 'New folder', count: 1 }]
      await flushPromises()
      expect(wrapper.get('.favorite-card .favorite-chip').text()).toBe('Old folder')
      expect(wrapper.findAll('.favorite-card button[title="common.edit"]')).toHaveLength(1)
      expect(wrapper.findAll('.favorite-card button[title="favorites.remove"]')).toHaveLength(1)

      await wrapper.get('select[aria-label="favorites.allFolders"]').setValue('New folder')
      await flushPromises()

      expect(testState.favoriteServiceList).toHaveBeenCalledTimes(2)
      expect(testState.favoriteServiceList).toHaveBeenLastCalledWith(
        expect.objectContaining({ cursor: null, folder_name: 'New folder' }),
        expect.any(Object)
      )
      expect(store.isLoading).toBe(true)
      expect(
        wrapper.get<HTMLSelectElement>('select[aria-label="favorites.allFolders"]').element.value
      ).toBe('New folder')
      expect(wrapper.findAll('.favorite-card')).toHaveLength(0)
      expect(wrapper.findAll('button[title="common.edit"]')).toHaveLength(0)
      expect(wrapper.findAll('button[title="favorites.remove"]')).toHaveLength(0)

      nextPage.resolve({ items: [replacement], next_cursor: null, has_more: false })
      await flushPromises()

      expect(store.isLoading).toBe(false)
      expect(wrapper.findAll('.favorite-card')).toHaveLength(1)
      expect(wrapper.get('.favorite-card .favorite-chip').text()).toBe('New folder')
      expect(wrapper.findAll('.favorite-card button[title="common.edit"]')).toHaveLength(1)
      expect(wrapper.findAll('.favorite-card button[title="favorites.remove"]')).toHaveLength(1)
    } finally {
      cleanup()
    }
  })

  it.each([
    {
      label: 'favorites.allFolders',
      value: 'Old folder',
      requestParam: 'folder_name',
      metadataResult: 'removed',
    },
    {
      label: 'favorites.allTags',
      value: 'old-tag',
      requestParam: 'tag',
      metadataResult: 'removed',
    },
    {
      label: 'favorites.allFolders',
      value: 'Old folder',
      requestParam: 'folder_name',
      metadataResult: 'failed',
    },
    { label: 'favorites.allTags', value: 'old-tag', requestParam: 'tag', metadataResult: 'failed' },
  ])(
    'keeps the $requestParam selection visible until cleared (metadata=$metadataResult)',
    async ({ label, value, requestParam, metadataResult }) => {
      const first = {
        id: '01900000-0000-7000-8000-000000000010',
        post_id: '01900000-0000-7000-8000-000000000001',
        created_at: '2026-12-18T00:00:00Z',
        folder_name: 'Old folder',
        tags: ['old-tag'],
      }
      const second = {
        id: '01900000-0000-7000-8000-000000000020',
        post_id: '01900000-0000-7000-8000-000000000002',
        created_at: first.created_at,
      }
      const folderMetadata = Promise.withResolvers<{
        folders: { folder_name: string; count: number }[]
      }>()
      const tagMetadata = Promise.withResolvers<{ tag: string; count: number }[]>()
      testState.favoriteServiceGetFolders
        .mockResolvedValueOnce({ folders: [{ folder_name: first.folder_name, count: 1 }] })
        .mockReturnValueOnce(folderMetadata.promise)
      testState.favoriteServiceGetTags
        .mockResolvedValueOnce([{ tag: first.tags[0], count: 1 }])
        .mockReturnValueOnce(tagMetadata.promise)
      testState.favoriteServiceList
        .mockResolvedValueOnce({ items: [first, second], next_cursor: null, has_more: false })
        .mockResolvedValueOnce({ items: [first], next_cursor: null, has_more: false })
        .mockResolvedValueOnce({ items: [second], next_cursor: null, has_more: false })
      testState.favoriteServiceRemove.mockResolvedValue(undefined)
      const { store, wrapper, cleanup } = mountWithRealFavoritesStore()

      try {
        await flushPromises()
        const select = () => wrapper.get<HTMLSelectElement>(`select[aria-label="${label}"]`)
        await select().setValue(value)
        await flushPromises()
        expect(testState.favoriteServiceList).toHaveBeenLastCalledWith(
          expect.objectContaining({ [requestParam]: value }),
          expect.any(Object)
        )

        await wrapper.get('button[title="favorites.remove"]').trigger('click')
        await flushPromises()
        expect(testState.favoriteServiceRemove).toHaveBeenCalledExactlyOnceWith(first.id)
        expect(testState.favoriteServiceGetFolders).toHaveBeenCalledTimes(2)
        expect(testState.favoriteServiceGetTags).toHaveBeenCalledTimes(2)
        expect(select().element.value).toBe(value)
        expect(store.items).toEqual([])

        if (metadataResult === 'removed') {
          folderMetadata.resolve({ folders: [] })
          tagMetadata.resolve([])
        } else {
          folderMetadata.reject(new Error('Folders unavailable'))
          tagMetadata.reject(new Error('Tags unavailable'))
        }
        await flushPromises()
        expect(store.folders).toHaveLength(metadataResult === 'removed' ? 0 : 1)
        expect(store.tags).toHaveLength(metadataResult === 'removed' ? 0 : 1)
        expect(select().element.value).toBe(value)
        expect(select().element.selectedOptions[0]?.textContent).toContain(value)
        expect(testState.favoriteServiceList).toHaveBeenCalledTimes(2)

        await select().setValue('')
        await flushPromises()
        expect(select().element.value).toBe('')
        expect(testState.favoriteServiceList.mock.lastCall?.[0]).not.toHaveProperty(requestParam)
        expect(store.items).toEqual([second])
        expect(wrapper.findAll('.favorite-card')).toHaveLength(1)
      } finally {
        folderMetadata.resolve({ folders: [] })
        tagMetadata.resolve([])
        cleanup()
      }
    }
  )

  it.each(['retry', 'clear'])(
    'lets the user %s a failed filter without leaving favorites',
    async (action) => {
      const previous = {
        id: '01900000-0000-7000-8000-000000000010',
        post_id: '01900000-0000-7000-8000-000000000001',
        created_at: '2026-12-18T00:00:00Z',
      }
      const replacement = {
        ...previous,
        id: '01900000-0000-7000-8000-000000000020',
        post_id: '01900000-0000-7000-8000-000000000002',
        folder_name: 'New folder',
      }
      testState.favoriteServiceList
        .mockResolvedValueOnce({
          items: [previous],
          next_cursor: 'previous-page-2',
          has_more: true,
        })
        .mockRejectedValueOnce(new Error('Filter refresh failed'))
        .mockResolvedValueOnce({ items: [replacement], next_cursor: 'new-page-2', has_more: true })
      const { store, wrapper, cleanup } = mountWithRealFavoritesStore()

      try {
        await flushPromises()
        expect(wrapper.findAll('.favorite-card')).toHaveLength(1)

        store.folders = [{ folder_name: 'New folder', count: 1 }]
        await flushPromises()
        const filter = wrapper.get('select[aria-label="favorites.allFolders"]')
        await filter.setValue('New folder')
        await flushPromises()

        expect(store.items).toEqual([])
        expect(store.nextCursor).toBeNull()
        expect(wrapper.findAll('.favorite-card')).toHaveLength(0)
        expect(wrapper.findComponent({ name: 'LoadMoreSection' }).exists()).toBe(false)
        const errorState = wrapper.getComponent({ name: 'StateIndicator' })
        expect(errorState.props('variant')).toBe('error')
        expect(errorState.props('description')).toEqual(expect.stringMatching(/\S/))

        expect(
          wrapper.get<HTMLSelectElement>('select[aria-label="favorites.allFolders"]').element.value
        ).toBe('New folder')
        if (action === 'retry') errorState.vm.$emit('action')
        else await filter.setValue('')
        await flushPromises()

        expect(testState.favoriteServiceList).toHaveBeenCalledTimes(3)
        expect(testState.favoriteServiceList).toHaveBeenNthCalledWith(
          3,
          expect.objectContaining({ cursor: null }),
          expect.any(Object)
        )
        expect(testState.favoriteServiceList.mock.lastCall?.[0]?.folder_name).toBe(
          action === 'retry' ? 'New folder' : undefined
        )
        expect(store.items).toEqual([replacement])
        expect(store.error).toBeNull()
        expect(wrapper.findAll('.favorite-card')).toHaveLength(1)
        expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(false)
      } finally {
        cleanup()
      }
    }
  )

  async function mountFavoriteEditors(keepAlive = false) {
    const first = {
      id: '01900000-0000-7000-8000-000000000010',
      post_id: '01900000-0000-7000-8000-000000000001',
      created_at: '2026-12-18T00:00:00Z',
      post: { id: '01900000-0000-7000-8000-000000000001', title: 'First favorite' },
    }
    const second = {
      ...first,
      id: '01900000-0000-7000-8000-000000000020',
      post: { ...first.post, title: 'Second favorite' },
    }
    testState.favoritesStore.items = [first, second]
    testState.favoriteServiceGet.mockImplementation(async (id: string) =>
      id === first.id ? first : second
    )
    testState.authStore.ensureFreshAuthz.mockResolvedValue(true)
    const active = ref(true)
    const host = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (active.value ? h(FavoritesPage) : null) }),
    })
    const wrapper = mount(keepAlive ? host : FavoritesPage, { global: globalConfig })
    await flushPromises()
    testState.favoritesStore.fetchFavorites.mockClear()
    testState.favoritesStore.fetchFolders.mockClear()
    testState.favoritesStore.fetchTags.mockClear()
    const saveButton = () =>
      wrapper
        .get('[data-testid="favorite-dialog"]')
        .findAll('button')
        .find((button) => button.text().includes('common.save'))!
    const open = async (index: number) => {
      await wrapper.findAll('button[title="common.edit"]')[index]!.trigger('click')
      await flushPromises()
    }
    return { wrapper, active, first, second, saveButton, open }
  }

  it('clears explicit null detail fields while retaining omitted list metadata', async () => {
    testState.favoritesStore.items = [
      { ...editorFavorite, folder_name: 'list folder', notes: 'list note' },
    ]
    testState.favoriteServiceGet.mockResolvedValueOnce({ ...editorFavorite, notes: null })
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[title="common.edit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#favorite-folder').element.value).toBe('list folder')
    expect(wrapper.get<HTMLTextAreaElement>('#favorite-notes').element.value).toBe('')
    expect(testState.favoriteServiceGet).toHaveBeenCalledWith(editorFavorite.id, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
  })

  it('clears and restarts a same-owner session without applying the old favorite detail', async () => {
    const { wrapper, first, open } = await mountFavoriteEditors()
    const detail = Promise.withResolvers<typeof first>()
    testState.favoriteServiceGet.mockReturnValueOnce(detail.promise)
    await open(0)
    const signal = testState.favoriteServiceGet.mock.lastCall![1].signal as AbortSignal

    transitionAuthSessionScope('owner-one')
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(wrapper.find('[data-testid="favorite-dialog"]').exists()).toBe(false)
    expect(testState.favoritesStore.$reset).toHaveBeenCalledOnce()
    expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledTimes(2)
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledExactlyOnceWith(true)

    detail.resolve({ ...first, post: { ...first.post, title: 'Old private detail' } })
    await flushPromises()
    expect(wrapper.find('[data-testid="favorite-dialog"]').exists()).toBe(false)
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('ignores a durable favorite save from an earlier same-owner session', async () => {
    const { wrapper, first, saveButton, open } = await mountFavoriteEditors()
    const save = Promise.withResolvers<{ success: boolean; data: typeof first }>()
    testState.favoritesStore.updateFavorite.mockReturnValueOnce(save.promise)
    await open(0)
    await saveButton().trigger('click')
    transitionAuthSessionScope('owner-one')
    await flushPromises()
    testState.favoritesStore.fetchFavorites.mockClear()
    testState.favoritesStore.fetchFolders.mockClear()
    testState.favoritesStore.fetchTags.mockClear()

    save.resolve({ success: true, data: first })
    await flushPromises()
    expect(wrapper.find('[data-testid="favorite-dialog"]').exists()).toBe(false)
    expect(testState.toastStore.success).not.toHaveBeenCalled()
    expect(testState.toastStore.error).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
  })

  it('ignores removal feedback after leaving and reactivating the same page', async () => {
    const { wrapper, active } = await mountFavoriteEditors(true)
    const removal = Promise.withResolvers<{ success: boolean }>()
    testState.favoritesStore.removeFavorite.mockReturnValueOnce(removal.promise)
    await wrapper.get('button[title="favorites.remove"]').trigger('click')
    active.value = false
    await flushPromises()
    active.value = true
    await flushPromises()
    removal.resolve({ success: true })
    await flushPromises()

    expect(testState.toastStore.success).not.toHaveBeenCalled()
    expect(testState.toastStore.error).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
  })

  it('prevents duplicate removal of one favorite while allowing another removal', async () => {
    const { wrapper, first, second } = await mountFavoriteEditors()
    const firstRemoval = Promise.withResolvers<{ success: boolean }>()
    const secondRemoval = Promise.withResolvers<{ success: boolean }>()
    testState.favoritesStore.removeFavorite.mockImplementation((id: string) =>
      id === first.id ? firstRemoval.promise : secondRemoval.promise
    )
    const [firstButton, secondButton] = wrapper.findAll<HTMLButtonElement>(
      'button[title="favorites.remove"]'
    )
    try {
      firstButton!.element.click()
      firstButton!.element.click()
      await flushPromises()
      expect.soft(testState.favoritesStore.removeFavorite).toHaveBeenCalledExactlyOnceWith(first.id)
      expect.soft(firstButton!.element.disabled).toBe(true)
      expect.soft(firstButton!.attributes('aria-busy')).toBe('true')
      expect.soft(secondButton!.element.disabled).toBe(false)

      secondButton!.element.click()
      await flushPromises()
      expect
        .soft(testState.favoritesStore.removeFavorite.mock.calls)
        .toEqual([[first.id], [second.id]])
      firstRemoval.resolve({ success: true })
      await flushPromises()
      expect.soft(firstButton!.element.disabled).toBe(false)
      expect.soft(secondButton!.element.disabled).toBe(true)
      secondRemoval.resolve({ success: true })
      await flushPromises()
      expect
        .soft(testState.toastStore.success.mock.calls)
        .toEqual([['favorites.removed'], ['favorites.removed']])
      expect.soft(testState.favoritesStore.fetchFolders).toHaveBeenCalledTimes(2)
      expect.soft(testState.favoritesStore.fetchTags).toHaveBeenCalledTimes(2)
    } finally {
      firstRemoval.resolve({ success: false })
      secondRemoval.resolve({ success: false })
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('releases a failed removal so the same favorite can be retried', async () => {
    const { wrapper, first } = await mountFavoriteEditors()
    const removal = Promise.withResolvers<{ success: boolean }>()
    const retry = Promise.withResolvers<{ success: boolean }>()
    testState.favoritesStore.removeFavorite
      .mockReturnValueOnce(removal.promise)
      .mockReturnValueOnce(retry.promise)
    const button = wrapper.get<HTMLButtonElement>('button[title="favorites.remove"]')
    try {
      button.element.click()
      await flushPromises()
      removal.resolve({ success: false })
      await flushPromises()
      expect(button.element.disabled).toBe(false)
      expect(button.attributes('aria-busy')).toBeUndefined()
      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')

      button.element.click()
      await flushPromises()
      expect(testState.favoritesStore.removeFavorite.mock.calls).toEqual([[first.id], [first.id]])
      expect(button.element.disabled).toBe(true)
      retry.resolve({ success: true })
      await flushPromises()
      expect(button.element.disabled).toBe(false)
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('favorites.removed')
    } finally {
      removal.resolve({ success: false })
      retry.resolve({ success: false })
      await flushPromises()
      wrapper.unmount()
    }
  })

  it.each([
    { reset: 'logout and login', success: true },
    { reset: 'logout and login', success: false },
    { reset: 'account change', success: true },
    { reset: 'account change', success: false },
  ])(
    'keeps a new removal locked after $reset when the old result is $success',
    async ({ reset, success }) => {
      const { wrapper } = await mountFavoriteEditors()
      const oldRemoval = Promise.withResolvers<{ success: boolean }>()
      const currentRemoval = Promise.withResolvers<{ success: boolean }>()
      testState.favoritesStore.removeFavorite
        .mockReturnValueOnce(oldRemoval.promise)
        .mockReturnValue(currentRemoval.promise)
      const button = () => wrapper.get<HTMLButtonElement>('button[title="favorites.remove"]')
      try {
        button().element.click()
        await flushPromises()
        if (reset === 'account change') {
          testState.authStore.user = { id: 'owner-two' }
        } else {
          testState.authStore.isAuthenticated = false
          await flushPromises()
          testState.authStore.isAuthenticated = true
        }
        await flushPromises()
        expect(button().element.disabled).toBe(false)
        button().element.click()
        await flushPromises()
        expect(testState.favoritesStore.removeFavorite).toHaveBeenCalledTimes(2)
        testState.favoritesStore.fetchFolders.mockClear()
        testState.favoritesStore.fetchTags.mockClear()

        oldRemoval.resolve({ success })
        await flushPromises()
        expect(button().element.disabled).toBe(true)
        expect(button().attributes('aria-busy')).toBe('true')
        button().element.click()
        await flushPromises()
        expect(testState.favoritesStore.removeFavorite).toHaveBeenCalledTimes(2)
        expect(testState.toastStore.success).not.toHaveBeenCalled()
        expect(testState.toastStore.error).not.toHaveBeenCalled()
        expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
        expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()

        currentRemoval.resolve({ success: true })
        await flushPromises()
        expect(button().element.disabled).toBe(false)
        expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('favorites.removed')
        expect(testState.favoritesStore.fetchFolders).toHaveBeenCalledTimes(1)
        expect(testState.favoritesStore.fetchTags).toHaveBeenCalledTimes(1)
      } finally {
        oldRemoval.resolve({ success: false })
        currentRemoval.resolve({ success: false })
        await flushPromises()
        wrapper.unmount()
      }
    }
  )

  it.each([
    { end: 'logout-event', success: true },
    { end: 'logout-event', success: false },
    { end: 'unmount', success: true },
    { end: 'unmount', success: false },
  ])('ignores a pending removal after $end (success=$success)', async ({ end, success }) => {
    const { wrapper } = await mountFavoriteEditors(true)
    const removal = Promise.withResolvers<{ success: boolean }>()
    testState.favoritesStore.removeFavorite.mockReturnValueOnce(removal.promise)
    try {
      await wrapper.get('button[title="favorites.remove"]').trigger('click')
      if (end === 'logout-event') window.dispatchEvent(new Event('auth:logout'))
      else wrapper.unmount()
      await flushPromises()
      removal.resolve({ success })
      await flushPromises()
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
      expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
    } finally {
      removal.resolve({ success: false })
      await flushPromises()
      if (end !== 'unmount') wrapper.unmount()
    }
  })

  it.each([
    { success: true, reopenIndex: 1 },
    { success: false, reopenIndex: 1 },
    { success: true, reopenIndex: 0 },
    { success: false, reopenIndex: 0 },
  ])(
    'ignores a closed editor save (success=$success) after reopening item $reopenIndex',
    async ({ success, reopenIndex }) => {
      const { wrapper, first, second, saveButton, open } = await mountFavoriteEditors()
      const pending = Promise.withResolvers<{ success: boolean; data: typeof first }>()
      testState.favoritesStore.updateFavorite.mockReturnValueOnce(pending.promise)
      try {
        await open(0)
        await saveButton().trigger('click')
        await wrapper.get('[data-testid="close-editor"]').trigger('click')
        await open(reopenIndex)
        expect.soft(saveButton().attributes('disabled')).toBeUndefined()

        pending.resolve({ success, data: first })
        await flushPromises()

        expect(wrapper.get('[data-testid="favorite-dialog"]').text()).toContain(
          reopenIndex === 0 ? first.post.title : second.post.title
        )
        expect(testState.toastStore.success).not.toHaveBeenCalled()
        expect(testState.toastStore.error).not.toHaveBeenCalled()
        expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()
        expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
        expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('lets a new editor save independently and keeps its loading state when the old save ends', async () => {
    const { wrapper, first, second, saveButton, open } = await mountFavoriteEditors()
    const oldSave = Promise.withResolvers<{ success: boolean; data: typeof first }>()
    const newSave = Promise.withResolvers<{ success: boolean; data: typeof second }>()
    testState.favoritesStore.updateFavorite
      .mockReturnValueOnce(oldSave.promise)
      .mockReturnValueOnce(newSave.promise)
    try {
      await open(0)
      await saveButton().trigger('click')
      await wrapper.get('[data-testid="close-editor"]').trigger('click')
      await open(1)
      await saveButton().trigger('click')
      expect.soft(testState.favoritesStore.updateFavorite).toHaveBeenCalledTimes(2)
      expect.soft(testState.favoritesStore.updateFavorite).toHaveBeenLastCalledWith(second.id, {
        folder_name: null,
        notes: null,
      })

      oldSave.resolve({ success: false, data: first })
      await flushPromises()
      expect.soft(saveButton().attributes('disabled')).toBeDefined()
      expect.soft(testState.toastStore.error).not.toHaveBeenCalled()
      expect.soft(testState.toastStore.success).not.toHaveBeenCalled()
      expect.soft(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()

      newSave.resolve({ success: true, data: second })
      await flushPromises()
      expect(wrapper.find('[data-testid="favorite-dialog"]').exists()).toBe(false)
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('favorites.updated')
      expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledExactlyOnceWith(true)
      expect(testState.favoritesStore.fetchFolders).toHaveBeenCalledOnce()
      expect(testState.favoritesStore.fetchTags).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    { end: 'logout', success: true },
    { end: 'logout', success: false },
    { end: 'logout-event', success: true },
    { end: 'logout-event', success: false },
    { end: 'unmount', success: true },
    { end: 'unmount', success: false },
    { end: 'deactivate', success: true },
    { end: 'deactivate', success: false },
  ])('ignores a pending save after $end (success=$success)', async ({ end, success }) => {
    const { wrapper, active, first, saveButton, open } = await mountFavoriteEditors(true)
    const pending = Promise.withResolvers<{ success: boolean; data: typeof first }>()
    testState.favoritesStore.updateFavorite.mockReturnValueOnce(pending.promise)
    try {
      await open(0)
      await saveButton().trigger('click')
      if (end === 'logout') testState.authStore.isAuthenticated = false
      else if (end === 'logout-event') window.dispatchEvent(new Event('auth:logout'))
      else if (end === 'unmount') wrapper.unmount()
      else active.value = false
      await flushPromises()
      pending.resolve({ success, data: first })
      await flushPromises()
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()
      expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
      expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
    } finally {
      if (end !== 'unmount') wrapper.unmount()
    }
  })

  it('keeps new favorite edits after an earlier save succeeds', async () => {
    const { wrapper, first, saveButton, open } = await mountFavoriteEditors()
    const pending = Promise.withResolvers<{ success: boolean }>()
    testState.favoritesStore.updateFavorite
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ success: true })

    try {
      await open(0)
      await wrapper.get('#favorite-notes').setValue('First note')
      await saveButton().trigger('click')
      await wrapper.get('#favorite-folder').setValue('New folder')
      await wrapper.get('#favorite-notes').setValue('New note')

      pending.resolve({ success: true })
      await flushPromises()

      expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledExactlyOnceWith(first.id, {
        folder_name: null,
        notes: 'First note',
      })
      expect(wrapper.get<HTMLInputElement>('#favorite-folder').element.value).toBe('New folder')
      expect(wrapper.get<HTMLTextAreaElement>('#favorite-notes').element.value).toBe('New note')
      expect(saveButton().attributes('disabled')).toBeUndefined()

      await saveButton().trigger('click')
      await flushPromises()

      expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledTimes(2)
      expect(testState.favoritesStore.updateFavorite).toHaveBeenLastCalledWith(first.id, {
        folder_name: 'New folder',
        notes: 'New note',
      })
      expect(wrapper.find('[data-testid="favorite-dialog"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([true, false])(
    'handles the current editor save normally (success=%s)',
    async (success) => {
      const { wrapper, first, saveButton, open } = await mountFavoriteEditors()
      testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success, data: first })
      try {
        await open(0)
        await saveButton().trigger('click')
        await flushPromises()
        expect(wrapper.find('[data-testid="favorite-dialog"]').exists()).toBe(!success)
        expect(testState.toastStore.success.mock.calls).toEqual(
          success ? [['favorites.updated']] : []
        )
        expect(testState.toastStore.error.mock.calls).toEqual(
          success ? [] : [['favorites.updateFailed']]
        )
        expect(testState.favoritesStore.fetchFavorites.mock.calls).toEqual(success ? [[true]] : [])
        expect(testState.favoritesStore.fetchFolders).toHaveBeenCalledTimes(success ? 1 : 0)
        expect(testState.favoritesStore.fetchTags).toHaveBeenCalledTimes(success ? 1 : 0)
        expect(
          wrapper
            .findAll('button')
            .find((button) => button.text().includes('common.save'))
            ?.attributes('disabled')
        ).toBeUndefined()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([
    {
      label: 'both edited fields',
      folderName: 'Local folder',
      notes: 'Local notes',
      expected: { folder_name: 'Local folder', notes: 'Local notes' },
    },
    {
      label: 'an edited folder and the fetched notes',
      folderName: 'Local folder',
      notes: null,
      expected: { folder_name: 'Local folder', notes: 'Remote notes' },
    },
    {
      label: 'a cleared note and the fetched folder',
      folderName: null,
      notes: '',
      expected: { folder_name: 'Remote folder', notes: null },
    },
    {
      label: 'the fetched values for untouched fields',
      folderName: null,
      notes: null,
      expected: { folder_name: 'Remote folder', notes: 'Remote notes' },
    },
  ])('keeps $label when favorite details arrive', async ({ folderName, notes, expected }) => {
    const { wrapper, first, saveButton, open } = await mountFavoriteEditors()
    testState.favoritesStore.items = [
      { ...first, folder_name: 'Original folder', notes: 'Original notes' },
    ]
    await flushPromises()
    const detail = Promise.withResolvers<typeof first & { folder_name: string; notes: string }>()
    testState.favoriteServiceGet.mockReturnValueOnce(detail.promise)
    testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success: true })

    await open(0)
    expect(saveButton().attributes('disabled')).toBeDefined()
    const folderInput = wrapper.get<HTMLInputElement>('#favorite-folder')
    const notesInput = wrapper.get<HTMLTextAreaElement>('#favorite-notes')
    expect(folderInput.element.disabled).toBe(false)
    expect(notesInput.element.disabled).toBe(false)
    if (folderName !== null) {
      await folderInput.setValue(folderName)
    }
    if (notes !== null) {
      await notesInput.setValue(notes)
    }

    detail.resolve({ ...first, folder_name: 'Remote folder', notes: 'Remote notes' })
    await flushPromises()
    expect(saveButton().attributes('disabled')).toBeUndefined()
    expect(folderInput.element.value).toBe(expected.folder_name ?? '')
    expect(notesInput.element.value).toBe(expected.notes ?? '')
    await saveButton().trigger('click')

    expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      first.id,
      expected
    )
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

  it.each([
    { label: 'favorites.allFolders', key: 'folder', value: 'New folder', metadata: 'fetchTags' },
    { label: 'favorites.allTags', key: 'tag', value: 'new-tag', metadata: 'fetchFolders' },
  ] as const)(
    'retains an early $key selection and fetches once after bootstrap',
    async ({ label, key, value, metadata }) => {
      const pendingMetadata = Promise.withResolvers<void>()
      testState.favoritesStore.folders = [{ folder_name: 'New folder', count: 1 }]
      testState.favoritesStore.tags = [{ tag: 'new-tag', count: 1 }]
      testState.favoritesStore[metadata].mockReturnValueOnce(pendingMetadata.promise)
      const wrapper = mount(FavoritesPage, { global: globalConfig })

      try {
        await flushPromises()
        const filter = wrapper.get<HTMLSelectElement>(`select[aria-label="${label}"]`)
        expect(filter.find(`option[value="${value}"]`).exists()).toBe(true)
        expect(filter.element.disabled).toBe(false)
        await filter.setValue(value)
        expect(testState.favoritesStore.setFilter).toHaveBeenCalledExactlyOnceWith(
          { folder: undefined, tag: undefined, [key]: value },
          false
        )
        expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()

        testState.resolveFreshAuthz()
        await flushPromises()
        expect(filter.element.disabled).toBe(false)
        expect(testState.favoritesStore.setFilter).toHaveBeenCalledTimes(1)
        expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()

        pendingMetadata.resolve()
        await flushPromises()
        expect(filter.element.disabled).toBe(false)
        expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
        expect(filter.element.value).toBe(value)
        expect(testState.favoritesStore.setFilter).toHaveBeenCalledTimes(1)
        expect(testState.favoritesStore.setFilter).toHaveBeenCalledWith(
          {
            folder: undefined,
            tag: undefined,
            [key]: value,
          },
          false
        )
      } finally {
        pendingMetadata.resolve()
        wrapper.unmount()
      }
    }
  )
})
