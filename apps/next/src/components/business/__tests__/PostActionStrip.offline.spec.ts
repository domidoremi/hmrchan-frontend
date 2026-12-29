import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError, ApiNetworkError, favoriteService } from '@/api'
import { useAuthStore, useToastStore } from '@/stores'
import PostActionStrip from '../PostActionStrip.vue'

const enqueue = vi.hoisted(() => vi.fn())
vi.mock('@/utils/cache/offlineQueue', () => ({ addOfflineAction: enqueue }))
enableAutoUnmount(afterEach)
const POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'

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
    vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(true)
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
    const first = Promise.withResolvers<boolean>()
    const second = Promise.withResolvers<boolean>()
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
    first.resolve(true)
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('disabled')).toBeDefined()
    expect(success).not.toHaveBeenCalled()
    second.resolve(true)
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(success).toHaveBeenCalledTimes(1)
  })

  it('ignores an offline failure after switching away and back to the same account', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const first = Promise.withResolvers<boolean>()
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
