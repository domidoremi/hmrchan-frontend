import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { InboxListResponse, InboxMessage } from '@/api/inboxService'
import { consumeInboxStream, inboxService } from '@/api/inboxService'
import en from '@/i18n/locales/en.json'
import { useNotificationsStore } from '@/stores/notifications'
import ProfileNotificationsTab from '../ProfileNotificationsTab.vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

vi.mock('@/api/inboxService', () => ({
  inboxService: { getInbox: vi.fn(), getInboxSummary: vi.fn(), openInboxStreamResponse: vi.fn() },
  consumeInboxStream: vi.fn(),
}))

const getInbox = vi.mocked(inboxService.getInbox)
const cursor = 'next?offset=+1&key=two'
const apiUnavailable = { status: 503 }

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
  withStream = false
) {
  const pinia = createPinia()
  const store = useNotificationsStore(pinia)
  if (firstPage) getInbox.mockResolvedValueOnce(firstPage)
  else getInbox.mockRejectedValueOnce(apiUnavailable)
  if (withStream) await store.initialize()
  else await store.fetchNotifications(true)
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
  return { wrapper, store, router }
}

async function renderStreamingTab() {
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
  const rendered = await renderTab(undefined, true)
  const stream = consume.mock.lastCall?.[1]
  if (!stream) throw new Error('Expected the inbox stream to start')
  return { ...rendered, emitStreamEvent: stream.onEvent }
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  getInbox.mockReset()
  vi.mocked(consumeInboxStream).mockReset()
})

describe('ProfileNotificationsTab pagination', () => {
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

      await emitStreamEvent({
        event: 'message.updated',
        data: {
          ...message('old', '/old'),
          archived_at: '2026-03-31T00:00:00Z',
          updated_at: '2026-03-31T00:00:00Z',
        },
      })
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
      getInbox.mockResolvedValueOnce({ items: [message('filtered')], has_more: false })
      store.setCategory('system')
      await flushPromises()
      expect(getInbox.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
      expect(getInbox.mock.calls[2]?.[0]).toMatchObject({ category: 'system', cursor: null })
      expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)

      previousPage.resolve({ items: [message('stale')], has_more: false })
      await flushPromises()
      expect(wrapper.findAll('article')).toHaveLength(1)
      expect(wrapper.get('article').text()).toContain('Notification filtered')
      expect(wrapper.get('[role="status"]').text()).toBe('')
      expect(document.activeElement).toBe(filter)
    } finally {
      filter.remove()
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

describe('ProfileNotificationsTab navigation receipts', () => {
  beforeEach(() => {
    transitionAuthSessionScope('reader')
  })
  afterEach(() => {
    transitionAuthSessionScope(null)
  })

  it.each([true, false])(
    'opens the selected notification after a current read receipt: %s',
    async (result) => {
      const item = { ...message('selected', '/selected'), is_read: false }
      const { wrapper, store, router } = await renderTab({ items: [item], has_more: false })
      const receipt = Promise.withResolvers<boolean>()
      vi.spyOn(store, 'markAsRead').mockReturnValue(receipt.promise)
      await wrapper.get('.notification-item__open').trigger('click')
      expect(router.currentRoute.value.fullPath).toBe('/')
      receipt.resolve(result)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/selected')
    }
  )

  it.each(['older first', 'newer first'] as const)(
    'keeps the latest notification choice when %s finishes',
    async (order) => {
      const items = [
        { ...message('older', '/older'), is_read: false },
        { ...message('newer', '/newer'), is_read: false },
      ]
      const { wrapper, store, router } = await renderTab({ items, has_more: false })
      const first = Promise.withResolvers<boolean>()
      const second = Promise.withResolvers<boolean>()
      vi.spyOn(store, 'markAsRead')
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
      const choices = wrapper.findAll('.notification-item__open')
      await choices[0]!.trigger('click')
      await choices[1]!.trigger('click')
      if (order === 'older first') first.resolve(true)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/')
      second.resolve(true)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/newer')
      if (order === 'newer first') first.resolve(true)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/newer')
    }
  )

  it.each(['unmount', 'route departure', 'account change'] as const)(
    'does not navigate from a late read receipt after %s',
    async (change) => {
      const item = { ...message('older', '/older'), is_read: false }
      const { wrapper, store, router } = await renderTab({ items: [item], has_more: false })
      const receipt = Promise.withResolvers<boolean>()
      vi.spyOn(store, 'markAsRead').mockReturnValueOnce(receipt.promise)
      await wrapper.get('.notification-item__open').trigger('click')

      let expectedRoute = '/'
      if (change === 'unmount') wrapper.unmount()
      else if (change === 'route departure') {
        expectedRoute = '/elsewhere'
        await router.push(expectedRoute)
      } else transitionAuthSessionScope('another-reader')

      receipt.resolve(true)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(expectedRoute)
    }
  )
})
