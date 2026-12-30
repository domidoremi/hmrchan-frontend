import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiNetworkError, favoriteService } from '@/api'
import type { FavoriteResponse } from '@/api/favoriteService'
import { notifyFavoriteChange } from '@/features/journal/feedback'
import { assertUuidV7String } from '@/types/publicId'
import { useAuthStore, useFavoritesStore, useToastStore } from '@/stores'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { resetPrivateSessionState } from '@/services/privateSessionState'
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
let activePinia: ReturnType<typeof createPinia> | undefined
afterEach(() => {
  if (activePinia) disposePinia(activePinia)
  activePinia = undefined
})
function transitionSession(principalId: string | null) {
  transitionAuthSessionScope(principalId)
  resetPrivateSessionState()
}
const POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
const NEXT_POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'

const favoriteReceipt = (postId = POST_ID): FavoriteResponse => ({
  id: assertUuidV7String('01890f47-6a35-7cc4-8a2d-7f5b56c9e010'),
  post_id: assertUuidV7String(postId),
  created_at: '2026-11-11',
})

async function setup() {
  const pinia = createPinia()
  activePinia = pinia
  transitionSession('owner-a')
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
        favorite: { error: { fetchFailed: 'Could not load favorites' } },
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
  const favorites = useFavoritesStore(pinia)
  const toast = useToastStore(pinia)
  const info = vi.spyOn(toast, 'info')
  const error = vi.spyOn(toast, 'error')
  const success = vi.spyOn(toast, 'success')
  await flushPromises()
  return { wrapper, auth, favorites, info, error, success }
}

describe('PostActionStrip favorite actions', () => {
  beforeEach(() => {
    enqueue.mockReset()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.spyOn(favoriteService, 'check').mockResolvedValue({ is_favorited: false })
    vi.spyOn(favoriteService, 'create').mockRejectedValue(new ApiNetworkError('Offline', 0))
  })
  afterEach(() => vi.restoreAllMocks())

  it('waits for the initial favorite status before allowing an action', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
    vi.mocked(favoriteService.check).mockReturnValueOnce(pending.promise)
    const remove = vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(undefined)
    const { wrapper } = await setup()

    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    await wrapper.get('button').trigger('click')
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()

    pending.resolve({ is_favorited: true })
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenCalledWith(POST_ID, {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
  })

  it.each(['post', 'account'] as const)(
    'clears the old favorite state and waits for the new %s status',
    async (target) => {
      vi.mocked(favoriteService.check).mockResolvedValueOnce({ is_favorited: true })
      const { wrapper, auth } = await setup()
      expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
      const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
      vi.mocked(favoriteService.check).mockReturnValueOnce(pending.promise)
      const remove = vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(undefined)
      vi.mocked(favoriteService.create).mockResolvedValueOnce(
        favoriteReceipt(target === 'post' ? NEXT_POST_ID : POST_ID)
      )

      if (target === 'post') await wrapper.setProps({ postId: NEXT_POST_ID })
      else {
        transitionSession('owner-b')
        auth.user = {
          id: 'owner-b',
          username: 'other',
          email: 'other@example.test',
          created_at: '',
        }
      }
      await flushPromises()

      expect(wrapper.get('button').attributes('aria-pressed')).toBeUndefined()
      expect(wrapper.get('button').attributes('disabled')).toBeDefined()
      await wrapper.get('button').trigger('click')
      expect(favoriteService.create).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()

      pending.resolve({ is_favorited: false })
      await flushPromises()
      expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
      await wrapper.get('button').trigger('click')
      await flushPromises()
      expect(favoriteService.create).toHaveBeenCalledWith(
        target === 'post' ? NEXT_POST_ID : POST_ID,
        {},
        { skipErrorToast: true, idempotencyKey: expect.any(String) }
      )
      expect(remove).not.toHaveBeenCalled()
      expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
    }
  )

  it('keeps a newer status request pending after an older request finishes', async () => {
    const older = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
    const newer = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
    vi.mocked(favoriteService.check)
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)
    const { wrapper } = await setup()
    await wrapper.setProps({ postId: NEXT_POST_ID })

    older.resolve({ is_favorited: true })
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button').attributes('aria-pressed')).toBeUndefined()

    newer.resolve({ is_favorited: true })
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true')
  })

  it('releases the status wait after a failed read', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
    vi.mocked(favoriteService.check).mockReturnValueOnce(pending.promise)
    const { wrapper } = await setup()
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()

    pending.reject(new ApiNetworkError('Offline', 0))
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('button').attributes('aria-pressed')).toBeUndefined()
    expect(wrapper.get('button').attributes('aria-label')).toBe('Retry favorite check')
  })

  it('rechecks an unknown favorite without toggling off an existing favorite', async () => {
    const retry = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
    vi.mocked(favoriteService.check)
      .mockRejectedValueOnce(new ApiNetworkError('Offline', 0))
      .mockReturnValueOnce(retry.promise)
    const remove = vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(undefined)
    const { wrapper, error, success } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    expect(favoriteService.check).toHaveBeenCalledTimes(2)

    retry.resolve({ is_favorited: true })
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('never queues a failed recheck and saves on a new click after confirming absence', async () => {
    vi.mocked(favoriteService.check)
      .mockRejectedValueOnce(new ApiNetworkError('Offline', 0))
      .mockRejectedValueOnce(new ApiNetworkError('Offline', 0))
    vi.mocked(favoriteService.create).mockResolvedValueOnce(favoriteReceipt())
    const { wrapper, error, success } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Could not load favorites')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()

    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.check).toHaveBeenCalledTimes(3)
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
    expect(button.attributes('aria-pressed')).toBe('false')

    await button.trigger('click')
    await flushPromises()
    expect(favoriteService.create).toHaveBeenCalledExactlyOnceWith(
      POST_ID,
      {},
      { skipErrorToast: true, idempotencyKey: expect.any(String) }
    )
    expect(success).toHaveBeenCalledWith('Favorite')
    expect(button.attributes('aria-pressed')).toBe('true')
  })

  it.each(['post', 'account', 'unmount'] as const)(
    'ignores a shared recheck on %s change without writing for the previous target',
    async (change) => {
      const retry = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
      vi.mocked(favoriteService.check)
        .mockRejectedValueOnce(new ApiNetworkError('Offline', 0))
        .mockReturnValueOnce(retry.promise)
      const { wrapper, auth, error } = await setup()
      await wrapper.get('button').trigger('click')
      const signal = vi.mocked(favoriteService.check).mock.calls[1]?.[1]?.signal
      expect(signal).toBeUndefined()
      if (change === 'post') await wrapper.setProps({ postId: NEXT_POST_ID })
      else if (change === 'account') {
        transitionSession(null)
        auth.user = null
      } else wrapper.unmount()
      await flushPromises()
      expect(signal).toBeUndefined()

      retry.resolve({ is_favorited: false })
      await flushPromises()
      expect(favoriteService.create).not.toHaveBeenCalled()
      expect(enqueue).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    }
  )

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
    await vi.waitFor(() =>
      expect(enqueue).toHaveBeenCalledWith(
        'favorite',
        POST_ID,
        'owner-a',
        undefined,
        expect.any(String)
      )
    )
    expect(info).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    commit('action-1')
    await flushPromises()
    expect(info).toHaveBeenCalledWith('Queued for sync')
    expect(error).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
  })

  it.each([
    { saved: true, idempotencyKey: expect.any(String) },
    { saved: false, idempotencyKey: undefined },
  ])(
    'follows a synced offline action (saved: $saved) on the next click',
    async ({ saved, idempotencyKey }) => {
      vi.mocked(favoriteService.check).mockResolvedValueOnce({ is_favorited: !saved })
      const remove = vi
        .spyOn(favoriteService, 'removeByPostId')
        .mockRejectedValue(new ApiNetworkError('Offline', 0))
      enqueue.mockResolvedValue('action-1')
      const { wrapper, favorites, info, success } = await setup()
      const button = wrapper.get('button')
      await button.trigger('click')
      await vi.waitFor(() => expect(info).toHaveBeenCalledWith('Queued for sync'))
      expect(enqueue).toHaveBeenCalledExactlyOnceWith(
        saved ? 'favorite' : 'unfavorite',
        POST_ID,
        'owner-a',
        undefined,
        idempotencyKey
      )

      notifyFavoriteChange(NEXT_POST_ID, saved)
      await flushPromises()
      expect(button.attributes('aria-pressed')).toBeUndefined()
      expect(button.attributes('aria-label')).toBe(saved ? 'Favorite pending' : 'Removal pending')

      favorites.setKnownFavoriteStatus(POST_ID, saved)
      notifyFavoriteChange(POST_ID, saved)
      await flushPromises()
      expect(button.attributes('aria-pressed')).toBe(String(saved))
      expect(button.attributes('aria-label')).toBe(saved ? 'Unfavorite' : 'Favorite')
      expect(success).not.toHaveBeenCalled()
      expect(favoriteService.check).toHaveBeenCalledOnce()

      remove.mockResolvedValue(undefined)
      vi.mocked(favoriteService.create).mockResolvedValue(favoriteReceipt())
      await button.trigger('click')
      await flushPromises()
      expect(favoriteService.create).toHaveBeenCalledExactlyOnceWith(
        POST_ID,
        {},
        { skipErrorToast: true, idempotencyKey: expect.any(String) }
      )
      expect(remove).toHaveBeenCalledExactlyOnceWith(POST_ID, {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      })
      expect(enqueue).toHaveBeenCalledOnce()
      expect(button.attributes('aria-pressed')).toBe(String(!saved))
    }
  )

  it('ignores invalid notifications and confirmations received after sign-out', async () => {
    vi.mocked(favoriteService.check).mockResolvedValueOnce({ is_favorited: true })
    const { wrapper, auth } = await setup()
    const button = wrapper.get('button')
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id: POST_ID, saved: 'false' } })
    )
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')

    auth.user = null
    await flushPromises()
    notifyFavoriteChange(POST_ID, true)
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBeUndefined()
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('accepts a confirmation before the initial read without releasing a later write', async () => {
    const read = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
    const write =
      Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.removeByPostId>>>()
    vi.mocked(favoriteService.check).mockReturnValueOnce(read.promise)
    const remove = vi.spyOn(favoriteService, 'removeByPostId').mockReturnValueOnce(write.promise)
    const { wrapper } = await setup()
    const button = wrapper.get('button')
    notifyFavoriteChange(POST_ID, true)
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('disabled')).toBeUndefined()

    await button.trigger('click')
    notifyFavoriteChange(POST_ID, true)
    read.resolve({ is_favorited: false })
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    expect(remove).toHaveBeenCalledExactlyOnceWith(POST_ID, {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
    write.resolve(undefined)
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(button.attributes('disabled')).toBeUndefined()
  })

  it('does not repeat a confirmed favorite when an older recheck reports absence', async () => {
    const retry = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.check>>>()
    vi.mocked(favoriteService.check)
      .mockRejectedValueOnce(new ApiNetworkError('Offline', 0))
      .mockReturnValueOnce(retry.promise)
    const { wrapper, error } = await setup()
    const button = wrapper.get('button')
    await button.trigger('click')
    notifyFavoriteChange(POST_ID, true)
    retry.resolve({ is_favorited: false })
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(favoriteService.create).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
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
    transitionSession('owner-b')
    auth.user = { id: 'owner-b', username: 'other', email: 'other@example.test', created_at: '' }
    fail(new Error('Offline'))
    await flushPromises()
    expect(enqueue).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it('synchronizes the shared favorite status after a confirmed add', async () => {
    vi.mocked(favoriteService.create).mockResolvedValueOnce(favoriteReceipt())
    const { wrapper, favorites } = await setup()
    expect(await favorites.getFavoriteStatus(POST_ID)).toBe(false)
    const changes = vi.fn()
    document.addEventListener('journalfavoritechange', changes)

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(await favorites.getFavoriteStatus(POST_ID)).toBe(true)
    expect(favoriteService.check).toHaveBeenCalledTimes(1)
    expect(changes).toHaveBeenCalledOnce()
    expect(changes.mock.calls[0]?.[0]).toMatchObject({ detail: { id: POST_ID, saved: true } })
    document.removeEventListener('journalfavoritechange', changes)
  })

  it('clears an already absent favorite without a success toast or an offline retry', async () => {
    vi.mocked(favoriteService.check).mockResolvedValue({ is_favorited: true })
    const remove = vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(undefined)
    const { wrapper, favorites, success, error } = await setup()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenCalledExactlyOnceWith(POST_ID, {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
    expect(await favorites.getFavoriteStatus(POST_ID)).toBe(false)
    expect(success).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('synchronizes the shared favorite status after a confirmed removal', async () => {
    vi.mocked(favoriteService.check).mockResolvedValue({ is_favorited: true })
    const remove = vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue({
      id: assertUuidV7String(NEXT_POST_ID),
      post_id: assertUuidV7String(POST_ID),
      created_at: '2026-11-07',
    })
    const { wrapper, favorites, success } = await setup()
    expect(await favorites.getFavoriteStatus(POST_ID)).toBe(true)

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(remove).toHaveBeenCalledWith(POST_ID, {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
    expect(await favorites.getFavoriteStatus(POST_ID)).toBe(false)
    expect(favoriteService.check).toHaveBeenCalledTimes(1)
    expect(success).toHaveBeenCalledExactlyOnceWith('Unfavorite')
  })

  it('keeps a completed write in the same session after the action strip unmounts', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.create>>>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(pending.promise)

    const { wrapper, favorites } = await setup()
    await wrapper.get('button').trigger('click')
    wrapper.unmount()
    pending.resolve(favoriteReceipt())
    await flushPromises()

    expect(await favorites.getFavoriteStatus(POST_ID)).toBe(true)
  })

  it('does not copy a completed write into a replacement account', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.create>>>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(pending.promise)

    const { wrapper, auth, favorites } = await setup()
    await wrapper.get('button').trigger('click')
    transitionSession('owner-b')
    auth.user = { id: 'owner-b', username: 'other', email: 'other@example.test', created_at: '' }
    pending.resolve(favoriteReceipt())
    await flushPromises()

    expect(await favorites.getFavoriteStatus(POST_ID)).toBe(false)
  })

  it('ignores a favorite request that completes after its post changes', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.create>>>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(pending.promise)

    const { wrapper, info, error, success } = await setup()
    await wrapper.get('button').trigger('click')
    expect(favoriteService.create).toHaveBeenCalledWith(
      POST_ID,
      {},
      { skipErrorToast: true, idempotencyKey: expect.any(String) }
    )

    await wrapper.setProps({ postId: NEXT_POST_ID })
    await flushPromises()
    pending.resolve(favoriteReceipt())
    await flushPromises()

    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    expect(success).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('does not show a favorite result after the action strip unmounts', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.create>>>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(pending.promise)

    const { wrapper, info, error, success } = await setup()
    await wrapper.get('button').trigger('click')
    wrapper.unmount()
    pending.resolve(favoriteReceipt())
    await flushPromises()

    expect(success).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})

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
    expect(error).toHaveBeenLastCalledWith('Could not load favorites')
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(favoriteService.removeByPostId).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('keeps the retry available after repeated failures without queuing a change', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.mocked(favoriteService.check).mockRejectedValue(new ApiNetworkError('Offline', 0))
    const { wrapper, error } = await setup()
    const button = wrapper.get('button')
    expect(error).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Could not load favorites')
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
    transitionSession('owner-b')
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
    expect(firstSignal?.aborted).toBe(false)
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
    transitionSession(null)
    auth.user = null
    transitionSession(owner?.id ?? null)
    auth.user = owner
    first.reject(new ApiNetworkError('Offline', 0))
    await flushPromises()
    expect(enqueue).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})
