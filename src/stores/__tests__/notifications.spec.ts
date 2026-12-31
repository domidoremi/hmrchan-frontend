import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'
import { ApiError } from '@/api/client'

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

import {
  inboxService,
  type InboxBulkActionResponse,
  type InboxListResponse,
  type InboxMessage,
  type InboxMessageActionResponse,
  type InboxPreferencesResponse,
  type InboxStreamEvent,
  type InboxSummary,
} from '@/api/inboxService'
import { useNotificationsStore } from '../notifications'

const messageId = '019A0B1C-2D3E-7F40-8567-89ABCDEF0123'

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
    vi.resetAllMocks()

    vi.mocked(inboxService.getInbox).mockResolvedValue({
      items: [],
      next_cursor: null,
      has_more: false,
    })
    vi.mocked(inboxService.getInboxSummary).mockResolvedValue(
      createSummary({ total: 0, interaction: 0 })
    )
    vi.mocked(inboxService.getInboxPreferences)
      .mockReset()
      .mockResolvedValue({
        items: [
          { category: 'interaction', inbox_enabled: true, email_enabled: false },
          { category: 'security', inbox_enabled: true, email_enabled: true },
          { category: 'system', inbox_enabled: true, email_enabled: true },
        ],
      })
    vi.mocked(inboxService.patchInboxPreferences).mockReset().mockResolvedValue({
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
    const pinia = getActivePinia()
    if (pinia) disposePinia(pinia)
    vi.useRealTimers()
  })

  it.each(['read', 'archive'] as const)(
    'coalesces pending %s actions across UUID aliases',
    async (kind) => {
      const original = createMessage(messageId, { aggregate_count: 3 })
      apiMocks.getInbox.mockResolvedValueOnce({ items: [original], has_more: false })
      const store = useNotificationsStore()
      await store.fetchNotifications(true)
      const receipt = Promise.withResolvers<InboxMessageActionResponse>()
      const request = kind === 'read' ? apiMocks.markInboxRead : apiMocks.archiveInboxMessage
      request.mockReturnValueOnce(receipt.promise)
      const act = kind === 'read' ? store.markAsRead : store.archiveMessage
      const first = act(messageId)
      const alias = act(messageId.toLowerCase())
      expect(request).toHaveBeenCalledOnce()
      expect(request.mock.calls[0]?.[0]).toBe(messageId)
      receipt.resolve({
        message: {
          ...original,
          is_read: true,
          archived_at: kind === 'archive' ? '2026-03-31T00:00:00Z' : null,
        },
        summary: createSummary({ total: 0 }),
      })
      await expect(Promise.all([first, alias])).resolves.toEqual([true, true])
    }
  )

  function inboxPage(prefix: string, size: number, next: string | null) {
    return {
      items: Array.from({ length: size }, (_, i) => createMessage(prefix + i)),
      next_cursor: next,
      has_more: next !== null,
    }
  }

  it('refreshes the loaded window again after slow subscription headers', async () => {
    vi.useFakeTimers()
    const headers = Promise.withResolvers<Response>()
    const first = inboxPage('first', 20, 'page-2')
    const second = inboxPage('second', 20, 'old')
    const refreshed = inboxPage('new', 5, 'fresh')
    refreshed.items.push(...first.items, ...second.items)
    apiMocks.getInbox
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
      .mockResolvedValueOnce(refreshed)
      .mockResolvedValueOnce({ ...refreshed, next_cursor: 'newest' })
      .mockResolvedValueOnce(inboxPage('tail', 1, null))
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    await store.loadMore()
    apiMocks.openInboxStreamResponse.mockReturnValueOnce(headers.promise)
    const ready = mockLiveInbox()
    try {
      const returning = store.initialize(true)
      await vi.advanceTimersByTimeAsync(150)
      expect(await returning).toBe(true)
      expect(store.items).toHaveLength(45)
      expect(store.nextCursor).toBe('fresh')
      headers.resolve(new Response())
      await ready
      await vi.advanceTimersByTimeAsync(0)
      expect(store.streamState).toBe('live')
      expect(store.nextCursor).toBe('newest')
      expect(await store.loadMore()).toBe(true)
      expect(store.items).toHaveLength(46)
      expect(apiMocks.getInbox.mock.calls.map(([query]) => [query.limit, query.cursor])).toEqual([
        [20, null],
        [20, 'page-2'],
        [50, null],
        [50, null],
        [20, 'newest'],
      ])
    } finally {
      store.stopStream()
    }
  })

  it('keeps all loaded pages on a cursor loop and retries from the head with live updates', async () => {
    const second = Promise.withResolvers<InboxListResponse>()
    apiMocks.getInbox
      .mockResolvedValueOnce(inboxPage('a', 20, 'first'))
      .mockResolvedValueOnce(inboxPage('b', 20, 'second'))
      .mockResolvedValueOnce(inboxPage('c', 20, 'old-tail'))
      .mockResolvedValueOnce(inboxPage('partial', 50, 'loop'))
      .mockResolvedValueOnce(inboxPage('partial', 10, 'loop'))
      .mockResolvedValueOnce(inboxPage('replacement', 50, 'middle'))
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce(inboxPage('tail', 10, 'middle'))
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    await store.loadMore()
    await store.loadMore()
    const original = store.items
    const ready = mockLiveInbox()
    try {
      expect(await store.initialize(true)).toBe(false)
      const emit = await ready
      expect(store.items).toEqual(original)
      expect(store.nextCursor).toBe('old-tail')
      expect(store.error).toBe('notification.error.fetchFailed')
      const retry = store.loadMoreWithAddedIds()
      expect(await store.loadMore()).toBe(false)
      await flushPromises()
      expect(apiMocks.getInbox.mock.calls.slice(3).map(([query]) => query.cursor)).toEqual([
        null,
        'loop',
        null,
        'middle',
      ])
      expect(store.items).toEqual(original)
      const live = createMessage('fresh0', { is_read: true })
      await emit({ event: 'message.updated', data: live })
      second.resolve(inboxPage('fresh', 10, 'fresh-tail'))
      expect(await retry).not.toBeNull()
      expect(store.error).toBeNull()
      expect(store.nextCursor).toBe('fresh-tail')
      expect(store.items).toHaveLength(60)
      expect(store.items).toContainEqual(live)
      expect(store.items).not.toContainEqual(original[0])
      expect(await store.loadMore()).toBe(false)
      expect(store.nextCursor).toBe('fresh-tail')
    } finally {
      store.stopStream()
    }
  })

  it('keeps a paged inbox during an uncertain read but resets depth for a new visit', async () => {
    const target = createMessage('last')
    apiMocks.getInbox
      .mockResolvedValueOnce(inboxPage('first', 20, 'page2'))
      .mockResolvedValueOnce({ items: [target], has_more: false })
      .mockResolvedValueOnce({ items: [{ ...target, is_read: true }], has_more: false })
    apiMocks.markInboxRead.mockRejectedValueOnce(new ApiError('Unknown outcome', 503))
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    await store.loadMore()
    await expect(store.markAsRead(target.id)).resolves.toBe(false)
    expect(apiMocks.markInboxRead).toHaveBeenCalledOnce()
    expect(store.items).toEqual([{ ...target, is_read: true }])
    void mockLiveInbox()
    try {
      await store.initialize()
      expect(apiMocks.getInbox.mock.calls.map(([query]) => query.limit)).toEqual([20, 20, 50, 20])
    } finally {
      store.stopStream()
    }
  })

  it('revalidates a single archive without dropping its neighbours, but starts over after a bulk action', async () => {
    const first = inboxPage('first', 20, 'page2')
    const target = createMessage('old')
    const tail = createMessage('tail')
    apiMocks.getInbox
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ items: [target, tail], has_more: false })
      .mockResolvedValueOnce({ items: [...first.items, target, tail], has_more: false })
      .mockResolvedValueOnce(first)
    apiMocks.archiveInboxMessage.mockResolvedValueOnce({
      message: { ...target, archived_at: '2026-03-31T00:00:00Z' },
      summary: createSummary({ total: 1 }),
    })
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    await store.loadMore()
    expect(await store.archiveMessage(target.id)).toBe(true)
    expect(store.items).toHaveLength(21)
    expect(store.items).toContainEqual(tail)
    expect(store.items).not.toContainEqual(target)
    expect(await store.markAllAsRead()).toBe(true)
    expect(store.items).toHaveLength(20)
    expect(apiMocks.getInbox.mock.calls.map(([query]) => query.limit)).toEqual([20, 20, 50, 20])
  })

  it.each(['filter', 'session'] as const)(
    'discards an unfinished refresh and resets pagination on a %s change',
    async (change) => {
      const late = Promise.withResolvers<InboxListResponse>()
      apiMocks.getInbox
        .mockResolvedValueOnce(inboxPage('a', 20, 'first'))
        .mockResolvedValueOnce(inboxPage('b', 20, 'second'))
        .mockResolvedValueOnce(inboxPage('c', 20, null))
        .mockResolvedValueOnce(inboxPage('partial', 50, 'middle'))
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce(inboxPage('current', 1, null))
      const store = useNotificationsStore()
      await store.fetchNotifications(true)
      await store.loadMore()
      await store.loadMore()
      const ready = mockLiveInbox()
      try {
        const returning = store.initialize(true)
        await ready
        await flushPromises()
        expect(apiMocks.getInbox).toHaveBeenCalledTimes(5)
        const signal = apiMocks.getInbox.mock.lastCall?.[1].signal
        if (change === 'filter') {
          store.setStatus('unread')
        } else {
          store.$reset()
          void mockLiveInbox()
          await store.initialize(true)
        }
        expect(signal.aborted).toBe(true)
        late.resolve(inboxPage('stale', 10, 'obsolete'))
        expect(await returning).toBe(false)
        expect(store.items).toEqual([createMessage('current0')])
        expect(store.nextCursor).toBeNull()
        expect(apiMocks.getInbox.mock.lastCall?.[0]).toMatchObject({ limit: 20, cursor: null })
      } finally {
        late.resolve(inboxPage('stale', 1, null))
        store.stopStream()
      }
    }
  )

  it('bounds the automatic refresh of long lists and keeps manual pagination available', async () => {
    let offset = 0
    apiMocks.getInbox.mockImplementation(async ({ limit, cursor }) => {
      if (!cursor) offset = 0
      const prefix = offset + '-'
      offset += limit
      return inboxPage(prefix, limit, 'after-' + offset)
    })
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    for (let i = 1; i < 16; i++) await store.loadMore()
    expect(store.items).toHaveLength(320)
    void mockLiveInbox()
    try {
      expect(await store.initialize(true)).toBe(true)
      expect(store.items).toHaveLength(300)
      expect(apiMocks.getInbox).toHaveBeenCalledTimes(22)
      expect(store.nextCursor).toBe('after-300')
      expect(await store.loadMore()).toBe(true)
      expect(store.items).toHaveLength(320)
      expect(store.nextCursor).toBe('after-320')
    } finally {
      store.stopStream()
    }
  })

  it('uses cursor pagination, deduplicates by id, and reorders by last_event_at', async () => {
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({
        items: [
          createMessage('1', { last_event_at: '2026-03-30T00:00:00Z' }),
          createMessage('2', { last_event_at: '2026-03-30T02:00:00Z' }),
        ],
        next_cursor: 'cursor-2',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [
          createMessage('1', {
            aggregate_count: 3,
            last_event_at: '2026-03-30T03:00:00Z',
          }),
          createMessage('3', { last_event_at: '2026-03-30T02:30:00Z' }),
        ],
        next_cursor: null,
        has_more: false,
      })

    const store = useNotificationsStore()

    await store.fetchNotifications(true)
    await store.loadMore()

    expect(store.items.map((item) => item.id)).toEqual(['1', '3', '2'])
    expect(store.items[0]?.aggregate_count).toBe(3)
    expect(store.nextCursor).toBeNull()
    expect(store.hasMore).toBe(false)
  })

  it.each(['all', 'unread'] as const)(
    'reconciles a mixed-case UUIDv7 read event during refresh (%s)',
    async (status) => {
      const original = createMessage(messageId)
      const read = { ...original, id: messageId.toLowerCase(), is_read: true }
      const refresh = Promise.withResolvers<InboxListResponse>()
      vi.mocked(inboxService.getInbox)
        .mockResolvedValueOnce({ items: [original], has_more: false })
        .mockReturnValueOnce(refresh.promise)
      vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce(createSummary({ total: 1 }))
      const store = useNotificationsStore()
      store.status = status
      const ready = mockLiveInbox()
      try {
        await store.initialize()
        const emit = await ready
        const pending = store.fetchNotifications(true)
        await emit({ event: 'message.updated', data: read })
        await emit({ event: 'summary.updated', data: createSummary({ total: 0 }) })
        const expected = status === 'all' ? [{ ...original, is_read: true }] : []
        expect(store.unreadCount).toBe(0)
        expect(store.items).toEqual(expected)

        refresh.resolve({ items: [original], has_more: false })
        await pending
        await emit({ event: 'message.updated', data: original })
        expect(store.items).toEqual(expected)
      } finally {
        store.stopStream()
      }
    }
  )

  it('keeps the rendered UUIDv7 through read receipts and only reports new page rows', async () => {
    const original = createMessage(messageId)
    const alias = messageId.toLowerCase()
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({
        items: [original, createMessage('A')],
        next_cursor: '2',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [createMessage(alias, { aggregate_count: 2 }), createMessage('a')],
        has_more: false,
      })
    apiMocks.markInboxRead.mockResolvedValueOnce({
      message: { ...original, id: alias, is_read: true },
      summary: createSummary({ total: 1 }),
    })
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    await store.markAsRead(messageId)
    expect(store.items).toContainEqual({ ...original, is_read: true })

    await expect(store.loadMoreWithAddedIds()).resolves.toEqual(new Set(['a']))
    expect(store.items).toHaveLength(3)
    expect(store.items).toContainEqual(
      expect.objectContaining({ id: messageId, aggregate_count: 2, is_read: false })
    )
  })

  it.each([{}, { next_cursor: null }, { next_cursor: '  ' }, { next_cursor: 'inbox+/=2' }])(
    'rejects invalid continuation cursors %j without changing rows or the retry position',
    async (cursor) => {
      const store = useNotificationsStore()
      const first = createMessage('first')
      const second = createMessage('second')
      const getInbox = vi.mocked(inboxService.getInbox)
      getInbox
        .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'inbox+/=2' })
        .mockResolvedValueOnce({ items: [second], has_more: true, next_cursor: 'page-3' })
        .mockResolvedValueOnce({
          items: [createMessage('invalid'), { ...first, last_event_at: '2026-04-01T00:00:00Z' }],
          has_more: true,
          ...cursor,
        })

      await store.fetchNotifications(true)
      await store.loadMore()
      const previous = [...store.items]
      expect(await store.loadMoreWithAddedIds()).toBeNull()
      expect(store.items).toEqual(previous)
      expect(store.error).toBe('notification.error.fetchFailed')
      expect(store.hasMore).toBe(true)
      expect(store.nextCursor).toBe('page-3')

      getInbox.mockResolvedValueOnce({ items: [createMessage('third')], has_more: false })
      expect(await store.loadMoreWithAddedIds()).toEqual(new Set(['third']))
      expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([
        null,
        'inbox+/=2',
        'page-3',
        'page-3',
      ])
      expect(store.error).toBeNull()
      expect(store.hasMore).toBe(false)
      expect(store.nextCursor).toBeNull()
    }
  )

  it.each(['refresh', 'status', 'category', 'session'])(
    'accepts the same pagination cursors after a %s change',
    async (change) => {
      const store = useNotificationsStore()
      const first = { items: [createMessage('first')], has_more: true, next_cursor: 'page-2' }
      const second = { items: [createMessage('second')], has_more: true, next_cursor: 'page-3' }
      vi.mocked(inboxService.getInbox)
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(second)
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(second)

      await store.fetchNotifications(true)
      await store.loadMore()
      if (change === 'status') store.setStatus('unread')
      else if (change === 'category') store.setCategory('interaction')
      else {
        if (change === 'session') store.$reset()
        await store.fetchNotifications(true)
      }
      await flushPromises()
      expect(store.items).toEqual(first.items)
      expect(await store.loadMore()).toBe(true)
      expect(store.nextCursor).toBe('page-3')
      expect(store.error).toBeNull()
    }
  )

  it.each([
    { status: 'all', newerAggregate: false },
    { status: 'unread', newerAggregate: false },
    { status: 'all', newerAggregate: true },
  ] as const)(
    'reconciles an in-flight continuation after a read ($status, newer aggregate: $newerAggregate)',
    async ({ status, newerAggregate }) => {
      const first = createMessage('security-a', {
        category: 'security',
        last_event_at: '2026-03-30T01:00:00Z',
      })
      const next = createMessage('security-b', { category: 'security' })
      const readAt = '2026-03-30T02:00:00Z'
      const summaryAfterRead = createSummary({ total: 1, security: 1, interaction: 0 })
      const usedCursor = 'inbox+/=opaque'
      const nextCursor = 'inbox-next+/=opaque'
      let resolveContinuation!: (page: InboxListResponse) => void
      const continuation = new Promise<InboxListResponse>((resolve) => {
        resolveContinuation = resolve
      })

      vi.mocked(inboxService.getInbox)
        .mockResolvedValueOnce({ items: [first], next_cursor: usedCursor, has_more: true })
        .mockReturnValueOnce(continuation)
      vi.mocked(inboxService.getInboxSummary)
        .mockResolvedValueOnce(createSummary({ total: 2, security: 2, interaction: 0 }))
        .mockResolvedValue(summaryAfterRead)
      apiMocks.markInboxRead.mockResolvedValueOnce({
        message: { ...first, is_read: true, read_at: readAt, updated_at: readAt },
        summary: summaryAfterRead,
      })

      const store = useNotificationsStore()
      if (status === 'unread') {
        store.setStatus(status)
        await flushPromises()
      } else {
        await store.fetchNotifications(true)
      }
      await store.fetchSummary(true)
      expect(store.unreadCount).toBe(2)

      const pending = store.loadMore()
      expect(inboxService.getInbox).toHaveBeenNthCalledWith(
        2,
        { limit: 20, cursor: usedCursor, category: 'all', status },
        expect.objectContaining({ skipErrorToast: true })
      )
      await expect(store.markAsRead(first.id)).resolves.toBe(true)
      expect(store.items.map((item) => item.is_read)).toEqual(status === 'unread' ? [] : [true])
      expect(store.unreadCount).toBe(1)
      expect(store.summary.categories.security.count).toBe(1)

      const overlap = newerAggregate
        ? {
            ...first,
            aggregate_count: 2,
            last_event_at: '2026-03-30T01:30:00Z',
            updated_at: '2026-03-30T01:30:00Z',
          }
        : first
      resolveContinuation({ items: [overlap, next], next_cursor: nextCursor, has_more: true })
      await expect(pending).resolves.toBe(true)

      const expectedFirst = newerAggregate
        ? { id: first.id, aggregate_count: 2, is_read: false, read_at: null }
        : { id: first.id, aggregate_count: 1, is_read: true, read_at: readAt }
      expect(
        store.items.map(({ id, aggregate_count, is_read, read_at }) => ({
          id,
          aggregate_count,
          is_read,
          read_at,
        }))
      ).toEqual([
        ...(status === 'unread' ? [] : [expectedFirst]),
        { id: next.id, aggregate_count: 1, is_read: false, read_at: null },
      ])
      expect(store.unreadCount).toBe(1)
      expect(store.summary.categories.security.count).toBe(1)
      expect(store.nextCursor).toBe(nextCursor)
      expect(store.hasMore).toBe(true)
    }
  )

  it('does not mark a newer aggregate read when a bulk acknowledgement contains no row', async () => {
    const older = createMessage('security-a', { category: 'security' })
    const newer = {
      ...older,
      aggregate_count: 2,
      last_event_at: '2026-03-30T02:00:00Z',
      updated_at: '2026-03-30T02:00:00Z',
    }
    const summary = createSummary({ total: 1, security: 1, interaction: 0 })
    type BulkAcknowledgement = { count: number; summary: InboxSummary }
    let acknowledge!: (result: BulkAcknowledgement) => void
    let resolveFirstPage!: (page: InboxListResponse) => void
    apiMocks.markAllInboxRead.mockReturnValueOnce(
      new Promise<BulkAcknowledgement>((resolve) => {
        acknowledge = resolve
      })
    )
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({ items: [older], next_cursor: 'old-cursor', has_more: true })
      .mockResolvedValueOnce({ items: [newer], next_cursor: 'newer-cursor', has_more: true })
      .mockReturnValueOnce(
        new Promise<InboxListResponse>((resolve) => {
          resolveFirstPage = resolve
        })
      )
    vi.mocked(inboxService.getInboxSummary).mockResolvedValue(summary)

    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    await store.fetchSummary(true)
    const pending = store.markAllAsRead()
    await store.fetchNotifications(true)
    expect(store.items).toEqual([newer])

    acknowledge({ count: 1, summary })
    await flushPromises()
    const itemsWhileRefreshing = store.items.map((item) => ({ ...item }))
    expect(inboxService.getInbox).toHaveBeenLastCalledWith(
      { limit: 20, cursor: null, category: 'all', status: 'all' },
      expect.objectContaining({ skipErrorToast: true })
    )

    resolveFirstPage({ items: [newer], next_cursor: 'server+/=cursor', has_more: true })
    await expect(pending).resolves.toBe(true)

    expect(store.items).toEqual([newer])
    expect(store.nextCursor).toBe('server+/=cursor')
    expect(store.hasMore).toBe(true)
    expect(store.summary).toEqual(summary)
    expect(itemsWhileRefreshing).toEqual([newer])
  })

  it.each([
    { interveningSummary: 'none', expectedCount: 1, badgeUpdates: [1] },
    { interveningSummary: 'success', expectedCount: 3, badgeUpdates: [] },
    { interveningSummary: 'failure', expectedCount: 1, badgeUpdates: [1] },
  ])(
    'keeps the confirmed summary when the read refresh fails (intervening summary: $interveningSummary)',
    async ({ interveningSummary, expectedCount, badgeUpdates }) => {
      const unread = createMessage('security-a', { category: 'security' })
      const readAt = '2026-03-30T02:00:00Z'
      const read = { ...unread, is_read: true, read_at: readAt, updated_at: readAt }
      const confirmed = createSummary({ total: 1, interaction: 0, security: 1 })
      const newer = createSummary({ total: 3, interaction: 1, security: 2 })
      let acknowledge!: (result: InboxMessageActionResponse) => void
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(
        new Promise<InboxMessageActionResponse>((resolve) => {
          acknowledge = resolve
        })
      )
      vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ items: [unread], has_more: false })
      const getSummary = vi.mocked(inboxService.getInboxSummary)
      getSummary.mockResolvedValueOnce(createSummary({ total: 2, interaction: 0, security: 2 }))

      const store = useNotificationsStore()
      await store.fetchNotifications(true)
      await store.fetchSummary(true)
      const pending = store.markAsRead(unread.id)
      if (interveningSummary !== 'none') {
        if (interveningSummary === 'success') getSummary.mockResolvedValueOnce(newer)
        else getSummary.mockRejectedValueOnce(new Error('intervening summary failed'))
        await store.fetchSummary(true)
      }
      getSummary.mockRejectedValueOnce(new Error('summary refresh failed'))

      const seen: number[] = []
      const stop = watch(
        () => store.unreadCount,
        (count) => seen.push(count),
        { flush: 'sync' }
      )
      acknowledge({ message: read, summary: confirmed })
      const success = await pending
      stop()

      expect(success).toBe(true)
      expect(store.items).toEqual([read])
      expect(getSummary).toHaveBeenCalledTimes(interveningSummary === 'none' ? 2 : 3)
      expect(store.unreadCount).toBe(expectedCount)
      expect(store.summary).toEqual(interveningSummary === 'success' ? newer : confirmed)
      expect(seen).toEqual(badgeUpdates)
    }
  )

  it.each([false, true])(
    'orders a pre-write summary behind the acknowledgement unless a snapshot intervenes (%s)',
    async (interveningSnapshot) => {
      const unread = createMessage('security-a', { category: 'security' })
      const readAt = '2026-03-30T02:00:00Z'
      const read = { ...unread, is_read: true, read_at: readAt, updated_at: readAt }
      const beforeRead = createSummary({ total: 2, interaction: 0, security: 2 })
      const confirmed = createSummary({ total: 1, interaction: 0, security: 1 })
      const newer = createSummary({ total: 3, interaction: 1, security: 2 })
      const oldSummary = Promise.withResolvers<InboxSummary>()
      const acknowledgement = Promise.withResolvers<InboxMessageActionResponse>()
      vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ items: [unread], has_more: false })
      vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(acknowledgement.promise)
      const getSummary = vi.mocked(inboxService.getInboxSummary)
      getSummary
        .mockResolvedValueOnce(beforeRead)
        .mockReturnValueOnce(oldSummary.promise)
        .mockRejectedValueOnce(new Error('summary refresh failed'))

      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      try {
        await store.initialize()
        const emit = await stream
        const previous = store.fetchSummary()
        const pending = store.markAsRead(unread.id)
        if (interveningSnapshot) await emit({ event: 'snapshot', data: newer })
        oldSummary.resolve(interveningSnapshot ? newer : beforeRead)
        await previous
        acknowledgement.resolve({ message: read, summary: confirmed })

        await expect(pending).resolves.toBe(true)
        expect(store.items).toEqual([read])
        expect(store.summary).toEqual(interveningSnapshot ? newer : confirmed)
        expect(store.unreadDisplayCount).toBe(interveningSnapshot ? '3' : '1')
        expect(store.summaryError).toBe('notification.error.summaryFailed')
        expect(store.isSummaryLoading).toBe(false)
        expect(getSummary).toHaveBeenCalledTimes(3)
      } finally {
        store.stopStream()
      }
    }
  )

  it('continues the initial summary read after a failed write', async () => {
    const unread = createMessage('security-a', { category: 'security' })
    const beforeRead = createSummary({ total: 2, interaction: 0, security: 2 })
    const oldSummary = Promise.withResolvers<InboxSummary>()
    const acknowledgement = Promise.withResolvers<InboxMessageActionResponse>()
    vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ items: [unread], has_more: false })
    vi.mocked(inboxService.markInboxRead).mockReturnValueOnce(acknowledgement.promise)
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(oldSummary.promise)
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      const initializing = store.initialize()
      await flushPromises()
      const pending = store.markAsRead(unread.id)
      acknowledgement.reject(new Error('write failed'))
      await expect(pending).resolves.toBe(false)
      expect(store.isSummaryLoading).toBe(true)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()

      oldSummary.resolve(beforeRead)
      await expect(initializing).resolves.toBe(true)
      await stream
      expect(store.summary).toEqual(beforeRead)
      expect(store.isSummaryLoading).toBe(false)
      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
    } finally {
      store.stopStream()
    }
  })

  it('ignores a read acknowledgement after the inbox session resets', async () => {
    const previous = createMessage('previous-session', { category: 'security' })
    const current = createMessage('current-session', { category: 'security' })
    type ReadAcknowledgement = { message: InboxMessage; summary: InboxSummary }
    let resolveRead!: (acknowledgement: ReadAcknowledgement) => void
    const read = new Promise<ReadAcknowledgement>((resolve) => {
      resolveRead = resolve
    })
    apiMocks.markInboxRead.mockReturnValueOnce(read)
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({ items: [previous], has_more: false })
      .mockResolvedValueOnce({ items: [current], has_more: false })
    vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce(
      createSummary({ total: 1, security: 1, interaction: 0 })
    )

    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    const pending = store.markAsRead(previous.id)
    store.$reset()
    await store.fetchNotifications(true)
    await store.fetchSummary(true)
    vi.mocked(inboxService.getInboxSummary).mockClear()

    resolveRead({
      message: { ...previous, is_read: true, read_at: '2026-03-30T02:00:00Z' },
      summary: createSummary({ total: 0, interaction: 0 }),
    })
    await pending

    expect(inboxService.getInboxSummary).not.toHaveBeenCalled()
    expect(store.items).toEqual([current])
    expect(store.unreadCount).toBe(1)
  })

  it('keeps confirmed preferences by category when overlapping PATCH receipts arrive out of order', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const first = Promise.withResolvers<InboxPreferencesResponse>()
    const second = Promise.withResolvers<InboxPreferencesResponse>()
    apiMocks.patchInboxPreferences
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    apiMocks.getInboxPreferences.mockRejectedValue(new Error('Offline after save'))
    const interaction = store.savePreferences('interaction', { email_enabled: true })
    const system = store.savePreferences('system', { inbox_enabled: false })
    second.resolve({ items: [{ category: 'system', inbox_enabled: false, email_enabled: false }] })
    expect(await system).toBe(true)
    expect(store.preferencesByCategory.system.inbox_enabled).toBe(false)
    expect(store.savingPreferences.interaction).toBe(true)
    first.resolve({
      items: [
        { category: 'system', inbox_enabled: true, email_enabled: true },
        { category: 'interaction', inbox_enabled: true, email_enabled: true },
      ],
    })
    expect(await interaction).toBe(true)
    expect(store.preferencesByCategory.interaction.email_enabled).toBe(true)
    expect(store.preferencesByCategory.system.inbox_enabled).toBe(false)
    expect(store.preferencesError).toBeNull()
    expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['empty', { items: [] }],
    [
      'missing category',
      { items: [{ category: 'system', inbox_enabled: true, email_enabled: true }] },
    ],
    ['missing channel', { items: [{ category: 'interaction', inbox_enabled: true }] }],
    [
      'wrong type',
      { items: [{ category: 'interaction', inbox_enabled: true, email_enabled: 'false' }] },
    ],
    [
      'conflicting channels',
      { items: [{ category: 'interaction', inbox_enabled: false, email_enabled: true }] },
    ],
    [
      'stale channels',
      { items: [{ category: 'interaction', inbox_enabled: true, email_enabled: false }] },
    ],
    [
      'duplicate category',
      {
        items: [
          { category: 'interaction', inbox_enabled: true, email_enabled: true },
          { category: 'interaction', inbox_enabled: true, email_enabled: false },
        ],
      },
    ],
    ['missing body', undefined],
  ])(
    'verifies a preference receipt (%s) by reading only and keeps other categories intact',
    async (_label, receipt) => {
      const store = useNotificationsStore()
      await store.fetchPreferences()
      apiMocks.patchInboxPreferences.mockResolvedValueOnce(receipt)
      apiMocks.getInboxPreferences.mockResolvedValueOnce({
        items: [
          { category: 'interaction', inbox_enabled: true, email_enabled: true },
          { category: 'system', inbox_enabled: false, email_enabled: false },
        ],
      })
      expect(await store.savePreferences('interaction', { email_enabled: true })).toBe(true)
      expect(store.preferencesByCategory.interaction.email_enabled).toBe(true)
      expect(store.preferencesByCategory.system.inbox_enabled).toBe(true)
      expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(2)
      expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(1)
    }
  )

  it('does not unlock stale preferences when both the receipt and recheck predate the write', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const stale = { category: 'system', inbox_enabled: true, email_enabled: true }
    apiMocks.patchInboxPreferences.mockResolvedValueOnce({ items: [stale] })
    expect(await store.savePreferences('system', { inbox_enabled: false })).toBe(false)
    expect(store.preferencesError).toBe('notification.error.preferencesUnconfirmed')
    expect(await store.savePreferences('system', { email_enabled: false })).toBe(false)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(1)
    expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(2)
    apiMocks.patchInboxPreferences.mockResolvedValueOnce({
      items: [{ category: 'interaction', inbox_enabled: true, email_enabled: true }],
    })
    expect(await store.savePreferences('interaction', { email_enabled: true })).toBe(true)
    expect(store.preferencesError).toBe('notification.error.preferencesUnconfirmed')
    expect(store.unconfirmedPreferences).toEqual(['system'])
    expect(await store.savePreferences('system', { email_enabled: false })).toBe(false)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(2)
    apiMocks.getInboxPreferences.mockResolvedValueOnce({
      items: [{ category: 'system', inbox_enabled: false, email_enabled: false }],
    })
    expect(await store.fetchPreferences(true)).toBe(true)
    expect(store.preferencesByCategory.system.inbox_enabled).toBe(false)
  })

  it.each([0, 408, 503])(
    'checks the requested setting after a lost PATCH receipt (%i) without replay',
    async (status) => {
      const store = useNotificationsStore()
      await store.fetchPreferences()
      apiMocks.patchInboxPreferences.mockRejectedValueOnce(
        new ApiError('Receipt not received', status)
      )
      apiMocks.getInboxPreferences.mockResolvedValueOnce({
        items: [{ category: 'security', inbox_enabled: true, email_enabled: false }],
      })
      expect(await store.savePreferences('security', { email_enabled: false })).toBe(true)
      expect(store.preferencesByCategory.security.email_enabled).toBe(false)
      expect(store.preferencesError).toBeNull()
      expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(1)
      expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(2)
    }
  )

  it('keeps explicit preference rejections distinct from lost receipts', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    apiMocks.patchInboxPreferences.mockRejectedValueOnce(new ApiError('Rejected', 403))
    expect(await store.savePreferences('security', { email_enabled: false })).toBe(false)
    expect(store.preferencesError).toBe('notification.error.preferencesFailed')
    expect(store.preferencesByCategory.security.email_enabled).toBe(true)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(1)
    expect(inboxService.getInboxPreferences).toHaveBeenCalledOnce()
  })

  it('does not treat a missing target in the verification read as a confirmed save', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    apiMocks.getInboxPreferences.mockResolvedValueOnce({ items: [] })
    expect(await store.savePreferences('interaction', { email_enabled: true })).toBe(false)
    expect(store.preferencesByCategory.interaction.email_enabled).toBe(false)
    expect(store.preferencesError).toBe('notification.error.preferencesUnconfirmed')
    expect(store.savingPreferences.interaction).toBe(false)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(1)
  })

  it('keeps stale channels locked after an unverifiable save until a matching read succeeds', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    apiMocks.getInboxPreferences
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({
        items: [{ category: 'system', inbox_enabled: false, email_enabled: false }],
      })
    expect(await store.savePreferences('system', { inbox_enabled: false })).toBe(false)
    expect(store.preferencesError).toBeTruthy()
    expect(store.preferencesByCategory.system.inbox_enabled).toBe(true)
    expect(await store.savePreferences('system', { email_enabled: false })).toBe(false)
    expect(await store.fetchPreferences(true)).toBe(false)
    expect(store.preferencesError).toBeTruthy()
    expect(await store.fetchPreferences(true)).toBe(true)
    expect(store.preferencesError).toBeNull()
    expect(store.preferencesByCategory.system.inbox_enabled).toBe(false)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(1)
  })

  it('prevents whole-list refreshes from racing preference writes and rejects duplicate writes', async () => {
    const store = useNotificationsStore()
    const load = Promise.withResolvers<InboxPreferencesResponse>()
    apiMocks.getInboxPreferences.mockReturnValueOnce(load.promise)
    const pendingLoad = store.fetchPreferences(true)
    expect(await store.savePreferences('system', { email_enabled: false })).toBe(false)
    expect(inboxService.patchInboxPreferences).not.toHaveBeenCalled()
    load.resolve({ items: [{ category: 'system', inbox_enabled: false, email_enabled: false }] })
    await pendingLoad
    const receipt = Promise.withResolvers<InboxPreferencesResponse>()
    apiMocks.patchInboxPreferences.mockReturnValueOnce(receipt.promise)
    const save = store.savePreferences('system', { email_enabled: true })
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledExactlyOnceWith(
      { system: { inbox_enabled: true, email_enabled: true } },
      expect.anything()
    )
    expect(await store.fetchPreferences(true)).toBe(false)
    expect(await store.savePreferences('system', { inbox_enabled: false })).toBe(false)
    expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(1)
    receipt.resolve({ items: [{ category: 'system', inbox_enabled: true, email_enabled: true }] })
    expect(await save).toBe(true)
    expect(store.preferencesByCategory.system.email_enabled).toBe(true)
  })

  it.each(['PATCH', 'verification'])(
    'ignores old preference %s after a session reset without unlocking the next save',
    async (stage) => {
      const store = useNotificationsStore()
      await store.fetchPreferences()
      const previous = Promise.withResolvers<InboxPreferencesResponse>()
      const current = Promise.withResolvers<InboxPreferencesResponse>()
      if (stage === 'PATCH') apiMocks.patchInboxPreferences.mockReturnValueOnce(previous.promise)
      else apiMocks.getInboxPreferences.mockReturnValueOnce(previous.promise)
      const first = store.savePreferences('system', { email_enabled: false })
      await flushPromises()
      const signal = vi.mocked(inboxService.patchInboxPreferences).mock.calls[0]?.[1]?.signal
      store.$reset()
      await store.fetchPreferences()
      apiMocks.patchInboxPreferences.mockReturnValueOnce(current.promise)
      const second = store.savePreferences('system', { inbox_enabled: false })
      previous.resolve({
        items: [{ category: 'system', inbox_enabled: true, email_enabled: false }],
      })
      expect(await first).toBe(false)
      expect(signal?.aborted).toBe(true)
      expect(store.savingPreferences.system).toBe(true)
      expect(store.preferencesByCategory.system.email_enabled).toBe(true)
      expect(store.preferencesError).toBeNull()
      current.resolve({
        items: [{ category: 'system', inbox_enabled: false, email_enabled: false }],
      })
      expect(await second).toBe(true)
      expect(store.savingPreferences.system).toBe(false)
      expect(store.preferencesByCategory.system.inbox_enabled).toBe(false)
    }
  )

  it.each(['read', 'archive'] as const)(
    'shares the current %s after switching accounts even if the old request finishes late',
    async (action) => {
      const store = useNotificationsStore()
      const row = createMessage('shared')
      const first = Promise.withResolvers<InboxMessageActionResponse>()
      const second = Promise.withResolvers<InboxMessageActionResponse>()
      const operation = action === 'read' ? apiMocks.markInboxRead : apiMocks.archiveInboxMessage
      operation.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const run = () =>
        action === 'read' ? store.markAsRead(row.id) : store.archiveMessage(row.id)

      store.items = [row]
      const previous = run()
      store.$reset()
      store.items = [row]
      const current = run()
      expect(operation).toHaveBeenCalledTimes(2)
      first.resolve({ message: { ...row, is_read: true }, summary: createSummary() })
      await expect(previous).resolves.toBe(false)
      const repeated = run()
      expect(operation).toHaveBeenCalledTimes(2)
      second.reject(new Error('offline'))
      await expect(Promise.all([current, repeated])).resolves.toEqual([false, false])
      expect(store.items).toEqual([row])
    }
  )

  it('normalizes preference payloads before saving', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()

    vi.mocked(inboxService.getInboxPreferences)
      .mockResolvedValueOnce({
        items: [
          { category: 'interaction', inbox_enabled: true, email_enabled: true },
          { category: 'security', inbox_enabled: true, email_enabled: true },
          { category: 'system', inbox_enabled: true, email_enabled: true },
        ],
      })
      .mockResolvedValueOnce({
        items: [
          { category: 'interaction', inbox_enabled: true, email_enabled: true },
          { category: 'security', inbox_enabled: false, email_enabled: false },
          { category: 'system', inbox_enabled: true, email_enabled: true },
        ],
      })

    await store.savePreferences('interaction', {
      email_enabled: true,
    })

    expect(inboxService.patchInboxPreferences).toHaveBeenNthCalledWith(
      1,
      {
        interaction: {
          inbox_enabled: true,
          email_enabled: true,
        },
      },
      expect.objectContaining({ skipErrorToast: true })
    )

    await store.savePreferences('security', {
      inbox_enabled: false,
    })

    expect(inboxService.patchInboxPreferences).toHaveBeenNthCalledWith(
      2,
      {
        security: {
          inbox_enabled: false,
          email_enabled: false,
        },
      },
      expect.objectContaining({ skipErrorToast: true })
    )
  })

  it('does not write defaults before the first read succeeds or while refreshing', async () => {
    const store = useNotificationsStore()
    const save = () => store.savePreferences('security', { email_enabled: false })
    const initial = Promise.withResolvers<{ items: [] }>()
    vi.mocked(inboxService.getInboxPreferences).mockReturnValueOnce(initial.promise)
    const first = store.fetchPreferences()
    await expect(save()).resolves.toBe(false)
    initial.reject(new Error('Offline'))
    await expect(first).resolves.toBe(false)
    expect(store.preferencesError).toBe('common.loadingFailed')
    await expect(save()).resolves.toBe(false)

    await store.fetchPreferences(true)
    const refresh = store.fetchPreferences(true)
    await expect(save()).resolves.toBe(false)
    await refresh
    expect(inboxService.patchInboxPreferences).not.toHaveBeenCalled()
    vi.mocked(inboxService.patchInboxPreferences).mockResolvedValueOnce({
      items: [{ category: 'security', inbox_enabled: true, email_enabled: false }],
    })
    await expect(save()).resolves.toBe(true)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce()
  })

  it('keeps the acknowledged category if reloading preferences fails', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const confirmed = { category: 'security' as const, inbox_enabled: true, email_enabled: false }
    vi.mocked(inboxService.patchInboxPreferences).mockResolvedValueOnce({
      items: [confirmed, { category: 'system', inbox_enabled: false, email_enabled: false }],
    })
    vi.mocked(inboxService.getInboxPreferences).mockRejectedValueOnce(new Error('Offline'))

    await expect(store.savePreferences('security', { email_enabled: false })).resolves.toBe(true)
    expect(store.preferencesByCategory.security).toEqual(confirmed)
    expect(store.preferencesByCategory.system.inbox_enabled).toBe(true)
    expect(inboxService.getInboxPreferences).toHaveBeenCalledOnce()
    expect(store.preferencesError).toBeNull()
    await expect(store.fetchPreferences(true)).resolves.toBe(false)
    expect(store.preferencesError).toBe('common.loadingFailed')
    expect(store.savingPreferences.security).toBe(false)

    vi.mocked(inboxService.patchInboxPreferences).mockResolvedValueOnce({ items: [confirmed] })
    await store.savePreferences('security', { inbox_enabled: true })
    expect(inboxService.patchInboxPreferences).toHaveBeenLastCalledWith(
      { security: { inbox_enabled: true, email_enabled: false } },
      expect.anything()
    )
  })

  it('allows a retry after a failed write without accepting a duplicate in flight', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const pending = Promise.withResolvers<{ items: [] }>()
    vi.mocked(inboxService.patchInboxPreferences).mockReturnValueOnce(pending.promise)
    const first = store.savePreferences('security', { email_enabled: false })
    await expect(store.savePreferences('security', { inbox_enabled: false })).resolves.toBe(false)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce()
    expect(store.savingPreferences.security).toBe(true)
    pending.reject(new ApiError('Invalid preferences', 422))
    await expect(first).resolves.toBe(false)
    expect(store.preferencesByCategory.security.email_enabled).toBe(true)
    expect(store.preferencesError).toBe('notification.error.preferencesFailed')
    vi.mocked(inboxService.patchInboxPreferences).mockResolvedValueOnce({
      items: [{ category: 'security', inbox_enabled: true, email_enabled: false }],
    })
    await expect(store.savePreferences('security', { email_enabled: false })).resolves.toBe(true)
    expect(store.preferencesError).toBeNull()
  })

  it('recovers the saved preference by reading it after a lost acknowledgement', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const remote = { category: 'security' as const, inbox_enabled: true, email_enabled: true }
    vi.mocked(inboxService.patchInboxPreferences).mockImplementationOnce(async (patch) => {
      Object.assign(remote, patch['security'])
      throw new ApiError('Timed out', 408)
    })
    vi.mocked(inboxService.getInboxPreferences).mockImplementationOnce(async () => ({
      items: [{ ...remote }],
    }))

    await expect(store.savePreferences('security', { inbox_enabled: false })).resolves.toBe(true)

    expect(store.preferencesByCategory.security).toMatchObject({
      inbox_enabled: false,
      email_enabled: false,
    })
    expect(store.preferencesError).toBeNull()
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce()
  })

  it('does not send stale channel values after an unconfirmed save and failed reload', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    vi.mocked(inboxService.patchInboxPreferences).mockRejectedValueOnce(new ApiError('Offline', 0))
    vi.mocked(inboxService.getInboxPreferences).mockRejectedValueOnce(new Error('Offline'))

    await expect(store.savePreferences('security', { inbox_enabled: false })).resolves.toBe(false)
    await expect(store.savePreferences('security', { email_enabled: false })).resolves.toBe(false)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce()

    vi.mocked(inboxService.getInboxPreferences).mockResolvedValueOnce({
      items: [{ category: 'security', inbox_enabled: false, email_enabled: false }],
    })
    await expect(store.fetchPreferences(true)).resolves.toBe(true)
    expect(store.preferencesByCategory.security.inbox_enabled).toBe(false)
    vi.mocked(inboxService.patchInboxPreferences).mockResolvedValueOnce({
      items: [{ category: 'security', inbox_enabled: true, email_enabled: false }],
    })
    await expect(store.savePreferences('security', { inbox_enabled: true })).resolves.toBe(true)
    expect(inboxService.patchInboxPreferences).toHaveBeenLastCalledWith(
      { security: { inbox_enabled: true, email_enabled: false } },
      expect.anything()
    )
  })

  it('does not confirm a lost save from defaults when a readback omits that category', async () => {
    const store = useNotificationsStore()
    const previous = { category: 'security' as const, inbox_enabled: true, email_enabled: false }
    vi.mocked(inboxService.getInboxPreferences)
      .mockResolvedValueOnce({ items: [previous] })
      .mockResolvedValueOnce({
        items: [{ category: 'system', inbox_enabled: false, email_enabled: false }],
      })
    await store.fetchPreferences()
    vi.mocked(inboxService.patchInboxPreferences).mockRejectedValueOnce(
      new ApiError('Timeout', 504)
    )

    await expect(store.savePreferences('security', { email_enabled: true })).resolves.toBe(false)
    expect(store.unconfirmedPreferences).toEqual(['security'])
    expect(store.preferencesByCategory.security).toEqual(previous)
    expect(store.preferencesByCategory.system.inbox_enabled).toBe(true)
    await expect(store.savePreferences('security', { inbox_enabled: false })).resolves.toBe(false)
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce()

    await expect(store.fetchPreferences(true)).resolves.toBe(true)
    expect(store.unconfirmedPreferences).toEqual([])
    expect(store.preferencesByCategory.security.email_enabled).toBe(true)
  })

  it('reports an unsaved change if the readback still shows the prior preference', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    vi.mocked(inboxService.patchInboxPreferences).mockRejectedValueOnce(
      new ApiError('Timed out', 408)
    )

    await expect(store.savePreferences('security', { inbox_enabled: false })).resolves.toBe(false)

    expect(store.preferencesByCategory.security.inbox_enabled).toBe(true)
    expect(store.preferencesError).toBe('notification.error.preferencesUnconfirmed')
    expect(store.unconfirmedPreferences).toEqual(['security'])
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce()
  })

  it('keeps both concurrent acknowledgements when a later refresh fails', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const interaction = {
      category: 'interaction' as const,
      inbox_enabled: true,
      email_enabled: true,
    }
    const security = { category: 'security' as const, inbox_enabled: false, email_enabled: false }
    const earlier = Promise.withResolvers<InboxPreferencesResponse>()
    vi.mocked(inboxService.patchInboxPreferences)
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce({ items: [security] })
    const first = store.savePreferences('interaction', { email_enabled: true })
    const second = store.savePreferences('security', { inbox_enabled: false })
    await expect(second).resolves.toBe(true)
    earlier.resolve({ items: [interaction] })
    await expect(first).resolves.toBe(true)
    expect(inboxService.getInboxPreferences).toHaveBeenCalledOnce()
    vi.mocked(inboxService.getInboxPreferences).mockRejectedValueOnce(new Error('Offline'))
    await expect(store.fetchPreferences(true)).resolves.toBe(false)

    expect(store.preferencesByCategory.interaction.email_enabled).toBe(true)
    expect(store.preferencesByCategory.security.inbox_enabled).toBe(false)
    expect(store.preferencesByCategory.security.email_enabled).toBe(false)
    expect(store.preferencesError).toBe('common.loadingFailed')
  })

  it('does not refresh preferences after the session resets during a save', async () => {
    const patch = Promise.withResolvers<{ items: [] }>()
    vi.mocked(inboxService.patchInboxPreferences).mockReturnValueOnce(patch.promise)

    const store = useNotificationsStore()
    await store.fetchPreferences()
    vi.mocked(inboxService.getInboxPreferences).mockClear()
    const pendingSave = store.savePreferences('interaction', { email_enabled: true })
    await vi.waitFor(() => expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce())

    const config = vi.mocked(inboxService.patchInboxPreferences).mock.calls[0]?.[1]
    expect(config?.signal).toBeInstanceOf(AbortSignal)

    store.$reset()
    expect(config?.signal?.aborted).toBe(true)

    patch.resolve({ items: [] })
    await expect(pendingSave).resolves.toBe(false)

    expect(inboxService.getInboxPreferences).not.toHaveBeenCalled()
    expect(store.preferencesLoaded).toBe(false)
    expect(store.savingPreferences.interaction).toBe(false)
  })

  it('applies stream message updates by id and refreshes summary from snapshot events', async () => {
    vi.useFakeTimers()
    vi.mocked(inboxService.getInbox).mockResolvedValueOnce({
      items: [createMessage('1', { last_event_at: '2026-03-30T01:00:00Z' })],
      next_cursor: null,
      has_more: false,
    })
    vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce(
      createSummary({ total: 1, interaction: 1 })
    )
    vi.mocked(apiMocks.consumeInboxStream).mockImplementationOnce(
      async (_response, { onEvent }) => {
        await onEvent({
          event: 'message.updated',
          data: createMessage('1', {
            aggregate_count: 4,
            last_event_at: '2026-03-30T05:00:00Z',
          }),
        })
        await onEvent({
          event: 'summary.updated',
          data: createSummary({ total: 4, interaction: 4 }),
        })
      }
    )

    const store = useNotificationsStore()

    await store.initialize()
    await flushPromises()

    expect(store.items[0]?.id).toBe('1')
    expect(store.items[0]?.aggregate_count).toBe(4)
    expect(store.unreadCount).toBe(4)

    store.stopStream()
  })

  it.each(['summary first', 'filter first'])(
    'starts one live stream when a filter replaces the initial page (%s)',
    async (order) => {
      const first = Promise.withResolvers<InboxListResponse>()
      const filtered = Promise.withResolvers<InboxListResponse>()
      const summary = Promise.withResolvers<InboxSummary>()
      const row = createMessage('filtered')
      vi.mocked(inboxService.getInbox)
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(filtered.promise)
      vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)
      const store = useNotificationsStore()
      const stream = mockLiveInbox()

      try {
        const pending = store.initialize()
        const emit = await stream
        store.setStatus('unread')
        if (order === 'summary first') summary.resolve(createSummary())
        else filtered.resolve({ items: [row], has_more: false })
        await flushPromises()
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()

        if (order === 'summary first') filtered.resolve({ items: [row], has_more: false })
        else summary.resolve(createSummary())
        await flushPromises()
        expect(store.streamState).toBe('live')
        first.resolve({ items: [], has_more: false })
        await pending
        expect(store.streamState).toBe('live')
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
        expect(store.items).toEqual([row])
        await emit({ event: 'summary.updated', data: createSummary({ total: 7 }) })
        expect(store.unreadCount).toBe(7)
      } finally {
        store.stopStream()
      }
    }
  )

  it.each(['list', 'summary'])(
    'keeps the subscription while retrying a failed initial %s',
    async (part) => {
      const endpoint = part === 'list' ? apiMocks.getInbox : apiMocks.getInboxSummary
      endpoint.mockRejectedValueOnce(new Error('offline'))
      const store = useNotificationsStore()
      mockLiveInbox()
      try {
        await expect(store.initialize()).resolves.toBe(false)
        expect(store.streamState).toBe('live')
        expect(part === 'list' ? store.error : store.summaryError).not.toBeNull()

        if (part === 'list') await store.fetchNotifications(true)
        else await store.fetchSummary(true)
        expect(store.error).toBeNull()
        expect(store.summaryError).toBeNull()
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
      } finally {
        store.stopStream()
      }
    }
  )

  it('ignores an older initialization after a newer initialization starts the stream', async () => {
    const staleNotifications = Promise.withResolvers<InboxListResponse>()
    const currentNotifications = Promise.withResolvers<InboxListResponse>()
    const staleSummary = Promise.withResolvers<InboxSummary>()
    const currentSummary = Promise.withResolvers<InboxSummary>()

    vi.mocked(inboxService.getInbox)
      .mockReturnValueOnce(staleNotifications.promise)
      .mockReturnValueOnce(currentNotifications.promise)
    vi.mocked(inboxService.getInboxSummary)
      .mockReturnValueOnce(staleSummary.promise)
      .mockReturnValueOnce(currentSummary.promise)
    const store = useNotificationsStore()
    const staleStream = mockLiveInbox()
    const currentStream = mockLiveInbox()

    try {
      const staleInitialization = store.initialize()
      await staleStream
      const currentInitialization = store.initialize()
      await currentStream

      currentNotifications.resolve({ items: [], has_more: false })
      currentSummary.resolve(createSummary({ total: 0, interaction: 0 }))
      await expect(currentInitialization).resolves.toBe(true)
      expect(store.streamState).toBe('live')

      staleNotifications.resolve({ items: [createMessage('stale')], has_more: false })
      staleSummary.resolve(createSummary({ total: 1 }))
      await expect(staleInitialization).resolves.toBe(false)

      expect(store.streamState).toBe('live')
      expect(store.items).toEqual([])
      expect(store.unreadCount).toBe(0)
    } finally {
      store.stopStream()
    }
  })

  it('does not accept a retry result after the stream lifecycle stops', async () => {
    const notifications = Promise.withResolvers<InboxListResponse>()
    const summary = Promise.withResolvers<InboxSummary>()

    vi.mocked(inboxService.getInbox).mockReturnValueOnce(notifications.promise)
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)

    const store = useNotificationsStore()
    const retry = store.retryStream()
    store.stopStream()

    notifications.resolve({ items: [], has_more: false })
    summary.resolve(createSummary({ total: 0, interaction: 0 }))

    await expect(retry).resolves.toBe(false)
    expect(store.streamState).toBe('idle')
    expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()
  })

  it('catches up on notifications created before a manual retry subscribes', async () => {
    const store = useNotificationsStore()
    const headers = Promise.withResolvers<Response>()
    const missed = createMessage('before-subscription')
    const inbox = vi.mocked(inboxService.getInbox)
    mockLiveInbox()
    vi.mocked(inboxService.openInboxStreamResponse).mockReturnValueOnce(headers.promise)

    try {
      await expect(store.retryStream()).resolves.toBe(true)
      expect(inbox).toHaveBeenCalledOnce()
      expect(store.items).toEqual([])
      inbox.mockResolvedValueOnce({ items: [missed], has_more: false })
      vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce(createSummary({ total: 1 }))
      headers.resolve(new Response('subscribed'))
      await flushPromises()

      expect(store.items).toEqual([missed])
      expect(store.unreadCount).toBe(1)
      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
    } finally {
      store.stopStream()
    }
  })

  it('reads the first page once after a prompt subscription acknowledgement', async () => {
    const store = useNotificationsStore()
    const headers = Promise.withResolvers<Response>()
    const row = createMessage('before-subscription')
    const inbox = vi.mocked(inboxService.getInbox)
    mockLiveInbox()
    vi.mocked(inboxService.openInboxStreamResponse).mockReturnValueOnce(headers.promise)

    try {
      const opening = store.initialize()
      await flushPromises()
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
      expect(inbox).not.toHaveBeenCalled()
      store.setStatus('unread')
      expect(inbox).not.toHaveBeenCalled()

      inbox.mockResolvedValueOnce({ items: [row], has_more: false })
      headers.resolve(new Response('subscribed'))
      await expect(opening).resolves.toBe(true)
      expect(store.items).toEqual([row])
      expect(store.streamState).toBe('live')
      expect(inbox).toHaveBeenCalledOnce()
      expect(inbox.mock.calls[0]?.[0]?.status).toBe('unread')
    } finally {
      store.stopStream()
    }
  })

  it('loads without waiting for slow stream headers, then fills the subscription gap', async () => {
    vi.useFakeTimers()
    const store = useNotificationsStore()
    const headers = Promise.withResolvers<Response>()
    const catchUp = Promise.withResolvers<InboxListResponse>()
    const original = createMessage('original')
    const missed = createMessage('before-subscription')
    const pushed = createMessage('after-subscription', { last_event_at: '2026-03-30T01:00:00Z' })
    const inbox = vi.mocked(inboxService.getInbox)
    inbox.mockResolvedValueOnce({ items: [original], has_more: false })
    vi.mocked(inboxService.openInboxStreamResponse).mockReturnValueOnce(headers.promise)
    const stream = mockLiveInbox()

    try {
      const opening = store.initialize()
      await vi.advanceTimersByTimeAsync(150)
      await expect(opening).resolves.toBe(true)
      expect(store.items).toEqual([original])
      expect(store.streamState).toBe('connecting')

      inbox.mockReturnValueOnce(catchUp.promise)
      headers.resolve(new Response('subscribed'))
      const emit = await stream
      await emit({ event: 'message.created', data: pushed })
      catchUp.resolve({ items: [missed, original], has_more: false })
      await vi.advanceTimersByTimeAsync(0)

      expect(store.items).toEqual([pushed, original, missed])
      expect(store.streamState).toBe('live')
      expect(inbox).toHaveBeenCalledTimes(2)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
    } finally {
      store.stopStream()
    }
  })

  it('aborts inbox row reads when the page stops while preserving shared summary reads', async () => {
    const notifications = Promise.withResolvers<InboxListResponse>()
    const summary = Promise.withResolvers<InboxSummary>()
    vi.mocked(inboxService.getInbox).mockReturnValueOnce(notifications.promise)
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)
    const store = useNotificationsStore()

    const initialization = store.initialize()
    await flushPromises()
    const notificationSignal = vi.mocked(inboxService.getInbox).mock.calls[0]?.[1]?.signal
    const summarySignal = vi.mocked(inboxService.getInboxSummary).mock.calls[0]?.[0]?.signal
    expect(notificationSignal?.aborted).toBe(false)
    expect(summarySignal?.aborted).toBe(false)

    store.stopStream()

    expect(notificationSignal?.aborted).toBe(true)
    expect(summarySignal?.aborted).toBe(false)
    expect(store.isLoading).toBe(false)
    notifications.resolve({ items: [createMessage('late')], has_more: false })
    summary.resolve(createSummary({ total: 2 }))

    await expect(initialization).resolves.toBe(false)
    expect(store.items).toEqual([])
    expect(store.unreadCount).toBe(2)
    expect(store.isLoading).toBe(false)
  })

  it.each([false, true])(
    'refreshes rows after a delayed bulk write only if the inbox reopened (reopened: %s)',
    async (reopened) => {
      const store = useNotificationsStore()
      const acknowledgement = Promise.withResolvers<InboxBulkActionResponse>()
      vi.mocked(inboxService.markAllInboxRead).mockReturnValueOnce(acknowledgement.promise)
      mockLiveInbox()
      await store.initialize()
      const action = store.markAllAsRead()
      store.stopStream()

      try {
        if (reopened) {
          mockLiveInbox()
          await store.initialize()
        }
        vi.mocked(inboxService.getInbox).mockClear()
        vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce(createSummary({ total: 1 }))
        acknowledgement.resolve({ count: 3, summary: createSummary({ total: 0 }) })
        await expect(action).resolves.toBe(true)
        expect(inboxService.getInbox).toHaveBeenCalledTimes(reopened ? 1 : 0)
        expect(store.unreadCount).toBe(1)
      } finally {
        store.stopStream()
      }
    }
  )

  it.each([
    ['markAllAsRead', 'markAllInboxRead', 'archiveRead', 'archiveReadInboxMessages'],
    ['archiveRead', 'archiveReadInboxMessages', 'markAllAsRead', 'markAllInboxRead'],
  ] as const)(
    'shares %s across inbox visits and blocks conflicting actions until refresh',
    async (method, api, other, conflictingApi) => {
      const store = useNotificationsStore()
      const ack = Promise.withResolvers<InboxBulkActionResponse>()
      const page = Promise.withResolvers<InboxListResponse>()
      apiMocks[api].mockReturnValueOnce(ack.promise)
      mockLiveInbox()
      await store.initialize()
      const first = store[method]()
      store.stopStream()
      mockLiveInbox()
      await store.initialize()
      try {
        const repeated = store[method]()
        expect(store.activeBulkAction).toBe(method)
        expect(apiMocks[api]).toHaveBeenCalledTimes(1)
        await expect(store[other]()).resolves.toBe(false)
        expect(apiMocks[conflictingApi]).not.toHaveBeenCalled()
        apiMocks.getInbox.mockReturnValueOnce(page.promise)
        apiMocks.getInboxSummary.mockResolvedValueOnce(createSummary({ total: 1 }))
        ack.resolve({ count: 3, summary: createSummary({ total: 0 }) })
        await flushPromises()
        const duringRefresh = store[method]()
        expect(store.activeBulkAction).toBe(method)
        expect(apiMocks[api]).toHaveBeenCalledTimes(1)
        const newMessage = createMessage('new')
        page.resolve({ items: [newMessage], has_more: false })
        await expect(Promise.all([first, repeated, duringRefresh])).resolves.toEqual([
          true,
          true,
          true,
        ])
        expect(store.activeBulkAction).toBeNull()
        expect(store.items).toEqual([newMessage])
        expect(store.unreadCount).toBe(1)
        await expect(store[other]()).resolves.toBe(true)
        expect(apiMocks[conflictingApi]).toHaveBeenCalledTimes(1)
      } finally {
        store.stopStream()
      }
    }
  )

  it('does not let the previous account release a newer bulk operation, including on failure', async () => {
    const store = useNotificationsStore()
    const stale = Promise.withResolvers<InboxBulkActionResponse>()
    const current = Promise.withResolvers<InboxBulkActionResponse>()
    apiMocks.markAllInboxRead
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(current.promise)
    const previous = store.markAllAsRead()
    store.$reset()
    const pending = store.markAllAsRead()
    expect(apiMocks.markAllInboxRead).toHaveBeenCalledTimes(2)
    stale.resolve({ count: 1, summary: createSummary({ total: 0 }) })
    await expect(previous).resolves.toBe(false)
    const retry = store.markAllAsRead()
    expect(apiMocks.markAllInboxRead).toHaveBeenCalledTimes(2)
    current.reject(new Error('offline'))
    await expect(Promise.all([pending, retry])).resolves.toEqual([false, false])
    await expect(store.archiveRead()).resolves.toBe(true)
    expect(apiMocks.archiveReadInboxMessages).toHaveBeenCalledTimes(1)
  })

  it('cancels pending reads on disposal without leaving the next store busy', async () => {
    const store = useNotificationsStore()
    const existing = createMessage('existing')
    store.items = [existing]
    const notifications = Promise.withResolvers<InboxListResponse>()
    const summary = Promise.withResolvers<InboxSummary>()
    const preferences = Promise.withResolvers<{ items: [] }>()
    vi.mocked(inboxService.getInbox).mockReturnValueOnce(notifications.promise)
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)
    vi.mocked(inboxService.getInboxPreferences).mockReturnValueOnce(preferences.promise)

    const initialization = store.initialize()
    const preferencesRequest = store.fetchPreferences()
    await flushPromises()
    store.$dispose()

    expect(vi.mocked(inboxService.getInbox).mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    expect(vi.mocked(inboxService.getInboxSummary).mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
    expect(vi.mocked(inboxService.getInboxPreferences).mock.calls[0]?.[0]?.signal?.aborted).toBe(
      true
    )
    const reopened = useNotificationsStore()
    expect(reopened.isLoading).toBe(false)
    expect(reopened.isSummaryLoading).toBe(false)
    expect(reopened.isPreferencesLoading).toBe(false)
    expect(reopened.items).toEqual([existing])

    notifications.resolve({ items: [createMessage('late')], has_more: false })
    summary.resolve(createSummary())
    preferences.resolve({ items: [] })
    await expect(initialization).resolves.toBe(false)
    await expect(preferencesRequest).resolves.toBe(false)
    expect(store.items).toEqual([existing])
    expect(store.unreadCount).toBe(0)
    expect(store.preferencesLoaded).toBe(false)
    expect(reopened.items).toEqual([existing])
    expect(reopened.unreadCount).toBe(0)
    expect(reopened.preferencesLoaded).toBe(false)
    expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
  })

  it('cancels writes on disposal and allows a new store to edit preferences', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const save = store.savePreferences('interaction', { email_enabled: true })
    const read = store.markAsRead('read-1')
    store.$dispose()

    const reopened = useNotificationsStore()
    expect(reopened.savingPreferences.interaction).toBe(false)
    await expect(save).resolves.toBe(false)
    await expect(read).resolves.toBe(false)
    expect(inboxService.getInboxPreferences).toHaveBeenCalledOnce()
    expect(inboxService.getInboxSummary).not.toHaveBeenCalled()
    vi.mocked(inboxService.patchInboxPreferences).mockResolvedValueOnce({
      items: [{ category: 'interaction', inbox_enabled: true, email_enabled: true }],
    })
    await expect(reopened.savePreferences('interaction', { email_enabled: true })).resolves.toBe(
      true
    )
  })

  it('aborts the live connection and prevents reconnects when the store is disposed', async () => {
    vi.useFakeTimers()
    const store = useNotificationsStore()
    const ready = mockLiveInbox()
    try {
      await store.initialize()
      await ready
      const signal = vi.mocked(inboxService.openInboxStreamResponse).mock.calls[0]?.[0]?.signal
      expect(signal?.aborted).toBe(false)
      store.$dispose()
      expect(signal?.aborted).toBe(true)
      await vi.advanceTimersByTimeAsync(80_000)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
    } finally {
      store.stopStream()
    }
  })

  it.each(['stream first', 'http first', 'opening snapshot first', 'stream then stop'])(
    'keeps unread badges consistent when a read refresh overlaps a live update (%s)',
    async (order) => {
      const unread = createMessage('read-1')
      const read = { ...unread, is_read: true, read_at: '2026-03-30T01:00:00Z' }
      const beforeRead = createSummary({ total: 2, interaction: 2 })
      const afterRead = createSummary({ total: 1, interaction: 1 })
      const live = createSummary({ total: 2, interaction: 1, security: 1 })
      const refresh = Promise.withResolvers<InboxSummary>()
      vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ items: [unread], has_more: false })
      vi.mocked(inboxService.markInboxRead).mockResolvedValueOnce({
        message: read,
        summary: afterRead,
      })
      const getSummary = vi.mocked(inboxService.getInboxSummary)
      getSummary.mockResolvedValueOnce(beforeRead).mockReturnValueOnce(refresh.promise)
      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      try {
        await expect(store.initialize()).resolves.toBe(true)
        const emit = await stream
        const pending = store.markAsRead(unread.id)
        await flushPromises()
        expect(getSummary).toHaveBeenCalledTimes(2)
        expect(store.isSummaryLoading).toBe(true)
        expect(store.summary).toEqual(afterRead)

        expect(store.streamState).toBe('live')
        const isSnapshot = order === 'opening snapshot first'
        const event: InboxStreamEvent = isSnapshot
          ? { event: 'snapshot', data: beforeRead }
          : { event: 'summary.updated', data: live }
        if (order !== 'http first') await emit(event)
        expect(store.summary).toEqual(order === 'http first' ? afterRead : event.data)
        if (order === 'stream then stop') store.stopStream()
        refresh.resolve(afterRead)
        await expect(pending).resolves.toBe(true)
        if (order === 'http first') await emit(event)

        expect(store.items).toEqual([read])
        expect(store.summary).toEqual(isSnapshot ? afterRead : live)
        expect(store.unreadDisplayCount).toBe(isSnapshot ? '1' : '2')

        const later = createSummary({ total: 0, interaction: 0, security: 0 })
        getSummary.mockResolvedValueOnce(later)
        await expect(store.fetchSummary(true)).resolves.toBe(true)
        expect(store.summary).toEqual(later)
        expect(store.unreadDisplayCount).toBeUndefined()
      } finally {
        store.stopStream()
      }
    }
  )

  it.each(['summary.updated', 'snapshot'] as const)(
    'only suppresses a failed read-all refresh when a live update supersedes it (%s)',
    async (event) => {
      const refresh = Promise.withResolvers<InboxSummary>()
      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      try {
        await store.initialize()
        const emit = await stream
        const getSummary = vi.mocked(inboxService.getInboxSummary)
        getSummary.mockReturnValueOnce(refresh.promise)
        const pending = store.markAllAsRead()
        await flushPromises()
        expect(store.isSummaryLoading).toBe(true)

        const updated = createSummary({ total: 2 })
        await emit({ event, data: updated })
        refresh.reject(new Error('summary refresh failed'))

        await expect(pending).resolves.toBe(true)
        expect(store.summary).toEqual(updated)
        expect(store.unreadDisplayCount).toBe('2')
        expect(store.summaryError).toBe(
          event === 'summary.updated' ? null : 'notification.error.summaryFailed'
        )
        expect(store.isSummaryLoading).toBe(false)
        expect(store.streamState).toBe('live')
      } finally {
        store.stopStream()
      }
    }
  )

  it('keeps a confirmed read when the subscription opens during its summary refresh', async () => {
    vi.useFakeTimers()
    const unread = createMessage('read-1')
    const read = { ...unread, is_read: true, read_at: '2026-03-30T01:00:00Z' }
    const beforeRead = createSummary({ total: 2 })
    const afterRead = createSummary({ total: 1 })
    const live = createSummary({ total: 2, interaction: 1, security: 1 })
    const opening = Promise.withResolvers<Response>()
    const writeRefresh = Promise.withResolvers<InboxSummary>()
    const reconnectRefresh = Promise.withResolvers<InboxSummary>()
    vi.mocked(inboxService.openInboxStreamResponse).mockReturnValueOnce(opening.promise)
    vi.mocked(inboxService.getInbox).mockResolvedValue({ items: [unread], has_more: false })
    vi.mocked(inboxService.getInboxSummary)
      .mockResolvedValueOnce(beforeRead)
      .mockReturnValueOnce(writeRefresh.promise)
      .mockReturnValueOnce(reconnectRefresh.promise)
    vi.mocked(inboxService.markInboxRead).mockResolvedValueOnce({
      message: read,
      summary: afterRead,
    })
    const stream = mockLiveInbox()
    const store = useNotificationsStore()

    try {
      const initialization = store.initialize()
      await vi.advanceTimersByTimeAsync(150)
      await expect(initialization).resolves.toBe(true)
      const pending = store.markAsRead(unread.id)
      await vi.advanceTimersByTimeAsync(0)
      expect(store.isSummaryLoading).toBe(true)
      expect(store.summary).toEqual(afterRead)

      opening.resolve(new Response('subscribed'))
      const emit = await stream
      await emit({ event: 'summary.updated', data: live })
      writeRefresh.resolve(afterRead)
      reconnectRefresh.resolve(afterRead)
      await expect(pending).resolves.toBe(true)
      await vi.advanceTimersByTimeAsync(0)

      expect(store.items).toEqual([read])
      expect(store.summary).toEqual(live)
      expect(store.streamState).toBe('live')
    } finally {
      store.stopStream()
    }
  })

  it.each(['stream first', 'page first'])(
    'keeps a live notification across a refresh (%s)',
    async (order) => {
      const original = createMessage('original')
      const older = createMessage('older', { last_event_at: '2026-03-29T00:00:00Z' })
      const pushed = createMessage('pushed', { last_event_at: '2026-03-30T01:00:00Z' })
      const read = { ...original, is_read: true, read_at: '2026-03-30T00:30:00Z' }
      const page = Promise.withResolvers<InboxListResponse>()
      vi.mocked(inboxService.getInbox)
        .mockResolvedValueOnce({ items: [original], next_cursor: 'old-cursor', has_more: true })
        .mockResolvedValueOnce({ items: [older], has_more: false })
        .mockReturnValueOnce(page.promise)
      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      try {
        await expect(store.initialize()).resolves.toBe(true)
        const emit = await stream
        await store.loadMore()
        expect(store.items).toEqual([original, older])
        const pending = store.markAllAsRead()
        await flushPromises()
        expect(inboxService.getInbox).toHaveBeenLastCalledWith(
          { limit: 20, cursor: null, category: 'all', status: 'all' },
          expect.objectContaining({ skipErrorToast: true })
        )

        const pushRow = () => emit({ event: 'message.created', data: pushed })
        if (order === 'stream first') await pushRow()
        expect(store.items).toEqual(
          order === 'stream first' ? [pushed, original, older] : [original, older]
        )
        page.resolve({ items: [read], next_cursor: 'new-cursor', has_more: true })
        await expect(pending).resolves.toBe(true)
        if (order === 'page first') await pushRow()

        expect(store.items).toEqual([pushed, read])
        expect(store.nextCursor).toBe('new-cursor')
        expect(store.hasMore).toBe(true)
      } finally {
        store.stopStream()
      }
    }
  )

  it.each(['empty', 'offline'])(
    'drops live rows from an interrupted bulk refresh on return (%s)',
    async (result) => {
      const original = createMessage('original')
      const pushed = createMessage('already-read-elsewhere')
      const refresh = Promise.withResolvers<InboxListResponse>()
      const inbox = vi
        .mocked(inboxService.getInbox)
        .mockResolvedValueOnce({ items: [original], has_more: false })
        .mockReturnValueOnce(refresh.promise)
      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      try {
        const ready = store.initialize()
        store.setStatus('unread')
        await expect(ready).resolves.toBe(true)
        const emit = await stream
        const bulk = store.markAllAsRead()
        await flushPromises()
        await emit({ event: 'message.created', data: pushed })
        expect(store.items).toContainEqual(pushed)
        store.stopStream()

        if (result === 'offline') inbox.mockRejectedValueOnce(new Error('Offline'))
        const reopened = mockLiveInbox()
        await expect(store.initialize(true)).resolves.toBe(result === 'empty')
        await reopened
        refresh.resolve({ items: [original], has_more: false })
        await expect(bulk).resolves.toBe(true)
        expect(store.items).toEqual([])
        expect(store.unreadCount).toBe(0)
        expect(store.error).toBe(result === 'empty' ? null : 'notification.error.fetchFailed')
        expect(inboxService.markAllInboxRead).toHaveBeenCalledOnce()
      } finally {
        store.stopStream()
      }
    }
  )

  it('does not revive old unread rows when a late archive supersedes a read-all refresh', async () => {
    const first = createMessage('first')
    const other = createMessage('other')
    const pushed = createMessage('new-arrival')
    const receipt = Promise.withResolvers<InboxMessageActionResponse>()
    const bulkRefresh = Promise.withResolvers<InboxListResponse>()
    vi.mocked(inboxService.archiveInboxMessage).mockReturnValueOnce(receipt.promise)
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({ items: [first, other], has_more: true, next_cursor: 'old' })
      .mockReturnValueOnce(bulkRefresh.promise)
      .mockRejectedValueOnce(new Error('Offline'))
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await store.initialize()
      const emit = await stream
      const archive = store.archiveMessage(first.id)
      const bulk = store.markAllAsRead()
      await flushPromises()
      await emit({ event: 'message.created', data: pushed })
      receipt.resolve({
        message: { ...first, archived_at: '2026-03-31T01:00:00Z' },
        summary: createSummary({ total: 0 }),
      })
      await expect(archive).resolves.toBe(true)
      bulkRefresh.resolve({ items: [other], has_more: false })
      await expect(bulk).resolves.toBe(true)
      expect(store.items).toEqual([pushed])
      expect(store.error).toBe('notification.error.fetchFailed')
      expect(store.nextCursor).toBeNull()

      const read = { ...other, is_read: true }
      vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ items: [read], has_more: false })
      await expect(store.fetchNotifications(true)).resolves.toBe(true)
      expect(store.items).toEqual([read])
      expect(inboxService.markAllInboxRead).toHaveBeenCalledOnce()
      expect(inboxService.archiveInboxMessage).toHaveBeenCalledOnce()
    } finally {
      store.stopStream()
    }
  })

  it('keeps only visible live updates when refreshing after mark-all-read fails', async () => {
    const original = createMessage('original')
    const pushed = createMessage('pushed')
    const updated = { ...pushed, aggregate_count: 2 }
    const archived = createMessage('hidden', { archived_at: '2026-03-30T00:30:00Z' })
    const page = Promise.withResolvers<InboxListResponse>()
    const inbox = vi.mocked(inboxService.getInbox)
    inbox
      .mockResolvedValueOnce({ items: [original], next_cursor: 'old-cursor', has_more: true })
      .mockReturnValueOnce(page.promise)
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await store.initialize()
      const emit = await stream
      const pending = store.markAllAsRead()
      await flushPromises()
      await emit({ event: 'message.created', data: pushed })
      await emit({ event: 'message.updated', data: updated })
      await emit({ event: 'message.updated', data: archived })
      page.reject(new Error('Offline'))
      await expect(pending).resolves.toBe(true)
      expect(store.items).toEqual([updated])
      expect(store.error).toBe('notification.error.fetchFailed')
      expect(store.hasMore).toBe(false)
      expect(store.nextCursor).toBeNull()

      inbox.mockResolvedValueOnce({ items: [pushed], has_more: false })
      await expect(store.fetchNotifications(true)).resolves.toBe(true)
      expect(store.items).toEqual([updated])
      expect(store.error).toBeNull()
    } finally {
      store.stopStream()
    }
  })

  it('keeps only the live rows recorded during the current filter request', async () => {
    const push = createMessage('cancelled-push', { category: 'security' })
    const filtered = createMessage('filter-result', { category: 'security' })
    const current = createMessage('current-push', {
      category: 'security',
      last_event_at: '2026-03-30T01:00:00Z',
    })
    const oldPage = Promise.withResolvers<InboxListResponse>()
    const filterPage = Promise.withResolvers<InboxListResponse>()
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({ items: [], has_more: false })
      .mockReturnValueOnce(oldPage.promise)
      .mockReturnValueOnce(filterPage.promise)
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await expect(store.initialize()).resolves.toBe(true)
      const emit = await stream
      const pending = store.fetchNotifications(true)
      await emit({ event: 'message.created', data: push })
      expect(store.items).toEqual([push])
      store.setCategory('security')
      await emit({ event: 'message.created', data: current })
      oldPage.resolve({ items: [push], has_more: false })
      await expect(pending).resolves.toBe(false)
      expect(store.isLoading).toBe(true)
      filterPage.resolve({ items: [filtered], has_more: false })
      await flushPromises()

      expect(store.items).toEqual([current, filtered])
    } finally {
      store.stopStream()
    }
  })

  it.each([0, 408, 503, 504])(
    'revalidates the inbox without replaying an archive with an unknown outcome (%i)',
    async (status) => {
      const active = createMessage('archive-receipt-lost')
      apiMocks.getInbox.mockResolvedValueOnce({ items: [active], has_more: false })
      apiMocks.getInboxSummary.mockResolvedValueOnce(createSummary({ total: 1 }))
      apiMocks.archiveInboxMessage.mockRejectedValueOnce(
        new ApiError('Receipt not received', status)
      )
      const store = useNotificationsStore()
      await store.fetchNotifications(true)
      await store.fetchSummary(true)
      expect(store.items).toEqual([active])
      expect(store.unreadCount).toBe(1)

      // The next reads reflect server state; neither one acknowledges the write.
      await expect(store.archiveMessage(active.id)).resolves.toBe(false)

      expect(apiMocks.archiveInboxMessage).toHaveBeenCalledOnce()
      expect(apiMocks.getInbox).toHaveBeenCalledTimes(2)
      expect(apiMocks.getInboxSummary).toHaveBeenCalledTimes(2)
      expect(store.items).toEqual([])
      expect(store.unreadCount).toBe(0)
    }
  )

  it.each([false, true])(
    'keeps the loaded page and cursor when revalidation fails (pagination error: %s)',
    async (paginationFailed) => {
      const active = createMessage('archive-outcome-unknown')
      apiMocks.getInbox
        .mockResolvedValueOnce({ items: [active], next_cursor: 'next-page', has_more: true })
        .mockRejectedValueOnce(new ApiError('Offline', 0))
      apiMocks.archiveInboxMessage.mockRejectedValueOnce(new ApiError('Offline', 0))
      const store = useNotificationsStore()
      await store.fetchNotifications(true)
      if (paginationFailed) {
        await store.loadMore()
        apiMocks.getInbox.mockRejectedValueOnce(new ApiError('Offline', 0))
      }
      const originalError = paginationFailed ? 'notification.error.fetchFailed' : null
      expect(store.error).toBe(originalError)

      await expect(store.archiveMessage(active.id)).resolves.toBe(false)

      expect(apiMocks.getInbox).toHaveBeenCalledTimes(paginationFailed ? 3 : 2)
      expect(store.items).toEqual([active])
      expect(store.nextCursor).toBe('next-page')
      expect(store.hasMore).toBe(true)
      expect(store.error).toBe(originalError)
    }
  )

  it.each(['rejected', 'old session'] as const)(
    'does not revalidate an archive on %s',
    async (reason) => {
      const response = Promise.withResolvers<InboxMessageActionResponse>()
      apiMocks.archiveInboxMessage.mockReturnValueOnce(response.promise)
      const store = useNotificationsStore()
      const pending = store.archiveMessage('notification')
      if (reason === 'old session') store.$reset()
      response.reject(new ApiError('Archive failed', reason === 'rejected' ? 403 : 408))

      await expect(pending).resolves.toBe(false)

      expect(apiMocks.getInbox).not.toHaveBeenCalled()
      expect(apiMocks.getInboxSummary).not.toHaveBeenCalled()
    }
  )

  it('does not preserve rows from the old filter if archive revalidation fails', async () => {
    const active = createMessage('previous-filter')
    const archive = Promise.withResolvers<InboxMessageActionResponse>()
    const filterPage = Promise.withResolvers<InboxListResponse>()
    apiMocks.getInbox
      .mockResolvedValueOnce({ items: [active], has_more: false })
      .mockReturnValueOnce(filterPage.promise)
      .mockRejectedValueOnce(new ApiError('Offline', 0))
    apiMocks.archiveInboxMessage.mockReturnValueOnce(archive.promise)
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    const pending = store.archiveMessage(active.id)
    store.setCategory('security')

    archive.reject(new ApiError('Receipt not received', 408))
    await expect(pending).resolves.toBe(false)
    filterPage.resolve({ items: [], has_more: false })
    await flushPromises()

    expect(store.category).toBe('security')
    expect(store.items).toEqual([])
    expect(store.error).toBe('notification.error.fetchFailed')
  })

  it('does not reinsert an archived row from a stale stream update after a first-page reset', async () => {
    const active = createMessage('archived-a')
    const archivedAt = '2026-03-31T00:00:00Z'
    const archived = { ...active, archived_at: archivedAt, updated_at: archivedAt }
    const { consumeInboxStream } =
      await vi.importActual<typeof import('@/api/inboxService')>('@/api/inboxService')
    let streamController!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
      },
    })
    const encoder = new TextEncoder()
    const sendUpdate = (message: InboxMessage) => {
      const envelope = { type: 'message.updated', message }
      streamController.enqueue(
        encoder.encode(`event: ${envelope.type}\ndata: ${JSON.stringify(envelope)}\n\n`)
      )
    }

    apiMocks.consumeInboxStream.mockImplementationOnce(consumeInboxStream)
    vi.mocked(inboxService.openInboxStreamResponse).mockResolvedValueOnce(new Response(stream))
    vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ items: [active], has_more: false })
    vi.mocked(inboxService.archiveInboxMessage).mockResolvedValueOnce({
      message: archived,
      summary: createSummary({ total: 0 }),
    })

    const store = useNotificationsStore()
    try {
      await expect(store.initialize()).resolves.toBe(true)
      expect(store.items).toEqual([active])
      await expect(store.archiveMessage(active.id)).resolves.toBe(true)
      expect(store.items).toEqual([])

      store.setStatus('archived')
      await flushPromises()
      expect(store.items).toEqual([])
      expect(store.streamState).toBe('live')

      sendUpdate(active)
      await flushPromises()
      expect(store.items).toEqual([])

      sendUpdate(archived)
      await flushPromises()
      expect(store.items).toEqual([archived])
    } finally {
      streamController.close()
      store.stopStream()
    }
  })

  it.each(['list', 'summary'])(
    'recovers realtime updates after the initial %s request fails',
    async (request) => {
      const failedRequest = request === 'list' ? apiMocks.getInbox : apiMocks.getInboxSummary
      failedRequest.mockRejectedValueOnce(new Error('initial inbox request failed'))
      const store = useNotificationsStore()
      const initialReady = mockLiveInbox()

      try {
        await expect(store.initialize()).resolves.toBe(false)
        await initialReady
        // Subscription starts independently of the initial REST reads.
        expect(store.streamState).toBe('live')
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
        const initialSignal = apiMocks.openInboxStreamResponse.mock.calls[0]?.[0]?.signal

        const message = createMessage('after-retry')
        vi.mocked(inboxService.getInbox).mockResolvedValue({
          items: [message],
          next_cursor: null,
          has_more: false,
        })
        vi.mocked(inboxService.getInboxSummary).mockResolvedValue(createSummary({ total: 1 }))
        const ready = mockLiveInbox()

        await expect(store.retryStream()).resolves.toBe(true)
        await ready
        await flushPromises()
        expect(store.streamState).toBe('live')
        expect(store.items).toEqual([message])
        expect(store.unreadDisplayCount).toBe('1')
        expect(store.error).toBeNull()
        expect(store.summaryError).toBeNull()
        expect(inboxService.getInbox).toHaveBeenCalledTimes(3)
        expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(3)
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
        expect(initialSignal?.aborted).toBe(true)
      } finally {
        store.stopStream()
      }
    }
  )

  it.each(['stop', 'reset'])(
    'ignores a late manual retry failure after inbox %s',
    async (action) => {
      apiMocks.getInboxSummary.mockRejectedValueOnce(new Error('initial summary request failed'))
      const store = useNotificationsStore()
      const initialReady = mockLiveInbox()
      await store.initialize()
      await initialReady
      const initialSignal = apiMocks.openInboxStreamResponse.mock.calls[0]?.[0]?.signal
      const pending = Promise.withResolvers<InboxSummary>()
      apiMocks.getInboxSummary.mockReturnValueOnce(pending.promise)
      const retry = store.retryStream()

      if (action === 'stop') store.stopStream()
      else store.$reset()
      pending.reject(new Error('late summary request failure'))

      await expect(retry).resolves.toBe(false)
      expect(store.streamState).toBe('idle')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
      expect(initialSignal?.aborted).toBe(true)
    }
  )

  it('keeps the new stream live when an older inbox initialization fails after reopening', async () => {
    const pending = Promise.withResolvers<InboxSummary>()
    apiMocks.getInboxSummary.mockReturnValueOnce(pending.promise)
    const store = useNotificationsStore()
    const initialReady = mockLiveInbox()
    const previous = store.initialize()
    await initialReady
    expect(inboxService.getInboxSummary).toHaveBeenCalledOnce()
    const initialSignal = apiMocks.openInboxStreamResponse.mock.calls[0]?.[0]?.signal
    store.stopStream()
    const ready = mockLiveInbox()

    try {
      await expect(store.initialize()).resolves.toBe(true)
      await ready
      pending.reject(new Error('late summary request failure'))

      await expect(previous).resolves.toBe(false)
      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      expect(initialSignal?.aborted).toBe(true)
      expect(apiMocks.openInboxStreamResponse.mock.calls[1]?.[0]?.signal.aborted).toBe(false)
    } finally {
      store.stopStream()
    }
  })

  it('does not reopen the stream after an older automatic retry completes after reopening', async () => {
    vi.useFakeTimers()
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('stream failed'))
    void mockLiveInbox()
    const pending = Promise.withResolvers<InboxSummary>()
    apiMocks.getInboxSummary
      .mockResolvedValueOnce(createSummary())
      .mockReturnValueOnce(pending.promise)
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(2)
      store.stopStream()
      const ready = mockLiveInbox()
      await store.initialize()
      await ready

      pending.resolve(createSummary())
      await vi.advanceTimersByTimeAsync(0)
      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(3)
    } finally {
      store.stopStream()
    }
  })

  it('catches up after subscribing without dropping live messages received during catch-up', async () => {
    vi.useFakeTimers()
    const headers = Promise.withResolvers<Response>()
    const page = Promise.withResolvers<InboxListResponse>()
    const missed = createMessage('before-subscription')
    const pushed = createMessage('after-subscription', { last_event_at: '2026-03-30T01:00:00Z' })
    apiMocks.openInboxStreamResponse
      .mockResolvedValueOnce(new Response('ok'))
      .mockReturnValueOnce(headers.promise)
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Disconnected'))
    const ready = mockLiveInbox()
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      expect(inboxService.getInbox).toHaveBeenCalledOnce()
      expect(inboxService.getInboxSummary).toHaveBeenCalledOnce()

      apiMocks.getInbox.mockReturnValueOnce(page.promise)
      apiMocks.getInboxSummary.mockResolvedValueOnce(createSummary({ total: 2 }))
      headers.resolve(new Response('subscribed'))
      const emit = await ready
      expect(inboxService.getInbox).toHaveBeenCalledTimes(2)
      expect(store.streamState).toBe('reconnecting')
      await emit({ event: 'message.created', data: pushed })
      page.resolve({ items: [missed], has_more: false })
      await vi.advanceTimersByTimeAsync(0)

      expect(store.items).toEqual([pushed, missed])
      expect(store.unreadCount).toBe(2)
      expect(store.streamState).toBe('live')
      await emit({ event: 'snapshot', data: createSummary({ total: 1 }) })
      expect(store.unreadCount).toBe(2)
    } finally {
      store.stopStream()
    }
  })

  it('keeps loaded notifications and closes a replacement stream if catch-up fails', async () => {
    vi.useFakeTimers()
    const original = createMessage('original')
    const missed = createMessage('missed', { last_event_at: '2026-03-30T01:00:00Z' })
    apiMocks.getInbox
      .mockResolvedValueOnce({ items: [original], has_more: false })
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ items: [missed, original], has_more: false })
    apiMocks.getInboxSummary.mockResolvedValue(createSummary({ total: 2 }))
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Disconnected'))
    void mockLiveInbox()
    const ready = mockLiveInbox()
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(store.items).toEqual([original])
      expect(store.error).toBe('notification.error.fetchFailed')
      expect(store.streamState).toBe('reconnecting')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      expect(apiMocks.consumeInboxStream.mock.calls[1]?.[1].signal.aborted).toBe(true)

      await vi.advanceTimersByTimeAsync(2_000)
      expect(store.items).toEqual([missed, original])
      expect(store.error).toBeNull()
      expect(inboxService.getInbox).toHaveBeenCalledTimes(3)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(3)
      await ready
      expect(store.streamState).toBe('live')
    } finally {
      store.stopStream()
    }
  })

  it('backs off and stops retrying when the reconnect summary remains unavailable', async () => {
    vi.useFakeTimers()
    apiMocks.getInboxSummary
      .mockResolvedValueOnce(createSummary({ total: 2 }))
      .mockRejectedValue(new Error('Offline'))
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Disconnected'))
    apiMocks.consumeInboxStream.mockImplementation(async (_response, { onEvent, signal }) => {
      const ended = new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      )
      await onEvent({ event: 'heartbeat', data: null })
      await ended
    })
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await vi.advanceTimersByTimeAsync(32_000)
      expect(store.streamState).toBe('degraded')
      expect(store.unreadDisplayCount).toBe('2')
      expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(6)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(6)

      await vi.advanceTimersByTimeAsync(60_000)
      expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(6)
    } finally {
      store.stopStream()
    }
  })

  it('refreshes through REST when the replacement stream cannot connect', async () => {
    vi.useFakeTimers()
    const missed = createMessage('during-outage')
    apiMocks.openInboxStreamResponse.mockRejectedValue(new Error('Stream unavailable'))
    apiMocks.getInbox
      .mockResolvedValueOnce({ items: [], has_more: false })
      .mockResolvedValueOnce({ items: [missed], has_more: false })
    apiMocks.getInboxSummary
      .mockResolvedValueOnce(createSummary({ total: 0 }))
      .mockResolvedValueOnce(createSummary({ total: 1 }))
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await vi.advanceTimersByTimeAsync(1_000)

      expect(store.items).toEqual([missed])
      expect(store.unreadCount).toBe(1)
      expect(store.streamState).toBe('reconnecting')
    } finally {
      store.stopStream()
    }
  })

  it('does not reopen the stream when an old reconnect refresh finishes after remount', async () => {
    vi.useFakeTimers()
    const oldRefresh = Promise.withResolvers<InboxListResponse>()
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('stream failed'))
    void mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await store.initialize()
      await flushPromises()
      vi.mocked(inboxService.getInbox).mockReturnValueOnce(oldRefresh.promise)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(inboxService.getInbox).toHaveBeenCalledTimes(2)
      store.stopStream()

      mockLiveInbox()
      await store.initialize()
      await flushPromises()
      expect(store.streamState).toBe('live')
      oldRefresh.resolve({ items: [], has_more: false })
      await flushPromises()
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(3)
      expect(store.streamState).toBe('live')
    } finally {
      store.stopStream()
    }
  })

  it.each(['initialize', 'retryStream'] as const)(
    'keeps the new live connection when an obsolete %s fails after reopening',
    async (operation) => {
      const pending = Promise.withResolvers<InboxListResponse>()
      apiMocks.getInbox.mockReturnValueOnce(pending.promise)
      const store = useNotificationsStore()
      const previousReady = operation === 'initialize' ? mockLiveInbox() : null
      const previous = store[operation]()
      if (previousReady) await previousReady
      expect(inboxService.getInbox).toHaveBeenCalledOnce()
      store.stopStream()
      const ready = mockLiveInbox()

      try {
        await expect(store.initialize()).resolves.toBe(true)
        await ready
        const liveSignal = apiMocks.openInboxStreamResponse.mock.calls.at(-1)?.[0]?.signal
        expect(liveSignal?.aborted).toBe(false)

        pending.reject(new Error('Obsolete inbox request failed'))
        await expect(previous).resolves.toBe(false)

        expect(store.streamState).toBe('live')
        expect(store.streamError).toBeNull()
        expect(liveSignal?.aborted).toBe(false)
        expect(apiMocks.openInboxStreamResponse).toHaveBeenCalledTimes(
          operation === 'initialize' ? 2 : 1
        )
      } finally {
        pending.resolve({ items: [], next_cursor: null, has_more: false })
        store.stopStream()
        await previous
      }
    }
  )

  it('keeps the stopped state when a pending manual reconnect fails', async () => {
    const pending = Promise.withResolvers<InboxListResponse>()
    apiMocks.getInbox.mockReturnValueOnce(pending.promise)
    const store = useNotificationsStore()
    const reconnect = store.retryStream()

    try {
      store.stopStream()
      pending.reject(new Error('Inbox request failed after leaving the page'))
      await expect(reconnect).resolves.toBe(false)

      expect(store.streamState).toBe('idle')
      expect(store.streamError).toBeNull()
      expect(apiMocks.openInboxStreamResponse).not.toHaveBeenCalled()
    } finally {
      pending.resolve({ items: [], next_cursor: null, has_more: false })
      store.stopStream()
      await reconnect
    }
  })

  it('does not replace a reopened live connection with an obsolete automatic reconnect', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<InboxListResponse>()
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Disconnected'))
    void mockLiveInbox()
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await flushPromises()
      expect(store.streamState).toBe('reconnecting')
      apiMocks.getInbox.mockReturnValueOnce(pending.promise)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(apiMocks.getInbox).toHaveBeenCalledTimes(2)
      store.stopStream()

      const ready = mockLiveInbox()
      await expect(store.initialize()).resolves.toBe(true)
      await ready
      const liveSignal = apiMocks.openInboxStreamResponse.mock.calls.at(-1)?.[0]?.signal
      expect(liveSignal?.aborted).toBe(false)

      pending.resolve({ items: [], next_cursor: null, has_more: false })
      await flushPromises()

      expect(apiMocks.openInboxStreamResponse).toHaveBeenCalledTimes(3)
      expect(liveSignal?.aborted).toBe(false)
      expect(store.streamState).toBe('live')
      expect(store.streamError).toBeNull()
    } finally {
      pending.resolve({ items: [], next_cursor: null, has_more: false })
      store.stopStream()
    }
  })

  it('replaces a scheduled automatic reconnect with a pending manual retry', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<InboxListResponse>()
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await flushPromises()
      expect(store.streamState).toBe('reconnecting')
      apiMocks.getInbox.mockReturnValueOnce(pending.promise)
      const ready = mockLiveInbox()
      const retry = store.retryStream()

      await vi.advanceTimersByTimeAsync(1_000)
      expect(apiMocks.getInbox).toHaveBeenCalledTimes(2)
      expect(apiMocks.openInboxStreamResponse).toHaveBeenCalledTimes(1)

      pending.resolve({ items: [], next_cursor: null, has_more: false })
      await expect(retry).resolves.toBe(true)
      await ready
      expect(store.streamState).toBe('live')
      expect(apiMocks.openInboxStreamResponse).toHaveBeenCalledTimes(2)
    } finally {
      pending.resolve({ items: [], next_cursor: null, has_more: false })
      store.stopStream()
    }
  })

  it('stops automatic retries when each stream sends only its snapshot before closing', async () => {
    vi.useFakeTimers()
    const { consumeInboxStream } =
      await vi.importActual<typeof import('@/api/inboxService')>('@/api/inboxService')
    apiMocks.consumeInboxStream.mockImplementation(consumeInboxStream)
    const summary = createSummary({ total: 4 })
    apiMocks.getInboxSummary.mockResolvedValue(summary)
    vi.mocked(inboxService.openInboxStreamResponse).mockImplementation(
      async () =>
        new Response(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', summary })}\n\n`)
    )
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await vi.advanceTimersByTimeAsync(32_000)

      expect(store.streamState).toBe('degraded')
      expect(store.unreadDisplayCount).toBe('4')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(6)
      expect(inboxService.getInbox).toHaveBeenCalledTimes(6)
      expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(6)

      const ready = mockLiveInbox()
      await expect(store.retryStream()).resolves.toBe(true)
      const emit = await ready
      await emit({ event: 'heartbeat', data: null })
      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(7)
    } finally {
      store.stopStream()
    }
  })

  it('reconnects after valid events stop arriving on an open inbox stream', async () => {
    vi.useFakeTimers()
    const { consumeInboxStream } =
      await vi.importActual<typeof import('@/api/inboxService')>('@/api/inboxService')
    const encoder = new TextEncoder()
    const cancel = vi.fn()
    let body!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        body = controller
      },
      cancel,
    })
    apiMocks.consumeInboxStream.mockImplementationOnce(consumeInboxStream)
    const nextStream = mockLiveInbox()
    vi.mocked(inboxService.openInboxStreamResponse).mockResolvedValueOnce(new Response(stream))
    const store = useNotificationsStore()

    try {
      await store.initialize()
      const heartbeat = encoder.encode('event: heartbeat\ndata: {"type":"heartbeat"}\n\n')
      for (let i = 0; i < 4; i += 1) {
        await vi.advanceTimersByTimeAsync(25_000)
        body.enqueue(heartbeat)
        await vi.advanceTimersByTimeAsync(0)
        expect(store.streamState).toBe('live')
      }

      await vi.advanceTimersByTimeAsync(74_999)
      expect(cancel).not.toHaveBeenCalled()
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1)
      expect(cancel).toHaveBeenCalledOnce()
      expect(store.streamState).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(1_000)
      await nextStream
      expect(inboxService.getInbox).toHaveBeenCalledTimes(2)
      expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(2)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      expect(store.streamState).toBe('live')
    } finally {
      store.stopStream()
    }
  })

  it('closes a late stream response if stopped before consumption starts', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<Response>()
    vi.mocked(inboxService.openInboxStreamResponse).mockReturnValueOnce(pending.promise)
    const store = useNotificationsStore()
    const opening = store.initialize()

    const cancel = vi.fn()
    pending.resolve(new Response(new ReadableStream<Uint8Array>({ cancel })))
    store.stopStream()
    await expect(opening).resolves.toBe(false)
    await vi.advanceTimersByTimeAsync(150)

    expect(cancel).toHaveBeenCalledOnce()
    expect(inboxService.getInbox).not.toHaveBeenCalled()
    expect(apiMocks.consumeInboxStream).not.toHaveBeenCalled()
    expect(store.streamState).toBe('idle')
  })

  it('times out while waiting for stream headers without retrying after stop', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | null | undefined
    vi.mocked(inboxService.openInboxStreamResponse).mockImplementationOnce((config) => {
      signal = config?.signal
      return new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal?.reason), { once: true })
      })
    })
    const store = useNotificationsStore()

    try {
      const opening = store.initialize()
      await vi.advanceTimersByTimeAsync(150)
      await expect(opening).resolves.toBe(true)
      expect(store.streamState).toBe('connecting')
      await vi.advanceTimersByTimeAsync(74_850)
      expect(signal?.aborted).toBe(true)
      expect(store.streamState).toBe('reconnecting')
      store.stopStream()
      await vi.advanceTimersByTimeAsync(80_000)
      expect(store.streamState).toBe('idle')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
    } finally {
      store.stopStream()
    }
  })

  it('restarts at the shortest retry delay after receiving a heartbeat', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<void>()
    const heartbeatSeen = Promise.withResolvers<void>()
    apiMocks.consumeInboxStream
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async (_response, { onEvent }) => {
        await onEvent({ event: 'heartbeat', data: null })
        heartbeatSeen.resolve()
        await pending.promise
      })
    const store = useNotificationsStore()

    try {
      await store.initialize()
      await vi.advanceTimersByTimeAsync(2_999)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      await heartbeatSeen.promise
      expect(store.streamState).toBe('live')

      pending.resolve()
      await vi.advanceTimersByTimeAsync(999)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(1)
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(4)
    } finally {
      pending.resolve()
      store.stopStream()
    }
  })
})
