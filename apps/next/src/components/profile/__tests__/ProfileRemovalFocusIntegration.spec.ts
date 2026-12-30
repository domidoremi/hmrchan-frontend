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
        post_uuid: 'source-' + id,
        post_id: 'source-' + id,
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
    state.summary.mockResolvedValue({ likes: count, commentFavorites: count, comments: count })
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
      const refreshSignal = state.list.mock.lastCall?.[1].signal as AbortSignal

      if (first === 'removal') {
        removal.resolve()
        await flushPromises()
      }
      refresh.resolve(page([refreshed, 'other'], true))
      await flushPromises()
      const action = wrapper.get(selector)
      expect((action.element as HTMLButtonElement).disabled).toBe(first === 'refresh')
      expect(document.activeElement === document.body).toBe(first === 'refresh')
      if (first === 'refresh') {
        await action.trigger('click')
        await flushFrame()
        removal.resolve()
        await flushPromises()
      }
      expect(state.remove).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[role="alertdialog"]')).toBeNull()
      expect(refreshSignal.aborted).toBe(first === 'removal')
      expect(state.remove.mock.calls.map(([id]) => id)).toEqual([String(original)])
      expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
      expect(wrapper.get('.timeline-item').text()).toContain('Comment other')
      expect(document.activeElement === wrapper.get(selector).element).toBe(true)
      expect(wrapper.find('.load-more-btn').exists()).toBe(first === 'refresh')
      if (first === 'removal') {
        state.list.mockResolvedValueOnce(page(['other'], true))
        pageSize.value = 20
        await flushPromises()
      }

      state.list.mockResolvedValueOnce(page(['later']))
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(state.list.mock.lastCall?.[0]).toMatchObject({
        limit: first === 'removal' ? 20 : 30,
        cursor: 'next-page',
      })
      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    }
  )

  it.each([0, 1, 2])(
    'locks every action during removal and then focuses a neighbor (index %i)',
    async (index) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render(3)
      await confirm(wrapper, index)
      await flushFrame()
      expect(document.activeElement).toBe(document.body)
      expect(
        wrapper.findAll<HTMLButtonElement>(selector).every((button) => button.element.disabled)
      ).toBe(true)

      pending.resolve()
      await flushPromises()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(
        document.activeElement === wrapper.findAll(selector)[Math.min(index, 1)]!.element
      ).toBe(true)
    }
  )

  it.each([false, true])(
    'focuses the empty result or refreshing root after the last row (hasMore %s)',
    async (hasMore) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render(1, hasMore)
      await confirm(wrapper)
      await flushFrame()
      if (hasMore) state.list.mockReturnValueOnce(new Promise(() => {}))
      pending.resolve()
      await flushPromises()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
      expect(
        document.activeElement ===
          (hasMore ? wrapper.element : wrapper.get('.state-indicator--empty').element)
      ).toBe(true)
      expect(state.list).toHaveBeenCalledTimes(hasMore ? 2 : 1)
    }
  )

  it('prevents duplicate requests and restores the source after a failure unlocks it', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    const source = await confirm(wrapper)
    await flushFrame()
    expect(document.activeElement).toBe(document.body)
    expect(source.element.disabled).toBe(true)
    await source.trigger('click')
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(state.remove).toHaveBeenCalledTimes(1)

    pending.reject(new Error('Removal unavailable'))
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    expect(document.activeElement === source.element).toBe(true)
    expect(source.element.disabled).toBe(false)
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
    const target = document.createElement('button')
    document.body.append(target)
    target.focus()
    pending.resolve()
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
    expect(document.activeElement).toBe(target)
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
    const target = document.createElement('button')
    document.body.append(target)
    target.focus()
    pending.resolve()
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    expect(document.activeElement).toBe(target)
  })

  it.runIf(component !== ProfileLikesTab)(
    'allows the next confirmation only after the global removal lock clears',
    async () => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render()
      await confirm(wrapper)
      await flushFrame()
      const second = wrapper.findAll<HTMLButtonElement>(selector)[1]!
      expect(second.element.disabled).toBe(true)
      await second.trigger('click')
      await flushFrame()
      expect(document.querySelector('[role="alertdialog"]')).toBeNull()
      expect(state.remove).toHaveBeenCalledTimes(1)
      pending.resolve()
      await flushPromises()
      await flushFrame()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
      expect(document.activeElement).toBe(second.element)
      expect(second.element.disabled).toBe(false)
      await second.trigger('click')
      await flushFrame()
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
  )

  it.runIf(component === ProfileCommentsTab)(
    'blocks overlapping deletions then focuses the nearest row for the next deletion',
    async () => {
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const wrapper = await render(4)
      await confirm(wrapper, 0)
      await flushFrame()
      const blocked = wrapper.findAll<HTMLButtonElement>(selector)[1]!
      expect(blocked.element.disabled).toBe(true)
      await blocked.trigger('click')
      await flushFrame()
      expect(document.querySelector('[role="alertdialog"]')).toBeNull()
      expect(state.remove.mock.calls.map(([id]) => id)).toEqual(['1'])
      first.resolve()
      await flushPromises()
      await confirm(wrapper, 0)
      await flushFrame()
      expect(state.remove.mock.calls.map(([id]) => id)).toEqual(['1', '2'])

      second.resolve()
      await flushPromises()
      const next = wrapper.findAll<HTMLButtonElement>(selector)[0]!
      expect(wrapper.findAll('.timeline-item')[0]!.text()).toContain('Comment 3')
      expect(document.activeElement === next.element).toBe(true)
    }
  )

  it.runIf(component === ProfileCommentsTab)(
    'focuses the nearest row when serial deletions each finish before the close frame',
    async () => {
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const wrapper = await render(4)
      await confirm(wrapper, 0)
      await flushFrame()
      first.resolve()
      await flushPromises()
      await confirm(wrapper, 0)
      second.resolve()
      await flushPromises()
      await flushFrame()

      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(wrapper.get('.timeline-item').text()).toContain('Comment 3')
      expect(document.activeElement === wrapper.get(selector).element).toBe(true)
    }
  )

  it.each([false, true])(
    'does not restore focus after failure if the user moved it (then blurred %s)',
    async (blur) => {
      const pending = Promise.withResolvers<void>()
      state.remove.mockReturnValueOnce(pending.promise)
      const wrapper = await render()
      await confirm(wrapper)
      await flushFrame()
      const target = document.createElement('button')
      document.body.append(target)
      target.focus()
      if (blur) target.blur()
      pending.reject(new Error('Removal unavailable'))
      await flushPromises()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(
        wrapper.findAll<HTMLButtonElement>(selector).every((button) => !button.element.disabled)
      ).toBe(true)
      expect(document.activeElement).toBe(blur ? document.body : target)
    }
  )
})
