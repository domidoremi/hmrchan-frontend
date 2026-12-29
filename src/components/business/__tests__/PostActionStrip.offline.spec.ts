import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError, ApiNetworkError, favoriteService } from '@/api'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'
import { useAuthStore, useToastStore } from '@/stores'
import PostActionStrip from '../PostActionStrip.vue'

const { enqueue, queuedFavorite } = vi.hoisted(() => ({
  enqueue: vi.fn(),
  queuedFavorite: vi.fn(),
}))
vi.mock('@/utils/cache/offlineQueue', () => ({
  addOfflineAction: enqueue,
  getQueuedFavoriteChange: queuedFavorite,
}))
beforeEach(() => {
  queuedFavorite.mockReset().mockResolvedValue(undefined)
})
enableAutoUnmount(afterEach)
const POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
const favoriteReceipt = (postId = POST_ID): FavoriteResponse => ({
  id: assertUuidV7String('01890f47-6a35-7cc4-8a2d-7f5b56c9e010'),
  post_id: assertUuidV7String(postId),
  created_at: '2026-11-11',
})

async function setup() {
  const pinia = createPinia()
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
        favorite: { error: { fetchFailed: 'Could not check favorites' } },
        post: {
          favorite: 'Favorite',
          unfavorite: 'Unfavorite',
          offlineQueued: 'Queued for sync',
          checkingFavorite: 'Checking favorite status',
          retryFavoriteCheck: 'Retry favorite check',
          favoritePending: 'Favorite pending',
          unfavoritePending: 'Removal pending',
          favoriteSyncWaiting: 'Waiting for sync',
          favoriteQueueTimeout: 'Close other tabs and retry',
        },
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
  return { wrapper, auth, info, error, success: vi.spyOn(toast, 'success') }
}

describe('PostActionStrip favorite status and actions', () => {
  beforeEach(() => {
    enqueue.mockReset()
    vi.spyOn(favoriteService, 'check').mockResolvedValue({ is_favorited: true })
    vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(favoriteReceipt())
    vi.spyOn(favoriteService, 'create').mockRejectedValue(new Error('Unexpected create'))
  })
  afterEach(() => vi.restoreAllMocks())

  it('only retries the check when the current status is unknown', async () => {
    vi.mocked(favoriteService.check).mockRejectedValueOnce(new Error('Unavailable'))
    const { wrapper } = await setup()
    const button = wrapper.get('button')
    expect(button.attributes('aria-label')).toBe('Retry favorite check')
    expect(button.attributes('aria-pressed')).toBeUndefined()
    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.check).toHaveBeenCalledTimes(2)
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(favoriteService.removeByPostId).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.removeByPostId).toHaveBeenCalledTimes(1)
    expect(button.attributes('aria-pressed')).toBe('false')
  })

  it('allows online favorites without storage permission when no pending change is known', async () => {
    queuedFavorite.mockRejectedValueOnce(new DOMException('Storage disabled', 'SecurityError'))
    const { wrapper } = await setup()
    const button = wrapper.get('button')
    expect(button.attributes('aria-pressed')).toBe('true')
    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.removeByPostId).toHaveBeenCalledOnce()
    expect(button.attributes('aria-pressed')).toBe('false')
  })

  it('offers recovery for a blocked queue without treating a server timeout as a storage issue', async () => {
    const timeout = new DOMException('Timed out', 'TimeoutError')
    queuedFavorite.mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout)
    const { wrapper, error } = await setup()
    const button = wrapper.get('button')
    expect(error).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenLastCalledWith('Close other tabs and retry')
    expect(favoriteService.check).not.toHaveBeenCalled()
    vi.mocked(favoriteService.check).mockRejectedValueOnce(timeout)
    await button.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenLastCalledWith('Could not check favorites')
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(favoriteService.removeByPostId).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('keeps the retry available after repeated failures without queuing a change', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.mocked(favoriteService.check).mockRejectedValue(new TypeError('Offline'))
    const { wrapper, error } = await setup()
    const button = wrapper.get('button')
    expect(error).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Could not check favorites')
    expect(button.attributes('aria-label')).toBe('Retry favorite check')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('aria-pressed')).toBeUndefined()
    expect(enqueue).not.toHaveBeenCalled()
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(favoriteService.removeByPostId).not.toHaveBeenCalled()
  })

  it('clears the old state and waits for the new account before allowing a change', async () => {
    const next = Promise.withResolvers<{ is_favorited: boolean }>()
    const { wrapper, auth } = await setup()
    const button = wrapper.get('button')
    expect(button.attributes('aria-pressed')).toBe('true')
    vi.mocked(favoriteService.check).mockReturnValueOnce(next.promise)
    auth.user = { id: 'owner-b', username: 'other', email: 'other@example.test', created_at: '' }
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBeUndefined()
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    await button.trigger('click')
    expect(favoriteService.removeByPostId).not.toHaveBeenCalled()
    next.resolve({ is_favorited: false })
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(button.attributes('disabled')).toBeUndefined()
  })

  it('does not let a previous post overwrite or unlock a newer removal', async () => {
    const first = Promise.withResolvers<FavoriteResponse>()
    const second = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.removeByPostId)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const { wrapper, success } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    const firstSignal = vi.mocked(favoriteService.removeByPostId).mock.calls[0]?.[1]?.signal
    expect(firstSignal?.aborted).toBe(false)
    await wrapper.setProps({ postId: '01890f47-6a35-7cc4-8a2d-7f5b56c9e002' })
    expect(firstSignal?.aborted).toBe(true)
    await flushPromises()
    await button.trigger('click')
    expect(favoriteService.removeByPostId).toHaveBeenCalledTimes(2)
    first.resolve(favoriteReceipt())
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('disabled')).toBeDefined()
    expect(success).not.toHaveBeenCalled()
    second.resolve(favoriteReceipt('01890f47-6a35-7cc4-8a2d-7f5b56c9e002'))
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(success).toHaveBeenCalledTimes(1)
  })

  it('ignores an offline failure after switching away and back to the same account', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const first = Promise.withResolvers<FavoriteResponse>()
    vi.mocked(favoriteService.removeByPostId).mockReturnValueOnce(first.promise)
    const { wrapper, auth, error, info } = await setup()
    await wrapper.get('button').trigger('click')
    const owner = auth.user
    auth.user = null
    auth.user = owner
    first.reject(new ApiNetworkError('Offline', 0))
    await flushPromises()
    expect(enqueue).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})

describe('PostActionStrip durable queue confirmation', () => {
  beforeEach(() => {
    enqueue.mockReset()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.spyOn(favoriteService, 'check').mockResolvedValue({ is_favorited: false })
    vi.spyOn(favoriteService, 'create').mockRejectedValue(new ApiNetworkError('Offline', 503))
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['favorite', 403],
    ['favorite', 409],
    ['unfavorite', 429],
    ['unfavorite', 503],
  ] as const)(
    'does not enqueue a rejected %s (HTTP %i) when connectivity changes',
    async (action, status) => {
      const failure = new ApiError('Request rejected', status)
      if (action === 'unfavorite') {
        vi.mocked(favoriteService.check).mockResolvedValueOnce({ is_favorited: true })
        vi.spyOn(favoriteService, 'removeByPostId').mockRejectedValueOnce(failure)
      } else {
        vi.mocked(favoriteService.create).mockRejectedValueOnce(failure)
      }
      const { wrapper, error, info } = await setup()
      const button = wrapper.get('button')
      await button.trigger('click')
      await vi.waitFor(() => expect(button.attributes('disabled')).toBeUndefined())
      expect(enqueue).not.toHaveBeenCalled()
      expect(info).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalledWith('Request rejected')
      expect(button.attributes('aria-pressed')).toBe(String(action === 'unfavorite'))
    }
  )

  function expectQueuedSubmission() {
    const key = vi.mocked(favoriteService.create).mock.calls.at(-1)?.[2]?.idempotencyKey
    expect(key).toEqual(expect.any(String))
    expect(key).toBeTruthy()
    expect(enqueue).toHaveBeenCalledExactlyOnceWith('favorite', POST_ID, 'owner-a', undefined, key)
  }

  it('does not defer a failed fetch while the browser is still online', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const { wrapper, error, info } = await setup()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Offline')
    expect(info).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('queues a disconnected removal without reusing a create key', async () => {
    vi.mocked(favoriteService.check).mockResolvedValueOnce({ is_favorited: true })
    vi.spyOn(favoriteService, 'removeByPostId').mockRejectedValueOnce(
      new ApiNetworkError('Offline', 0)
    )
    const { wrapper, info, error } = await setup()
    await wrapper.get('button').trigger('click')
    await vi.waitFor(() => expect(info).toHaveBeenCalledWith('Queued for sync'))
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(
      'unfavorite',
      POST_ID,
      'owner-a',
      undefined,
      undefined
    )
    expect(error).not.toHaveBeenCalled()
  })

  it('keeps independent submissions separate and never replays an unrelated TypeError', async () => {
    vi.mocked(favoriteService.create).mockRejectedValueOnce(new TypeError('Invalid data'))
    const { wrapper, error } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Could not save')
    expect(enqueue).not.toHaveBeenCalled()
    const first = vi.mocked(favoriteService.create).mock.calls[0]?.[2]?.idempotencyKey
    expect(first).toBeTruthy()
    await button.trigger('click')
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce())
    expectQueuedSubmission()
    expect(vi.mocked(favoriteService.create).mock.calls[1]?.[2]?.idempotencyKey).not.toBe(first)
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
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce())
    expectQueuedSubmission()
    expect(info).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    commit('action-1')
    await flushPromises()
    expect(info).toHaveBeenCalledWith('Queued for sync')
    expect(error).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
  })

  it.each(['favorite', 'unfavorite'] as const)(
    'offers only a status check after an offline %s, even when connectivity returns',
    async (action) => {
      const removing = action === 'unfavorite'
      vi.mocked(favoriteService.check).mockResolvedValueOnce({ is_favorited: removing })
      vi.spyOn(favoriteService, 'removeByPostId').mockRejectedValue(
        new ApiNetworkError('Offline', 0)
      )
      const { wrapper, info, success } = await setup()
      const button = wrapper.get('button')
      await button.trigger('click')
      await vi.waitFor(() => expect(info).toHaveBeenCalledWith('Queued for sync'))
      const label = removing ? 'Removal pending' : 'Favorite pending'
      queuedFavorite.mockResolvedValueOnce(action)
      await button.trigger('click')
      await flushPromises()
      expect(favoriteService.create).toHaveBeenCalledTimes(removing ? 0 : 1)
      expect(favoriteService.removeByPostId).toHaveBeenCalledTimes(removing ? 1 : 0)
      expect(enqueue).toHaveBeenCalledOnce()
      expect(button.text()).toContain(label)
      expect(button.attributes('aria-label')).toContain(label)
      expect(info).toHaveBeenLastCalledWith('Waiting for sync')
      expect(button.attributes('aria-pressed')).toBeUndefined()
      expect(button.attributes('disabled')).toBeUndefined()
      expect(favoriteService.check).toHaveBeenCalledTimes(1)
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      vi.mocked(favoriteService.check).mockResolvedValueOnce({ is_favorited: !removing })
      await button.trigger('click')
      await flushPromises()
      expect(favoriteService.check).toHaveBeenCalledTimes(2)
      expect(button.attributes('aria-pressed')).toBe(String(!removing))
      expect(favoriteService.create).toHaveBeenCalledTimes(removing ? 0 : 1)
      expect(favoriteService.removeByPostId).toHaveBeenCalledTimes(removing ? 1 : 0)
      expect(enqueue).toHaveBeenCalledOnce()
      expect(success).not.toHaveBeenCalled()
    }
  )

  it('reopens during an IndexedDB lease and checks the server after the entry disappears', async () => {
    const { IDBFactory } = await import('fake-indexeddb')
    const queue = await vi.importActual<typeof import('@/utils/cache/offlineQueue')>(
      '@/utils/cache/offlineQueue'
    )
    vi.stubGlobal('indexedDB', new IDBFactory())
    try {
      enqueue.mockImplementation(queue.addOfflineAction)
      queuedFavorite.mockImplementation(queue.getQueuedFavoriteChange)
      const first = await setup()
      await vi.waitFor(() =>
        expect(first.wrapper.get('button').attributes('aria-pressed')).toBe('false')
      )
      await first.wrapper.get('button').trigger('click')
      await vi.waitFor(() => expect(first.info).toHaveBeenCalledWith('Queued for sync'))
      first.wrapper.unmount()
      const lease = await queue.claimNextOfflineAction('owner-a')
      expect(lease).toMatchObject({ resourceId: POST_ID, type: 'favorite', status: 'syncing' })

      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      const { wrapper, info } = await setup()
      const button = wrapper.get('button')
      await vi.waitFor(() => expect(button.text()).toContain('Favorite pending'))
      await button.trigger('click')
      await vi.waitFor(() => expect(info).toHaveBeenCalledWith('Waiting for sync'))
      expect(favoriteService.check).toHaveBeenCalledTimes(1)
      await queue.completeClaimedAction(lease!.id, lease!.leaseId!)
      await button.trigger('click')
      await vi.waitFor(() => expect(button.attributes('aria-pressed')).toBe('false'))
      expect(favoriteService.check).toHaveBeenCalledTimes(2)
      expect(favoriteService.create).toHaveBeenCalledOnce()
      expect(enqueue).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('restores an existing queue entry and never treats a failed read as a receipt', async () => {
    queuedFavorite
      .mockResolvedValueOnce('unfavorite')
      .mockRejectedValueOnce(new DOMException('Storage disabled', 'SecurityError'))
    const { wrapper, error } = await setup()
    await wrapper.setProps({ variant: 'compact' })
    const button = wrapper.get('button')
    expect(queuedFavorite).toHaveBeenCalledWith('owner-a', POST_ID)
    expect(button.attributes('aria-label')).toContain('Removal pending')
    expect(button.attributes('title')).toContain('Removal pending')
    await button.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Could not check favorites')
    expect(button.attributes('aria-label')).toContain('Removal pending')
    expect(button.attributes('aria-pressed')).toBeUndefined()
    expect(favoriteService.check).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('ignores a delayed queue check after changing accounts', async () => {
    const read = Promise.withResolvers<'favorite'>()
    queuedFavorite.mockResolvedValueOnce('favorite').mockReturnValueOnce(read.promise)
    const { wrapper, auth, info, error } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    expect(button.attributes('aria-busy')).toBe('true')
    expect(favoriteService.create).not.toHaveBeenCalled()
    auth.user = { id: 'owner-b', username: 'other', email: 'other@example.test', created_at: '' }
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    read.resolve('favorite')
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('does not show a delayed queue result after leaving the post', async () => {
    const pending = Promise.withResolvers<string>()
    enqueue.mockReturnValueOnce(pending.promise)
    const { wrapper, info, error } = await setup()
    await wrapper.get('button').trigger('click')
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce())
    expectQueuedSubmission()
    wrapper.unmount()
    pending.resolve('action-1')
    await flushPromises()
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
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
    fail(new ApiNetworkError('Offline', 503))
    await flushPromises()
    expect(enqueue).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })
})
