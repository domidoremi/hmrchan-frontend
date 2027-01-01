import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, h, reactive, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FavoriteCheckResponse, FavoriteResponse } from '@/api/favoriteService'
import ToastContainer from '@/components/ui/ToastContainer.vue'
import { useFavoritesStore } from '@/stores/favorites'
import { useToastStore } from '@/stores/toast'
import { assertUuidV7String } from '@/types/publicId'
import { useJournalSaveScope } from '../context'
import {
  createJournalFeedbackAdapter,
  journalFavoriteFeedback,
  notifyFavoriteChange,
  notifyFavoriteStatus,
} from '../feedback'
import type { JournalPost } from '../models'
import type { JournalRuntime } from '../runtime'
import { useJournalDialogs } from '../useJournalDialogs'
import { prepareJournalDialogHost } from './journalDialogHost'
import { createJournalTestI18n } from './journalTestI18n'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'owner' }, isAuthenticated: true },
  favoriteApi: {
    check: vi.fn<() => Promise<FavoriteCheckResponse>>(),
    create: vi.fn<() => Promise<FavoriteResponse>>(),
    removeByPostId: vi.fn<() => Promise<FavoriteResponse | undefined>>(),
  },
  getPost: vi.fn(),
}))

vi.mock('@/api/favoriteService', () => ({ favoriteService: mocks.favoriteApi }))
vi.mock('@/stores', () => ({
  useFavoritesStore: () => useFavoritesStore(),
  useAuthStore: () => mocks.auth,
  useToastStore: () => useToastStore(),
  useThemeStore: () => ({ resolvedTheme: shallowRef('light') }),
  useSettingsStore: () => ({
    settings: shallowRef({ appearancePreset: 'apple-native' }),
    motionMode: shallowRef('full'),
  }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, fullPath: '/explore' }),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/services/authSurface', () => ({
  ensureAuthStoreLoaded: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/api/postService', () => ({ postService: { getPost: mocks.getPost } }))
vi.mock('@/api/searchService', () => ({ searchService: {} }))
vi.mock('@/api/authorService', () => ({ authorService: {} }))
vi.mock('../models', () => ({ postModel: (post: JournalPost) => post, platforms: { x: 'X' } }))

const postId = assertUuidV7String('019ab001-0000-7000-8000-000000000001')
const favorite: FavoriteResponse = {
  id: assertUuidV7String('019ab001-0000-7000-8000-000000000002'),
  post_id: postId,
  created_at: '2026-12-11T00:00:00.000Z',
}
const post: JournalPost = {
  id: postId,
  title: 'A journal post',
  text: 'Full post content',
  image: null,
  author: 'Author',
  authorId: null,
  avatar: '/avatar.webp',
  time: 'Today',
  likes: null,
  platform: 'x',
  type: 'Text',
  tags: [],
}

let pinia: Pinia
let wrapper: VueWrapper | undefined
let dialogs: ReturnType<typeof useJournalDialogs>
let saves: ReturnType<typeof useJournalSaveScope>
let favorites: ReturnType<typeof useFavoritesStore>
let feedback: ReturnType<typeof createJournalFeedbackAdapter>
let favoriteChanges: Array<{ id: string; saved: boolean }>
const toast = vi.fn<JournalRuntime['UI']['toast']>()
const recordFavoriteChange = (event: Event) => {
  const { id, saved } = (event as CustomEvent<{ id: string; saved: boolean }>).detail
  favoriteChanges.push({ id, saved })
}
const escape = (value: unknown) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

beforeEach(() => {
  vi.clearAllMocks()
  for (const mock of Object.values(mocks.favoriteApi)) mock.mockReset()
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true })
  mocks.getPost.mockReset().mockResolvedValue(post)
  mocks.favoriteApi.create.mockResolvedValue(favorite)
  mocks.favoriteApi.removeByPostId.mockResolvedValue(favorite)
  pinia = createPinia()
  setActivePinia(pinia)
  favorites = useFavoritesStore()
  feedback = createJournalFeedbackAdapter(useToastStore())
  favoriteChanges = []
  const { dialog, content } = prepareJournalDialogHost()
  const runtime = {
    UI: {
      escape,
      icon: () => '<svg></svg>',
      toast,
      closeDialog: () => dialog.close(),
      openDialog: (html: string, className: string) => {
        document.dispatchEvent(new Event('dialogwillchange'))
        dialog.className = className
        content.innerHTML = html
        dialog.showModal()
      },
    },
    Experience: { savedFeedback: vi.fn() },
  } as unknown as JournalRuntime
  wrapper = mount(
    defineComponent({
      setup() {
        saves = useJournalSaveScope(() => mocks.auth.user?.id, feedback.dismissFavorite)
        dialogs = useJournalDialogs(shallowRef(runtime), saves)
        return () => h('div')
      },
    }),
    { global: { plugins: [pinia, createJournalTestI18n()] } }
  )
  document.addEventListener('journalfavoritechange', recordFavoriteChange)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  feedback.dispose()
  disposePinia(pinia)
  document.removeEventListener('journalfavoritechange', recordFavoriteChange)
  document.body.innerHTML = ''
})

function saveButton() {
  const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')
  if (!button) throw new Error('Expected a journal dialog save button')
  return button
}

describe('journal dialog favorite request ordering', () => {
  it.each([false, true])(
    'returns focus after undo unless the reader moved it (moved: %s)',
    async (moved) => {
      const presenter = mount(ToastContainer, {
        global: { plugins: [pinia, createJournalTestI18n()] },
      })
      try {
        toast.mockImplementationOnce(feedback.show)
        favorites.items = [favorite]
        mocks.favoriteApi.check.mockResolvedValue({ is_favorited: true })
        await dialogs.openPost(post)
        const source = saveButton()
        source.getClientRects = () => [new DOMRect(0, 0, 48, 48)] as unknown as DOMRectList
        source.focus()
        source.click()
        await flushPromises()
        const undo = document.querySelector<HTMLButtonElement>('dialog .toast-card__action')!
        const restore = Promise.withResolvers<FavoriteResponse>()
        mocks.favoriteApi.create.mockReturnValueOnce(restore.promise)
        undo.focus()
        undo.click()
        await flushPromises()
        expect(mocks.favoriteApi.create).toHaveBeenCalledOnce()
        const close = document.querySelector<HTMLButtonElement>('dialog [data-close]')!
        if (moved) close.focus()
        restore.resolve(favorite)
        await flushPromises()

        expect(useToastStore().toasts).toHaveLength(0)
        expect(saveButton().getAttribute('aria-pressed')).toBe('true')
        expect(document.activeElement).toBe(moved ? close : source)
      } finally {
        presenter.unmount()
      }
    }
  )

  async function removeFromDialog() {
    favorites.items = [{ ...favorite, notes: 'Earlier note' }]
    mocks.favoriteApi.check.mockResolvedValue({ is_favorited: true })
    await dialogs.openPost(post)
    saveButton().click()
    await flushPromises()
    const undo = toast.mock.lastCall?.[1]
    if (!undo) throw new Error('Missing favorite removal undo')
    return undo
  }

  it('does not restore earlier notes after a new save and removal in another view', async () => {
    const undo = await removeFromDialog()
    notifyFavoriteChange(postId.toUpperCase(), true)
    notifyFavoriteChange(postId.toUpperCase(), false)
    await undo.run()

    expect(mocks.favoriteApi.create).not.toHaveBeenCalled()
    expect(saveButton().getAttribute('aria-pressed')).toBe('false')
  })

  it('does not overwrite a newer confirmation when a dialog undo finishes late', async () => {
    const undo = await removeFromDialog()
    const restore = Promise.withResolvers<FavoriteResponse>()
    mocks.favoriteApi.create.mockReturnValueOnce(restore.promise)
    const undoing = undo.run()
    expect(mocks.favoriteApi.create).toHaveBeenCalledOnce()
    notifyFavoriteChange(postId.toUpperCase(), false)
    restore.resolve(favorite)
    await undoing

    expect(favoriteChanges.at(-1)).toEqual({ id: postId.toUpperCase(), saved: false })
    expect(saveButton().getAttribute('aria-pressed')).toBe('false')
    expect(saveButton().hasAttribute('aria-busy')).toBe(false)
  })

  it('keeps the undo available across status reads and changes to other posts', async () => {
    const undo = await removeFromDialog()
    notifyFavoriteStatus(postId, false)
    notifyFavoriteChange('019ab001-0000-7000-8000-000000000004', true)
    await undo.run()

    expect(mocks.favoriteApi.create).toHaveBeenCalledOnce()
    expect(saveButton().getAttribute('aria-pressed')).toBe('true')
  })

  it('shares the busy state with a card saving the same post', async () => {
    mocks.favoriteApi.check.mockResolvedValue({ is_favorited: false })
    await dialogs.openPost(post)
    saves.pending.add(postId)
    expect(saveButton().getAttribute('aria-busy')).toBe('true')
    saveButton().click()
    await flushPromises()
    expect(mocks.favoriteApi.create).not.toHaveBeenCalled()
    saves.pending.delete(postId)
    expect(saveButton().hasAttribute('aria-busy')).toBe(false)
  })

  it('does not offer undo for an addition superseded before its response', async () => {
    const created = Promise.withResolvers<FavoriteResponse>()
    mocks.favoriteApi.check.mockResolvedValue({ is_favorited: false })
    mocks.favoriteApi.create.mockReturnValueOnce(created.promise)
    await dialogs.openPost(post)
    saveButton().click()
    await flushPromises()
    expect(mocks.favoriteApi.create).toHaveBeenCalledOnce()
    notifyFavoriteChange(postId.toUpperCase(), false)
    created.resolve(favorite)
    await flushPromises()
    expect(toast).not.toHaveBeenCalled()
    expect(saveButton().getAttribute('aria-pressed')).toBe('false')
    expect(saveButton().hasAttribute('aria-busy')).toBe(false)
  })

  it('keeps the folder, notes and tags through partial removal and restore receipts', async () => {
    const metadata = { folder_name: 'Tour', tags: ['live'], notes: 'Start at 12:30' }
    const preview = { id: postId, title: 'On stage' }
    favorites.items = [{ ...favorite, ...metadata, post: preview }]
    favorites.setFilter({ folder: 'Tour', tag: 'live' }, false)
    mocks.favoriteApi.check.mockResolvedValue({ is_favorited: true })
    mocks.favoriteApi.removeByPostId.mockResolvedValue({
      ...favorite,
      id: assertUuidV7String(favorite.id.toUpperCase()),
    })
    const restored = { ...favorite, id: assertUuidV7String('019ab001-0000-7000-8000-000000000003') }
    mocks.favoriteApi.create.mockResolvedValue(restored)

    await dialogs.openPost(post)
    saveButton().click()
    await flushPromises()
    expect(favorites.items).toEqual([])
    const undo = toast.mock.lastCall?.[1]
    if (!undo) throw new Error('Missing favorite removal undo')
    await undo.run()

    expect(mocks.favoriteApi.create).toHaveBeenCalledExactlyOnceWith(
      postId,
      metadata,
      journalFavoriteFeedback
    )
    expect(favorites.items).toEqual([{ ...restored, ...metadata, post: preview }])
    expect(saveButton().getAttribute('aria-pressed')).toBe('true')
  })

  it('respects explicitly cleared metadata in the removal receipt', async () => {
    favorites.items = [{ ...favorite, folder_name: 'Old', notes: 'Old', tags: ['old'] }]
    mocks.favoriteApi.check.mockResolvedValue({ is_favorited: true })
    mocks.favoriteApi.removeByPostId.mockResolvedValue({
      ...favorite,
      folder_name: null,
      notes: null,
      tags: [],
    })
    await dialogs.openPost(post)
    saveButton().click()
    await flushPromises()
    await toast.mock.lastCall?.[1]?.run()
    expect(mocks.favoriteApi.create).toHaveBeenCalledExactlyOnceWith(
      postId,
      { tags: [] },
      journalFavoriteFeedback
    )
  })

  it('shares a favorite addition still pending from the previous view', async () => {
    const created = Promise.withResolvers<FavoriteResponse>()
    mocks.favoriteApi.check.mockResolvedValue({ is_favorited: false })
    mocks.favoriteApi.create.mockReturnValue(created.promise)
    favorites.total = 0
    expect(await favorites.getFavoriteStatus(postId)).toBe(false)
    const earlier = favorites.addFavorite(postId, undefined, journalFavoriteFeedback)

    const opening = dialogs.openPost(post)
    await flushPromises()
    saveButton().click()
    await flushPromises()
    expect(mocks.favoriteApi.create).toHaveBeenCalledExactlyOnceWith(
      postId,
      undefined,
      journalFavoriteFeedback
    )
    expect(favoriteChanges).toEqual([])

    created.resolve(favorite)
    await expect(earlier).resolves.toEqual({ success: true, data: favorite })
    await opening
    await flushPromises()
    expect(saveButton().getAttribute('aria-pressed')).toBe('true')
    expect(favoriteChanges.length).toBeGreaterThan(0)
    expect(favoriteChanges.every((change) => change.id === postId && change.saved)).toBe(true)
    expect(mocks.favoriteApi.removeByPostId).not.toHaveBeenCalled()
    expect(favorites.total).toBe(1)
  })

  it('keeps a loaded favorite removable when both status checks fail', async () => {
    favorites.items = [favorite]
    mocks.favoriteApi.check.mockRejectedValue(new Error('Favorite check failed'))

    await dialogs.openPost(post)
    expect.soft(saveButton().getAttribute('aria-pressed')).toBe('true')
    saveButton().click()
    await flushPromises()

    expect(mocks.favoriteApi.check).toHaveBeenCalledTimes(2)
    expect(mocks.favoriteApi.create).not.toHaveBeenCalled()
    expect(mocks.favoriteApi.removeByPostId).toHaveBeenCalledExactlyOnceWith(
      postId,
      expect.objectContaining({ ...journalFavoriteFeedback, signal: expect.any(AbortSignal) })
    )
    expect(saveButton().getAttribute('aria-pressed')).toBe('false')
  })

  it.each([
    { action: 'addition', initiallySaved: false, settlement: 'resolves' },
    { action: 'addition', initiallySaved: false, settlement: 'rejects' },
    { action: 'removal', initiallySaved: true, settlement: 'resolves' },
  ] as const)(
    'preserves a confirmed $action when the older dialog check $settlement',
    async ({ initiallySaved, settlement }) => {
      if (initiallySaved) favorites.items = [favorite]
      favorites.total = initiallySaved ? 1 : 0
      const olderCheck = Promise.withResolvers<FavoriteCheckResponse>()
      mocks.favoriteApi.check.mockReturnValueOnce(olderCheck.promise)

      const opening = dialogs.openPost(post)
      await flushPromises()
      expect(mocks.favoriteApi.check).toHaveBeenCalledExactlyOnceWith(postId)
      expect(saveButton().getAttribute('aria-pressed')).toBe(String(initiallySaved))

      // Another view can confirm a shared store write while this dialog still awaits its read.
      const result = initiallySaved
        ? await favorites.removeFavoriteByPostId(postId, journalFavoriteFeedback)
        : await favorites.addFavorite(postId, undefined, journalFavoriteFeedback)
      expect(result.success).toBe(true)
      notifyFavoriteChange(postId, !initiallySaved)

      expect(mocks.favoriteApi.check).toHaveBeenCalledOnce()
      const mutation = initiallySaved ? mocks.favoriteApi.removeByPostId : mocks.favoriteApi.create
      const otherMutation = initiallySaved
        ? mocks.favoriteApi.create
        : mocks.favoriteApi.removeByPostId
      const removalConfig = expect.objectContaining({
        ...journalFavoriteFeedback,
        signal: expect.any(AbortSignal),
      })
      const expectedArgs = initiallySaved
        ? [postId, removalConfig]
        : [postId, undefined, journalFavoriteFeedback]
      expect(mutation.mock.calls).toEqual([expectedArgs])
      expect(otherMutation).not.toHaveBeenCalled()
      const confirmed = { id: postId, saved: !initiallySaved }
      expect(favoriteChanges).toEqual([confirmed])
      expect(saveButton().getAttribute('aria-pressed')).toBe(String(confirmed.saved))

      if (settlement === 'resolves') olderCheck.resolve({ is_favorited: initiallySaved })
      else olderCheck.reject(new Error('The earlier favorite check failed'))
      await opening
      await flushPromises()

      expect(saveButton().getAttribute('aria-pressed')).toBe(String(confirmed.saved))
      expect(favoriteChanges.at(-1)).toEqual(confirmed)
      expect(favoriteChanges).not.toContainEqual({ id: postId, saved: initiallySaved })
      expect(favorites.items.some((item) => item.post_id === postId)).toBe(confirmed.saved)
      expect(await favorites.checkFavorited(postId)).toBe(confirmed.saved)
      expect(mocks.favoriteApi.check).toHaveBeenCalledOnce()
    }
  )
})
