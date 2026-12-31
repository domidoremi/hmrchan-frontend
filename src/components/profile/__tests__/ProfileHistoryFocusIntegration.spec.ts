import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileHistoryTab from '../ProfileHistoryTab.vue'

const state = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null },
  clear: vi.fn(),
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
  historyService: {
    clearBrowsingHistory: state.clear,
    getBrowsingHistory: state.list,
    getSummary: state.summary,
    getStats: state.summary,
  },
}))
vi.mock('@/composables/usePreferredPageSize', () => ({ usePreferredPageSize: () => pageSize }))
vi.mock('@/components/ui/ThumbnailImage.vue', () => ({
  default: { template: '<div class="thumbnail-stub" />' },
}))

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
  state.auth = reactive({ user: { id: 'reader' } })
  transitionAuthSessionScope('reader')
  state.clear.mockReset()
  state.clear.mockResolvedValue(undefined)
  state.list.mockReset()
  state.list.mockResolvedValue({
    items: Array.from({ length: 2 }, (_, index) => ({
      id: String(index + 1),
      content_uuid: 'post-' + (index + 1),
      post_title: 'Visited post ' + (index + 1),
      viewed_at: '2026-12-18T00:00:00Z',
    })),
    has_more: false,
    next_cursor: null,
  })
  state.summary.mockReset()
  state.summary.mockResolvedValue({ history: 2 })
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

async function render(showHeader = false) {
  const wrapper = mount(ProfileHistoryTab, {
    attachTo: document.body,
    props: { showHeader },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { AnimatedIcon: true, Skeleton: true },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

async function confirm(wrapper: VueWrapper) {
  const source = wrapper.get<HTMLButtonElement>('.profile-tab-header button')
  source.element.focus()
  await source.trigger('click')
  await flushPromises()
  await flushFrame()
  const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!
  expect(dialog).not.toBeNull()
  expect(dialog.contains(document.activeElement)).toBe(true)
  const button = dialog.querySelectorAll<HTMLButtonElement>('.confirm-dialog__actions button')[1]!
  button.focus()
  button.click()
  await nextTick()
  return source
}

describe('Profile history clear focus', () => {
  it('keeps the source focused and prevents reopening while clearing', async () => {
    const pending = Promise.withResolvers<void>()
    state.clear.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    const source = await confirm(wrapper)
    await flushFrame()

    expect.soft(document.activeElement === source.element).toBe(true)
    expect.soft(source.element.disabled).toBe(false)
    expect.soft(source.attributes('aria-disabled')).toBe('true')
    expect.soft(source.attributes('aria-busy')).toBe('true')
    expect.soft(source.find('.animate-spin[aria-hidden="true"]').exists()).toBe(true)
    source.element.click()
    await nextTick()
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(state.clear).toHaveBeenCalledTimes(1)
    pending.resolve()
    await flushPromises()
  })

  it.each([false, true])(
    'focuses the empty result after clearing (showHeader %s)',
    async (showHeader) => {
      const pending = Promise.withResolvers<void>()
      state.clear.mockReturnValueOnce(pending.promise)
      const wrapper = await render(showHeader)
      await confirm(wrapper)
      await flushFrame()
      pending.resolve()
      await flushPromises()

      expect(wrapper.findAll('.history-card')).toHaveLength(0)
      expect(wrapper.find('.profile-tab-header').exists()).toBe(showHeader)
      expect(document.activeElement === wrapper.get('.state-indicator--empty').element).toBe(true)
      expect(state.toast.success).toHaveBeenCalledExactlyOnceWith('profile.historyCleared')
    }
  )

  it('keeps the source focused after failure and allows another confirmed clear', async () => {
    const pending = Promise.withResolvers<void>()
    state.clear.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    const source = await confirm(wrapper)
    await flushFrame()
    pending.reject(new Error('Clear unavailable'))
    await flushPromises()

    expect.soft(wrapper.findAll('.history-card')).toHaveLength(2)
    expect.soft(document.activeElement === source.element).toBe(true)
    expect.soft(source.attributes('aria-disabled')).toBeUndefined()
    expect.soft(source.attributes('aria-busy')).toBeUndefined()
    expect.soft(source.find('.animate-spin').exists()).toBe(false)
    expect(state.toast.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await confirm(wrapper)
    await flushPromises()
    await flushFrame()
    expect(state.clear).toHaveBeenCalledTimes(2)
    expect(document.activeElement === wrapper.get('.state-indicator--empty').element).toBe(true)
  })

  it('keeps the empty result focused when clearing finishes before the close frame', async () => {
    const wrapper = await render()
    await confirm(wrapper)
    await flushPromises()
    await flushFrame()

    expect(wrapper.findAll('.history-card')).toHaveLength(0)
    expect(document.activeElement === wrapper.get('.state-indicator--empty').element).toBe(true)
  })

  it('preserves focus moved by the user while clearing', async () => {
    const pending = Promise.withResolvers<void>()
    state.clear.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    await confirm(wrapper)
    await flushFrame()
    const target = document.createElement('button')
    target.textContent = 'Another action'
    document.body.append(target)
    target.focus()
    pending.resolve()
    await flushPromises()
    await flushFrame()

    expect(wrapper.findAll('.history-card')).toHaveLength(0)
    expect(document.activeElement).toBe(target)
  })

  describe.each(['session change', 'unmount'] as const)('after %s', (boundary) => {
    it.each(['success', 'failure'] as const)('ignores a late clear %s', async (outcome) => {
      const pending = Promise.withResolvers<void>()
      state.clear.mockReturnValueOnce(pending.promise)
      const wrapper = await render()
      await confirm(wrapper)
      await flushFrame()
      const config = state.clear.mock.calls[0]![0] as { signal: AbortSignal }

      if (boundary === 'session change') {
        state.auth.user = { id: 'another-reader' }
        transitionAuthSessionScope('another-reader')
        await flushPromises()
      } else {
        wrapper.unmount()
        wrappers.splice(wrappers.indexOf(wrapper), 1)
      }
      const target = document.createElement('button')
      target.textContent = 'Current action'
      document.body.append(target)
      target.focus()
      expect(config.signal.aborted).toBe(boundary === 'session change')
      if (outcome === 'success') pending.resolve()
      else pending.reject(new Error('Clear unavailable'))
      await flushPromises()
      await flushFrame()

      expect(document.activeElement).toBe(target)
      expect(state.toast.success).not.toHaveBeenCalled()
      expect(state.toast.error).not.toHaveBeenCalled()
      expect(document.querySelectorAll('.history-card')).toHaveLength(
        boundary === 'session change' ? 2 : 0
      )
    })
  })

  it('keeps the initial history load error action available for retry', async () => {
    state.list.mockRejectedValueOnce(new Error('History unavailable'))
    const wrapper = await render()
    const retry = wrapper.get<HTMLButtonElement>('.state-indicator--error button')
    expect(retry.text()).toBe('common.retry')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()

    expect(state.list).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
  })
})
