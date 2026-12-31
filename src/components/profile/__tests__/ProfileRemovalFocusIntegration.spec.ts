import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileLikesTab from '../ProfileLikesTab.vue'
import ProfileCommentFavoritesTab from '../ProfileCommentFavoritesTab.vue'
import ProfileCommentsTab from '../ProfileCommentsTab.vue'

const state = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null },
  remove: vi.fn(),
  list: vi.fn(),
  summary: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))
const locale = ref('en')
const pageSize = ref(20)

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/stores', () => ({
  useAuthStore: () => state.auth,
  useToastStore: () => state.toast,
}))
vi.mock('@/api', () => ({
  ApiError: class extends Error {},
  commentService: {
    unlikeComment: state.remove,
    unfavoriteComment: state.remove,
    deleteComment: state.remove,
  },
  historyService: {
    getMyLikes: state.list,
    getMyCommentFavorites: state.list,
    getMyComments: state.list,
    getSummary: state.summary,
    getStats: state.summary,
  },
}))
vi.mock('@/composables/usePreferredPageSize', () => ({ usePreferredPageSize: () => pageSize }))
vi.mock('@/utils/date', () => ({ formatRelativeTime: (value: string) => value }))

const wrappers: VueWrapper[] = []
const frames = new Map<number, FrameRequestCallback>()
let frameId = 0

async function flushFrame() {
  await nextTick()
  for (const [id, callback] of [...frames]) {
    if (frames.delete(id)) callback(0)
  }
  await nextTick()
}

beforeEach(() => {
  pageSize.value = 20
  state.auth = reactive({ user: { id: 'reader' } })
  transitionAuthSessionScope('reader')
  state.remove.mockReset()
  state.list.mockReset()
  state.summary.mockReset()
  state.toast.success.mockReset()
  state.toast.error.mockReset()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.isConnected ? this.parentElement : null
  })
})

afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushFrame()
  frames.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe.each([
  ['likes', ProfileLikesTab, '.unlike-btn'],
  ['comment favorites', ProfileCommentFavoritesTab, '.unfav-btn'],
  ['comments', ProfileCommentsTab, '.delete-btn'],
] as const)('Profile %s removal focus', (_name, component, selector) => {
  function page(ids: (string | number)[], hasMore = false) {
    return {
      items: ids.map((id) => ({
        id,
        comment_id: id,
        content: 'Comment ' + id,
        post_uuid: '0195fe30-6f9d-7f31-9e6f-000000000001',
        post_id: '0195fe30-6f9d-7f31-9e6f-000000000001',
        post_title: 'Source ' + id,
        created_at: '2026-12-18T00:00:00Z',
        favorited_at: '2026-12-18T00:00:00Z',
      })),
      has_more: hasMore,
      next_cursor: hasMore ? 'next-page' : null,
    }
  }

  async function render(count = 2, hasMore = false) {
    state.list.mockResolvedValue(
      page(
        Array.from({ length: count }, (_, i) => String(i + 1)),
        hasMore
      )
    )
    state.summary.mockResolvedValue({
      likes_count: count,
      comment_favorites_count: count,
      comments_count: count,
    })
    const wrapper = mount(component, {
      attachTo: document.body,
      props: component === ProfileCommentsTab ? {} : { showHeader: false },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { AnimatedIcon: true, Skeleton: true },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()
    return wrapper
  }

  async function confirm(wrapper: VueWrapper, index = 0) {
    const source = wrapper.findAll<HTMLButtonElement>(selector)[index]!
    source.element.focus()
    await source.trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull())
    await flushFrame()
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!
    expect(dialog.contains(document.activeElement)).toBe(true)
    const button = dialog.querySelectorAll<HTMLButtonElement>('.confirm-dialog__actions button')[1]!
    button.focus()
    button.click()
    await nextTick()
    return source
  }

  const uuid = '019AB001-0000-7000-8000-000000000001'
  it.each([
    { first: 'removal', original: uuid, refreshed: uuid.toLowerCase() },
    { first: 'refresh', original: uuid, refreshed: uuid.toLowerCase() },
    { first: 'refresh', original: 7, refreshed: '7' },
  ])(
    'keeps removal tied to the same comment across equivalent IDs ($original, $first first)',
    async ({ first, original, refreshed }) => {
      const removal = Promise.withResolvers<void>()
      const refresh = Promise.withResolvers<ReturnType<typeof page>>()
      state.list
        .mockResolvedValueOnce(page([original, 'other']))
        .mockReturnValueOnce(refresh.promise)
      state.remove.mockReturnValueOnce(removal.promise)
      const wrapper = await render()
      await confirm(wrapper)
      await flushFrame()
      pageSize.value = 30
      await nextTick()
      expect(state.list).toHaveBeenCalledTimes(2)

      if (first === 'removal') {
        removal.resolve()
        await flushPromises()
      }
      refresh.resolve(page([refreshed, 'other'], true))
      await flushPromises()
      const action = wrapper.get(selector)
      expect.soft(action.attributes('aria-disabled')).toBe(first === 'refresh' ? 'true' : undefined)
      expect.soft(document.activeElement === action.element).toBe(true)
      if (first === 'refresh') {
        await action.trigger('click')
        await flushFrame()
        removal.resolve()
        await flushPromises()
      }
      expect(document.querySelector('[role="alertdialog"]')).toBeNull()
      expect(state.remove.mock.calls.map(([id]) => id)).toEqual([String(original)])
      expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
      expect(wrapper.get('.timeline-item').text()).toContain('Comment other')
      expect(document.activeElement === wrapper.get(selector).element).toBe(true)

      state.list.mockResolvedValueOnce(page(['later']))
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(state.list.mock.lastCall?.[0]).toMatchObject({ limit: 30, cursor: 'next-page' })
      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    }
  )

  it.each([0, 1, 2])(
    'keeps focus during removal and hands it to a neighbor (index %i)',
    async (index) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render(3)
      const source = await confirm(wrapper, index)
      await flushFrame()
      expect.soft(document.activeElement === source.element).toBe(true)

      pending.resolve()
      await flushPromises()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(
        document.activeElement === wrapper.findAll(selector)[Math.min(index, 1)]!.element
      ).toBe(true)
    }
  )

  it.each([false, true])(
    'focuses the empty result or next-page control after the last row (hasMore %s)',
    async (hasMore) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render(1, hasMore)
      await confirm(wrapper)
      await flushFrame()
      pending.resolve()
      await flushPromises()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
      expect(
        document.activeElement ===
          wrapper.get(hasMore ? '.load-more-btn' : '.state-indicator--empty').element
      ).toBe(true)
    }
  )

  it('keeps the source focused and prevents another request until a failure finishes', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    const source = await confirm(wrapper)
    await flushFrame()
    expect.soft(document.activeElement === source.element).toBe(true)
    await source.trigger('click')
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(state.remove).toHaveBeenCalledTimes(1)

    pending.reject(new Error('Removal unavailable'))
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    expect(document.activeElement === source.element).toBe(true)
    expect(source.attributes('aria-disabled')).toBeUndefined()
  })

  it('keeps the next row focused when the request finishes before the close frame', async () => {
    state.remove.mockResolvedValueOnce(undefined)
    const wrapper = await render()
    await confirm(wrapper)
    await flushPromises()
    await flushFrame()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
    expect(document.activeElement === wrapper.get(selector).element).toBe(true)
  })

  it('preserves focus moved by the user while the request is pending', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    await confirm(wrapper)
    await flushFrame()
    const link = wrapper.findAll<HTMLButtonElement>('.post-link')[1]!
    link.element.focus()
    pending.resolve()
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
    expect(document.activeElement).toBe(link.element)
  })

  it('does not move focus after the session changes', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    await confirm(wrapper)
    await flushFrame()
    state.auth.user = { id: 'other-reader' }
    transitionAuthSessionScope('other-reader')
    await flushPromises()
    const target = wrapper.get<HTMLButtonElement>('.post-link')
    target.element.focus()
    pending.resolve()
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    expect(document.activeElement === target.element).toBe(true)
  })

  it.runIf(component !== ProfileLikesTab)(
    'leaves the next confirmation in control when the first removal completes',
    async () => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render()
      await confirm(wrapper)
      await flushFrame()
      const second = wrapper.findAll<HTMLButtonElement>(selector)[1]!
      second.element.focus()
      await second.trigger('click')
      await flushFrame()
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!
      const focused = document.activeElement
      expect(dialog.contains(focused)).toBe(true)
      pending.resolve()
      await flushPromises()
      await flushFrame()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
      expect(document.querySelector('[role="alertdialog"]')).toBe(dialog)
      expect(document.activeElement === focused).toBe(true)
    }
  )

  it.runIf(component === ProfileCommentsTab)(
    'keeps the nearest next row when an earlier comment is also being deleted',
    async () => {
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const wrapper = await render(4)
      await confirm(wrapper, 0)
      await flushFrame()
      await confirm(wrapper, 1)
      await flushFrame()
      expect(state.remove.mock.calls.map(([id]) => id)).toEqual(['1', '2'])

      second.resolve()
      await flushPromises()
      const next = wrapper.findAll<HTMLButtonElement>(selector)[1]!
      expect(wrapper.findAll('.timeline-item')[1]!.text()).toContain('Comment 3')
      expect(document.activeElement === next.element).toBe(true)
      first.resolve()
      await flushPromises()
      expect(document.activeElement === next.element).toBe(true)
    }
  )

  it.runIf(component === ProfileCommentsTab)(
    'keeps the nearest next row when two deletions finish before the DOM updates',
    async () => {
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const wrapper = await render(4)
      await confirm(wrapper, 0)
      await flushFrame()
      await confirm(wrapper, 1)
      await flushFrame()

      second.resolve()
      first.resolve()
      await flushPromises()

      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(wrapper.get('.timeline-item').text()).toContain('Comment 3')
      expect(document.activeElement === wrapper.get(selector).element).toBe(true)
    }
  )
  it.each(['resolve', 'reject'] as const)(
    'waits for a previous view removal to %s before reading reopened rows',
    async (outcome) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockImplementationOnce((_id, { signal }: { signal: AbortSignal }) => {
        signal.throwIfAborted()
        signal.addEventListener('abort', () => pending.reject(signal.reason), { once: true })
        return pending.promise
      })
      const previous = await render()
      await confirm(previous)
      previous.unmount()
      const reopened = await render(outcome === 'resolve' ? 1 : 2)
      expect(state.list).toHaveBeenCalledTimes(1)
      expect(state.summary).toHaveBeenCalledTimes(1)
      state.list.mockResolvedValueOnce(page(outcome === 'resolve' ? ['2'] : ['1', '2']))
      if (outcome === 'resolve') pending.resolve()
      else pending.reject(new Error('Removal failed'))
      await flushPromises()
      expect(state.list).toHaveBeenCalledTimes(2)
      expect(state.summary).toHaveBeenCalledTimes(2)
      expect(reopened.findAll('.timeline-item')).toHaveLength(outcome === 'resolve' ? 1 : 2)
      expect(reopened.text()).toContain('Comment 2')
      expect(reopened.text().includes('Comment 1')).toBe(outcome === 'reject')
      expect(state.remove).toHaveBeenCalledTimes(1)
      expect(state.toast.success).not.toHaveBeenCalled()
      expect(state.toast.error).not.toHaveBeenCalled()
      transitionAuthSessionScope(null)
      expect(state.remove.mock.calls[0]![1].signal.aborted).toBe(false)
    }
  )

  it('cancels a departed view removal on session renewal without blocking the new list', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const previous = await render()
    await confirm(previous)
    const signal: AbortSignal = state.remove.mock.calls[0]![1].signal
    previous.unmount()
    expect.soft(signal.aborted).toBe(false)
    transitionAuthSessionScope('reader')
    expect(signal.aborted).toBe(true)
    const reopened = await render()
    expect(state.list).toHaveBeenCalledTimes(2)
    pending.resolve()
    await flushPromises()
    expect(reopened.findAll('.timeline-item')).toHaveLength(2)
    expect(state.toast.success).not.toHaveBeenCalled()
    expect(state.toast.error).not.toHaveBeenCalled()
  })

  it('can paginate in the original view while its own removal is pending', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render(2, true)
    await confirm(wrapper)
    state.list.mockResolvedValueOnce(page(['3']))
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('.timeline-item')).toHaveLength(3)
    pending.resolve()
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    expect(wrapper.text()).toContain('Comment 3')
  })
})
