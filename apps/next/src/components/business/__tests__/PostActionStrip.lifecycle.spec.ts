import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError, favoriteService, type FavoriteResponse } from '@/api'
import { useAuthStore, useFavoritesStore, useToastStore } from '@/stores'
import { announceFavorite, type FavoriteChange } from '@/features/journal/feedback'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { assertUuidV7String } from '@/types/publicId'
import PostActionStrip from '../PostActionStrip.vue'

const POST_ID = assertUuidV7String('01890f47-6a35-7cc4-8a2d-7f5b56c9e001')
const NEXT_POST_ID = assertUuidV7String('01890f47-6a35-7cc4-8a2d-7f5b56c9e002')
const favorite: FavoriteResponse = { id: POST_ID, post_id: POST_ID, created_at: '2026-12-11' }
const owner = (id: string) => ({ id, username: id, email: `${id}@example.test`, created_at: '' })
function transitionSession(principalId: string | null) {
  transitionAuthSessionScope(principalId)
  resetPrivateSessionState()
}
let pinia: Pinia
let wrapper: VueWrapper | undefined
const changes: FavoriteChange[] = []
function recordChange(event: Event) {
  changes.push((event as CustomEvent<FavoriteChange>).detail)
}

async function setup(initiallySaved = false) {
  vi.mocked(favoriteService.check).mockResolvedValue({ is_favorited: initiallySaved })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })
  await router.push('/')
  transitionSession('owner-a')
  wrapper = mount(PostActionStrip, {
    props: { postId: POST_ID, showShare: false },
    global: {
      plugins: [
        pinia,
        router,
        createI18n({
          legacy: false,
          locale: 'en',
          messages: {
            en: {
              common: { error: 'Could not save' },
              favorite: { error: { fetchFailed: 'Check failed, try again' } },
              post: { favorite: 'Favorite', unfavorite: 'Unfavorite' },
            },
          },
        }),
      ],
      stubs: { AnimatedIcon: true },
    },
  })
  const auth = useAuthStore(pinia)
  auth.user = owner('owner-a')
  const toast = useToastStore(pinia)
  const success = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  await flushPromises()
  return { wrapper, auth, success, error }
}

beforeEach(() => {
  changes.length = 0
  document.addEventListener('journalfavoritechange', recordChange)
  pinia = createPinia()
  setActivePinia(pinia)
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(favoriteService, 'check').mockResolvedValue({ is_favorited: false })
  vi.spyOn(favoriteService, 'create').mockResolvedValue(favorite)
  vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(favorite)
  vi.spyOn(favoriteService, 'getSummary').mockRejectedValue(new Error('No summary'))
})
afterEach(() => {
  document.removeEventListener('journalfavoritechange', recordChange)
  wrapper?.unmount()
  wrapper = undefined
  disposePinia(pinia)
  vi.restoreAllMocks()
})

describe('PostActionStrip favorite operation lifecycle', () => {
  it.each([
    { saved: false, removed: false, total: 4 },
    { saved: true, removed: true, total: 2 },
    { saved: true, removed: false, total: null },
  ])(
    'updates the shared favorite after saved=$saved, removed=$removed',
    async ({ saved, removed, total }) => {
      const { wrapper } = await setup(saved)
      const favorites = useFavoritesStore(pinia)
      favorites.total = 3
      if (saved) favorites.items = [favorite]
      vi.mocked(favoriteService.removeByPostId).mockResolvedValueOnce(
        removed ? favorite : undefined
      )
      expect(await favorites.getFavoriteStatus(POST_ID.toUpperCase())).toBe(saved)

      await wrapper.get('button').trigger('click')
      await flushPromises()
      expect(await favorites.getFavoriteStatus(POST_ID.toUpperCase())).toBe(!saved)
      expect(favoriteService.check).toHaveBeenCalledTimes(1)
      expect(favorites.items).toEqual(saved ? [] : [favorite])
      expect(favorites.total).toBe(total)
      expect(changes).toEqual([{ id: POST_ID, saved: !saved }])
    }
  )

  it('follows confirmed changes for the visible post without echoing them', async () => {
    const { wrapper, success } = await setup()
    const button = wrapper.get('button')
    announceFavorite(POST_ID.toUpperCase(), true)
    announceFavorite(NEXT_POST_ID, false)
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('aria-label')).toBe('Unfavorite')
    announceFavorite(POST_ID, false)
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(changes).toHaveLength(3)
    expect(success).not.toHaveBeenCalled()
    expect(favoriteService.check).toHaveBeenCalledOnce()
  })

  it('keeps a confirmation from another view over a late initial check', async () => {
    const older = Promise.withResolvers<{ is_favorited: boolean }>()
    vi.mocked(favoriteService.check).mockReturnValueOnce(older.promise)
    const { wrapper } = await setup()
    const signal = vi.mocked(favoriteService.check).mock.calls[0]?.[1]?.signal
    announceFavorite(POST_ID, true)
    older.resolve({ is_favorited: false })
    await flushPromises()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
    expect(signal).toBeUndefined()
    expect(await useFavoritesStore(pinia).getFavoriteStatus(POST_ID)).toBe(true)
  })

  it('unlocks a superseded recheck without posting a duplicate save', async () => {
    const recheck = Promise.withResolvers<{ is_favorited: boolean }>()
    vi.mocked(favoriteService.check)
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(recheck.promise)
    const { wrapper, error } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    expect(button.attributes('disabled')).toBeDefined()
    announceFavorite(POST_ID, true)
    recheck.resolve({ is_favorited: false })
    await flushPromises()
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(error).not.toHaveBeenCalled()
  })

  it('keeps a pending write locked when another view confirms a change', async () => {
    const writing = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(writing.promise)
    const { wrapper, success } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    announceFavorite(POST_ID, true)
    await flushPromises()
    expect(button.attributes('disabled')).toBeDefined()
    writing.resolve(favorite)
    await flushPromises()
    expect(button.attributes('disabled')).toBeUndefined()
    expect(success).toHaveBeenCalledExactlyOnceWith('Favorite')
  })

  it('supersedes an older card check when a detail save finishes first', async () => {
    const { wrapper } = await setup()
    const favorites = useFavoritesStore(pinia)
    favorites.$reset()
    const older = Promise.withResolvers<{ is_favorited: boolean }>()
    vi.mocked(favoriteService.check).mockReturnValueOnce(older.promise)
    const reading = favorites.getFavoriteStatus(POST_ID)
    await wrapper.get('button').trigger('click')
    await flushPromises()
    older.resolve({ is_favorited: false })
    expect(await reading).toBe(true)
    expect(await favorites.checkFavorited(POST_ID)).toBe(true)
  })

  it('skips writes when status stays unknown and retries on the next click', async () => {
    const unavailable = new Error('Status unavailable')
    vi.mocked(favoriteService.check)
      .mockRejectedValueOnce(unavailable)
      .mockRejectedValueOnce(unavailable)
    const { wrapper, success, error } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(favoriteService.removeByPostId).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledExactlyOnceWith('Check failed, try again')
    expect(success).not.toHaveBeenCalled()
    expect(button.attributes('disabled')).toBeUndefined()

    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.check).toHaveBeenCalledTimes(3)
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.create).toHaveBeenCalledExactlyOnceWith(
      POST_ID,
      {},
      { skipErrorToast: true, idempotencyKey: expect.any(String) }
    )
    expect(button.attributes('aria-pressed')).toBe('true')
  })

  it('never reverses an Add click when the post is already saved on recheck', async () => {
    const recheck = Promise.withResolvers<{ is_favorited: boolean }>()
    vi.mocked(favoriteService.check)
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockReturnValueOnce(recheck.promise)
    const { wrapper, success, error } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    await button.trigger('click')
    expect(favoriteService.check).toHaveBeenCalledTimes(2)
    expect(button.attributes('disabled')).toBeDefined()
    recheck.resolve({ is_favorited: true })
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('aria-label')).toBe('Unfavorite')
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(favoriteService.removeByPostId).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()

    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.removeByPostId).toHaveBeenCalledExactlyOnceWith(POST_ID, {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
  })

  it('does not write if the owner changes before a recheck completes', async () => {
    const recheck = Promise.withResolvers<{ is_favorited: boolean }>()
    vi.mocked(favoriteService.check)
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(recheck.promise)
    const { wrapper, auth, success, error } = await setup(true)
    await wrapper.get('button').trigger('click')
    transitionSession('owner-b')
    auth.user = owner('owner-b')
    await flushPromises()
    recheck.resolve({ is_favorited: false })
    await flushPromises()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('refreshes status when an authenticated account is replaced and ignores its older check', async () => {
    const olderCheck = Promise.withResolvers<{ is_favorited: boolean }>()
    vi.mocked(favoriteService.check).mockReturnValueOnce(olderCheck.promise)
    const { wrapper, auth } = await setup()
    transitionSession('owner-b')
    auth.user = owner('owner-b')
    await flushPromises()
    expect(favoriteService.check).toHaveBeenCalledTimes(2)

    olderCheck.resolve({ is_favorited: true })
    await flushPromises()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
  })

  it.each([
    { action: 'addition', initiallySaved: false, settle: 'success' },
    { action: 'addition', initiallySaved: false, settle: 'failure' },
    { action: 'removal', initiallySaved: true, settle: 'success' },
    { action: 'removal', initiallySaved: true, settle: 'failure' },
  ] as const)(
    'ignores an old $action $settle after switching accounts',
    async ({ initiallySaved, settle }) => {
      const mutation = Promise.withResolvers<FavoriteResponse>()
      const { wrapper, auth, success, error } = await setup(initiallySaved)
      const favorites = useFavoritesStore(pinia)
      favorites.total = 3
      if (initiallySaved)
        vi.mocked(favoriteService.removeByPostId).mockReturnValueOnce(mutation.promise)
      else vi.mocked(favoriteService.create).mockReturnValueOnce(mutation.promise)
      await wrapper.get('button').trigger('click')
      transitionSession('owner-b')
      auth.user = owner('owner-b')
      await flushPromises()

      if (settle === 'success') mutation.resolve(favorite)
      else mutation.reject(new Error('The previous account request failed'))
      await flushPromises()
      expect(favorites.total).toBeNull()
      expect(changes).toEqual([])
      expect(wrapper.get('button').attributes('aria-pressed')).toBe(String(initiallySaved))
      expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
      expect(success).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    }
  )

  it('keeps a newer save pending when the previous account request finishes', async () => {
    const older = Promise.withResolvers<FavoriteResponse>()
    const newer = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.create)
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)
    const { wrapper, auth, success } = await setup()
    await wrapper.get('button').trigger('click')
    transitionSession('owner-b')
    auth.user = owner('owner-b')
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    await wrapper.get('button').trigger('click')
    expect(favoriteService.create).toHaveBeenCalledTimes(2)

    older.resolve(favorite)
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
    expect(success).not.toHaveBeenCalled()
    newer.resolve(favorite)
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
    expect(success).toHaveBeenCalledExactlyOnceWith('Favorite')
  })

  it('keeps another view save when its earlier status request arrives later', async () => {
    const olderCheck = Promise.withResolvers<{ is_favorited: boolean }>()
    vi.mocked(favoriteService.check).mockReturnValueOnce(olderCheck.promise)
    const { wrapper, success } = await setup()
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    await useFavoritesStore(pinia).addFavorite(POST_ID)
    announceFavorite(POST_ID, true)
    await flushPromises()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')

    olderCheck.resolve({ is_favorited: false })
    await flushPromises()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
    expect(success).not.toHaveBeenCalled()
  })

  it('invalidates pending changes and rechecks status across a same-account session transition', async () => {
    const older = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(older.promise)
    const { wrapper, success } = await setup()
    await wrapper.get('button').trigger('click')
    transitionSession('owner-a')
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    expect(favoriteService.check).toHaveBeenCalledTimes(2)

    older.resolve(favorite)
    await flushPromises()
    expect(useFavoritesStore(pinia).items).toEqual([])
    expect(changes).toEqual([])
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
    expect(success).not.toHaveBeenCalled()
  })

  it.each([false, true])('waits for the same post write on return (saved=%s)', async (saved) => {
    const { wrapper, success } = await setup(saved)
    const writing = Promise.withResolvers<FavoriteResponse>()
    if (saved) vi.mocked(favoriteService.removeByPostId).mockReturnValueOnce(writing.promise)
    else vi.mocked(favoriteService.create).mockReturnValueOnce(writing.promise)
    const button = wrapper.get('button')
    await button.trigger('click')
    await wrapper.setProps({ postId: NEXT_POST_ID })
    await flushPromises()
    expect(button.attributes('disabled')).toBeUndefined()
    await wrapper.setProps({ postId: POST_ID.toUpperCase() })
    await flushPromises()
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    writing.resolve(favorite)
    await flushPromises()

    expect(saved ? favoriteService.removeByPostId : favoriteService.create).toHaveBeenCalledOnce()
    expect(button.attributes('aria-pressed')).toBe(String(!saved))
    expect(button.attributes('disabled')).toBeUndefined()
    expect(success).not.toHaveBeenCalled()
  })

  it('rechecks the post after a failed write in the previous view and allows a retry', async () => {
    const { wrapper, error } = await setup()
    const writing = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(writing.promise)
    const button = wrapper.get('button')
    await button.trigger('click')
    await wrapper.setProps({ postId: NEXT_POST_ID })
    await wrapper.setProps({ postId: POST_ID })
    expect(button.attributes('disabled')).toBeDefined()
    writing.reject(new Error('Request failed'))
    await flushPromises()
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('aria-pressed')).toBeUndefined()
    expect(error).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(favoriteService.create).toHaveBeenCalledOnce()
    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.create).toHaveBeenCalledTimes(2)
    expect(button.attributes('aria-pressed')).toBe('true')
  })

  it('shares a pending detail save with the returning card', async () => {
    const { wrapper } = await setup()
    const favorites = useFavoritesStore(pinia)
    favorites.total = 0
    const writing = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(writing.promise)
    await wrapper.get('button').trigger('click')
    const onCard = favorites.addFavorite(POST_ID.toUpperCase())
    writing.resolve(favorite)
    await expect(onCard).resolves.toEqual({ success: true, data: favorite })
    expect(favoriteService.create).toHaveBeenCalledOnce()
    expect(favorites.total).toBe(1)
  })

  it('shares the actual removed snapshot with the returning card for undo', async () => {
    const { wrapper } = await setup(true)
    const favorites = useFavoritesStore(pinia)
    favorites.total = 4
    const removing = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.removeByPostId).mockReturnValueOnce(removing.promise)
    await wrapper.get('button').trigger('click')
    const onCard = favorites.removeFavoriteByPostId(POST_ID.toUpperCase())
    const removed = { ...favorite, notes: 'Keep this note' }
    removing.resolve(removed)
    await expect(onCard).resolves.toEqual({ success: true, data: removed })
    expect(favoriteService.removeByPostId).toHaveBeenCalledOnce()
    expect(favorites.total).toBe(3)
  })

  it('retains the API failure for detail feedback while the card gets its error key', async () => {
    const { wrapper, error } = await setup()
    const writing = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(writing.promise)
    await wrapper.get('button').trigger('click')
    const onCard = useFavoritesStore(pinia).addFavorite(POST_ID)
    writing.reject(new ApiError('Save unavailable', 503))
    await expect(onCard).resolves.toMatchObject({
      success: false,
      error: 'favorite.error.addFailed',
      cause: expect.any(ApiError),
    })
    await flushPromises()
    expect(error).toHaveBeenCalledExactlyOnceWith('Save unavailable')
    expect(changes).toEqual([])
    expect(favoriteService.create).toHaveBeenCalledOnce()
  })

  it('does not apply a save from the previous post to the next post', async () => {
    const older = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(older.promise)
    const { wrapper, success } = await setup()
    await wrapper.get('button').trigger('click')
    await wrapper.setProps({ postId: NEXT_POST_ID })
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()

    older.resolve(favorite)
    await flushPromises()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
    expect(success).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'] as const)(
    'does not show a late save %s toast after unmount',
    async (settle) => {
      const mutation = Promise.withResolvers<FavoriteResponse>()
      vi.mocked(favoriteService.create).mockReturnValueOnce(mutation.promise)
      const { wrapper: current, success, error } = await setup()
      await current.get('button').trigger('click')
      current.unmount()
      wrapper = undefined
      if (settle === 'success') mutation.resolve(favorite)
      else mutation.reject(new Error('The unmounted request failed'))
      await flushPromises()
      expect(useFavoritesStore(pinia).items).toEqual(settle === 'success' ? [favorite] : [])
      expect(changes).toHaveLength(settle === 'success' ? 1 : 0)
      expect(success).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    }
  )
})
