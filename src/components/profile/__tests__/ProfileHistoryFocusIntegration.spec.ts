import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileHistoryTab from '../ProfileHistoryTab.vue'

const state = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null },
  clear: vi.fn(),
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
  historyService: {
    clearBrowsingHistory: state.clear,
    deleteBrowsingHistory: state.remove,
    getBrowsingHistory: state.list,
    getSummary: state.summary,
    getStats: state.summary,
  },
}))
vi.mock('@/composables/usePreferredPageSize', () => ({ usePreferredPageSize: () => pageSize }))
vi.mock('@/composables/useViewTracking', () => ({
  clearViewRecords: vi.fn().mockResolvedValue(undefined),
}))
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

function historyPage() {
  return {
    items: Array.from({ length: 2 }, (_, index) => ({
      id: '019b0691-5a91-7f52-b703-0bb6ef8c5e2' + (index + 1),
      content_uuid: 'post-' + (index + 1),
      post_title: 'Visited post ' + (index + 1),
      viewed_at: '2026-12-18T00:00:00Z',
    })),
    has_more: false,
    next_cursor: null,
  }
}

beforeEach(() => {
  state.auth = reactive({ user: { id: 'reader' } })
  transitionAuthSessionScope('reader')
  state.clear.mockReset()
  state.clear.mockResolvedValue(undefined)
  state.remove.mockReset().mockResolvedValue(undefined)
  state.list.mockReset().mockResolvedValue(historyPage())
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

async function confirm(wrapper: VueWrapper, selector = '.profile-tab-header button') {
  const source = wrapper.get<HTMLButtonElement>(selector)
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

describe('Individual history removal', () => {
  it('locks removal and clear while pending, then focuses the neighbor or empty state', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    const neighbor = wrapper.findAll('.remove-history-btn')[1]!.element
    const source = await confirm(wrapper, '.remove-history-btn')
    await flushFrame()
    expect(source.attributes('aria-busy')).toBe('true')
    for (const button of wrapper.findAll<HTMLButtonElement>(
      '.clear-history-btn, .remove-history-btn'
    )) {
      expect(button.element.disabled).toBe(true)
      button.element.click()
    }
    await nextTick()
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(state.remove).toHaveBeenCalledOnce()
    expect(state.clear).not.toHaveBeenCalled()
    pending.resolve()
    await flushPromises()
    expect(document.activeElement).toBe(neighbor)
    await confirm(wrapper, '.remove-history-btn')
    await flushPromises()
    await flushFrame()
    expect(document.activeElement).toBe(wrapper.get('.state-indicator--empty').element)
  })

  it('focuses load more instead of an empty state when an older page is still available', async () => {
    state.list.mockResolvedValueOnce({
      items: [
        {
          id: '019b0691-5a91-7f52-b703-0bb6ef8c5e21',
          content_uuid: 'post-1',
          post_title: 'Forest',
        },
      ],
      has_more: true,
      next_cursor: 'older',
    })
    const wrapper = await render()
    await confirm(wrapper, '.remove-history-btn')
    await flushPromises()
    await flushFrame()
    expect(document.activeElement).toBe(wrapper.get('.load-more-btn').element)
  })

  it('restores focus and allows retry on failure without overriding later user focus', async () => {
    state.remove.mockRejectedValueOnce(new Error('Unavailable'))
    const wrapper = await render()
    const action = await confirm(wrapper, '.remove-history-btn')
    await flushPromises()
    await flushFrame()
    expect(document.activeElement).toBe(action.element)
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(state.toast.error).toHaveBeenCalledExactlyOnceWith('common.error')
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    await confirm(wrapper, '.remove-history-btn')
    await flushFrame()
    const other = wrapper.findAll<HTMLElement>('.history-card')[1]!.element
    other.focus()
    pending.resolve()
    await flushPromises()
    await flushFrame()
    expect(state.remove).toHaveBeenCalledTimes(2)
    expect(document.activeElement).toBe(other)
    expect(wrapper.findAll('.history-card')).toHaveLength(1)
  })

  it.each(['missing', 'unchanged', 'moved'] as const)(
    'preserves keyboard focus after reconciling an unavailable visit (%s)',
    async (result) => {
      const wrapper = await render()
      const actions = wrapper.findAll<HTMLButtonElement>('.remove-history-btn')
      const other = wrapper.findAll<HTMLElement>('.history-card')[1]!.element
      const refresh = Promise.withResolvers<ReturnType<typeof historyPage>>()
      state.list.mockReturnValueOnce(refresh.promise)
      state.remove.mockRejectedValueOnce(
        Object.assign(new ApiError('Not found', 404), { status: 404 })
      )
      await confirm(wrapper, '.remove-history-btn')
      await flushFrame()
      await flushPromises()
      expect(state.list).toHaveBeenCalledTimes(2)
      if (result === 'moved') other.focus()
      const page = historyPage()
      refresh.resolve(result === 'unchanged' ? page : { ...page, items: page.items.slice(1) })
      await flushPromises()
      await flushFrame()
      expect(state.toast.success).not.toHaveBeenCalled()
      expect(state.toast.error).toHaveBeenCalledExactlyOnceWith('profile.historyItemUnavailable')
      const button = result === 'unchanged' ? actions[0]! : actions[1]!
      expect(button.element.disabled).toBe(false)
      expect(document.activeElement).toBe(result === 'moved' ? other : button.element)
    }
  )

  it('leaves the replacement session intact when a previous removal completes', async () => {
    const pending = Promise.withResolvers<void>()
    state.remove.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    await confirm(wrapper, '.remove-history-btn')
    await flushFrame()
    state.auth.user = { id: 'another-reader' }
    transitionAuthSessionScope('another-reader')
    await flushPromises()
    const current = wrapper.get<HTMLButtonElement>('.clear-history-btn').element
    current.focus()
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    pending.resolve()
    await flushPromises()
    await flushFrame()
    expect(document.activeElement).toBe(current)
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(state.toast.success).not.toHaveBeenCalled()
    expect(state.toast.error).not.toHaveBeenCalled()
  })
})

describe('Profile history clear focus', () => {
  it('keeps the clear action disabled and prevents reopening while clearing', async () => {
    const pending = Promise.withResolvers<void>()
    state.clear.mockReturnValueOnce(pending.promise)
    const wrapper = await render()
    const source = await confirm(wrapper)
    await flushFrame()

    expect.soft(source.element.disabled).toBe(true)
    expect.soft(source.attributes('aria-busy')).toBe('true')
    expect.soft(source.find('.btn-loader[aria-hidden="true"]').exists()).toBe(true)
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
    expect.soft(source.find('.btn-loader').exists()).toBe(false)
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
      const config = state.clear.mock.calls[0]![0] as { signal?: AbortSignal }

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
      expect(config.signal).toBeUndefined()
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
