import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { favoriteService } from '@/api'
import { useAuthStore, useFavoritesStore, useToastStore } from '@/stores'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { assertUuidV7String } from '@/types/publicId'
import { syncOfflineActions } from '@/utils/cache/syncManager'
import PostActionStrip from '../PostActionStrip.vue'

const { enqueue, claim, complete, fail } = vi.hoisted(() => ({
  enqueue: vi.fn(),
  claim: vi.fn(),
  complete: vi.fn(),
  fail: vi.fn(),
}))
vi.mock('@/utils/cache/offlineQueue', () => ({
  addOfflineAction: enqueue,
  claimNextOfflineAction: claim,
  completeClaimedAction: complete,
  failClaimedAction: fail,
  releaseClaimedAction: vi.fn(),
  cleanupFailedActions: vi.fn(),
}))
enableAutoUnmount(afterEach)
const POST_ID = assertUuidV7String('01890f47-6a35-7cc4-8a2d-7f5b56c9e001')
const favorite = { id: POST_ID, post_id: POST_ID, created_at: '2026-12-17' }
let pinia: Pinia

function claimFavorite(type: 'favorite' | 'unfavorite') {
  claim.mockResolvedValueOnce({
    id: 'action-1',
    ownerId: 'owner-a',
    type,
    resourceId: POST_ID,
    idempotencyKey: 'action-1',
    leaseId: 'lease-1',
  })
}

async function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })
  await router.push('/')
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        common: { error: 'Could not save' },
        favorite: { error: { fetchFailed: 'Check failed, try again' } },
        post: { favorite: 'Favorite', unfavorite: 'Unfavorite', offlineQueued: 'Queued for sync' },
      },
    },
  })
  const wrapper = mount(PostActionStrip, {
    props: { postId: POST_ID, showShare: false },
    global: { plugins: [pinia, router, i18n], stubs: { AnimatedIcon: true } },
  })
  const auth = useAuthStore(pinia)
  auth.user = { id: 'owner-a', username: 'owner', email: 'owner@example.test', created_at: '' }
  const toast = useToastStore(pinia)
  const info = vi.spyOn(toast, 'info')
  const error = vi.spyOn(toast, 'error')
  await flushPromises()
  return { wrapper, auth, info, error }
}

describe('PostActionStrip durable queue confirmation', () => {
  beforeEach(() => {
    pinia = createPinia()
    transitionAuthSessionScope('owner-a')
    enqueue.mockReset()
    claim.mockReset()
    complete.mockReset().mockResolvedValue(true)
    fail.mockReset()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.spyOn(favoriteService, 'check').mockResolvedValue({ is_favorited: false })
    vi.spyOn(favoriteService, 'create').mockRejectedValue(new TypeError('Offline'))
  })
  afterEach(() => {
    disposePinia(pinia)
    vi.restoreAllMocks()
  })

  it.each([
    { saved: false, removed: false, total: 4 },
    { saved: true, removed: true, total: 2 },
    { saved: true, removed: false, total: 3 },
  ])(
    'refreshes the open post and cached card after replay (saved=$saved, removed=$removed)',
    async ({ saved, removed, total }) => {
      vi.mocked(favoriteService.check).mockResolvedValue({ is_favorited: saved })
      vi.spyOn(favoriteService, 'removeByPostIdWithSnapshot').mockRejectedValue(
        new TypeError('Offline')
      )
      const { wrapper, info } = await setup()
      const favorites = useFavoritesStore(pinia)
      favorites.total = 3
      if (saved) favorites.items = [favorite]
      expect(await favorites.readFavoriteStatus(POST_ID.toUpperCase())).toBe(saved)
      const button = wrapper.get('button')
      await button.trigger('click')
      await vi.waitFor(() => expect(info).toHaveBeenCalledWith('Queued for sync'))
      expect(button.attributes('aria-pressed')).toBe(String(saved))

      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      vi.mocked(favoriteService.create).mockResolvedValueOnce(favorite)
      vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(removed)
      claimFavorite(saved ? 'unfavorite' : 'favorite')
      expect(await syncOfflineActions('owner-a')).toEqual({ success: 1, failed: 0, errors: [] })
      await flushPromises()
      expect(button.attributes('aria-pressed')).toBe(String(!saved))
      expect(await favorites.readFavoriteStatus(POST_ID.toUpperCase())).toBe(!saved)
      expect(favorites.items).toEqual(saved ? [] : [favorite])
      expect(favorites.total).toBe(total)
      expect(favoriteService.check).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['lease', 'session'])(
    'does not apply a replay after losing its %s during completion',
    async (boundary) => {
      const { wrapper } = await setup()
      const favorites = useFavoritesStore(pinia)
      favorites.total = 3
      const completion = Promise.withResolvers<boolean>()
      complete.mockReturnValueOnce(completion.promise)
      vi.mocked(favoriteService.create).mockResolvedValueOnce(favorite)
      claimFavorite('favorite')
      const syncing = syncOfflineActions('owner-a')
      await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce())
      expect(favorites.items).toEqual([])
      if (boundary === 'session') transitionAuthSessionScope('owner-a')
      completion.resolve(boundary !== 'lease')
      await syncing
      await flushPromises()
      expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
      expect(favorites.items).toEqual([])
      expect(favorites.total).toBe(3)
    }
  )

  it('does not retry a completed favorite when the view notification throws', async () => {
    await setup()
    const dispatch = vi.spyOn(document, 'dispatchEvent').mockImplementationOnce(() => {
      throw new Error('View unavailable')
    })
    vi.mocked(favoriteService.create).mockResolvedValueOnce(favorite)
    claimFavorite('favorite')

    expect(await syncOfflineActions('owner-a')).toEqual({ success: 1, failed: 0, errors: [] })
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'journalfavoritechange' })
    )
    expect(complete).toHaveBeenCalledExactlyOnceWith('action-1', 'lease-1')
    expect(fail).not.toHaveBeenCalled()
    expect(useFavoritesStore(pinia).items).toEqual([favorite])
  })

  it('does not refresh a disposed favorites store on a later replay', async () => {
    const previous = useFavoritesStore(pinia)
    previous.$dispose()
    vi.mocked(favoriteService.create).mockResolvedValueOnce(favorite)
    claimFavorite('favorite')
    expect(await syncOfflineActions('owner-a')).toEqual({ success: 1, failed: 0, errors: [] })
    expect(previous.items).toEqual([])
  })

  it('does not enqueue an unknown favorite offline', async () => {
    vi.mocked(favoriteService.check).mockRejectedValue(new TypeError('Offline'))
    const { wrapper, info, error } = await setup()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledExactlyOnceWith('Check failed, try again')
  })

  it('shows queued success only after durable enqueue resolves', async () => {
    let commit: (id: string) => void = () => {}
    enqueue.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          commit = resolve
        })
    )
    const { wrapper, info, error } = await setup()
    await wrapper.get('button').trigger('click')
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledWith('favorite', POST_ID, 'owner-a'))
    expect(info).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    commit('action-1')
    await flushPromises()
    expect(info).toHaveBeenCalledWith('Queued for sync')
    expect(error).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
  })

  it('handles enqueue failure without a success toast or an unhandled rejection', async () => {
    enqueue.mockRejectedValue(new DOMException('Storage full', 'QuotaExceededError'))
    const { wrapper, info, error } = await setup()
    await wrapper.get('button').trigger('click')
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith('Could not save'))
    expect(info).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
  })

  it('never queues a failed request under the account that replaced its owner', async () => {
    let fail: (error: Error) => void = () => {}
    vi.mocked(favoriteService.create).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        })
    )
    const { wrapper, auth, info } = await setup()
    await wrapper.get('button').trigger('click')
    auth.user = { id: 'owner-b', username: 'other', email: 'other@example.test', created_at: '' }
    fail(new Error('Offline'))
    await flushPromises()
    expect(enqueue).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it.each([
    { boundary: 'session', settle: 'success' },
    { boundary: 'session', settle: 'failure' },
    { boundary: 'unmount', settle: 'success' },
    { boundary: 'unmount', settle: 'failure' },
  ] as const)(
    'does not show a late enqueue $settle toast after $boundary',
    async ({ boundary, settle }) => {
      const pending = Promise.withResolvers<string>()
      enqueue.mockReturnValueOnce(pending.promise)
      const { wrapper, info, error } = await setup()
      await wrapper.get('button').trigger('click')
      await vi.waitFor(() => expect(enqueue).toHaveBeenCalled())

      if (boundary === 'session') transitionAuthSessionScope('owner-a')
      else wrapper.unmount()
      if (settle === 'success') pending.resolve('action-1')
      else pending.reject(new DOMException('Storage full', 'QuotaExceededError'))
      await flushPromises()
      expect(info).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    }
  )
})
