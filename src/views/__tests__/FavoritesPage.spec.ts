import { computed, defineComponent, h, KeepAlive, reactive, ref, toRefs, toValue } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { useRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { favoriteService, type FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

const testState = vi.hoisted(() => {
  let resolveFreshAuthz: ((value: boolean) => void) | null = null

  return {
    routerPush: vi.fn(),
    toastStore: {
      success: vi.fn(),
      error: vi.fn(),
    },
    authStore: {
      isAuthenticated: true,
      user: { id: 'alice' },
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
    useFavoritesStore: () => favoritesStore,
  }
})

vi.mock('@/api/favoriteService', () => ({
  favoriteService: {
    get: vi.fn(),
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

vi.mock('@/composables/useInfiniteScroll', () => ({
  useInfiniteScroll: vi.fn(),
}))

const stubFactories = vi.hoisted(() => ({
  controlButton: { name: 'ControlButton', template: '<button type="button"><slot /></button>' },
  pageHeroShell: { name: 'PageHeroShell', template: '<section><slot /></section>' },
  pageMetaChip: { name: 'PageMetaChip', template: '<span><slot /></span>' },
  pageMetaRow: { name: 'PageMetaRow', template: '<div><slot /></div>' },
  pageToolbar: { name: 'PageToolbar', template: '<div><slot /></div>' },
  button: { name: 'Button', template: '<button type="button"><slot /></button>' },
  dialog: { name: 'Dialog', template: '<div><slot /><slot name="footer" /></div>' },
  loadMoreSection: {
    name: 'LoadMoreSection',
    props: ['count', 'errorMessage'],
    emits: ['load-more'],
    template:
      '<button data-testid="load-more" :data-count="count" :data-error="errorMessage" @click="$emit(\'load-more\')">More</button>',
  },
  stateIndicator: {
    name: 'StateIndicator',
    props: ['variant'],
    emits: ['action'],
    template: '<button :data-state="variant" @click="$emit(\'action\')"><slot /></button>',
  },
  skeleton: { name: 'Skeleton', template: '<div />' },
  thumbnailImage: {
    name: 'ThumbnailImage',
    template: '<div><slot /><slot name="fallback" /></div>',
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
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({ default: stubFactories.loadMoreSection }))
vi.mock('@/components/ui/StateIndicator.vue', () => ({ default: stubFactories.stateIndicator }))
vi.mock('@/components/ui/Skeleton.vue', () => ({ default: stubFactories.skeleton }))
vi.mock('@/components/ui/ThumbnailImage.vue', () => ({ default: stubFactories.thumbnailImage }))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: stubFactories.animatedIcon }))
vi.mock('@/components/profile/ProfilePostPreviewCard.vue', () => ({
  default: {
    props: ['preview'],
    template:
      '<article class="favorite-preview-stub">{{ preview.title }}<slot name="actions" /></article>',
  },
}))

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

describe('FavoritesPage', () => {
  beforeEach(() => {
    const router = useRouter()
    router.currentRoute.value = { ...router.currentRoute.value, fullPath: '/favorites' }
    testState.routerPush.mockReset()
    testState.toastStore.success.mockReset()
    testState.toastStore.error.mockReset()

    testState.authStore.isAuthenticated = true
    testState.authStore.user.id = 'alice'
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
    testState.favoritesStore.currentFolder = undefined
    testState.favoritesStore.currentTag = undefined
    testState.favoritesStore.isLoading = false
    testState.favoritesStore.error = null
    testState.favoritesStore.total = 0
    testState.favoritesStore.hasMore = false
    testState.favoritesStore.fetchFavorites.mockClear()
    testState.favoritesStore.fetchFavorites.mockResolvedValue(true)
    testState.favoritesStore.fetchFolders.mockClear()
    testState.favoritesStore.fetchTags.mockClear()
    testState.favoritesStore.loadMore.mockReset()
    testState.favoritesStore.loadMore.mockResolvedValue(false)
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
    vi.mocked(favoriteService.get).mockReset()
  })

  it.each([undefined, 'stale list note'])(
    'saves just the folder after detail loading fails (list note: %s)',
    async (notes) => {
      testState.favoritesStore.items = [{ ...editorFavorite, notes }]
      vi.mocked(favoriteService.get).mockRejectedValueOnce(new Error('Unavailable'))
      testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success: true })
      const wrapper = await mountReadyFavorites()
      await wrapper.get('button[aria-label="common.edit"]').trigger('click')
      await flushPromises()
      expect(testState.toastStore.error).toHaveBeenCalledWith('favorites.loadDetailFailed')

      await wrapper.get('#favorite-folder').setValue('  work  ')
      const save = wrapper.findAll('button').find((button) => button.text() === 'common.save')!
      await save.trigger('click')
      expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledExactlyOnceWith(
        editorFavorite.id,
        { folder_name: 'work' }
      )
    }
  )

  it('skips untouched or reverted edits and submits explicit clears with other changes', async () => {
    testState.favoritesStore.items = [editorFavorite]
    vi.mocked(favoriteService.get).mockResolvedValueOnce({
      ...editorFavorite,
      folder_name: 'work',
      notes: 'keep',
    })
    testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success: true })
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[aria-label="common.edit"]').trigger('click')
    await flushPromises()
    const save = wrapper.findAll('button').find((button) => button.text() === 'common.save')!
    expect(save.element.disabled).toBe(true)
    const notes = wrapper.get('#favorite-notes')
    await notes.setValue('temporary')
    await notes.setValue('  keep  ')
    await save.trigger('click')
    expect(testState.favoritesStore.updateFavorite).not.toHaveBeenCalled()

    await notes.setValue('')
    await wrapper.get('#favorite-folder').setValue('new')
    await save.trigger('click')
    expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      editorFavorite.id,
      { folder_name: 'new', notes: null }
    )
  })

  it('clears explicit nulls, retains omitted fields and protects a pending save until retry', async () => {
    testState.favoritesStore.items = [
      { ...editorFavorite, folder_name: 'list folder', notes: 'old' },
    ]
    vi.mocked(favoriteService.get).mockResolvedValueOnce({ ...editorFavorite, notes: null })
    const save = Promise.withResolvers<{ success: boolean }>()
    testState.favoritesStore.updateFavorite.mockReturnValueOnce(save.promise)
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[aria-label="common.edit"]').trigger('click')
    await flushPromises()

    const folder = wrapper.get<HTMLInputElement>('#favorite-folder')
    const notes = wrapper.get<HTMLTextAreaElement>('#favorite-notes')
    expect(folder.element.value).toBe('list folder')
    expect(notes.element.value).toBe('')
    await notes.setValue('new note')
    const saveButton = wrapper.findAll('button').find((button) => button.text() === 'common.save')
    await saveButton?.trigger('click')
    expect(folder.element.readOnly).toBe(true)
    expect(notes.element.readOnly).toBe(true)
    save.resolve({ success: false })
    await flushPromises()
    expect(folder.element.readOnly).toBe(false)
    expect(notes.element.readOnly).toBe(false)
    expect(notes.element.value).toBe('new note')
    expect(testState.toastStore.error).toHaveBeenCalledWith('favorites.updateFailed')
    testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success: true })
    await saveButton?.trigger('click')
    expect(testState.favoritesStore.updateFavorite.mock.calls).toEqual([
      [editorFavorite.id, { notes: 'new note' }],
      [editorFavorite.id, { notes: 'new note' }],
    ])
  })

  it.each([
    { field: 'notes', draft: 'my note', folderName: 'remote folder', notes: 'my note' },
    { field: 'folder', draft: '', folderName: '', notes: 'remote note' },
  ])('keeps edits to $field while loading the other field', async (scenario) => {
    testState.favoritesStore.items = [editorFavorite]
    const detail = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.get).mockReturnValueOnce(detail.promise)
    testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success: true })
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[aria-label="common.edit"]').trigger('click')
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
    expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      editorFavorite.id,
      scenario.field === 'folder' ? { folder_name: null } : { notes: scenario.notes }
    )
  })

  it('keeps the editor form when details belong to a different post', async () => {
    testState.favoritesStore.items = [
      { ...editorFavorite, folder_name: 'list folder', notes: 'list note' },
    ]
    const detail = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.get).mockReturnValueOnce(detail.promise)
    const wrapper = await mountReadyFavorites()
    await wrapper.get('button[aria-label="common.edit"]').trigger('click')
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
    testState.favoritesStore.updateFavorite.mockResolvedValueOnce({ success: true })
    await saveButton?.trigger('click')
    expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      editorFavorite.id,
      { notes: 'my draft' }
    )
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
    await wrapper.get('button[aria-label="common.edit"]').trigger('click')
    await flushPromises()

    expect(wrapper.get<HTMLTextAreaElement>('#favorite-notes').element.value).toBe('loaded note')
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('ignores stale favorite detail responses after switching the editor target', async () => {
    testState.favoritesStore.items = createFavorites(2)
    let resolveFirst: ((value: unknown) => void) | undefined
    const firstDetail = new Promise((resolve) => {
      resolveFirst = resolve
    })
    let resolveSecond: ((value: unknown) => void) | undefined
    vi.mocked(favoriteService.get)
      .mockReturnValueOnce(firstDetail as never)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSecond = resolve
        }) as never
      )
    const wrapper = await mountReadyFavorites()
    const editButtons = wrapper.findAll('button[aria-label="common.edit"]')
    expect(editButtons).toHaveLength(2)
    await editButtons[0]!.trigger('click')
    await editButtons[1]!.trigger('click')
    resolveSecond?.({ ...testState.favoritesStore.items[1], notes: 'current' })
    await flushPromises()
    resolveFirst?.({ ...testState.favoritesStore.items[0], notes: 'stale' })
    await flushPromises()

    expect(
      (wrapper.vm as unknown as { editingFavorite: { id: string; notes?: string } }).editingFavorite
        .id
    ).toBe('favorite-2')
    expect((wrapper.vm as unknown as { favoriteForm: { notes: string } }).favoriteForm.notes).toBe(
      'current'
    )
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('cancels favorite detail loading when the editor closes or unmounts', async () => {
    testState.favoritesStore.items = createFavorites(1)
    const rejectDetails: Array<(reason?: unknown) => void> = []
    vi.mocked(favoriteService.get).mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectDetails.push(reject)
        }) as never
    )
    const wrapper = await mountReadyFavorites()
    await wrapper.find('button[aria-label="common.edit"]').trigger('click')
    const closeRequestConfig = vi.mocked(favoriteService.get).mock.calls[0]?.[1]
    expect(closeRequestConfig?.signal).toBeInstanceOf(AbortSignal)
    const cancelButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'common.cancel')
    expect(cancelButton).toBeDefined()
    await cancelButton!.trigger('click')
    rejectDetails[0]?.(new Error('aborted'))
    await flushPromises()

    expect(closeRequestConfig?.signal?.aborted).toBe(true)
    await wrapper.find('button[aria-label="common.edit"]').trigger('click')
    const unmountRequestConfig = vi.mocked(favoriteService.get).mock.calls[1]?.[1]
    wrapper.unmount()
    rejectDetails[1]?.(new Error('aborted'))
    await flushPromises()

    expect(unmountRequestConfig?.signal?.aborted).toBe(true)
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('clears and invalidates favorite detail when authentication is lost', async () => {
    testState.favoritesStore.items = createFavorites(1)
    let resolveDetail: ((value: unknown) => void) | undefined
    vi.mocked(favoriteService.get).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDetail = resolve
      }) as never
    )
    const wrapper = await mountReadyFavorites()
    await wrapper.find('button[aria-label="common.edit"]').trigger('click')
    const requestConfig = vi.mocked(favoriteService.get).mock.calls[0]?.[1]

    window.dispatchEvent(new Event('auth:logout'))
    testState.authStore.isAuthenticated = false
    await flushPromises()
    testState.authStore.isAuthenticated = true
    await Promise.resolve()
    testState.resolveFreshAuthz()
    await flushPromises()
    resolveDetail?.({ ...testState.favoritesStore.items[0], notes: 'stale session notes' })
    await flushPromises()

    const pageState = wrapper.vm as unknown as {
      showEditDialog: boolean
      editingFavorite: unknown
      favoriteForm: { notes: string; folderName: string }
    }
    expect(requestConfig?.signal?.aborted).toBe(true)
    expect(pageState.showEditDialog).toBe(false)
    expect(pageState.editingFavorite).toBeNull()
    expect(pageState.favoriteForm).toEqual({ folderName: '', notes: '' })
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('ignores a favorite save response after the editor is canceled', async () => {
    testState.favoritesStore.items = createFavorites(1)
    let resolveSave: ((result: { success: boolean; data?: unknown }) => void) | undefined
    vi.mocked(favoriteService.get).mockResolvedValueOnce({
      ...testState.favoritesStore.items[0],
      notes: 'loaded notes',
    } as never)
    testState.favoritesStore.updateFavorite.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )
    const wrapper = await mountReadyFavorites()
    await wrapper.find('button[aria-label="common.edit"]').trigger('click')
    await flushPromises()

    await wrapper.get('#favorite-notes').setValue('edited notes')
    const saveButton = wrapper.findAll('button').find((button) => button.text() === 'common.save')
    expect(saveButton).toBeDefined()
    await saveButton!.trigger('click')
    const cancelButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'common.cancel')
    expect(cancelButton).toBeDefined()
    await cancelButton!.trigger('click')
    resolveSave?.({ success: true, data: testState.favoritesStore.items[0] })
    await flushPromises()

    expect(testState.favoritesStore.updateFavorite).toHaveBeenCalledTimes(1)
    expect(testState.toastStore.success).not.toHaveBeenCalledWith('favorites.updated')
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
  })

  it('waits for auth bootstrap before loading protected favorites data', async () => {
    const wrapper = mount(FavoritesPage, {
      global: globalConfig,
    })

    await Promise.resolve()

    expect(testState.authStore.ensureAuthInitialized).toHaveBeenCalledTimes(1)
    expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledWith('authenticated')
    expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()
    expect(wrapper.find('.posts-grid').exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(false)

    testState.resolveFreshAuthz()
    await flushPromises()

    expect(testState.favoritesStore.fetchFolders).toHaveBeenCalledTimes(1)
    expect(testState.favoritesStore.fetchTags).toHaveBeenCalledTimes(1)
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledWith(true)
    expect(wrapper.find('.posts-grid').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'StateIndicator' }).attributes('description')).toBe(
      'favorites.empty'
    )
  })

  it('restarts the protected favorites bootstrap when the authenticated owner changes', async () => {
    const wrapper = await mountReadyFavorites()
    testState.favoritesStore.items = createFavorites(1)
    testState.favoritesStore.$reset.mockImplementation(() => {
      testState.favoritesStore.items = []
    })

    testState.authStore.user.id = 'bob'
    await flushPromises()

    expect(testState.authStore.isAuthenticated).toBe(true)
    expect(testState.favoritesStore.$reset).toHaveBeenCalledOnce()
    expect(testState.authStore.ensureFreshAuthz).toHaveBeenCalledTimes(2)
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.posts-grid').exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(false)

    testState.resolveFreshAuthz()
    await flushPromises()

    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(2)
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenLastCalledWith(true)
    wrapper.unmount()
  })

  it('restarts a pending bootstrap after deactivation without stale cleanup clearing it', async () => {
    const authzResolvers: Array<(ready: boolean) => void> = []
    testState.authStore.ensureFreshAuthz.mockImplementation(
      () => new Promise<boolean>((resolve) => authzResolvers.push(resolve))
    )

    const visible = ref(true)
    const CachedHost = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(FavoritesPage) : null) }),
    })
    const wrapper = mount(CachedHost, { global: globalConfig })
    await flushPromises()
    expect(authzResolvers).toHaveLength(1)

    visible.value = false
    await flushPromises()
    visible.value = true
    await flushPromises()

    expect(authzResolvers).toHaveLength(2)
    const pageState = wrapper.findComponent(FavoritesPage).vm as unknown as {
      isBootstrapping: boolean
    }
    expect(pageState.isBootstrapping).toBe(true)

    authzResolvers[0]?.(false)
    await flushPromises()

    expect(testState.favoritesStore.$reset).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFolders).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchTags).not.toHaveBeenCalled()
    expect(testState.favoritesStore.fetchFavorites).not.toHaveBeenCalled()
    expect(pageState.isBootstrapping).toBe(true)

    authzResolvers[1]?.(true)
    await flushPromises()

    expect(testState.favoritesStore.fetchFolders).toHaveBeenCalledOnce()
    expect(testState.favoritesStore.fetchTags).toHaveBeenCalledOnce()
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledOnce()
    expect(pageState.isBootstrapping).toBe(false)
    wrapper.unmount()
  })

  it('resets favorites state immediately when auth becomes unavailable', async () => {
    mount(FavoritesPage, {
      global: globalConfig,
    })

    testState.authStore.isAuthenticated = false
    await flushPromises()

    expect(testState.favoritesStore.$reset).toHaveBeenCalled()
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

  it('pauses automatic paging and retries in place without losing loaded favorites', async () => {
    const store = testState.favoritesStore
    store.items = createFavorites(20)
    store.hasMore = true
    store.loadMore
      .mockImplementationOnce(async () => {
        store.error = 'favorite.error.fetchFailed'
        return false
      })
      .mockImplementationOnce(async () => {
        store.error = null
        store.items.push(...createFavorites(20, 21))
        return true
      })
    const wrapper = await mountReadyFavorites()
    const enabled = vi.mocked(useInfiniteScroll).mock.lastCall?.[2]?.enabled
    const button = wrapper.get('[data-testid="load-more"]')
    expect(toValue(enabled)).toBe(true)

    await button.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.favorite-preview-stub')).toHaveLength(20)
    expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
    expect(toValue(enabled)).toBe(false)

    await button.trigger('click')
    await flushPromises()
    expect(store.loadMore).toHaveBeenCalledTimes(2)
    expect(store.fetchFavorites).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.favorite-preview-stub')).toHaveLength(40)
    expect(button.attributes('data-error')).toBeUndefined()
    expect(toValue(enabled)).toBe(true)
  })

  it('keeps first-page retry when a failed refresh clears the cursor', async () => {
    testState.favoritesStore.items = createFavorites(20)
    const wrapper = await mountReadyFavorites()
    testState.favoritesStore.error = 'favorite.error.fetchFailed'
    await flushPromises()

    expect(wrapper.find('[data-testid="load-more"]').exists()).toBe(false)
    await wrapper.get('[data-state="error"]').trigger('click')
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenCalledTimes(2)
    expect(testState.favoritesStore.fetchFavorites).toHaveBeenLastCalledWith(true)
  })

  it('keeps the page retry available when the last loaded favorite is removed', async () => {
    testState.favoritesStore.items = createFavorites(1)
    testState.favoritesStore.hasMore = true
    const wrapper = await mountReadyFavorites()
    testState.favoritesStore.items = []
    testState.favoritesStore.error = 'favorite.error.fetchFailed'
    await flushPromises()

    expect(wrapper.find('[data-state]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="load-more"]').attributes('data-error')).toBe(
      'journal.browse.moreRetryHint'
    )
  })

  it('reveals already loaded items before offering a page retry', async () => {
    testState.favoritesStore.items = createFavorites(60)
    testState.favoritesStore.hasMore = true
    const wrapper = await mountReadyFavorites()
    testState.favoritesStore.error = 'favorite.error.fetchFailed'
    await flushPromises()
    const button = wrapper.get('[data-testid="load-more"]')
    expect(button.attributes('data-error')).toBeUndefined()

    await button.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.favorite-preview-stub')).toHaveLength(40)
    expect(button.attributes('data-error')).toBeUndefined()
    await button.trigger('click')
    expect(wrapper.findAll('.favorite-preview-stub')).toHaveLength(60)
    expect(testState.favoritesStore.loadMore).not.toHaveBeenCalled()
    expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
  })

  it.each(['owner', 'session', 'unmount', 'reactivate'])(
    'ignores a pending removal after a change to %s',
    async (change) => {
      const store = testState.favoritesStore
      store.items = createFavorites(1)
      const removal = Promise.withResolvers<{ success: boolean }>()
      store.removeFavorite.mockReturnValueOnce(removal.promise)
      const visible = ref(true)
      const wrapper = mount(
        defineComponent({
          setup: () => () =>
            h(KeepAlive, null, { default: () => (visible.value ? h(FavoritesPage) : null) }),
        }),
        { global: globalConfig }
      )
      await flushPromises()
      testState.resolveFreshAuthz()
      await flushPromises()
      await wrapper.get('button[aria-label="favorites.remove"]').trigger('click')
      expect(store.removeFavorite).toHaveBeenCalledWith('favorite-1')

      if (change === 'owner') {
        testState.authStore.user.id = 'bob'
      } else if (change === 'session') {
        transitionAuthSessionScope('alice')
      } else if (change === 'unmount') {
        wrapper.unmount()
      } else {
        visible.value = false
        await flushPromises()
        visible.value = true
      }
      await flushPromises()
      testState.authStore.ensureFreshAuthz.mockClear()
      removal.resolve({ success: change === 'unmount' || change === 'reactivate' })
      await flushPromises()
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.authStore.ensureFreshAuthz).not.toHaveBeenCalled()
    }
  )

  it('ignores repeated removal of a pending row and refreshes metadata once', async () => {
    const store = testState.favoritesStore
    store.items = createFavorites(2)
    const removal = Promise.withResolvers<{ success: boolean }>()
    store.removeFavorite.mockReturnValue(removal.promise)
    const wrapper = await mountReadyFavorites()
    const selector = 'button[aria-label="favorites.remove"]'
    const buttons = wrapper.findAll(selector)
    const first = wrapper.get(selector)

    await Promise.all([first.trigger('click'), first.trigger('click')])
    expect(first.attributes('disabled')).toBeDefined()
    expect(buttons[1]?.attributes('disabled')).toBeUndefined()
    expect(store.removeFavorite).toHaveBeenCalledExactlyOnceWith('favorite-1')

    removal.resolve({ success: true })
    await flushPromises()
    expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('favorites.removed')
    testState.resolveFreshAuthz()
    await flushPromises()
    expect(store.fetchFolders).toHaveBeenCalledTimes(2)
    expect(store.fetchTags).toHaveBeenCalledTimes(2)
  })

  it('enables retry after a failed removal', async () => {
    const store = testState.favoritesStore
    store.items = createFavorites(1)
    const failure = Promise.withResolvers<{ success: boolean }>()
    const retry = Promise.withResolvers<{ success: boolean }>()
    store.removeFavorite.mockReturnValueOnce(failure.promise).mockReturnValueOnce(retry.promise)
    const wrapper = await mountReadyFavorites()
    const button = wrapper.get('button[aria-label="favorites.remove"]')

    await button.trigger('click')
    failure.resolve({ success: false })
    await flushPromises()
    expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(button.attributes('disabled')).toBeUndefined()

    await button.trigger('click')
    expect(store.removeFavorite.mock.calls).toEqual([['favorite-1'], ['favorite-1']])
    retry.resolve({ success: true })
    await flushPromises()
    expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('favorites.removed')
  })

  it('keeps the new session removal pending when the old request settles', async () => {
    const store = testState.favoritesStore
    store.items = createFavorites(1)
    const oldRemoval = Promise.withResolvers<{ success: boolean }>()
    const currentRemoval = Promise.withResolvers<{ success: boolean }>()
    store.removeFavorite
      .mockReturnValueOnce(oldRemoval.promise)
      .mockReturnValueOnce(currentRemoval.promise)
    const wrapper = await mountReadyFavorites()
    const button = wrapper.get('button[aria-label="favorites.remove"]')
    await button.trigger('click')

    transitionAuthSessionScope('alice')
    await flushPromises()
    expect(button.attributes('disabled')).toBeUndefined()
    await button.trigger('click')
    expect(store.removeFavorite.mock.calls).toEqual([['favorite-1'], ['favorite-1']])

    oldRemoval.resolve({ success: true })
    await flushPromises()
    expect(button.attributes('disabled')).toBeDefined()
    expect(testState.toastStore.success).not.toHaveBeenCalled()

    currentRemoval.resolve({ success: true })
    await flushPromises()
    expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('favorites.removed')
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

    for (const button of wrapper.findAll('button[aria-label="favorites.remove"]')) {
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
    await wrapper.get('button[aria-label="favorites.remove"]').trigger('click')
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

  it('shows the cached filters and waits for bootstrap before allowing changes', async () => {
    const store = testState.favoritesStore
    store.items = createFavorites(1)
    store.folders = [{ folder_name: 'work', count: 1 }]
    store.tags = [{ tag: 'later', count: 1 }]
    store.currentFolder = 'work'
    store.currentTag = 'later'
    const pending = Promise.withResolvers<boolean>()
    store.fetchFavorites.mockReturnValueOnce(pending.promise)
    const wrapper = mount(FavoritesPage, { global: globalConfig })
    await flushPromises()
    const filters = wrapper.findAll('select')
    expect(filters.map(({ element }) => element.value)).toEqual(['work', 'later'])
    expect(filters.every(({ element }) => element.disabled)).toBe(true)

    testState.resolveFreshAuthz()
    await flushPromises()
    expect(filters.every(({ element }) => element.disabled)).toBe(true)
    pending.resolve(true)
    await flushPromises()
    expect(filters.every(({ element }) => !element.disabled)).toBe(true)
    expect(store.setFilter).not.toHaveBeenCalled()
    await wrapper.get('select[aria-label="favorites.allFolders"]').setValue('')
    expect(store.setFilter).toHaveBeenCalledWith({ folder: undefined, tag: 'later' })
  })

  it.each(['switch', 'logout'])('discards both filters after account %s', async (change) => {
    const store = testState.favoritesStore
    store.folders = [{ folder_name: 'work', count: 1 }]
    store.tags = [{ tag: 'later', count: 1 }]
    const wrapper = await mountReadyFavorites()
    await wrapper.get('select[aria-label="favorites.allFolders"]').setValue('work')
    await wrapper.get('select[aria-label="favorites.allTags"]').setValue('later')
    expect(store.setFilter).toHaveBeenLastCalledWith({ folder: 'work', tag: 'later' })

    if (change === 'logout') {
      testState.authStore.isAuthenticated = false
      await flushPromises()
    }
    testState.authStore.user.id = 'bob'
    testState.authStore.isAuthenticated = true
    await flushPromises()
    testState.resolveFreshAuthz()
    await flushPromises()
    expect(store.setFilter).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('select').map(({ element }) => element.value)).toEqual(['', ''])
    await wrapper.get('select[aria-label="favorites.allFolders"]').setValue('work')
    expect(store.setFilter).toHaveBeenLastCalledWith({ folder: 'work', tag: undefined })
  })

  it.each(['folder', 'tag', 'route', 'owner'] as const)(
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
      } else if (change === 'owner') {
        testState.authStore.user.id = 'bob'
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
})
