import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive, ref, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFocusTrap, getTopFocusTrap } from '@/composables/useFocusTrap'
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
  pageSize.value = 20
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
      if (hasMore) state.list.mockReturnValueOnce(new Promise(() => undefined))
      await remove(wrapper)
      pending.resolve()
      await flushPromises()

      expect(wrapper.findAll('.relation-card')).toHaveLength(0)
      expect(
        document.activeElement ===
          wrapper.get(hasMore ? '.relations-tab' : '.state-indicator--empty').element
      ).toBe(true)
    }
  )

  it('keeps focus and blocks duplicate actions while waiting, then allows retry after failure', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const wrapper = await render()
    const source = await remove(wrapper)
    expect.soft(source.element.disabled).toBe(true)
    expect.soft(source.attributes('aria-busy')).toBe('true')
    expect.soft(source.find('.btn-loader[aria-hidden="true"]').exists()).toBe(true)
    source.element.click()
    await wrapper.findAll(selector)[1]!.trigger('click')
    expect(state.remove).toHaveBeenCalledTimes(1)

    pending.reject(new Error('Removal unavailable'))
    await flushPromises()
    expect.soft(document.activeElement === source.element).toBe(true)
    expect.soft(source.attributes('aria-disabled')).toBeUndefined()
    expect.soft(source.attributes('aria-busy')).toBeUndefined()
    expect.soft(source.find('.btn-loader').exists()).toBe(false)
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

type RelationMode = 'followers' | 'following' | 'blocked'

function relationPage(ids: number[], hasMore = false) {
  return {
    items: ids.map((id) => ({
      id: 'user-' + id,
      username: 'User ' + id,
      created_at: '2026-12-18T00:00:00Z',
    })),
    has_more: hasMore,
    next_cursor: hasMore ? 'next-page' : null,
  }
}

async function renderRelations(mode: RelationMode, initialPage = relationPage([1, 2], true)) {
  state.list.mockResolvedValueOnce(initialPage)
  state.summary.mockResolvedValue({ followers: 4, following: 4, blocked: 4 })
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

async function loadRelations(wrapper: VueWrapper, focus = true) {
  const pending = Promise.withResolvers<ReturnType<typeof relationPage>>()
  state.list.mockReturnValueOnce(pending.promise)
  const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
  if (focus) button.element.focus()
  await button.trigger('click')
  expect(state.list).toHaveBeenCalledTimes(2)
  return { pending, button }
}

describe.each(['followers', 'following', 'blocked'] as const)(
  'Profile %s pagination focus',
  (mode) => {
    it('focuses the first added result after a valid final page', async () => {
      const wrapper = await renderRelations(mode)
      const { pending, button } = await loadRelations(wrapper)
      expect(document.activeElement).toBe(button.element)
      pending.resolve(relationPage([2, 3, 4]))
      await flushPromises()

      const rows = wrapper.findAll('.relation-card')
      expect(rows).toHaveLength(4)
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(document.activeElement === rows[2]!.element).toBe(true)
    })

    it('retains the current rows and retry focus when the next cursor is missing', async () => {
      const wrapper = await renderRelations(mode)
      const { pending, button } = await loadRelations(wrapper)
      expect(document.activeElement).toBe(button.element)
      pending.resolve({ ...relationPage([2, 3, 4]), has_more: true })
      await flushPromises()
      expect(wrapper.findAll('.relation-card')).toHaveLength(2)
      expect(wrapper.get('[role="status"]').text()).toContain('common.error')
      expect(document.activeElement).toBe(button.element)
    })

    it.each([{ ids: [] }, { ids: [1, 2] }])(
      'focuses the last retained result for an empty or duplicate page $ids',
      async ({ ids }) => {
        const wrapper = await renderRelations(mode)
        const { pending } = await loadRelations(wrapper)
        pending.resolve(relationPage(ids))
        await flushPromises()

        const rows = wrapper.findAll('.relation-card')
        expect(rows).toHaveLength(2)
        expect(document.activeElement === rows[1]!.element).toBe(true)
      }
    )

    it('focuses the empty state when no results remain', async () => {
      const wrapper = await renderRelations(mode, relationPage([], true))
      const { pending } = await loadRelations(wrapper)
      pending.resolve(relationPage([]))
      await flushPromises()

      expect(document.activeElement === wrapper.get('.state-indicator--empty').element).toBe(true)
    })

    it('does not move focus for an unfocused activation', async () => {
      const wrapper = await renderRelations(mode)
      const { pending } = await loadRelations(wrapper, false)
      pending.resolve(relationPage([3]))
      await flushPromises()

      expect(document.activeElement).toBe(document.body)
    })

    it.each([false, true])(
      'preserves focus moved away while waiting (blurred %s)',
      async (blurred) => {
        const wrapper = await renderRelations(mode)
        const { pending } = await loadRelations(wrapper)
        const target = document.createElement('button')
        document.body.append(target)
        target.focus()
        if (blurred) target.blur()
        pending.resolve(relationPage([3]))
        await flushPromises()

        expect(document.activeElement).toBe(blurred ? document.body : target)
      }
    )

    it('keeps focus on pagination when more pages remain', async () => {
      const wrapper = await renderRelations(mode)
      const { pending, button } = await loadRelations(wrapper)
      pending.resolve({ ...relationPage([3], true), next_cursor: 'third-page' })
      await flushPromises()

      expect(wrapper.findAll('.relation-card')).toHaveLength(3)
      expect(document.activeElement).toBe(button.element)
    })

    it('preserves the previous page on a malformed page-size refresh', async () => {
      const wrapper = await renderRelations(mode)
      state.list.mockResolvedValueOnce({ items: null, has_more: false })
      pageSize.value = 30
      await flushPromises()

      expect(state.toast.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(wrapper.findAll('.relation-name').map((row) => row.text())).toEqual([
        'User 1',
        'User 2',
      ])
      state.list.mockResolvedValueOnce(relationPage([3]))
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(state.list.mock.lastCall?.[0]).toMatchObject({ limit: 30, cursor: 'next-page' })
      expect(wrapper.findAll('.relation-card')).toHaveLength(3)
    })

    it('keeps the last valid cursor and focus when a page loops back', async () => {
      const wrapper = await renderRelations(mode)
      const { pending, button } = await loadRelations(wrapper)
      pending.resolve({ ...relationPage([3], true), next_cursor: 'third-page' })
      await flushPromises()

      state.list.mockResolvedValueOnce(relationPage([4], true))
      await button.trigger('click')
      await flushPromises()
      expect(wrapper.findAll('.relation-card')).toHaveLength(3)
      expect(state.toast.error).not.toHaveBeenCalled()
      expect(wrapper.get('[role="status"]').text()).toContain('common.error')
      expect(document.activeElement).toBe(button.element)

      state.list.mockResolvedValueOnce(relationPage([5]))
      await button.trigger('click')
      await flushPromises()
      expect(state.list.mock.lastCall?.[0]).toMatchObject({ cursor: 'third-page' })
      const rows = wrapper.findAll('.relation-card')
      expect(rows).toHaveLength(4)
      expect(rows[3]!.text()).toContain('User 5')
      expect(document.activeElement).toBe(rows[3]!.element)
    })

    it('focuses the first unique new account even with repeated IDs on both pages', async () => {
      const wrapper = await renderRelations(mode, relationPage([1, 1], true))
      expect(wrapper.findAll('.relation-card')).toHaveLength(1)
      const { pending } = await loadRelations(wrapper)
      pending.resolve(relationPage([1, 2, 2]))
      await flushPromises()
      const rows = wrapper.findAll('.relation-card')
      expect(rows).toHaveLength(2)
      expect(document.activeElement).toBe(rows[1]!.element)
    })

    it('keeps focus on pagination after a failed request', async () => {
      const wrapper = await renderRelations(mode)
      const { pending, button } = await loadRelations(wrapper)
      pending.reject(new Error('Pagination unavailable'))
      await flushPromises()

      expect(wrapper.findAll('.relation-card')).toHaveLength(2)
      expect(document.activeElement).toBe(button.element)
      expect(button.attributes('aria-disabled')).toBeUndefined()
      expect(state.toast.error).not.toHaveBeenCalled()
      expect(wrapper.get('[role="status"]').text()).toContain('common.error')
    })

    it.each(['page-size refresh', 'session change', 'mode change'] as const)(
      'ignores a page superseded by %s',
      async (boundary) => {
        const wrapper = await renderRelations(mode)
        const { pending } = await loadRelations(wrapper)
        const config = state.list.mock.calls[1]![1] as { signal: AbortSignal }
        state.list.mockResolvedValueOnce(relationPage([8]))
        if (boundary === 'page-size refresh') {
          pageSize.value = 30
        } else if (boundary === 'session change') {
          state.auth.user = { id: 'another-reader' }
          transitionAuthSessionScope('another-reader')
        } else {
          const nextMode = {
            followers: 'following',
            following: 'blocked',
            blocked: 'followers',
          } as const
          await wrapper.setProps({ mode: nextMode[mode] })
        }
        await flushPromises()
        pending.resolve(relationPage([3]))
        await flushPromises()

        expect.soft(config.signal.aborted).toBe(true)
        expect.soft(state.list).toHaveBeenCalledTimes(3)
        expect.soft(wrapper.findAll('.relation-card')).toHaveLength(1)
        expect.soft(wrapper.text()).toContain('User 8')
        expect.soft(wrapper.text()).not.toContain('User 3')
        expect(document.activeElement).toBe(document.body)
      }
    )

    it('ignores a page after unmount', async () => {
      const wrapper = await renderRelations(mode)
      const { pending } = await loadRelations(wrapper)
      const config = state.list.mock.calls[1]![1] as { signal: AbortSignal }
      wrapper.unmount()
      wrappers.splice(wrappers.indexOf(wrapper), 1)
      pending.resolve(relationPage([3]))
      await flushPromises()

      expect(config.signal.aborted).toBe(true)
      expect(document.activeElement).toBe(document.body)
    })

    it('does not compete with an active focus trap', async () => {
      const wrapper = await renderRelations(mode)
      const { pending } = await loadRelations(wrapper)
      const trap = mount(
        defineComponent({
          setup() {
            const root = ref<HTMLElement | null>(null)
            useFocusTrap(root, true, { autoFocus: false, restoreFocus: false })
            return () => h('div', { ref: root, tabindex: -1 }, 'Another dialog')
          },
        }),
        { attachTo: document.body }
      )
      wrappers.push(trap)
      expect(getTopFocusTrap()).not.toBeNull()
      pending.resolve(relationPage([3]))
      await flushPromises()

      expect(document.activeElement).toBe(document.body)
    })
  }
)

describe.each(['following', 'blocked'] as const)('Profile %s pagination during removal', (mode) => {
  it('cancels the old page after removal and focuses the new result after an immediate retry', async () => {
    const wrapper = await renderRelations(mode)
    const { pending, button } = await loadRelations(wrapper)
    state.remove.mockResolvedValueOnce(undefined)
    const action = wrapper.get<HTMLButtonElement>('.relation-action')
    action.element.focus()
    await action.trigger('click')
    await flushPromises()

    expect(state.remove).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.relation-card')).toHaveLength(1)
    expect(state.list.mock.calls[1]?.[1]?.signal.aborted).toBe(true)
    button.element.focus()
    pending.resolve(relationPage([1, 2, 3]))
    await flushPromises()
    expect(wrapper.findAll('.relation-card')).toHaveLength(1)
    expect(wrapper.text()).toContain('User 2')
    expect(wrapper.text()).not.toContain('User 3')
    const freshPage = Promise.withResolvers<ReturnType<typeof relationPage>>()
    state.list.mockReturnValueOnce(freshPage.promise)
    await button.trigger('click')
    freshPage.resolve(relationPage([3]))
    await flushPromises()
    const rows = wrapper.findAll('.relation-card')
    expect(rows).toHaveLength(2)
    expect(rows[1]!.text()).toContain('User 3')
    expect(document.activeElement === rows[1]!.element).toBe(true)
  })
})
