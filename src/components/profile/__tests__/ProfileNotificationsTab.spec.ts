import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import type {
  InboxListResponse,
  InboxMessage,
  InboxMessageActionResponse,
  InboxSummary,
} from '@/api/inboxService'
import { consumeInboxStream, inboxService } from '@/api/inboxService'
import en from '@/i18n/locales/en.json'
import { captureAuthSessionSnapshot, transitionAuthSessionScope } from '@/services/authSessionScope'
import { useNotificationsStore } from '@/stores/notifications'
import { useToastStore } from '@/stores/toast'
import ProfileNotificationsTab from '../ProfileNotificationsTab.vue'

vi.mock('@/api/inboxService', () => ({
  inboxService: {
    getInbox: vi.fn(),
    getInboxSummary: vi.fn(),
    markInboxRead: vi.fn(),
    archiveInboxMessage: vi.fn(),
    openInboxStreamResponse: vi.fn(),
  },
  consumeInboxStream: vi.fn(),
}))

const getInbox = vi.mocked(inboxService.getInbox)
const cursor = 'next?offset=+1&key=two'
const apiUnavailable = { status: 503 }
const emptySummary: InboxSummary = {
  total: { count: 0, is_capped: false },
  categories: {
    interaction: { count: 0, is_capped: false },
    security: { count: 0, is_capped: false },
    system: { count: 0, is_capped: false },
  },
}

function message(id: string, actionUrl?: string): InboxMessage {
  return {
    id,
    category: 'system',
    event_type: 'system.notice',
    priority: 'normal',
    title: `Notification ${id}`,
    body: null,
    aggregate_count: 1,
    is_read: true,
    ...(actionUrl ? { action_url: actionUrl } : {}),
    first_event_at: '2026-03-30T00:00:00Z',
    last_event_at: '2026-03-30T00:00:00Z',
    created_at: '2026-03-30T00:00:00Z',
    updated_at: '2026-03-30T00:00:00Z',
  }
}

async function renderTab(
  firstPage: InboxListResponse | null = {
    items: [message('old', '/old')],
    has_more: true,
    next_cursor: cursor,
  },
  withStream = false,
  pinia = createPinia()
) {
  const store = useNotificationsStore(pinia)
  if (firstPage) getInbox.mockResolvedValueOnce(firstPage)
  else getInbox.mockRejectedValueOnce(apiUnavailable)
  if (withStream) await store.initialize()
  else await store.fetchNotifications(true)
  const toastStore = useToastStore(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  })
  await router.push('/')
  const wrapper = mount(ProfileNotificationsTab, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, createI18n({ legacy: false, locale: 'en', messages: { en } })],
      stubs: { AnimatedIcon: true },
    },
  })
  return { wrapper, store, router, toastStore }
}

async function renderStreamingTab(firstPage?: InboxListResponse) {
  const count = { count: 0, is_capped: false }
  vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce({
    total: count,
    categories: { interaction: count, security: count, system: count },
  })
  vi.mocked(inboxService.openInboxStreamResponse).mockResolvedValueOnce(new Response())
  const consume = vi.mocked(consumeInboxStream)
  consume.mockImplementationOnce(
    async (_, { signal }) =>
      new Promise<void>((resolve) =>
        signal?.addEventListener('abort', () => resolve(), { once: true })
      )
  )
  const rendered = await renderTab(firstPage, true)
  const stream = consume.mock.lastCall?.[1]
  if (!stream) throw new Error('Expected the inbox stream to start')
  return { ...rendered, emitStreamEvent: stream.onEvent }
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  getInbox.mockReset()
  vi.mocked(inboxService.markInboxRead).mockReset()
  vi.mocked(inboxService.archiveInboxMessage).mockReset()
  vi.mocked(inboxService.getInboxSummary).mockReset().mockResolvedValue(emptySummary)
  vi.mocked(consumeInboxStream).mockReset()
})

describe('ProfileNotificationsTab navigation', () => {
  let previousPrincipalId: string | null

  beforeEach(() => {
    previousPrincipalId = captureAuthSessionSnapshot().principalId
    transitionAuthSessionScope('user-a')
  })

  afterEach(() => {
    transitionAuthSessionScope(previousPrincipalId)
  })

  it.each(['button', 'title'])(
    'shares a single pending read between the title and button (%s first)',
    async (first) => {
      const unread = { ...message('old', '/old'), is_read: false }
      const pending = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pending.promise)
      const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
      const navigate = vi.spyOn(router, 'push')
      const title = wrapper.get('.notification-item__open')
      const button = wrapper.get('.notification-item__actions button')
      const actions = first === 'button' ? [button, title] : [title, button]
      for (const action of actions) await action.trigger('click')

      expect(inboxService.markInboxRead).toHaveBeenCalledTimes(1)
      expect(navigate).not.toHaveBeenCalled()
      pending.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
      await flushPromises()
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/old')
      expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(1)
    }
  )

  it('does not navigate after switching accounts with an unread acknowledgement pending', async () => {
    const unread = { ...message('old', '/old'), is_read: false }
    const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
    vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
    const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
    const navigate = vi.spyOn(router, 'push')
    await wrapper.get('.notification-item__open').trigger('click')
    expect(inboxService.markInboxRead).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()

    transitionAuthSessionScope('user-b')
    pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
    await flushPromises()

    expect(navigate).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('does not navigate after returning to the same account when an earlier acknowledgement fails', async () => {
    const unread = { ...message('old', '/old'), is_read: false }
    const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
    vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
    const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
    const navigate = vi.spyOn(router, 'push')
    await wrapper.get('.notification-item__open').trigger('click')

    transitionAuthSessionScope('user-b')
    transitionAuthSessionScope('user-a')
    pendingRead.reject(apiUnavailable)
    await flushPromises()

    expect(navigate).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('does not navigate after switching accounts while the acknowledgement summary is pending', async () => {
    const unread = { ...message('old', '/old'), is_read: false }
    const pendingSummary = Promise.withResolvers<InboxSummary>()
    vi.mocked(inboxService.markInboxRead).mockResolvedValueOnce({
      message: { ...unread, is_read: true },
      summary: emptySummary,
    })
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(pendingSummary.promise)
    const { wrapper, store, router } = await renderTab({ items: [unread], has_more: false })
    const navigate = vi.spyOn(router, 'push')
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    expect(store.items[0]?.is_read).toBe(true)
    expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()

    transitionAuthSessionScope('user-b')
    pendingSummary.resolve(emptySummary)
    await flushPromises()

    expect(navigate).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/')
  })

  it.each([false, true])(
    'opens a delayed external action only in its original session (switch account: %s)',
    async (switchAccount) => {
      const externalUrl = 'https://himeri.momichan.com/notification'
      const unread = { ...message('external', externalUrl), is_read: false }
      const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
      const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
      const navigate = vi.spyOn(router, 'push')
      await wrapper.get('.notification-item__open').trigger('click')
      const assign = vi.fn()
      vi.stubGlobal('window', { location: { origin: window.location.origin, assign } })

      try {
        if (switchAccount) transitionAuthSessionScope('user-b')
        expect(assign).not.toHaveBeenCalled()
        pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
        await flushPromises()

        expect(assign.mock.calls).toEqual(switchAccount ? [] : [[externalUrl]])
        expect(navigate).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it.each([false, true])(
    'does not navigate after leaving with an unread acknowledgement pending (reject: %s)',
    async (reject) => {
      const unread = { ...message('old', '/old'), is_read: false }
      const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
      const { wrapper, store, router } = await renderTab({ items: [unread], has_more: false })
      const navigate = vi.spyOn(router, 'push')
      await wrapper.get('.notification-item__open').trigger('click')
      expect(inboxService.markInboxRead).toHaveBeenCalledTimes(1)
      expect(navigate).not.toHaveBeenCalled()

      await router.push('/away')
      expect(router.currentRoute.value.path).toBe('/away')
      wrapper.unmount()
      navigate.mockClear()
      if (reject) pendingRead.reject(apiUnavailable)
      else pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
      await flushPromises()

      expect(navigate).not.toHaveBeenCalled()
      expect(store.items[0]?.is_read).toBe(!reject)
    }
  )

  it('does not navigate after leaving while the acknowledgement summary is pending', async () => {
    const unread = { ...message('old', '/old'), is_read: false }
    const pendingSummary = Promise.withResolvers<InboxSummary>()
    vi.mocked(inboxService.markInboxRead).mockResolvedValueOnce({
      message: { ...unread, is_read: true },
      summary: emptySummary,
    })
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(pendingSummary.promise)
    const { wrapper, store, router } = await renderTab({ items: [unread], has_more: false })
    const navigate = vi.spyOn(router, 'push')
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    expect(store.items[0]?.is_read).toBe(true)
    expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()

    await router.push('/away')
    expect(router.currentRoute.value.path).toBe('/away')
    wrapper.unmount()
    navigate.mockClear()
    pendingSummary.resolve(emptySummary)
    await flushPromises()

    expect(navigate).not.toHaveBeenCalled()
    expect(store.summaryError).toBeNull()
  })

  it.each([false, true])(
    'opens an unread notification while mounted after acknowledgement (reject: %s)',
    async (reject) => {
      const unread = { ...message('old', '/old'), is_read: false }
      const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
      const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
      const navigate = vi.spyOn(router, 'push')
      await wrapper.get('.notification-item__open').trigger('click')
      expect(navigate).not.toHaveBeenCalled()

      if (reject) pendingRead.reject(apiUnavailable)
      else pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
      await flushPromises()

      expect(navigate).toHaveBeenCalledExactlyOnceWith('/old')
      expect(router.currentRoute.value.path).toBe('/old')
    }
  )

  it.each(['succeeded', 'failed', 'pending'] as const)(
    'cancels a pending navigation when archiving the same notification (archive: %s)',
    async (outcome) => {
      const unread = { ...message('old', '/old'), is_read: false }
      const read = Promise.withResolvers<InboxMessageActionResponse>()
      const archive = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(read.promise)
      vi.mocked(inboxService.archiveInboxMessage).mockReturnValueOnce(archive.promise)
      const { wrapper, router, store } = await renderTab({ items: [unread], has_more: false })
      const navigate = vi.spyOn(router, 'push')
      await wrapper.get('.notification-item__open').trigger('click')
      await wrapper.get('.notification-item__actions button:last-child').trigger('click')

      if (outcome === 'succeeded') {
        getInbox.mockResolvedValueOnce({ items: [], has_more: false })
        archive.resolve({
          message: { ...unread, archived_at: unread.updated_at },
          summary: emptySummary,
        })
      } else if (outcome === 'failed') archive.reject(apiUnavailable)
      await flushPromises()
      expect(store.items).toEqual(outcome === 'succeeded' ? [] : [unread])

      const confirmed = { ...unread, is_read: true }
      if (outcome === 'failed') read.reject(apiUnavailable)
      else read.resolve({ message: confirmed, summary: emptySummary })
      await flushPromises()
      if (outcome === 'pending') {
        archive.reject(apiUnavailable)
        await flushPromises()
      }
      const expected = { succeeded: [], failed: [unread], pending: [confirmed] }
      expect(store.items).toEqual(expected[outcome])
      expect(inboxService.markInboxRead).toHaveBeenCalledOnce()
      expect(inboxService.archiveInboxMessage).toHaveBeenCalledOnce()
      expect(navigate).not.toHaveBeenCalled()
    }
  )

  it.each(['another row', 'a later click on the same row'] as const)(
    'keeps the pending open from %s when archiving',
    async (selection) => {
      const unread = { ...message('old', '/old'), is_read: false }
      const other = message('other', '/other')
      const read = Promise.withResolvers<InboxMessageActionResponse>()
      const archive = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(read.promise)
      vi.mocked(inboxService.archiveInboxMessage).mockReturnValueOnce(archive.promise)
      const { wrapper, router } = await renderTab({ items: [unread, other], has_more: false })
      const navigate = vi.spyOn(router, 'push')
      const title = wrapper.get('[data-notification-id="old"] .notification-item__open')
      const row = selection === 'another row' ? other : unread
      const button = wrapper.get(
        `[data-notification-id="${row.id}"] .notification-item__actions button:last-child`
      )
      await title.trigger('click')
      await button.trigger('click')
      if (row === unread) {
        await title.trigger('click')
        await button.trigger('click')
      }
      getInbox.mockResolvedValueOnce({
        items: row === unread ? [other] : [unread],
        has_more: false,
      })
      archive.resolve({ message: { ...row, archived_at: row.updated_at }, summary: emptySummary })
      await flushPromises()
      read.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
      await flushPromises()

      expect(inboxService.markInboxRead).toHaveBeenCalledOnce()
      expect(inboxService.archiveInboxMessage).toHaveBeenCalledOnce()
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/old')
    }
  )

  it.each(['category', 'status'] as const)(
    'drops pending navigation after changing the %s filter',
    async (filter) => {
      const unread = { ...message('old', '/old'), is_read: false }
      const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
      const { wrapper, store, router } = await renderTab({ items: [unread], has_more: false })
      const navigate = vi.spyOn(router, 'push')
      await wrapper.get('.notification-item__open').trigger('click')
      expect(inboxService.markInboxRead).toHaveBeenCalledOnce()

      const fresh = { ...message('fresh', '/fresh'), category: 'security' as const }
      getInbox.mockResolvedValueOnce({ items: [fresh], has_more: false })
      if (filter === 'category') {
        store.setCategory('security')
      } else {
        store.setStatus('unread')
        getInbox.mockResolvedValueOnce({ items: [fresh], has_more: false })
        store.setStatus('all')
      }
      await flushPromises()
      expect(wrapper.get('article').text()).toContain('Notification fresh')

      if (filter === 'category')
        pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
      else pendingRead.reject(apiUnavailable)
      await flushPromises()
      expect(navigate).not.toHaveBeenCalled()
      await wrapper.get('.notification-item__open').trigger('click')
      await flushPromises()
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/fresh')
    }
  )

  it.each(['first', 'second'] as const)(
    'only opens the last selected notification when the %s read finishes first',
    async (finishesFirst) => {
      const first = { ...message('first', '/first'), is_read: false }
      const second = { ...message('second', '/second'), is_read: false }
      const firstRead = Promise.withResolvers<InboxMessageActionResponse>()
      const secondRead = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead)
        .mockReturnValueOnce(firstRead.promise)
        .mockReturnValueOnce(secondRead.promise)
      const { wrapper, router, store } = await renderTab({
        items: [first, second],
        has_more: false,
      })
      const navigate = vi.spyOn(router, 'push')
      await wrapper.get('[data-notification-id="first"] .notification-item__open').trigger('click')
      await wrapper.get('[data-notification-id="second"]').trigger('click')
      expect(vi.mocked(inboxService.markInboxRead).mock.calls.map(([id]) => id)).toEqual([
        'first',
        'second',
      ])

      const finishFirst = () =>
        firstRead.resolve({ message: { ...first, is_read: true }, summary: emptySummary })
      const finishSecond = () =>
        secondRead.resolve({ message: { ...second, is_read: true }, summary: emptySummary })
      const [earlier, later]: [() => void, () => void] =
        finishesFirst === 'first' ? [finishFirst, finishSecond] : [finishSecond, finishFirst]
      earlier()
      await flushPromises()
      expect(navigate.mock.calls).toEqual(finishesFirst === 'first' ? [] : [['/second']])
      later()
      await flushPromises()

      expect(navigate).toHaveBeenCalledExactlyOnceWith('/second')
      expect(router.currentRoute.value.path).toBe('/second')
      expect(store.items.map((item) => item.is_read)).toEqual([true, true])
    }
  )

  it('opens an already read notification without an acknowledgement request', async () => {
    const { wrapper, router } = await renderTab()
    const navigate = vi.spyOn(router, 'push')
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()

    expect(navigate).toHaveBeenCalledExactlyOnceWith('/old')
    expect(inboxService.markInboxRead).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/old')
  })
})

describe('ProfileNotificationsTab action keyboard focus', () => {
  let previousPrincipalId: string | null

  beforeEach(() => {
    previousPrincipalId = captureAuthSessionSnapshot().principalId
    transitionAuthSessionScope('user-a')
  })

  afterEach(() => {
    transitionAuthSessionScope(previousPrincipalId)
  })

  it('focuses the current notification title when its focused read action disappears', async () => {
    const unread = { ...message('current', '/current'), is_read: false }
    const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
    vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
    const { wrapper, store, router } = await renderTab({ items: [unread], has_more: false })
    const navigate = vi.spyOn(router, 'push')
    const actionButton = wrapper.get<HTMLButtonElement>('.notification-item__actions button')
    actionButton.element.focus()
    expect(document.activeElement).toBe(actionButton.element)

    await actionButton.trigger('click')
    expect(actionButton.element.disabled).toBe(false)
    expect(actionButton.attributes('aria-disabled')).toBe('true')
    expect(actionButton.attributes('aria-busy')).toBe('true')
    expect(document.activeElement).toBe(actionButton.element)
    pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
    await flushPromises()

    expect(store.items[0]?.is_read).toBe(true)
    expect(actionButton.element.isConnected).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.notification-item__open').element)
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(['read', 'archive'] as const)(
    'focuses the next unread notification when its focused %s action removes the row',
    async (action) => {
      const first = { ...message('first', '/first'), is_read: false }
      const second = { ...message('second', '/second'), is_read: false }
      const page = { items: [first, second], has_more: false }
      const { wrapper, store } = await renderTab(page)
      getInbox.mockResolvedValueOnce(page)
      store.setStatus('unread')
      await flushPromises()
      const pendingAction = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(
        action === 'read' ? inboxService.markInboxRead : inboxService.archiveInboxMessage
      ).mockReturnValueOnce(pendingAction.promise)
      if (action === 'archive') {
        getInbox.mockResolvedValueOnce({ items: [second], has_more: false })
      }
      const buttonText = action === 'read' ? en.profile.markAsRead : en.profile.archiveAction
      const actionButton = wrapper
        .get('[data-notification-id="first"]')
        .findAll<HTMLButtonElement>('button')
        .find((button) => button.text() === buttonText)
      if (!actionButton) throw new Error(`Missing ${action} action button`)
      actionButton.element.focus()
      expect(document.activeElement).toBe(actionButton.element)

      await actionButton.trigger('click')
      pendingAction.resolve({
        message:
          action === 'read'
            ? { ...first, is_read: true }
            : { ...first, archived_at: '2026-03-31T00:00:00Z' },
        summary: emptySummary,
      })
      await flushPromises()

      expect(store.items.map((item) => item.id)).toEqual(['second'])
      expect(wrapper.find('[data-notification-id="first"]').exists()).toBe(false)
      expect(document.activeElement).toBe(
        wrapper.get('[data-notification-id="second"] .notification-item__open').element
      )
    }
  )

  it('focuses the empty unread state before the acknowledgement summary finishes', async () => {
    const unread = { ...message('last', '/last'), is_read: false }
    const page = { items: [unread], has_more: false }
    const { wrapper, store } = await renderTab(page)
    getInbox.mockResolvedValueOnce(page)
    store.setStatus('unread')
    await flushPromises()
    const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
    const pendingSummary = Promise.withResolvers<InboxSummary>()
    vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(pendingSummary.promise)
    const button = wrapper.get<HTMLButtonElement>('.notification-item__actions button')
    button.element.focus()
    await button.trigger('click')
    pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
    await flushPromises()

    expect(store.items).toEqual([])
    const empty = wrapper.get('.state-indicator--empty')
    expect(empty.text()).toContain(en.profile.noUnreadNotifications)
    expect(document.activeElement).toBe(empty.element)
    expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(1)
    pendingSummary.resolve(emptySummary)
    await flushPromises()
    expect(document.activeElement).toBe(empty.element)
  })

  it.each(['empty', 'error'] as const)(
    'focuses the %s result after archiving the last notification and refreshing',
    async (result) => {
      const last = message('last', '/last')
      const pendingArchive = Promise.withResolvers<InboxMessageActionResponse>()
      const pendingRefresh = Promise.withResolvers<InboxListResponse>()
      vi.mocked(inboxService.archiveInboxMessage).mockReturnValueOnce(pendingArchive.promise)
      const { wrapper, store } = await renderTab({ items: [last], has_more: false })
      getInbox.mockReturnValueOnce(pendingRefresh.promise)
      const button = wrapper.get<HTMLButtonElement>('.notification-item__actions button')
      button.element.focus()
      await button.trigger('click')
      pendingArchive.resolve({
        message: { ...last, archived_at: '2026-03-31T00:00:00Z' },
        summary: emptySummary,
      })
      await flushPromises()

      expect(store.items).toEqual([])
      expect(wrapper.find('.notifications-skeleton').exists()).toBe(true)
      if (result === 'empty') pendingRefresh.resolve({ items: [], has_more: false })
      else pendingRefresh.reject(apiUnavailable)
      await flushPromises()

      const status = wrapper.get(
        result === 'empty' ? '.state-indicator--empty' : '.state-indicator--error'
      )
      expect(document.activeElement).toBe(status.element)
    }
  )

  it.each(['empty', 'error'] as const)(
    'focuses the %s result when another refresh replaces the last archive refresh',
    async (result) => {
      const last = message('last', '/last')
      const pendingArchive = Promise.withResolvers<InboxMessageActionResponse>()
      const originalRefresh = Promise.withResolvers<InboxListResponse>()
      const replacementRefresh = Promise.withResolvers<InboxListResponse>()
      vi.mocked(inboxService.archiveInboxMessage).mockReturnValueOnce(pendingArchive.promise)
      const { wrapper, store } = await renderTab({ items: [last], has_more: false })
      const archiveAction = vi.spyOn(store, 'archiveMessage')
      getInbox
        .mockImplementationOnce((_, config) => {
          config?.signal?.addEventListener(
            'abort',
            () => originalRefresh.reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          )
          return originalRefresh.promise
        })
        .mockReturnValueOnce(replacementRefresh.promise)
      const button = wrapper.get<HTMLButtonElement>('.notification-item__actions button')
      button.element.focus()
      await button.trigger('click')
      pendingArchive.resolve({
        message: { ...last, archived_at: '2026-03-31T00:00:00Z' },
        summary: emptySummary,
      })
      await flushPromises()

      const originalSignal = getInbox.mock.calls[1]?.[1]?.signal
      expect(originalSignal?.aborted).toBe(false)
      expect(store.items).toEqual([])
      expect(wrapper.find('.notifications-skeleton').exists()).toBe(true)

      // A background reconnect also replaces the archive's first-page refresh.
      const replacement = store.fetchNotifications(true)
      await flushPromises()
      expect(originalSignal?.aborted).toBe(true)
      await expect(archiveAction.mock.results[0]?.value).resolves.toBe(true)
      await flushPromises()
      expect(store.isLoading).toBe(true)
      expect(wrapper.find('.notifications-skeleton').exists()).toBe(true)
      expect(document.activeElement).toBe(document.body)

      if (result === 'empty') replacementRefresh.resolve({ items: [], has_more: false })
      else replacementRefresh.reject(apiUnavailable)
      expect(await replacement).toBe(result === 'empty')
      await flushPromises()

      const status = wrapper.get(
        result === 'empty' ? '.state-indicator--empty' : '.state-indicator--error'
      )
      expect(document.activeElement === status.element).toBe(true)
    }
  )

  it('preserves focus moved to another notification while a read action is pending', async () => {
    const unread = { ...message('first', '/first'), is_read: false }
    const pendingRead = Promise.withResolvers<InboxMessageActionResponse>()
    vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingRead.promise)
    const { wrapper } = await renderTab({
      items: [unread, message('second', '/second')],
      has_more: false,
    })
    const actionButton = wrapper.get<HTMLButtonElement>(
      '[data-notification-id="first"] .notification-item__actions button'
    )
    const nextTitle = wrapper.get<HTMLButtonElement>(
      '[data-notification-id="second"] .notification-item__open'
    )
    actionButton.element.focus()
    await actionButton.trigger('click')
    nextTitle.element.focus()
    expect(document.activeElement).toBe(nextTitle.element)

    pendingRead.resolve({ message: { ...unread, is_read: true }, summary: emptySummary })
    await flushPromises()

    expect(actionButton.element.isConnected).toBe(false)
    expect(document.activeElement).toBe(nextTitle.element)
  })
})

describe('ProfileNotificationsTab action feedback', () => {
  let previousPrincipalId: string | null

  beforeEach(() => {
    previousPrincipalId = captureAuthSessionSnapshot().principalId
    transitionAuthSessionScope('user-a')
  })

  afterEach(() => {
    transitionAuthSessionScope(previousPrincipalId)
  })

  it('keeps the pending archive busy across a same-session remount and allows retry', async () => {
    const pinia = createPinia()
    const page = { items: [message('saved')], has_more: false }
    const pending = Promise.withResolvers<InboxMessageActionResponse>()
    const archive = vi.mocked(inboxService.archiveInboxMessage)
    archive.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(apiUnavailable)
    const first = await renderTab(page, false, pinia)
    await first.wrapper.get('.notification-item__actions button').trigger('click')
    first.wrapper.unmount()

    const { wrapper } = await renderTab(page, false, pinia)
    const button = wrapper.get('.notification-item__actions button')
    expect(button.attributes('aria-busy')).toBe('true')
    expect(button.attributes('aria-disabled')).toBe('true')
    await button.trigger('click')
    expect(archive).toHaveBeenCalledOnce()

    pending.reject(apiUnavailable)
    await flushPromises()
    expect(button.attributes('aria-busy')).toBeUndefined()
    expect(button.attributes('aria-disabled')).toBeUndefined()
    await button.trigger('click')
    expect(archive).toHaveBeenCalledTimes(2)
    await flushPromises()
  })

  it.each(['read', 'archive'] as const)(
    'keeps a failed %s action focused and available to retry',
    async (action) => {
      const item = {
        ...message('action'),
        is_read: action === 'archive',
      }
      const { wrapper, store, toastStore } = await renderTab({
        items: [item],
        has_more: false,
      })
      const showFailure = vi.spyOn(toastStore, 'error')
      const first = Promise.withResolvers<InboxMessageActionResponse>()
      const second = Promise.withResolvers<InboxMessageActionResponse>()
      const performAction = vi.mocked(
        action === 'read' ? inboxService.markInboxRead : inboxService.archiveInboxMessage
      )
      performAction.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

      const buttonText = action === 'read' ? en.profile.markAsRead : en.profile.archiveAction
      const actionButton = wrapper
        .findAll<HTMLButtonElement>('article button')
        .find((button) => button.text() === buttonText)
      if (!actionButton) throw new Error(`Missing ${action} action button`)
      actionButton.element.focus()
      expect(document.activeElement).toBe(actionButton.element)

      try {
        await actionButton.trigger('click')
        expect(actionButton.element.disabled).toBe(false)
        expect(actionButton.attributes('aria-disabled')).toBe('true')
        expect(actionButton.attributes('aria-busy')).toBe('true')
        expect(document.activeElement).toBe(actionButton.element)
        actionButton.element.click()
        await actionButton.trigger('click')
        expect(performAction).toHaveBeenCalledTimes(1)

        first.reject(apiUnavailable)
        await flushPromises()

        expect(showFailure).toHaveBeenCalledExactlyOnceWith(en.notification.error.fetchFailed)
        expect(store.items).toEqual([item])
        expect(actionButton.element.isConnected).toBe(true)
        expect(actionButton.element.disabled).toBe(false)
        expect(actionButton.attributes('aria-disabled')).toBeUndefined()
        expect(actionButton.attributes('aria-busy')).toBeUndefined()
        expect(document.activeElement).toBe(actionButton.element)

        await actionButton.trigger('click')
        expect(performAction).toHaveBeenCalledTimes(2)
        expect(actionButton.element.disabled).toBe(false)
        expect(actionButton.attributes('aria-disabled')).toBe('true')
        expect(actionButton.attributes('aria-busy')).toBe('true')
        expect(document.activeElement).toBe(actionButton.element)

        second.reject(apiUnavailable)
        await flushPromises()

        expect(showFailure).toHaveBeenCalledTimes(2)
        expect(actionButton.element.disabled).toBe(false)
        expect(actionButton.attributes('aria-disabled')).toBeUndefined()
        expect(actionButton.attributes('aria-busy')).toBeUndefined()
        expect(document.activeElement).toBe(actionButton.element)
      } finally {
        first.resolve({ message: item, summary: emptySummary })
        second.resolve({ message: item, summary: emptySummary })
        await flushPromises()
      }
    }
  )

  it.each(['read', 'archive'] as const)(
    'keeps concurrent %s actions busy until their own requests finish',
    async (action) => {
      const first = Promise.withResolvers<InboxMessageActionResponse>()
      const second = Promise.withResolvers<InboxMessageActionResponse>()
      const performAction = vi.mocked(
        action === 'read' ? inboxService.markInboxRead : inboxService.archiveInboxMessage
      )
      performAction
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
        .mockRejectedValue(apiUnavailable)
      const { wrapper } = await renderTab({
        items: ['first', 'second'].map((id) => ({
          ...message(id),
          is_read: action === 'archive',
        })),
        has_more: false,
      })
      const buttonText = action === 'read' ? en.profile.markAsRead : en.profile.archiveAction
      function actionButton(id: string) {
        const button = wrapper
          .get(`[data-notification-id="${id}"]`)
          .findAll<HTMLButtonElement>('button')
          .find((button) => button.text() === buttonText)
        if (!button) throw new Error(`Missing ${action} action button for ${id}`)
        return button
      }
      const firstButton = actionButton('first')
      const secondButton = actionButton('second')

      firstButton.element.click()
      firstButton.element.click()
      await secondButton.trigger('click')

      expect(performAction).toHaveBeenCalledTimes(2)
      expect(firstButton.element.disabled).toBe(false)
      expect(firstButton.attributes('aria-disabled')).toBe('true')
      expect(firstButton.attributes('aria-busy')).toBe('true')
      expect(secondButton.element.disabled).toBe(false)
      expect(secondButton.attributes('aria-disabled')).toBe('true')
      expect(secondButton.attributes('aria-busy')).toBe('true')
      await firstButton.trigger('click')
      await secondButton.trigger('click')
      expect(performAction).toHaveBeenCalledTimes(2)

      first.reject(apiUnavailable)
      await flushPromises()

      expect(firstButton.element.disabled).toBe(false)
      expect(firstButton.attributes('aria-disabled')).toBeUndefined()
      expect(firstButton.attributes('aria-busy')).toBeUndefined()
      expect(secondButton.element.disabled).toBe(false)
      expect(secondButton.attributes('aria-disabled')).toBe('true')
      expect(secondButton.attributes('aria-busy')).toBe('true')
      await secondButton.trigger('click')
      expect(performAction).toHaveBeenCalledTimes(2)

      second.reject(apiUnavailable)
      await flushPromises()

      expect(secondButton.element.disabled).toBe(false)
      expect(secondButton.attributes('aria-disabled')).toBeUndefined()
      expect(secondButton.attributes('aria-busy')).toBeUndefined()
      await secondButton.trigger('click')
      await flushPromises()
      expect(performAction).toHaveBeenCalledTimes(3)
      expect(performAction.mock.calls.map(([id]) => id)).toEqual(['first', 'second', 'second'])
    }
  )

  it.each(['acknowledgement', 'summary'] as const)(
    'allows a newer aggregation to be read while the previous %s is pending',
    async (pendingStage) => {
      const original = { ...message('aggregate'), is_read: false }
      const newer = { ...original, aggregate_count: 2 }
      const originalRead = { ...original, is_read: true }
      const newerRead = { ...newer, is_read: true }
      const first = Promise.withResolvers<InboxMessageActionResponse>()
      const second = Promise.withResolvers<InboxMessageActionResponse>()
      const firstSummary = Promise.withResolvers<InboxSummary>()
      const { wrapper, store, toastStore, emitStreamEvent } = await renderStreamingTab({
        items: [original],
        has_more: false,
      })
      const markAsRead = vi.spyOn(store, 'markAsRead')
      const performAction = vi.mocked(inboxService.markInboxRead)
      performAction.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const getSummary = vi.mocked(inboxService.getInboxSummary)
      getSummary.mockReturnValueOnce(firstSummary.promise)
      const showFailure = vi.spyOn(toastStore, 'error')
      function readButton() {
        const button = wrapper
          .findAll<HTMLButtonElement>('.notification-item__actions button')
          .find((button) => button.text() === en.profile.markAsRead)
        if (!button) throw new Error('Missing mark-as-read action button')
        return button
      }

      try {
        const initialButton = readButton()
        initialButton.element.click()
        initialButton.element.click()
        await flushPromises()
        expect(markAsRead).toHaveBeenCalledTimes(1)
        expect(performAction).toHaveBeenCalledTimes(1)
        expect(initialButton.element.disabled).toBe(false)
        expect(initialButton.attributes('aria-disabled')).toBe('true')
        expect(initialButton.attributes('aria-busy')).toBe('true')
        if (pendingStage === 'summary') {
          first.resolve({ message: originalRead, summary: emptySummary })
          await flushPromises()
        }
        expect(store.items).toEqual([pendingStage === 'summary' ? originalRead : original])

        await emitStreamEvent({ event: 'message.updated', data: newer })
        const currentButton = readButton()
        expect(currentButton.element.disabled).toBe(false)
        expect(currentButton.attributes('aria-disabled')).toBeUndefined()
        expect(currentButton.attributes('aria-busy')).toBeUndefined()
        currentButton.element.click()
        currentButton.element.click()
        await flushPromises()
        expect(markAsRead).toHaveBeenCalledTimes(2)
        expect(performAction.mock.calls.map(([id]) => id)).toEqual(['aggregate', 'aggregate'])
        expect(currentButton.element.disabled).toBe(false)
        expect(currentButton.attributes('aria-disabled')).toBe('true')
        expect(currentButton.attributes('aria-busy')).toBe('true')

        first.resolve({ message: originalRead, summary: emptySummary })
        await flushPromises()
        expect(getSummary).toHaveBeenCalledTimes(2)
        expect(getSummary.mock.lastCall?.[0]?.signal?.aborted).toBe(false)
        firstSummary.resolve(emptySummary)
        await flushPromises()
        expect(store.items).toEqual([newer])
        expect(currentButton.element.disabled).toBe(false)
        expect(currentButton.attributes('aria-disabled')).toBe('true')
        expect(currentButton.attributes('aria-busy')).toBe('true')
        currentButton.element.click()
        await flushPromises()
        expect(markAsRead).toHaveBeenCalledTimes(2)
        expect(performAction).toHaveBeenCalledTimes(2)

        second.resolve({ message: newerRead, summary: emptySummary })
        await flushPromises()
        expect(store.items).toEqual([newerRead])
        expect(wrapper.findAll('.notification-item__actions button')).toHaveLength(1)
        expect(showFailure).not.toHaveBeenCalled()
      } finally {
        first.resolve({ message: originalRead, summary: emptySummary })
        firstSummary.resolve(emptySummary)
        second.resolve({ message: newerRead, summary: emptySummary })
        store.stopStream()
        await flushPromises()
      }
    }
  )

  it.each(['read', 'archive'] as const)(
    'does not show an error after a successful %s action',
    async (action) => {
      const item = {
        ...message('action'),
        is_read: action === 'archive',
      }
      const updatedItem =
        action === 'read'
          ? { ...item, is_read: true }
          : { ...item, archived_at: '2026-03-31T00:00:00Z' }
      if (action === 'read') {
        vi.mocked(inboxService.markInboxRead).mockResolvedValueOnce({
          message: updatedItem,
          summary: emptySummary,
        })
      } else {
        vi.mocked(inboxService.archiveInboxMessage).mockResolvedValueOnce({
          message: updatedItem,
          summary: emptySummary,
        })
      }

      const { wrapper, store, toastStore } = await renderTab({
        items: [item],
        has_more: false,
      })
      if (action === 'archive') getInbox.mockResolvedValueOnce({ items: [], has_more: false })
      const showFailure = vi.spyOn(toastStore, 'error')
      const buttonText = action === 'read' ? en.profile.markAsRead : en.profile.archiveAction
      const actionButton = wrapper
        .findAll('article button')
        .find((button) => button.text() === buttonText)
      if (!actionButton) throw new Error(`Missing ${action} action button`)

      await actionButton.trigger('click')
      await flushPromises()

      expect(showFailure).not.toHaveBeenCalled()
      expect(store.items).toEqual(action === 'read' ? [updatedItem] : [])
    }
  )

  it.each(['session change', 'unmount'] as const)(
    'does not report a failed action after %s',
    async (lifecycleChange) => {
      const pendingAction = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingAction.promise)
      const unread = { ...message('action'), is_read: false }
      const { wrapper, toastStore } = await renderTab({
        items: [unread],
        has_more: false,
      })
      const showFailure = vi.spyOn(toastStore, 'error')
      const actionButton = wrapper
        .findAll('article button')
        .find((button) => button.text() === en.profile.markAsRead)
      if (!actionButton) throw new Error('Missing mark-as-read action button')

      await actionButton.trigger('click')
      if (lifecycleChange === 'session change') transitionAuthSessionScope('user-b')
      else wrapper.unmount()
      pendingAction.reject(apiUnavailable)
      await flushPromises()

      expect(showFailure).not.toHaveBeenCalled()
    }
  )

  it('does not report an action failure after returning to the same account', async () => {
    const pendingAction = Promise.withResolvers<InboxMessageActionResponse>()
    vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(pendingAction.promise)
    const unread = { ...message('action'), is_read: false }
    const { wrapper, toastStore } = await renderTab({
      items: [unread],
      has_more: false,
    })
    const showFailure = vi.spyOn(toastStore, 'error')
    const actionButton = wrapper
      .findAll('article button')
      .find((button) => button.text() === en.profile.markAsRead)
    if (!actionButton) throw new Error('Missing mark-as-read action button')

    await actionButton.trigger('click')
    transitionAuthSessionScope('user-b')
    transitionAuthSessionScope('user-a')
    pendingAction.reject(apiUnavailable)
    await flushPromises()

    expect(showFailure).not.toHaveBeenCalled()
  })
})

describe('ProfileNotificationsTab pagination', () => {
  const archiveOldMessage = {
    event: 'message.updated',
    data: {
      ...message('old', '/old'),
      archived_at: '2026-03-31T00:00:00Z',
      updated_at: '2026-03-31T00:00:00Z',
    },
  } as const

  it('keeps the focused button usable for retry and sends the same cursor after two failures', async () => {
    const { wrapper } = await renderTab()
    const original = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    const live = wrapper.find('[role="status"]')
    const first = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(first.promise).mockRejectedValueOnce(apiUnavailable)
    original.element.focus()
    await original.trigger('click')

    expect(original.element.disabled).toBe(false)
    expect(original.attributes('aria-disabled')).toBe('true')
    expect(original.text()).toBe(en.common.loadingMore)
    expect(document.activeElement).toBe(original.element)
    await original.trigger('click')
    expect(getInbox).toHaveBeenCalledTimes(2)

    first.reject(apiUnavailable)
    await flushPromises()
    expect(live.element).toBe(wrapper.get('[role="status"]').element)
    expect(live.text()).toBe(en.notification.error.fetchFailed)
    expect(original.text()).toBe(en.common.retry)
    expect(original.attributes('aria-describedby')).toBe(live.attributes('id'))
    expect(wrapper.get('article').text()).toContain('Notification old')
    expect(document.activeElement).toBe(original.element)

    await original.trigger('click')
    await flushPromises()
    expect(live.text()).toBe(en.notification.error.fetchFailed)
    expect(original.text()).toBe(en.common.retry)
    expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, cursor, cursor])
  })

  it('focuses the first new notification after a terminal page with overlap', async () => {
    const { wrapper } = await renderTab()
    getInbox.mockResolvedValueOnce({
      items: [message('old', '/old'), message('new', '/new')],
      has_more: false,
    })
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    expect(wrapper.findAll('article')).toHaveLength(2)
    expect(document.activeElement?.textContent?.trim()).toBe('Notification new')
  })

  it('focuses the newly paginated row rather than an overlapping live notification', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab()
    try {
      const pending = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(pending.promise)
      const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
      button.element.focus()
      await button.trigger('click')

      const live = {
        ...message('live', '/live'),
        last_event_at: '2026-03-31T00:00:00Z',
        updated_at: '2026-03-31T00:00:00Z',
      }
      await emitStreamEvent({ event: 'message.created', data: live })
      expect(wrapper.get('article').text()).toContain('Notification live')

      pending.resolve({ items: [live, message('page', '/page')], has_more: false })
      await flushPromises()

      expect(wrapper.findAll('article')).toHaveLength(3)
      expect(document.activeElement?.textContent?.trim()).toBe('Notification page')
    } finally {
      store.stopStream()
    }
  })

  it('keeps continuation retry when a stream update removes the last visible row', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab()
    try {
      const pending = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(pending.promise)
      const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
      button.element.focus()
      await button.trigger('click')

      await emitStreamEvent(archiveOldMessage)
      expect(wrapper.find('article').exists()).toBe(false)
      expect(wrapper.get('.notifications-load-more button').element).toBe(button.element)

      pending.reject(apiUnavailable)
      await flushPromises()
      expect(button.text()).toBe(en.common.retry)
      expect(document.activeElement).toBe(button.element)

      getInbox.mockResolvedValueOnce({ items: [message('recovered')], has_more: false })
      await button.trigger('click')
      await flushPromises()
      expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, cursor, cursor])
      expect(document.activeElement?.textContent?.trim()).toBe('Notification recovered')
    } finally {
      store.stopStream()
    }
  })

  it('focuses the visible completion message after a duplicate-only terminal page', async () => {
    const { wrapper } = await renderTab()
    getInbox.mockResolvedValueOnce({ items: [message('old', '/old')], has_more: false })
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    const completion = wrapper.get('[role="status"]')
    expect(completion.classes()).not.toContain('sr-only')
    expect(completion.text()).toBe(en.common.noMoreItems)
    expect(document.activeElement).toBe(completion.element)
  })

  it('leaves focus where the reader moved it while a page was pending', async () => {
    const { wrapper } = await renderTab()
    const pending = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(pending.promise)
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    const previousNotification = wrapper.get<HTMLButtonElement>('article button').element
    previousNotification.focus()
    pending.resolve({ items: [message('new', '/new')], has_more: false })
    await flushPromises()

    expect(document.activeElement).toBe(previousNotification)
    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
  })

  it('focuses the title when the new notification has no action', async () => {
    const { wrapper } = await renderTab()
    getInbox.mockResolvedValueOnce({ items: [message('plain')], has_more: false })
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(document.activeElement?.textContent?.trim()).toBe('Notification plain')
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
  })

  it('does not leave old pagination or move focus after switching filters mid-request', async () => {
    const { wrapper, store } = await renderTab()
    const previousPage = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(previousPage.promise)
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    const filter = document.createElement('button')
    document.body.append(filter)
    try {
      filter.focus()
      const filterPage = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(filterPage.promise)
      store.setCategory('security')
      await flushPromises()
      expect(getInbox.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
      expect(getInbox.mock.calls[2]?.[0]).toMatchObject({ category: 'security', cursor: null })
      expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
      expect(wrapper.findAll('article')).toHaveLength(0)
      expect(wrapper.find('.notifications-skeleton').exists()).toBe(true)

      previousPage.resolve({ items: [message('stale')], has_more: false })
      await flushPromises()
      expect(wrapper.findAll('article')).toHaveLength(0)
      filterPage.resolve({
        items: [{ ...message('filtered'), category: 'security' }],
        has_more: false,
      })
      await flushPromises()
      expect(wrapper.findAll('article')).toHaveLength(1)
      expect(wrapper.get('article').text()).toContain('Notification filtered')
      expect(wrapper.get('[role="status"]').text()).toBe('')
      expect(document.activeElement).toBe(filter)
    } finally {
      filter.remove()
    }
  })

  it('keeps existing and live rows after a failed first-page refresh and retries without a cursor', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab()
    try {
      const refresh = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(refresh.promise)
      const result = store.fetchNotifications(true)
      await emitStreamEvent({ event: 'message.created', data: message('live') })
      refresh.reject(apiUnavailable)
      await expect(result).resolves.toBe(false)
      expect(wrapper.findAll('article')).toHaveLength(2)
      expect(wrapper.text()).toContain('Notification live')
      expect(wrapper.text()).toContain('Notification old')
      expect(wrapper.get('[role="status"]').text()).toBe(en.notification.error.fetchFailed)

      const retry = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
      expect(retry.text()).toBe(en.common.retry)
      retry.element.focus()
      const replacement = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(replacement.promise)
      await retry.trigger('click')
      await retry.trigger('click')
      expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, null, null])
      expect(retry.attributes('aria-disabled')).toBe('true')
      expect(retry.text()).toBe(en.common.loading)
      expect(wrapper.findAll('article')).toHaveLength(2)
      replacement.resolve({ items: [message('recovered')], has_more: true, next_cursor: cursor })
      await flushPromises()
      expect(wrapper.findAll('article')).toHaveLength(1)
      expect(wrapper.get('article').text()).toContain('Notification recovered')
      expect(wrapper.get('[role="status"]').text()).toBe('')
      expect(wrapper.get('.notifications-load-more button').text()).toBe(en.common.loadMore)
    } finally {
      store.stopStream()
    }
  })

  it('keeps focus across failed refresh retries and moves it to the restored list on success', async () => {
    const { wrapper, store } = await renderTab()
    getInbox.mockRejectedValueOnce(apiUnavailable).mockRejectedValueOnce(apiUnavailable)
    await store.fetchNotifications(true)
    const retry = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(retry.element)
    expect(retry.text()).toBe(en.common.retry)

    getInbox.mockResolvedValueOnce({ items: [message('new', '/new')], has_more: false })
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.notification-item__open').element)
  })

  it.each(['idle', 'retrying', 'focus moved'])(
    'keeps the focused refresh retry available when the stream removes the last row (%s)',
    async (state) => {
      const { wrapper, store, emitStreamEvent } = await renderStreamingTab()
      const other = document.createElement('button')
      document.body.append(other)
      try {
        getInbox.mockRejectedValueOnce(apiUnavailable)
        await store.fetchNotifications(true)
        const retry = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
        retry.element.focus()
        const pending = state === 'idle' ? null : Promise.withResolvers<InboxListResponse>()
        if (pending) {
          getInbox.mockReturnValueOnce(pending.promise)
          await retry.trigger('click')
        }
        if (state === 'focus moved') other.focus()
        await emitStreamEvent(archiveOldMessage)
        pending?.reject(apiUnavailable)
        await flushPromises()

        const initialRetry = wrapper.get('.notifications-result button')
        expect(initialRetry.text()).toBe(en.common.retry)
        expect(document.activeElement).toBe(state === 'focus moved' ? other : initialRetry.element)
      } finally {
        other.remove()
        store.stopStream()
      }
    }
  )

  it('keeps focus on retry when the stream adds a row to the initial error view', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab({
      items: [],
      has_more: false,
    })
    try {
      getInbox.mockRejectedValueOnce(apiUnavailable)
      await store.fetchNotifications(true)
      wrapper.get<HTMLButtonElement>('.notifications-result button').element.focus()
      await emitStreamEvent({ event: 'message.created', data: message('live', '/live') })
      await flushPromises()

      const retry = wrapper.get('.notifications-load-more button')
      expect(retry.text()).toBe(en.common.retry)
      expect(document.activeElement).toBe(retry.element)
    } finally {
      store.stopStream()
    }
  })

  it('drops a pending first-page retry when a filter replaces the request', async () => {
    const { wrapper, store } = await renderTab()
    getInbox.mockRejectedValueOnce(apiUnavailable)
    await store.fetchNotifications(true)
    const stale = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(stale.promise).mockRejectedValueOnce(apiUnavailable)
    await wrapper.get('.notifications-load-more button').trigger('click')
    store.setStatus('unread')
    await flushPromises()
    expect(getInbox.mock.calls[2]?.[1]?.signal?.aborted).toBe(true)
    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    expect(wrapper.text()).toContain(en.notification.error.fetchFailed)
    stale.resolve({ items: [message('stale')], has_more: false })
    await flushPromises()
    expect(wrapper.find('article').exists()).toBe(false)
    expect(wrapper.text()).toContain(en.notification.error.fetchFailed)
  })

  it('keeps only rows matching a new filter when the first page fails', async () => {
    const item = { ...message('keep'), is_read: false }
    const { wrapper, store } = await renderTab({ items: [item, message('hide')], has_more: false })
    getInbox.mockRejectedValueOnce(apiUnavailable)
    store.setStatus('unread')
    await flushPromises()
    expect(store.items).toEqual([item])
    expect(wrapper.findAll('article')).toHaveLength(1)
    expect(wrapper.get('.notifications-load-more button').text()).toBe(en.common.retry)
  })

  it.each([
    ['list', '.notification-item__open'],
    ['empty', '.state-indicator--empty'],
    ['error', '.state-indicator--error button'],
  ] as const)(
    'restores keyboard focus after an initial retry returns %s',
    async (result, target) => {
      const { wrapper } = await renderTab(null)
      const pending = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(pending.promise)
      const retry = wrapper.get<HTMLButtonElement>('.notifications-result button')
      retry.element.focus()
      await retry.trigger('click')
      expect(wrapper.find('.notifications-skeleton').exists()).toBe(true)

      if (result === 'error') pending.reject(apiUnavailable)
      else {
        pending.resolve({
          items: result === 'list' ? [message('recovered', '/new')] : [],
          has_more: false,
        })
      }
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get(target).element)
    }
  )

  it('leaves focus on another control while the initial retry finishes', async () => {
    const { wrapper } = await renderTab(null)
    const pending = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(pending.promise)
    const retry = wrapper.get<HTMLButtonElement>('.notifications-result button')
    retry.element.focus()
    await retry.trigger('click')
    const other = document.createElement('button')
    document.body.append(other)
    try {
      other.focus()
      pending.resolve({ items: [message('recovered', '/new')], has_more: false })
      await flushPromises()
      expect(wrapper.find('.notification-item__open').exists()).toBe(true)
      expect(document.activeElement).toBe(other)
    } finally {
      other.remove()
    }
  })

  it('keeps the initial failure on the original reset path', async () => {
    const { wrapper } = await renderTab(null)
    expect(wrapper.text()).toContain(en.notification.error.fetchFailed)
    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    getInbox.mockResolvedValueOnce({ items: [message('recovered')], has_more: false })
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, null])
    expect(wrapper.get('article').text()).toContain('Notification recovered')
  })
})
