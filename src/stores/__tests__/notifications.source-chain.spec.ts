import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({
  getInbox: vi.fn(),
  getInboxSummary: vi.fn(),
  getInboxPreferences: vi.fn(),
  patchInboxPreferences: vi.fn(),
  markInboxRead: vi.fn(),
  markAllInboxRead: vi.fn(),
  archiveInboxMessage: vi.fn(),
  archiveReadInboxMessages: vi.fn(),
  openInboxStreamResponse: vi.fn(),
  consumeInboxStream: vi.fn(),
}))

vi.mock('@/api/inboxService', () => ({
  inboxService: {
    getInbox: apiMocks.getInbox,
    getInboxSummary: apiMocks.getInboxSummary,
    getInboxPreferences: apiMocks.getInboxPreferences,
    patchInboxPreferences: apiMocks.patchInboxPreferences,
    markInboxRead: apiMocks.markInboxRead,
    markAllInboxRead: apiMocks.markAllInboxRead,
    archiveInboxMessage: apiMocks.archiveInboxMessage,
    archiveReadInboxMessages: apiMocks.archiveReadInboxMessages,
    openInboxStreamResponse: apiMocks.openInboxStreamResponse,
  },
  consumeInboxStream: apiMocks.consumeInboxStream,
}))

import { inboxService, type InboxStreamEvent } from '@/api/inboxService'
import { useNotificationsStore } from '../notifications'

function createMessage(
  id: string,
  overrides: Partial<{
    category: 'interaction' | 'security' | 'system'
    event_type: string
    priority: 'low' | 'normal' | 'high' | 'critical'
    title: string
    body: string | null
    aggregate_count: number
    is_read: boolean
    read_at: string | null
    archived_at: string | null
    last_event_at: string
  }> = {}
) {
  return {
    id,
    category: 'interaction' as const,
    event_type: 'comment.like',
    priority: 'normal' as const,
    title: `notification-${id}`,
    body: `body-${id}`,
    aggregate_count: 1,
    is_read: false,
    read_at: null,
    archived_at: null,
    first_event_at: '2026-03-30T00:00:00Z',
    last_event_at: '2026-03-30T00:00:00Z',
    created_at: '2026-03-30T00:00:00Z',
    updated_at: '2026-03-30T00:00:00Z',
    last_actor: {
      id: `actor-${id}`,
      username: `user-${id}`,
      avatar_url: null,
    },
    ...overrides,
  }
}

function createSummary(
  overrides?: Partial<{
    total: number
    interaction: number
    security: number
    system: number
    capped: boolean
  }>
) {
  const total = overrides?.total ?? 3
  const capped = overrides?.capped ?? false

  return {
    total: { count: total, is_capped: capped },
    categories: {
      interaction: { count: overrides?.interaction ?? total, is_capped: capped },
      security: { count: overrides?.security ?? 0, is_capped: false },
      system: { count: overrides?.system ?? 0, is_capped: false },
    },
  }
}

function mockLiveInbox() {
  const ready = Promise.withResolvers<(event: InboxStreamEvent) => void | Promise<void>>()
  apiMocks.consumeInboxStream.mockImplementationOnce((_response, { onEvent, signal }) => {
    ready.resolve(onEvent)
    return new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    )
  })
  return ready.promise
}

describe('useNotificationsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()

    vi.mocked(inboxService.getInbox).mockReset().mockResolvedValue({
      items: [],
      next_cursor: null,
      has_more: false,
    })
    vi.mocked(inboxService.getInboxSummary).mockResolvedValue(
      createSummary({ total: 0, interaction: 0 })
    )
    vi.mocked(inboxService.getInboxPreferences).mockResolvedValue({
      items: [
        { category: 'interaction', inbox_enabled: true, email_enabled: false },
        { category: 'security', inbox_enabled: true, email_enabled: true },
        { category: 'system', inbox_enabled: true, email_enabled: true },
      ],
    })
    vi.mocked(inboxService.patchInboxPreferences).mockResolvedValue({
      items: [],
    })
    apiMocks.markInboxRead.mockResolvedValue({
      message: createMessage('read-1', { is_read: true }),
      summary: createSummary({ total: 0, interaction: 0 }),
    })
    const bulkAcknowledgement = { count: 0, summary: createSummary({ total: 0 }) }
    vi.mocked(inboxService.markAllInboxRead).mockResolvedValue(bulkAcknowledgement)
    apiMocks.archiveInboxMessage.mockResolvedValue({
      message: createMessage('archived-1', { archived_at: '2026-03-31T00:00:00Z' }),
      summary: createSummary({ total: 0, interaction: 0 }),
    })
    vi.mocked(inboxService.archiveReadInboxMessages).mockResolvedValue(bulkAcknowledgement)
    vi.mocked(inboxService.openInboxStreamResponse).mockResolvedValue(new Response('ok'))
    vi.mocked(apiMocks.consumeInboxStream).mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the HTTP read confirmation after a bulk read and allows a newer aggregate to reopen', async () => {
    const unread = createMessage('bulk-read')
    const readAt = '2026-03-30T01:00:00Z'
    const read = { ...unread, is_read: true, read_at: readAt, updated_at: readAt }
    const newer = {
      ...unread,
      aggregate_count: 2,
      last_event_at: '2026-03-30T02:00:00Z',
      updated_at: '2026-03-30T02:00:00Z',
    }
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({ items: [unread], has_more: false })
      .mockResolvedValueOnce({ items: [read], has_more: false })
      .mockResolvedValueOnce({ items: [], has_more: false })
    vi.mocked(inboxService.markAllInboxRead).mockResolvedValueOnce({
      count: 1,
      summary: createSummary({ total: 0 }),
    })
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await expect(store.initialize()).resolves.toBe(true)
      const emit = await stream
      await expect(store.markAllAsRead()).resolves.toBe(true)
      expect(store.items).toEqual([read])

      store.setStatus('unread')
      await flushPromises()
      expect(store.items).toEqual([])
      await emit({ event: 'message.updated', data: unread })
      expect(store.items).toEqual([])
      expect(store.unreadCount).toBe(0)

      await emit({ event: 'message.updated', data: newer })
      await emit({ event: 'summary.updated', data: createSummary({ total: 1 }) })
      expect(store.items).toEqual([newer])
      expect(store.unreadCount).toBe(1)
      await emit({ event: 'message.updated', data: read })
      expect(store.items).toEqual([newer])
    } finally {
      store.stopStream()
    }
  })

  it('keeps a continuation read confirmation after the unread filter removes the row', async () => {
    const unread = createMessage('page-read')
    const read = { ...unread, is_read: true, read_at: '2026-03-30T01:00:00Z' }
    const first = createMessage('first-page')
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({ items: [first], next_cursor: 'read-page', has_more: true })
      .mockResolvedValueOnce({ items: [read], has_more: false })
      .mockResolvedValueOnce({ items: [first], has_more: false })
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await store.initialize()
      const emit = await stream
      await expect(store.loadMoreWithAddedIds()).resolves.toEqual(new Set([read.id]))
      expect(store.items).toContainEqual(read)
      store.setStatus('unread')
      await flushPromises()
      expect(store.items).toEqual([first])

      await emit({ event: 'message.updated', data: unread })
      expect(store.items).toEqual([first])
      expect(store.nextCursor).toBeNull()
      expect(store.hasMore).toBe(false)
    } finally {
      store.stopStream()
    }
  })

  it.each(['first-page', 'continuation'] as const)(
    'keeps an HTTP archived confirmation from the %s after leaving archived status',
    async (source) => {
      const active = createMessage('http-archive', { is_read: true })
      const archivedAt = '2026-03-30T01:00:00Z'
      const archived = { ...active, archived_at: archivedAt, updated_at: archivedAt }
      vi.mocked(inboxService.getInbox)
        .mockResolvedValueOnce({ items: [], has_more: false })
        .mockResolvedValueOnce({
          items: source === 'first-page' ? [archived] : [],
          next_cursor: source === 'continuation' ? 'archived-page' : null,
          has_more: source === 'continuation',
        })
      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      try {
        await store.initialize()
        const emit = await stream
        store.setStatus('archived')
        await flushPromises()
        if (source === 'continuation') {
          vi.mocked(inboxService.getInbox).mockResolvedValueOnce({
            items: [archived],
            has_more: false,
          })
          await store.loadMore()
        }
        expect(store.items).toEqual([archived])
        store.setStatus('all')
        await flushPromises()
        expect(store.items).toEqual([])

        await emit({ event: 'message.updated', data: active })
        expect(store.items).toEqual([])
        expect(store.error).toBeNull()
      } finally {
        store.stopStream()
      }
    }
  )

  it('clears HTTP confirmations when the inbox session resets', async () => {
    const unread = createMessage('http-session')
    const read = { ...unread, is_read: true, read_at: '2026-03-30T01:00:00Z' }
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({ items: [read], has_more: false })
      .mockResolvedValueOnce({ items: [unread], has_more: false })
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    expect(store.items).toEqual([read])

    store.$reset()
    await store.fetchNotifications(true)
    expect(store.items).toEqual([unread])
  })

  it('keeps visible and recent read confirmations throughout a long paginated inbox session', async () => {
    const unread = Array.from({ length: 301 }, (_, index) => createMessage(`history-${index}`))
    const readAt = '2026-03-30T01:00:00Z'
    const read = unread.map((message) => ({
      ...message,
      is_read: true,
      read_at: readAt,
      updated_at: readAt,
    }))
    for (let offset = 0; offset < read.length; offset += 20) {
      const next = offset + 20
      vi.mocked(inboxService.getInbox).mockResolvedValueOnce({
        items: read.slice(offset, next),
        next_cursor: next < read.length ? `history-${next}` : null,
        has_more: next < read.length,
      })
    }
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await store.initialize()
      const emit = await stream
      while (store.hasMore) await store.loadMore()
      expect(store.items).toHaveLength(301)

      await emit({ event: 'message.updated', data: unread[0]! })
      expect(store.items.find(({ id }) => id === unread[0]!.id)).toEqual(read[0])
      store.setStatus('unread')
      await flushPromises()
      await emit({ event: 'message.updated', data: unread[300]! })
      expect(store.items).toEqual([])
    } finally {
      store.stopStream()
    }
  })
})
