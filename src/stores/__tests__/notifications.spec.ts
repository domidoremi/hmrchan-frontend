import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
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
    vi.clearAllMocks()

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
    vi.useRealTimers()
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
    { interveningSummary: false, expectedCount: 1, badgeUpdates: [1] },
    { interveningSummary: true, expectedCount: 3, badgeUpdates: [] },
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
      if (interveningSummary) {
        getSummary.mockResolvedValueOnce(newer)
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
      expect(getSummary).toHaveBeenCalledTimes(interveningSummary ? 3 : 2)
      expect(store.unreadCount).toBe(expectedCount)
      expect(store.summary).toEqual(interveningSummary ? newer : confirmed)
      expect(seen).toEqual(badgeUpdates)
    }
  )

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

  it('normalizes preference payloads before saving', async () => {
    const store = useNotificationsStore()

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

  it.each(['stream first', 'http first', 'opening snapshot first'])(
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

        const isSnapshot = order === 'opening snapshot first'
        const event: InboxStreamEvent = isSnapshot
          ? { event: 'snapshot', data: beforeRead }
          : { event: 'summary.updated', data: live }
        if (order !== 'http first') await emit(event)
        expect(store.summary).toEqual(order === 'http first' ? afterRead : event.data)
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

      try {
        await expect(store.initialize()).resolves.toBe(false)
        expect(store.streamState).toBe('degraded')
        expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()

        const message = createMessage('after-retry')
        vi.mocked(inboxService.getInbox).mockResolvedValueOnce({
          items: [message],
          next_cursor: null,
          has_more: false,
        })
        vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce(createSummary({ total: 1 }))
        const ready = mockLiveInbox()

        await expect(store.retryStream()).resolves.toBe(true)
        await ready
        expect(store.streamState).toBe('live')
        expect(store.items).toEqual([message])
        expect(store.unreadDisplayCount).toBe('1')
        expect(store.error).toBeNull()
        expect(store.summaryError).toBeNull()
        expect(inboxService.getInbox).toHaveBeenCalledTimes(2)
        expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(2)
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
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
      await store.initialize()
      const pending = Promise.withResolvers<InboxSummary>()
      apiMocks.getInboxSummary.mockReturnValueOnce(pending.promise)
      const retry = store.retryStream()

      if (action === 'stop') store.stopStream()
      else store.$reset()
      pending.reject(new Error('late summary request failure'))

      await expect(retry).resolves.toBe(false)
      expect(store.streamState).toBe('idle')
      expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()
    }
  )

  it('keeps the new stream live when an older inbox initialization fails after reopening', async () => {
    const pending = Promise.withResolvers<InboxSummary>()
    apiMocks.getInboxSummary.mockReturnValueOnce(pending.promise)
    const store = useNotificationsStore()
    const previous = store.initialize()
    store.stopStream()
    const ready = mockLiveInbox()

    try {
      await expect(store.initialize()).resolves.toBe(true)
      await ready
      pending.reject(new Error('late summary request failure'))

      await expect(previous).resolves.toBe(false)
      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
    } finally {
      store.stopStream()
    }
  })

  it('does not reopen the stream after an older automatic retry completes after reopening', async () => {
    vi.useFakeTimers()
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('stream failed'))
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
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
    } finally {
      store.stopStream()
    }
  })

  it('re-fetches list and summary before reconnecting the stream after a failure', async () => {
    vi.useFakeTimers()
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce({
        items: [createMessage('1')],
        next_cursor: null,
        has_more: false,
      })
      .mockResolvedValueOnce({
        items: [createMessage('2')],
        next_cursor: null,
        has_more: false,
      })
    vi.mocked(inboxService.getInboxSummary)
      .mockResolvedValueOnce(createSummary({ total: 1, interaction: 1 }))
      .mockResolvedValueOnce(createSummary({ total: 2, interaction: 2 }))
    vi.mocked(apiMocks.consumeInboxStream)
      .mockRejectedValueOnce(new Error('stream failed'))
      .mockImplementationOnce(() => new Promise(() => {}))

    const store = useNotificationsStore()

    await store.initialize()
    await flushPromises()

    expect(store.streamState).toBe('reconnecting')

    await vi.advanceTimersByTimeAsync(1_000)
    await flushPromises()

    expect(inboxService.getInbox).toHaveBeenCalledTimes(2)
    expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(2)
    expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
    expect(store.unreadDisplayCount).toBe('2')

    store.stopStream()
  })

  it.each(['initialize', 'retryStream'] as const)(
    'keeps the new live connection when an obsolete %s fails after reopening',
    async (operation) => {
      const pending = Promise.withResolvers<InboxListResponse>()
      apiMocks.getInbox.mockReturnValueOnce(pending.promise)
      const store = useNotificationsStore()
      const previous = store[operation]()
      store.stopStream()
      const ready = mockLiveInbox()

      try {
        await expect(store.initialize()).resolves.toBe(true)
        await ready
        const liveSignal = apiMocks.openInboxStreamResponse.mock.calls[0]?.[0]?.signal
        expect(liveSignal?.aborted).toBe(false)

        pending.reject(new Error('Obsolete inbox request failed'))
        await expect(previous).resolves.toBe(false)

        expect(store.streamState).toBe('live')
        expect(store.streamError).toBeNull()
        expect(liveSignal?.aborted).toBe(false)
        expect(apiMocks.openInboxStreamResponse).toHaveBeenCalledTimes(1)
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
      const liveSignal = apiMocks.openInboxStreamResponse.mock.calls[1]?.[0]?.signal
      expect(liveSignal?.aborted).toBe(false)

      pending.resolve({ items: [], next_cursor: null, has_more: false })
      await flushPromises()

      expect(apiMocks.openInboxStreamResponse).toHaveBeenCalledTimes(2)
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
      await store.initialize()
      expect(store.streamState).toBe('connecting')
      await vi.advanceTimersByTimeAsync(75_000)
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
