import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, h, reactive, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FavoriteCheckResponse, FavoriteResponse } from '@/api/favoriteService'
import { useFavoritesStore } from '@/stores/favorites'
import { assertUuidV7String } from '@/types/publicId'
import { journalFavoriteFeedback, notifyFavoriteChange } from '../feedback'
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
let favorites: ReturnType<typeof useFavoritesStore>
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
        dialogs = useJournalDialogs(shallowRef(runtime))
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
