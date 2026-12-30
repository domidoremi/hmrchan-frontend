import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFocusTrap, getTopFocusTrap } from '@/composables/useFocusTrap'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileHistoryTab from '../ProfileHistoryTab.vue'
import ProfileLikesTab from '../ProfileLikesTab.vue'
import ProfileCommentsTab from '../ProfileCommentsTab.vue'
import ProfileCommentFavoritesTab from '../ProfileCommentFavoritesTab.vue'
import ProfileReportsTab from '../ProfileReportsTab.vue'
import { useProfilePaginationFocus } from '../useProfilePaginationFocus'

const state = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null },
  list: vi.fn(),
  remove: vi.fn(),
  summary: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))
const locale = ref('en')
const pageSize = ref(20)

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, te: () => false, locale }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/stores', () => ({
  useAuthStore: () => state.auth,
  useToastStore: () => state.toast,
}))
vi.mock('@/api', () => ({
  ApiError: class extends Error {},
  commentService: {
    deleteComment: state.remove,
    unlikeComment: state.remove,
    unfavoriteComment: state.remove,
  },
  historyService: {
    getBrowsingHistory: state.list,
    getMyLikes: state.list,
    getMyComments: state.list,
    getMyCommentFavorites: state.list,
    getSummary: state.summary,
    getStats: state.summary,
  },
  reportService: { getMyReports: state.list, getSummary: state.summary },
}))
vi.mock('@/composables/usePreferredPageSize', () => ({ usePreferredPageSize: () => pageSize }))
vi.mock('@/utils/date', () => ({
  formatRelativeTime: (value: string) => value,
  parseServerDate: (value: string) => new Date(value),
}))
vi.mock('@/components/ui/ThumbnailImage.vue', () => ({
  default: { template: '<div class="thumbnail-stub" />' },
}))

function record(id: number) {
  return {
    id: String(id),
    comment_id: String(id),
    content: 'Comment ' + id,
    content_uuid: 'post-' + id,
    post_uuid: 'post-' + id,
    post_id: 'post-' + id,
    post_title: 'Source ' + id,
    target_type: 'comment',
    reason: 'spam',
    description: 'Source ' + id,
    created_at: '2026-12-18T00:00:00Z',
    viewed_at: '2026-12-18T00:00:00Z',
  }
}

function page(ids: number[], hasMore = false) {
  return {
    items: ids.map(record),
    has_more: hasMore,
    next_cursor: hasMore ? 'next-page' : null,
  }
}

const wrappers: VueWrapper[] = []
const frames = new Map<number, FrameRequestCallback>()
let frameId = 0

beforeEach(() => {
  state.auth = reactive({ user: { id: 'reader' } })
  transitionAuthSessionScope('reader')
  pageSize.value = 20
  state.list.mockReset()
  state.remove.mockReset().mockResolvedValue(undefined)
  state.summary
    .mockReset()
    .mockResolvedValue({ history: 4, likes: 4, comments: 4, commentFavorites: 4, reports: 4 })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})

afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await nextTick()
  for (const [id, callback] of [...frames]) {
    if (frames.delete(id)) callback(0)
  }
  frames.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe.each([
  ['history', ProfileHistoryTab, '.history-card'],
  ['likes', ProfileLikesTab, '.timeline-item'],
  ['comments', ProfileCommentsTab, '.timeline-item'],
  ['comment favorites', ProfileCommentFavoritesTab, '.timeline-item'],
  ['reports', ProfileReportsTab, '.report-card'],
] as const)('Profile %s final-page focus', (_name, component, selector) => {
  async function render(initialPage = page([1, 2], true)) {
    state.list.mockResolvedValueOnce(initialPage)
    const wrapper = mount(component, {
      attachTo: document.body,
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { AnimatedIcon: true, Skeleton: true, ConfirmDialog: true },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()
    return wrapper
  }

  async function load(wrapper: VueWrapper, focus = true) {
    const pending = Promise.withResolvers<ReturnType<typeof page>>()
    state.list.mockReturnValueOnce(pending.promise)
    const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
    if (focus) button.element.focus()
    await button.trigger('click')
    expect(state.list).toHaveBeenCalledTimes(2)
    return { pending, button }
  }

  it('focuses the first added result after a valid final page', async () => {
    const wrapper = await render()
    const { pending, button } = await load(wrapper)
    expect(document.activeElement).toBe(button.element)
    pending.resolve(page([2, 3, 4]))
    await flushPromises()
    const rows = wrapper.findAll<HTMLElement>(selector)
    expect(rows).toHaveLength(4)
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(document.activeElement === rows[2]!.element).toBe(true)
  })

  it('retains the current rows and retry focus when the next cursor is missing', async () => {
    const wrapper = await render()
    const { pending, button } = await load(wrapper)
    expect(document.activeElement).toBe(button.element)
    pending.resolve({ ...page([2, 3, 4]), has_more: true })
    await flushPromises()
    expect(wrapper.findAll<HTMLElement>(selector)).toHaveLength(2)
    expect(wrapper.get('[role="status"]').text()).toContain('common.error')
    expect(button.text()).toContain('common.retry')
    expect(document.activeElement).toBe(button.element)
  })

  it.each([{ ids: [] }, { ids: [1, 2] }])(
    'focuses the last retained result for an empty or duplicate page $ids',
    async ({ ids }) => {
      const wrapper = await render()
      const { pending } = await load(wrapper)
      pending.resolve(page(ids))
      await flushPromises()
      const rows = wrapper.findAll<HTMLElement>(selector)
      expect(rows).toHaveLength(2)
      expect(document.activeElement === rows[1]!.element).toBe(true)
    }
  )

  it('focuses the empty state when no results remain', async () => {
    const wrapper = await render(page([], true))
    const { pending } = await load(wrapper)
    pending.resolve(page([]))
    await flushPromises()
    expect(document.activeElement === wrapper.get('.state-indicator--empty').element).toBe(true)
  })

  it('finds new records by identity even when history groups interleave them', async () => {
    const recent = new Date().toISOString()
    const earlier = new Date(Date.now() - 14 * 86400000).toISOString()
    const wrapper = await render({
      ...page([1, 2], true),
      items: [
        { ...record(1), created_at: recent },
        { ...record(2), created_at: earlier },
      ],
    })
    const { pending } = await load(wrapper)
    pending.resolve({ ...page([3]), items: [{ ...record(3), created_at: recent }] })
    await flushPromises()
    const added = wrapper
      .findAll<HTMLElement>(selector)
      .find((row) => row.text().includes('Source 3'))
    expect(added).toBeDefined()
    expect(document.activeElement === added?.element).toBe(true)
  })

  it('focuses result content when the source title is absent', async () => {
    const wrapper = await render()
    const { pending } = await load(wrapper)
    pending.resolve({ ...page([3]), items: [{ ...record(3), post_title: '' }] })
    await flushPromises()
    const rows = wrapper.findAll<HTMLElement>(selector)
    expect(document.activeElement === rows[2]!.element).toBe(true)
    expect(document.activeElement?.matches('.delete-btn, .unlike-btn')).toBe(false)
  })

  it('does not move focus for an unfocused activation', async () => {
    const wrapper = await render()
    const { pending } = await load(wrapper, false)
    pending.resolve(page([3]))
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
  })

  it.each([false, true])('preserves user focus changes (returned to body %s)', async (blur) => {
    const wrapper = await render()
    const { pending } = await load(wrapper)
    const other = document.createElement('button')
    document.body.append(other)
    other.focus()
    if (blur) other.blur()
    pending.resolve(page([3]))
    await flushPromises()
    expect(document.activeElement).toBe(blur ? document.body : other)
  })

  it.each([
    { reason: 'an empty cursor', fields: { next_cursor: '' } },
    { reason: 'a blank cursor', fields: { next_cursor: '   ' } },
    { reason: 'a repeated cursor', fields: { next_cursor: 'next-page' } },
    { reason: 'null items', fields: { items: null, has_more: false } },
    { reason: 'missing items', fields: { items: undefined } },
    { reason: 'missing has_more', fields: { has_more: undefined } },
    { reason: 'a string has_more', fields: { has_more: 'false' } },
  ])(
    'rejects malformed pages with $reason without adding rows and keeps the retry focused',
    async ({ fields }) => {
      const wrapper = await render()
      state.list.mockResolvedValueOnce({ ...page([3], true), next_cursor: 'third-page', ...fields })
      const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
      button.element.focus()
      await button.trigger('click')
      await flushPromises()

      expect(state.list).toHaveBeenCalledTimes(2)
      expect(wrapper.findAll(selector)).toHaveLength(2)
      expect(button.text()).toContain('common.retry')
      expect(document.activeElement).toBe(button.element)
      state.list.mockResolvedValueOnce(page([4]))
      await button.trigger('click')
      await flushPromises()
      expect(state.list.mock.lastCall?.[0]).toMatchObject({ cursor: 'next-page' })
      const rows = wrapper.findAll(selector)
      expect(rows).toHaveLength(3)
      expect(rows[2]!.text()).toContain('Source 4')
      expect(document.activeElement).toBe(rows[2]!.element)
    }
  )

  it('keeps cursor history through a failed refresh and replaces it on success', async () => {
    const wrapper = await render()
    const { pending } = await load(wrapper)
    const opaque = ' page:two== '
    pending.resolve({ ...page([3], true), next_cursor: opaque })
    await flushPromises()
    state.list.mockRejectedValueOnce(new Error('Refresh failed'))
    pageSize.value = 30
    await flushPromises()

    state.list.mockResolvedValueOnce(page([4], true))
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.list.mock.lastCall?.[0]).toMatchObject({ cursor: opaque })
    expect(wrapper.findAll(selector)).toHaveLength(3)
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')

    state.list.mockResolvedValueOnce(page([5], true))
    pageSize.value = 20
    await flushPromises()
    expect(wrapper.get(selector).text()).toContain('Source 5')
    state.list.mockResolvedValueOnce({ ...page([6], true), next_cursor: opaque })
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll(selector)).toHaveLength(2)
    expect(wrapper.get('.load-more-btn').text()).toContain('common.loadMore')
  })

  it('renders each record once when either page contains repeated IDs', async () => {
    const wrapper = await render(page([1, 1], true))
    expect(wrapper.findAll(selector)).toHaveLength(1)
    const { pending } = await load(wrapper)
    pending.resolve(page([1, 2, 2]))
    await flushPromises()
    const rows = wrapper.findAll(selector)
    expect(rows).toHaveLength(2)
    expect(document.activeElement).toBe(rows[1]!.element)
  })

  it('keeps the source focused on a nonfinal page', async () => {
    const wrapper = await render()
    const { pending, button } = await load(wrapper)
    pending.resolve({ ...page([3], true), next_cursor: 'third-page' })
    await flushPromises()
    expect(wrapper.findAll(selector)).toHaveLength(3)
    expect(button.text()).toContain('common.loadMore')
    expect(document.activeElement).toBe(button.element)
  })

  it('keeps the source focused when loading fails', async () => {
    const wrapper = await render()
    const { pending, button } = await load(wrapper)
    pending.reject(new Error('Page unavailable'))
    await flushPromises()
    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBeUndefined()
  })

  it('does not compete with an active focus trap', async () => {
    const wrapper = await render()
    const { pending } = await load(wrapper)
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
    pending.resolve(page([3]))
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
  })

  it('ignores a page superseded by a page-size refresh', async () => {
    const wrapper = await render()
    const { pending } = await load(wrapper)
    state.list.mockResolvedValueOnce(page([7]))
    pageSize.value = 30
    await flushPromises()
    expect(state.list).toHaveBeenCalledTimes(3)
    pending.resolve(page([3]))
    await flushPromises()
    expect(wrapper.findAll(selector)).toHaveLength(1)
    expect(wrapper.get(selector).text()).toContain('Source 7')
    expect(document.activeElement).toBe(document.body)
  })

  it('ignores a page after the session changes', async () => {
    const wrapper = await render()
    const { pending } = await load(wrapper)
    state.list.mockResolvedValueOnce(page([8]))
    state.auth.user = { id: 'other-reader' }
    transitionAuthSessionScope('other-reader')
    await flushPromises()
    pending.resolve(page([3]))
    await flushPromises()
    expect(wrapper.findAll(selector)).toHaveLength(1)
    expect(wrapper.get(selector).text()).toContain('Source 8')
    expect(document.activeElement).toBe(document.body)
  })

  it('does not move focus after unmount', async () => {
    const wrapper = await render()
    const { pending } = await load(wrapper)
    wrapper.unmount()
    wrappers.splice(wrappers.indexOf(wrapper), 1)
    pending.resolve(page([3]))
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
  })
})

describe.each([
  ['likes', ProfileLikesTab, '.unlike-btn'],
  ['comments', ProfileCommentsTab, '.delete-btn'],
  ['comment favorites', ProfileCommentFavoritesTab, '.unfav-btn'],
] as const)('Profile %s pagination with removal', (_name, component, action) => {
  it('aborts the stale page after removal and focuses the retried added record', async () => {
    state.list.mockResolvedValueOnce(page([1, 2], true))
    const wrapper = mount(component, {
      attachTo: document.body,
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          AnimatedIcon: true,
          Skeleton: true,
          ConfirmDialog: defineComponent({
            props: { isOpen: Boolean },
            emits: ['confirm', 'update:isOpen'],
            setup(props, { emit }) {
              return () =>
                props.isOpen
                  ? h(
                      'button',
                      {
                        class: 'confirm-removal',
                        onClick: () => {
                          emit('confirm')
                          emit('update:isOpen', false)
                        },
                      },
                      'Confirm removal'
                    )
                  : null
            },
          }),
        },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()
    const pending = Promise.withResolvers<ReturnType<typeof page>>()
    state.list.mockReturnValueOnce(pending.promise)
    const source = wrapper.get<HTMLButtonElement>('.load-more-btn')
    source.element.focus()
    await source.trigger('click')
    const oldSignal = state.list.mock.lastCall?.[1].signal as AbortSignal
    const remove = wrapper.get<HTMLButtonElement>(action)
    remove.element.focus()
    await remove.trigger('click')
    await wrapper.get('.confirm-removal').trigger('click')
    await flushPromises()
    expect(state.remove).toHaveBeenCalledTimes(1)
    expect(oldSignal.aborted).toBe(true)
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
    source.element.focus()
    pending.resolve(page([1, 2, 3]))
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
    expect(wrapper.get('.timeline-item').text()).toContain('Source 2')
    expect(document.activeElement).toBe(source.element)
    state.list.mockResolvedValueOnce(page([3]))
    await source.trigger('click')
    await flushPromises()
    expect(state.list.mock.lastCall?.[0]).toMatchObject({ cursor: 'next-page' })
    const rows = wrapper.findAll('.timeline-item')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.text()).toContain('Source 2')
    expect(rows[1]!.text()).toContain('Source 3')
    expect(document.activeElement === rows[1]!.element).toBe(true)
  })
})

it('abandons a completion invalidated before the DOM update finishes', async () => {
  const container = document.createElement('section')
  container.tabIndex = -1
  const source = document.createElement('button')
  source.className = 'load-more-btn'
  container.append(source)
  document.body.append(container)
  source.focus()
  const focus = useProfilePaginationFocus(ref(container), 'article')
  const restore = focus.prepareCompletion()
  expect(restore).not.toBeNull()
  let current = true
  const completion = restore?.(() => current)
  const added = document.createElement('article')
  added.tabIndex = -1
  added.setAttribute('data-pagination-id', 'added')
  source.replaceWith(added)
  current = false
  await completion
  expect(document.activeElement).toBe(document.body)
})
