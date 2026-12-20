import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { favoriteService } from '@/api'
import { useAuthStore, useToastStore } from '@/stores'
import PostActionStrip from '../PostActionStrip.vue'

const enqueue = vi.hoisted(() => vi.fn())
vi.mock('@/utils/cache/offlineQueue', () => ({ addOfflineAction: enqueue }))
enableAutoUnmount(afterEach)
const POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
const NEXT_POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'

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
  const success = vi.spyOn(toast, 'success')
  await flushPromises()
  return { wrapper, auth, info, error, success }
}

describe('PostActionStrip favorite actions', () => {
  beforeEach(() => {
    enqueue.mockReset()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.spyOn(favoriteService, 'check').mockResolvedValue({ is_favorited: false })
    vi.spyOn(favoriteService, 'create').mockRejectedValue(new TypeError('Offline'))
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
    expect(remove).toHaveBeenCalledWith(POST_ID)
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
        {} as Awaited<ReturnType<typeof favoriteService.create>>
      )

      if (target === 'post') await wrapper.setProps({ postId: NEXT_POST_ID })
      else {
        auth.user = {
          id: 'owner-b',
          username: 'other',
          email: 'other@example.test',
          created_at: '',
        }
      }
      await flushPromises()

      expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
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
        target === 'post' ? NEXT_POST_ID : POST_ID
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
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')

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

    pending.reject(new TypeError('Offline'))
    await flushPromises()
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false')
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

  it('ignores a favorite request that completes after its post changes', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof favoriteService.create>>>()
    vi.mocked(favoriteService.create).mockReturnValueOnce(pending.promise)

    const { wrapper, info, error, success } = await setup()
    await wrapper.get('button').trigger('click')
    expect(favoriteService.create).toHaveBeenCalledWith(POST_ID)

    await wrapper.setProps({ postId: NEXT_POST_ID })
    await flushPromises()
    pending.resolve({} as Awaited<ReturnType<typeof favoriteService.create>>)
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
    pending.resolve({} as Awaited<ReturnType<typeof favoriteService.create>>)
    await flushPromises()

    expect(success).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})
