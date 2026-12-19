import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive, ref, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileRelationsTab from '../ProfileRelationsTab.vue'

const state = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null },
  list: vi.fn(),
  summary: vi.fn(),
  remove: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))
const pageSize = ref(20)

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('pinia', async () => ({
  ...(await vi.importActual<typeof import('pinia')>('pinia')),
  storeToRefs: <T extends object>(store: T) => toRefs(store),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => state.auth,
  useToastStore: () => state.toast,
}))
vi.mock('@/api', () => ({
  ApiError: class extends Error {},
  userRelationsService: {
    getFollowers: state.list,
    getFollowing: state.list,
    getBlockedUsers: state.list,
    getSummary: state.summary,
    unfollowUser: state.remove,
    unblockUser: state.remove,
  },
}))
vi.mock('@/composables/usePreferredPageSize', () => ({ usePreferredPageSize: () => pageSize }))

const wrappers: VueWrapper[] = []
const selector = '.relation-actions > button:last-child'

beforeEach(() => {
  state.auth = reactive({ user: { id: 'reader' } })
  transitionAuthSessionScope('reader')
  state.list.mockReset()
  state.summary.mockReset()
  state.remove.mockReset()
  state.toast.success.mockReset()
  state.toast.error.mockReset()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.replaceChildren()
})

describe.each(['following', 'blocked'] as const)('Profile %s removal focus', (mode) => {
  async function render(count = 3, hasMore = false) {
    state.list.mockResolvedValue({
      items: Array.from({ length: count }, (_, index) => ({
        id: 'user-' + (index + 1),
        username: 'User ' + (index + 1),
        created_at: '2026-12-18T00:00:00Z',
      })),
      has_more: hasMore,
      next_cursor: hasMore ? 'next-page' : null,
    })
    state.summary.mockResolvedValue({ [mode]: count })
    const wrapper = mount(ProfileRelationsTab, {
      attachTo: document.body,
      props: { mode, showHeader: false },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { AnimatedIcon: true, Avatar: true, Skeleton: true },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()
    return wrapper
  }

  async function remove(wrapper: VueWrapper, index = 0) {
    const source = wrapper.findAll<HTMLButtonElement>(selector)[index]!
    source.element.focus()
    await source.trigger('click')
    return source
  }

  it.each([0, 1, 2])('focuses the nearest action after removing row %i', async (index) => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    const source = await remove(wrapper, index)
    expect.soft(document.activeElement === source.element).toBe(true)

    pending.resolve()
    await flushPromises()

    expect(wrapper.findAll('.relation-card')).toHaveLength(2)
    expect(source.element.isConnected).toBe(false)
    expect(document.activeElement === wrapper.findAll(selector)[Math.min(index, 1)]!.element).toBe(
      true
    )
  })

  it.each([false, true])(
    'focuses the empty result or pagination after the last row (hasMore %s)',
    async (hasMore) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render(1, hasMore)
      await remove(wrapper)
      pending.resolve()
      await flushPromises()

      expect(wrapper.findAll('.relation-card')).toHaveLength(0)
      expect(
        document.activeElement ===
          wrapper.get(hasMore ? '.load-more-btn' : '.state-indicator--empty').element
      ).toBe(true)
    }
  )

  it('keeps focus and blocks duplicate actions while waiting, then allows retry after failure', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const wrapper = await render()
    const source = await remove(wrapper)
    expect.soft(source.element.disabled).toBe(false)
    expect.soft(source.attributes('aria-disabled')).toBe('true')
    expect.soft(source.attributes('aria-busy')).toBe('true')
    expect.soft(source.find('.animate-spin[aria-hidden="true"]').exists()).toBe(true)
    source.element.click()
    await wrapper.findAll(selector)[1]!.trigger('click')
    expect(state.remove).toHaveBeenCalledTimes(1)

    pending.reject(new Error('Removal unavailable'))
    await flushPromises()
    expect.soft(document.activeElement === source.element).toBe(true)
    expect.soft(source.attributes('aria-disabled')).toBeUndefined()
    expect.soft(source.attributes('aria-busy')).toBeUndefined()
    expect.soft(source.find('.animate-spin').exists()).toBe(false)
    expect(state.toast.error).toHaveBeenCalledExactlyOnceWith('common.error')

    await source.trigger('click')
    await flushPromises()
    expect(state.remove).toHaveBeenCalledTimes(2)
    expect(document.activeElement === wrapper.get(selector).element).toBe(true)
  })

  it('hands focus to the next action when the request succeeds immediately', async () => {
    state.remove.mockResolvedValueOnce(undefined)
    const wrapper = await render()
    await remove(wrapper)
    await flushPromises()

    expect(wrapper.findAll('.relation-card')).toHaveLength(2)
    expect(document.activeElement === wrapper.get(selector).element).toBe(true)
  })

  it('preserves focus moved to another profile while removal is pending', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    await remove(wrapper)
    const target = wrapper.get<HTMLButtonElement>('.relation-card:nth-child(2) button')
    target.element.focus()
    pending.resolve()
    await flushPromises()

    expect(wrapper.findAll('.relation-card')).toHaveLength(2)
    expect(document.activeElement).toBe(target.element)
  })

  it.each(['session change', 'unmount'] as const)(
    'ignores a late removal after %s',
    async (boundary) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render()
      await remove(wrapper)
      if (boundary === 'session change') {
        state.auth.user = { id: 'another-reader' }
        transitionAuthSessionScope('another-reader')
        await flushPromises()
      } else {
        wrapper.unmount()
        wrappers.splice(wrappers.indexOf(wrapper), 1)
      }
      const target = document.createElement('button')
      document.body.append(target)
      target.focus()
      pending.resolve()
      await flushPromises()
      await nextTick()

      expect(document.activeElement).toBe(target)
      expect(state.toast.success).not.toHaveBeenCalled()
      expect(state.toast.error).not.toHaveBeenCalled()
    }
  )
})
