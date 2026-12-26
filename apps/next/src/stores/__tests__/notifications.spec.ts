import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'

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

  it.each(['second+/=', 'first', '', '   '])(
    'rejects an invalid continuation cursor %j before merging rows and retries the same page',
    async (invalid) => {
      const original = createMessage('original')
      const getInbox = vi.mocked(inboxService.getInbox)
      getInbox
        .mockResolvedValueOnce({ items: [original], has_more: true, next_cursor: 'first' })
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'second+/=' })
        .mockResolvedValueOnce({
          items: [{ ...original, is_read: true }, createMessage('discard')],
          has_more: true,
          next_cursor: invalid,
        })
        .mockResolvedValueOnce({ items: [original, createMessage('valid')], has_more: false })

      const store = useNotificationsStore()
      await store.fetchNotifications(true)
      await store.loadMore()
      await expect(store.loadMoreWithAddedIds()).resolves.toBeNull()
      expect(store.error).toBe('notification.error.fetchFailed')
      expect(store.items).toEqual([original])
      expect(store.hasMore).toBe(true)
      expect(store.nextCursor).toBe('second+/=')

      await expect(store.loadMoreWithAddedIds()).resolves.toEqual(new Set(['valid']))
      expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([
        null,
        'first',
        'second+/=',
        'second+/=',
      ])
      expect(store.items).toContainEqual(original)
      expect(store.error).toBeNull()
      expect(store.hasMore).toBe(false)
    }
  )

  it.each([
    { has_more: true },
    { has_more: true, next_cursor: null },
    { has_more: false, next_cursor: 'ignored' },
  ])('ends pagination for a terminal inbox response %j', async (page) => {
    const item = createMessage('last')
    vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ ...page, items: [item] })
    const store = useNotificationsStore()
    await expect(store.fetchNotifications(true)).resolves.toBe(true)
    expect(store.items).toEqual([item])
    expect(store.nextCursor).toBeNull()
    expect(store.hasMore).toBe(false)
    await expect(store.loadMore()).resolves.toBe(false)
    expect(inboxService.getInbox).toHaveBeenCalledTimes(1)
  })

  it.each([
    { has_more: 'false', next_cursor: 'second' },
    { has_more: 'false', next_cursor: null },
    { has_more: undefined },
    { items: '', has_more: true, next_cursor: 'second' },
  ])(
    'rejects a malformed inbox continuation %j without losing the retry cursor',
    async (fields) => {
      const original = createMessage('original')
      apiMocks.getInbox
        .mockResolvedValueOnce({ items: [original], has_more: true, next_cursor: 'first' })
        .mockResolvedValueOnce({ items: [createMessage('discard')], ...fields })
        .mockResolvedValueOnce({ items: [createMessage('valid')], has_more: false })
      const store = useNotificationsStore()
      await store.fetchNotifications(true)
      await expect(store.loadMoreWithAddedIds()).resolves.toBeNull()
      expect(store.items).toEqual([original])
      expect(store.nextCursor).toBe('first')
      expect(store.error).toBe('notification.error.fetchFailed')

      await expect(store.loadMoreWithAddedIds()).resolves.toEqual(new Set(['valid']))
      expect(apiMocks.getInbox.mock.lastCall?.[0]).toMatchObject({ cursor: 'first' })
      expect(store.hasMore).toBe(false)
      expect(store.error).toBeNull()
    }
  )

  it('rejects a blank first-page cursor and allows reuse after a refresh or filter change', async () => {
    const original = createMessage('original')
    const page = { items: [original], has_more: true, next_cursor: 'first' }
    vi.mocked(inboxService.getInbox)
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce({
        items: [createMessage('discard')],
        has_more: true,
        next_cursor: ' ',
      })
      .mockResolvedValue(page)
    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    await expect(store.fetchNotifications(true)).resolves.toBe(false)
    expect(store.items).toEqual([original])
    expect(store.error).toBe('notification.error.fetchFailed')
    expect(store.nextCursor).toBeNull()

    await expect(store.fetchNotifications(true)).resolves.toBe(true)
    store.setStatus('unread')
    await flushPromises()
    expect(store.error).toBeNull()
    expect(store.nextCursor).toBe('first')
    expect(store.items).toEqual([original])
  })

  it('immediately removes rows that do not match the selected filters', async () => {
    const unreadInteraction = createMessage('unread-interaction')
    const readInteraction = createMessage('read-interaction', {
      is_read: true,
      read_at: '2026-03-30T01:00:00Z',
    })
    const unreadSecurity = createMessage('unread-security', { category: 'security' })
    const unreadSystem = createMessage('unread-system', { category: 'system' })
    vi.mocked(inboxService.getInbox).mockResolvedValueOnce({
      items: [unreadInteraction, readInteraction, unreadSecurity, unreadSystem],
      has_more: false,
    })
    const statusRefresh = Promise.withResolvers<InboxListResponse>()
    const categoryRefresh = Promise.withResolvers<InboxListResponse>()
    vi.mocked(inboxService.getInbox)
      .mockReturnValueOnce(statusRefresh.promise)
      .mockReturnValueOnce(categoryRefresh.promise)

    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    expect(store.items).toHaveLength(4)

    store.setStatus('unread')
    expect(store.items).toEqual([unreadSystem, unreadSecurity, unreadInteraction])
    statusRefresh.resolve({
      items: [unreadInteraction, unreadSecurity, unreadSystem],
      has_more: false,
    })
    await flushPromises()

    store.setCategory('security')
    expect(store.items).toEqual([unreadSecurity])
    categoryRefresh.resolve({ items: [unreadSecurity], has_more: false })
    await flushPromises()

    expect(store.items).toEqual([unreadSecurity])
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

  it.each([
    { method: 'markAllAsRead', api: 'markAllInboxRead', busy: 'isMarkingAllRead' },
    { method: 'archiveRead', api: 'archiveReadInboxMessages', busy: 'isArchivingRead' },
  ] as const)(
    'shares the $method bulk write through refresh and frees it for retry',
    async ({ method, api, busy }) => {
      const store = useNotificationsStore()
      const pending = Promise.withResolvers<InboxBulkActionResponse>()
      apiMocks[api].mockReturnValueOnce(pending.promise)
      const first = store[method]()
      const duplicate = store[method]()
      expect(apiMocks[api]).toHaveBeenCalledOnce()
      expect(store[busy]).toBe(true)
      pending.reject(new Error('Offline'))
      await expect(Promise.all([first, duplicate])).resolves.toEqual([false, false])
      expect(store[busy]).toBe(false)

      const refresh = Promise.withResolvers<InboxListResponse>()
      apiMocks.getInbox.mockReturnValueOnce(refresh.promise)
      const retry = store[method]()
      await flushPromises()
      expect(apiMocks.getInbox).toHaveBeenCalledOnce()
      const duringRefresh = store[method]()
      expect(apiMocks[api]).toHaveBeenCalledTimes(2)
      expect(store[busy]).toBe(true)
      refresh.resolve({ items: [], has_more: false })
      await expect(Promise.all([retry, duringRefresh])).resolves.toEqual([true, true])
      expect(store[busy]).toBe(false)
      expect(apiMocks.getInboxSummary).toHaveBeenCalledOnce()
    }
  )

  it('isolates bulk writes by action and session, including late cleanup', async () => {
    const previous = Promise.withResolvers<InboxBulkActionResponse>()
    const current = Promise.withResolvers<InboxBulkActionResponse>()
    apiMocks.markAllInboxRead
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    const store = useNotificationsStore()
    const first = store.markAllAsRead()
    store.$reset()
    expect(store.isMarkingAllRead).toBe(false)
    const second = store.markAllAsRead()
    expect(apiMocks.markAllInboxRead).toHaveBeenCalledTimes(2)
    await expect(store.archiveRead()).resolves.toBe(true)
    expect(store.isMarkingAllRead).toBe(true)
    expect(store.isArchivingRead).toBe(false)
    expect(apiMocks.archiveReadInboxMessages).toHaveBeenCalledOnce()

    const response = { count: 1, summary: createSummary({ total: 0 }) }
    previous.resolve(response)
    await expect(first).resolves.toBe(false)
    const duplicate = store.markAllAsRead()
    expect(apiMocks.markAllInboxRead).toHaveBeenCalledTimes(2)
    current.resolve(response)
    await expect(Promise.all([second, duplicate])).resolves.toEqual([true, true])
  })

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

  it('does not share a pending read with a newer aggregation of the same notification', async () => {
    const older = createMessage('aggregate')
    const newer = { ...older, aggregate_count: 2 }
    const pending = Promise.withResolvers<InboxMessageActionResponse>()
    const summary = createSummary({ total: 0 })
    apiMocks.getInbox
      .mockResolvedValueOnce({ items: [older], has_more: false })
      .mockResolvedValueOnce({ items: [newer], has_more: false })
    apiMocks.markInboxRead
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ message: { ...newer, is_read: true }, summary })

    const store = useNotificationsStore()
    await store.fetchNotifications(true)
    const first = store.markAsRead(older.id)
    await store.fetchNotifications(true)
    const second = store.markAsRead(newer.id)
    expect(apiMocks.markInboxRead).toHaveBeenCalledTimes(2)
    await expect(second).resolves.toBe(true)
    pending.resolve({ message: { ...older, is_read: true }, summary })
    await expect(first).resolves.toBe(true)
    expect(store.items).toEqual([{ ...newer, is_read: true }])
  })

  it('keeps a newer pending read for the same ID when an old session finishes', async () => {
    const previous = Promise.withResolvers<InboxMessageActionResponse>()
    const current = Promise.withResolvers<InboxMessageActionResponse>()
    apiMocks.markInboxRead
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    const store = useNotificationsStore()
    const first = store.markAsRead('shared')
    store.$reset()
    const second = store.markAsRead('shared')
    expect(apiMocks.markInboxRead).toHaveBeenCalledTimes(2)

    previous.reject(new Error('Cancelled'))
    await expect(first).resolves.toBe(false)
    const repeated = store.markAsRead('shared')
    expect(apiMocks.markInboxRead).toHaveBeenCalledTimes(2)
    current.resolve({
      message: createMessage('shared', { is_read: true }),
      summary: createSummary({ total: 0 }),
    })
    await expect(Promise.all([second, repeated])).resolves.toEqual([true, true])
  })

  it('shares a pending archive only within the same inbox session and retries after failure', async () => {
    const previous = Promise.withResolvers<InboxMessageActionResponse>()
    const current = Promise.withResolvers<InboxMessageActionResponse>()
    apiMocks.archiveInboxMessage
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    const store = useNotificationsStore()
    const first = store.archiveMessage('shared')
    store.$reset()
    const second = store.archiveMessage('shared')
    expect(apiMocks.archiveInboxMessage).toHaveBeenCalledTimes(2)

    previous.reject(new Error('Cancelled'))
    await expect(first).resolves.toBe(false)
    const repeated = store.archiveMessage('shared')
    expect(apiMocks.archiveInboxMessage).toHaveBeenCalledTimes(2)
    current.reject(new Error('Offline'))
    await expect(Promise.all([second, repeated])).resolves.toEqual([false, false])

    apiMocks.archiveInboxMessage.mockResolvedValueOnce({
      message: createMessage('shared', { archived_at: '2026-03-31T00:00:00Z' }),
      summary: createSummary({ total: 0 }),
    })
    await expect(store.archiveMessage('shared')).resolves.toBe(true)
    expect(apiMocks.archiveInboxMessage).toHaveBeenCalledTimes(3)
    expect(apiMocks.getInbox).toHaveBeenCalledOnce()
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

  it('enables inbox notifications when email is turned on from both channels off', async () => {
    const store = useNotificationsStore()
    vi.mocked(inboxService.getInboxPreferences).mockResolvedValueOnce({
      items: [{ category: 'system', inbox_enabled: false, email_enabled: false }],
    })
    await store.fetchPreferences()

    await store.savePreferences('system', { email_enabled: true })

    expect(inboxService.patchInboxPreferences).toHaveBeenCalledExactlyOnceWith(
      { system: { inbox_enabled: true, email_enabled: true } },
      expect.objectContaining({ skipErrorToast: true })
    )
  })

  it('prioritizes explicitly disabling inbox over enabling email in the same patch', async () => {
    const store = useNotificationsStore()
    await store.savePreferences('system', { inbox_enabled: false, email_enabled: true })

    expect(inboxService.patchInboxPreferences).toHaveBeenCalledExactlyOnceWith(
      { system: { inbox_enabled: false, email_enabled: false } },
      expect.objectContaining({ skipErrorToast: true })
    )
  })

  it('keeps cached switches after malformed inbox preferences and accepts a valid retry', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences()
    const cached = store.preferences
    const { inboxService: service } =
      await vi.importActual<typeof import('@/api/inboxService')>('@/api/inboxService')
    const { apiClient } = await import('@/api/client')
    const changed = { category: 'interaction', inbox_enabled: true, email_enabled: true }
    const get = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValueOnce({ items: [changed, null] })
      .mockResolvedValueOnce({ items: [changed] })
    try {
      apiMocks.getInboxPreferences.mockImplementationOnce(service.getInboxPreferences)
      expect(await store.savePreferences('interaction', { email_enabled: true })).toBe(false)
      expect(store.preferences).toBe(cached)
      expect(store.preferencesByCategory.interaction.email_enabled).toBe(false)
      expect(store.preferencesError).toBe('notification.error.preferencesFailed')
      expect(store.savingPreferences.interaction).toBe(false)

      apiMocks.getInboxPreferences.mockImplementationOnce(service.getInboxPreferences)
      expect(await store.fetchPreferences(true)).toBe(true)
      expect(store.preferencesByCategory.interaction).toEqual(changed)
      expect(store.preferencesError).toBeNull()
      expect(inboxService.patchInboxPreferences).toHaveBeenCalledOnce()
    } finally {
      get.mockRestore()
    }
  })

  it('reports a refresh failure after a successful preference save without replacing the cached preferences', async () => {
    const store = useNotificationsStore()
    await store.fetchPreferences(true)
    const previousPreferences = store.preferences
    const refresh = Promise.withResolvers<InboxPreferencesResponse>()
    vi.mocked(inboxService.getInboxPreferences).mockReturnValueOnce(refresh.promise)

    const pending = store.savePreferences('interaction', { email_enabled: true })
    await flushPromises()
    expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(1)
    expect(store.savingPreferences.interaction).toBe(true)

    refresh.reject(new Error('Preference refresh failed'))

    await expect(pending).resolves.toBe(false)
    expect(store.preferences).toBe(previousPreferences)
    expect(store.preferencesByCategory.interaction.email_enabled).toBe(false)
    expect(store.preferencesError).toBe('notification.error.preferencesFailed')
    expect(store.savingPreferences.interaction).toBe(false)
    expect(store.isPreferencesLoading).toBe(false)
  })

  it.each(['success', 'failure'] as const)(
    'does not misreport a replaced preference refresh when the newer category save ends with %s',
    async (outcome) => {
      const previousRefresh = Promise.withResolvers<InboxPreferencesResponse>()
      const currentRefresh = Promise.withResolvers<InboxPreferencesResponse>()
      const currentPreferences: InboxPreferencesResponse = {
        items: [
          { category: 'interaction', inbox_enabled: true, email_enabled: true },
          { category: 'security', inbox_enabled: false, email_enabled: false },
          { category: 'system', inbox_enabled: true, email_enabled: true },
        ],
      }
      vi.mocked(inboxService.getInboxPreferences)
        .mockReturnValueOnce(previousRefresh.promise)
        .mockReturnValueOnce(currentRefresh.promise)

      const store = useNotificationsStore()
      const previousPreferences = store.preferences
      const previousSave = store.savePreferences('interaction', { email_enabled: true })
      await flushPromises()
      const previousSignal = vi.mocked(inboxService.getInboxPreferences).mock.calls[0]?.[0]?.signal
      const currentSave = store.savePreferences('security', { inbox_enabled: false })
      await flushPromises()
      const currentSignal = vi.mocked(inboxService.getInboxPreferences).mock.calls[1]?.[0]?.signal

      expect(inboxService.patchInboxPreferences).toHaveBeenCalledTimes(2)
      expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(2)
      expect(previousSignal?.aborted).toBe(true)
      expect(currentSignal?.aborted).toBe(false)

      previousRefresh.resolve({
        items: [{ category: 'interaction', inbox_enabled: true, email_enabled: true }],
      })

      await expect(previousSave).resolves.toBe(true)
      expect(store.preferences).toBe(previousPreferences)
      expect(store.preferencesError).toBeNull()
      expect(store.savingPreferences.interaction).toBe(false)
      expect(store.savingPreferences.security).toBe(true)
      expect(store.isPreferencesLoading).toBe(true)

      if (outcome === 'success') currentRefresh.resolve(currentPreferences)
      else currentRefresh.reject(new Error('Current preference refresh failed'))

      await expect(currentSave).resolves.toBe(outcome === 'success')
      expect(store.preferences).toEqual(
        outcome === 'success' ? currentPreferences.items : previousPreferences
      )
      expect(store.preferences === previousPreferences).toBe(outcome === 'failure')
      expect(store.preferencesError).toBe(
        outcome === 'success' ? null : 'notification.error.preferencesFailed'
      )
      expect(store.savingPreferences.interaction).toBe(false)
      expect(store.savingPreferences.security).toBe(false)
      expect(store.isPreferencesLoading).toBe(false)
    }
  )

  it.each(['success', 'failure'] as const)(
    'ignores a previous session preference save that finishes with %s while the current save is pending',
    async (outcome) => {
      const previousPatch = Promise.withResolvers<InboxPreferencesResponse>()
      const currentPatch = Promise.withResolvers<InboxPreferencesResponse>()
      const savedPreference = {
        category: 'interaction' as const,
        inbox_enabled: false,
        email_enabled: false,
      }
      vi.mocked(inboxService.patchInboxPreferences)
        .mockReturnValueOnce(previousPatch.promise)
        .mockReturnValueOnce(currentPatch.promise)
      vi.mocked(inboxService.getInboxPreferences).mockResolvedValue({ items: [savedPreference] })

      const store = useNotificationsStore()
      const previousSave = store.savePreferences('interaction', { email_enabled: true })
      const previousSignal = vi.mocked(inboxService.patchInboxPreferences).mock.calls[0]?.[1]
        ?.signal
      store.$reset()
      const resetPreferences = store.preferences
      const currentSave = store.savePreferences('interaction', { inbox_enabled: false })
      const currentSignal = vi.mocked(inboxService.patchInboxPreferences).mock.calls[1]?.[1]?.signal

      if (outcome === 'success') previousPatch.resolve({ items: [] })
      else previousPatch.reject(new Error('Previous session save failed'))
      const previousResult = await previousSave
      const stateAfterPreviousSave = {
        refreshCount: vi.mocked(inboxService.getInboxPreferences).mock.calls.length,
        preferences: store.preferences,
        error: store.preferencesError,
        saving: store.savingPreferences.interaction,
      }

      currentPatch.resolve({ items: [savedPreference] })
      const currentResult = await currentSave

      expect(previousSignal).toBeInstanceOf(AbortSignal)
      expect(previousSignal?.aborted).toBe(true)
      expect(currentSignal).toBeInstanceOf(AbortSignal)
      expect(currentSignal).not.toBe(previousSignal)
      expect(currentSignal?.aborted).toBe(false)
      expect(previousResult).toBe(false)
      expect(stateAfterPreviousSave).toEqual({
        refreshCount: 0,
        preferences: resetPreferences,
        error: null,
        saving: true,
      })
      expect(currentResult).toBe(true)
      expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(1)
      expect(store.preferencesByCategory.interaction).toEqual(savedPreference)
      expect(store.preferencesError).toBeNull()
      expect(store.savingPreferences.interaction).toBe(false)
    }
  )

  it('ignores a previous session preference refresh without releasing the current save', async () => {
    const previousRefresh = Promise.withResolvers<InboxPreferencesResponse>()
    const currentPatch = Promise.withResolvers<InboxPreferencesResponse>()
    const savedPreference = {
      category: 'interaction' as const,
      inbox_enabled: false,
      email_enabled: false,
    }
    vi.mocked(inboxService.patchInboxPreferences)
      .mockResolvedValueOnce({ items: [] })
      .mockReturnValueOnce(currentPatch.promise)
    vi.mocked(inboxService.getInboxPreferences)
      .mockReturnValueOnce(previousRefresh.promise)
      .mockResolvedValueOnce({ items: [savedPreference] })

    const store = useNotificationsStore()
    const previousSave = store.savePreferences('interaction', { email_enabled: true })
    await flushPromises()
    expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(1)
    const previousPatchSignal = vi.mocked(inboxService.patchInboxPreferences).mock.calls[0]?.[1]
      ?.signal
    const previousRefreshSignal = vi.mocked(inboxService.getInboxPreferences).mock.calls[0]?.[0]
      ?.signal

    store.$reset()
    const resetPreferences = store.preferences
    const currentSave = store.savePreferences('interaction', { inbox_enabled: false })
    previousRefresh.resolve({
      items: [{ category: 'interaction', inbox_enabled: true, email_enabled: true }],
    })
    const previousResult = await previousSave
    const stateAfterPreviousSave = {
      preferences: store.preferences,
      error: store.preferencesError,
      saving: store.savingPreferences.interaction,
    }

    currentPatch.resolve({ items: [savedPreference] })
    const currentResult = await currentSave

    expect(previousPatchSignal?.aborted).toBe(true)
    expect(previousRefreshSignal?.aborted).toBe(true)
    expect(previousResult).toBe(false)
    expect(stateAfterPreviousSave).toEqual({
      preferences: resetPreferences,
      error: null,
      saving: true,
    })
    expect(currentResult).toBe(true)
    expect(inboxService.getInboxPreferences).toHaveBeenCalledTimes(2)
    expect(store.preferencesByCategory.interaction).toEqual(savedPreference)
    expect(store.preferencesError).toBeNull()
    expect(store.savingPreferences.interaction).toBe(false)
  })

  it('reports a current preference save failure and releases its saving state', async () => {
    const patch = Promise.withResolvers<InboxPreferencesResponse>()
    vi.mocked(inboxService.patchInboxPreferences).mockReturnValueOnce(patch.promise)
    const store = useNotificationsStore()
    const pending = store.savePreferences('security', { inbox_enabled: false })
    expect(store.savingPreferences.security).toBe(true)

    patch.reject(new Error('Preference save failed'))

    await expect(pending).resolves.toBe(false)
    expect(inboxService.getInboxPreferences).not.toHaveBeenCalled()
    expect(store.preferencesError).toBe('notification.error.preferencesFailed')
    expect(store.savingPreferences.security).toBe(false)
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

  it.each(['stream first', 'stream then leave', 'http first', 'opening snapshot first'])(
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
        const leaving = order === 'stream then leave'
        if (leaving) {
          store.stopStream()
          await store.fetchSummary()
        }
        expect(store.summary).toEqual(isSnapshot || order === 'http first' ? afterRead : live)
        expect(getSummary).toHaveBeenCalledTimes(2)
        expect(getSummary.mock.calls[1]?.[0]?.signal?.aborted).toBe(false)
        refresh.resolve(afterRead)
        await expect(pending).resolves.toBe(true)
        if (order === 'http first') await emit(event)

        expect(store.streamState).toBe(leaving ? 'idle' : 'live')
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

  it.each(['single read', 'all reads'] as const)(
    'keeps the confirmed unread summary when an opening snapshot arrives after %s refreshes',
    async (action) => {
      const unread = createMessage('read-1')
      const read = { ...unread, is_read: true, read_at: '2026-03-30T01:00:00Z' }
      const beforeRead = createSummary({ total: 2, interaction: 2 })
      const afterRead = createSummary({ total: 1, interaction: 1 })
      const current = createSummary({ total: 2, interaction: 1, security: 1 })
      const revalidation = Promise.withResolvers<InboxSummary>()
      vi.mocked(inboxService.getInbox)
        .mockResolvedValueOnce({ items: [unread], has_more: false })
        .mockResolvedValue({ items: [read], has_more: false })
      vi.mocked(inboxService.markInboxRead).mockResolvedValue({
        message: read,
        summary: afterRead,
      })
      vi.mocked(inboxService.markAllInboxRead).mockResolvedValue({
        count: 1,
        summary: afterRead,
      })
      const getSummary = vi.mocked(inboxService.getInboxSummary)
      getSummary
        .mockResolvedValueOnce(beforeRead)
        .mockResolvedValueOnce(afterRead)
        .mockReturnValue(revalidation.promise)
      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      try {
        await expect(store.initialize()).resolves.toBe(true)
        const emit = await stream
        const pending =
          action === 'single read' ? store.markAsRead(unread.id) : store.markAllAsRead()
        await expect(pending).resolves.toBe(true)
        expect(store.items).toEqual([read])
        expect(store.summary).toEqual(afterRead)
        expect(store.isSummaryLoading).toBe(false)

        await emit({ event: 'snapshot', data: beforeRead })

        expect(store.summary).toEqual(afterRead)
        expect(store.unreadDisplayCount).toBe('1')
        expect(getSummary).toHaveBeenCalledTimes(3)
        expect(store.isSummaryLoading).toBe(true)
        revalidation.resolve(current)
        await flushPromises()
        expect(store.summary).toEqual(current)
        expect(store.unreadDisplayCount).toBe('2')
        expect(store.isSummaryLoading).toBe(false)
      } finally {
        store.stopStream()
        revalidation.resolve(afterRead)
        await flushPromises()
      }
    }
  )

  it('keeps a live summary when a read refresh starts before stream headers arrive', async () => {
    const unread = createMessage('unread-a')
    const read = { ...unread, is_read: true, read_at: '2026-03-30T01:00:00Z' }
    const pushed = createMessage('unread-b', { last_event_at: '2026-03-30T02:00:00Z' })
    const beforeRead = createSummary({ total: 1 })
    const afterRead = createSummary({ total: 0 })
    const live = createSummary({ total: 1 })
    const headers = Promise.withResolvers<Response>()
    const refresh = Promise.withResolvers<InboxSummary>()
    vi.mocked(inboxService.getInbox).mockResolvedValueOnce({ items: [unread], has_more: false })
    vi.mocked(inboxService.markInboxRead).mockResolvedValueOnce({
      message: read,
      summary: afterRead,
    })
    const getSummary = vi.mocked(inboxService.getInboxSummary)
    getSummary.mockResolvedValueOnce(beforeRead).mockReturnValueOnce(refresh.promise)
    apiMocks.openInboxStreamResponse.mockReturnValueOnce(headers.promise)
    const stream = mockLiveInbox()
    const store = useNotificationsStore()
    try {
      await expect(store.initialize()).resolves.toBe(true)
      expect(store.streamState).toBe('connecting')
      expect(apiMocks.openInboxStreamResponse).toHaveBeenCalledTimes(1)
      expect(apiMocks.consumeInboxStream).not.toHaveBeenCalled()

      const pending = store.markAsRead(unread.id)
      await flushPromises()
      expect(getSummary).toHaveBeenCalledTimes(2)
      expect(store.isSummaryLoading).toBe(true)
      expect(store.items).toEqual([read])
      expect(store.summary).toEqual(afterRead)

      headers.resolve(new Response('ok'))
      const emit = await stream
      expect(store.streamState).toBe('live')
      await emit({ event: 'message.created', data: pushed })
      await emit({ event: 'summary.updated', data: live })
      expect(store.summary).toEqual(live)

      refresh.resolve(afterRead)
      await expect(pending).resolves.toBe(true)

      expect(store.items).toEqual([pushed, read])
      expect.soft(store.summary).toEqual(live)
      expect.soft(store.unreadCount).toBe(1)
      expect(store.isSummaryLoading).toBe(false)
      expect(store.summaryError).toBeNull()
      expect(store.streamState).toBe('live')
    } finally {
      store.stopStream()
      headers.resolve(new Response('ok'))
      refresh.resolve(afterRead)
      await flushPromises()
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

  it('shows connecting while a manual retry refreshes an earlier live stream', async () => {
    const list = Promise.withResolvers<InboxListResponse>()
    const summary = Promise.withResolvers<InboxSummary>()
    const ready = mockLiveInbox()
    const store = useNotificationsStore()

    try {
      await expect(store.initialize()).resolves.toBe(true)
      await ready
      expect(store.streamState).toBe('live')
      const previousSignal = vi.mocked(inboxService.openInboxStreamResponse).mock.calls[0]?.[0]
        ?.signal
      expect(previousSignal).toBeInstanceOf(AbortSignal)
      expect(previousSignal?.aborted).toBe(false)

      vi.mocked(inboxService.getInbox).mockReturnValueOnce(list.promise)
      vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)
      const currentReady = mockLiveInbox()
      const pending = store.retryStream()

      expect(previousSignal?.aborted).toBe(true)
      expect(store.streamState).toBe('connecting')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)

      list.resolve({ items: [createMessage('current')], has_more: false })
      summary.resolve(createSummary({ total: 1 }))
      await expect(pending).resolves.toBe(true)
      await currentReady

      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      const currentSignal = vi.mocked(inboxService.openInboxStreamResponse).mock.calls[1]?.[0]
        ?.signal
      expect(currentSignal).toBeInstanceOf(AbortSignal)
      expect(currentSignal?.aborted).toBe(false)
    } finally {
      store.stopStream()
      list.resolve({ items: [], has_more: false })
      summary.resolve(createSummary({ total: 0 }))
      await flushPromises()
    }
  })

  it.each(['notifications', 'summary'] as const)(
    'allows retry after initial %s loading fails',
    async (failedRequest) => {
      if (failedRequest === 'notifications') {
        vi.mocked(inboxService.getInbox).mockRejectedValueOnce(new Error('List unavailable'))
      } else {
        vi.mocked(inboxService.getInboxSummary).mockRejectedValueOnce(
          new Error('Summary unavailable')
        )
      }

      const store = useNotificationsStore()
      try {
        await expect(store.initialize()).resolves.toBe(false)
        expect(store.streamState).toBe('degraded')
        expect(store.streamError).toBe('notification.error.streamDegraded')
        expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()

        const ready = mockLiveInbox()
        await expect(store.retryStream()).resolves.toBe(true)
        await ready

        expect(store.streamState).toBe('live')
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
      } finally {
        store.stopStream()
      }
    }
  )

  it.each(['initialize', 'retryStream'] as const)(
    'completes %s with the latest filter request when it replaces the first page',
    async (start) => {
      const firstPage = Promise.withResolvers<InboxListResponse>()
      const filteredPage = Promise.withResolvers<InboxListResponse>()
      vi.mocked(inboxService.getInbox)
        .mockReturnValueOnce(firstPage.promise)
        .mockReturnValueOnce(filteredPage.promise)
      const stream = mockLiveInbox()
      const store = useNotificationsStore()
      const starting = store[start]()
      const firstRequestSignal = vi.mocked(inboxService.getInbox).mock.calls[0]?.[1]?.signal

      try {
        store.setCategory('security')
        expect(firstRequestSignal?.aborted).toBe(true)
        firstPage.resolve({ items: [], has_more: false })
        await flushPromises()
        expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()

        const filteredMessage = createMessage('filtered-initial-page', { category: 'security' })
        filteredPage.resolve({ items: [filteredMessage], has_more: false })

        await expect(starting).resolves.toBe(true)
        await stream

        expect(store.items).toEqual([filteredMessage])
        expect(store.streamState).toBe('live')
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledOnce()
      } finally {
        store.stopStream()
        firstPage.resolve({ items: [], has_more: false })
        filteredPage.resolve({ items: [], has_more: false })
        await flushPromises()
      }
    }
  )

  it.each(['initialize', 'retryStream'] as const)(
    'keeps %s degraded when the replacement filter request fails',
    async (start) => {
      const firstPage = Promise.withResolvers<InboxListResponse>()
      const filteredPage = Promise.withResolvers<InboxListResponse>()
      vi.mocked(inboxService.getInbox)
        .mockReturnValueOnce(firstPage.promise)
        .mockReturnValueOnce(filteredPage.promise)
      const store = useNotificationsStore()
      const starting = store[start]()

      store.setCategory('security')
      firstPage.resolve({ items: [], has_more: false })
      filteredPage.reject(new Error('Filtered inbox unavailable'))

      await expect(starting).resolves.toBe(false)
      expect(store.streamState).toBe('degraded')
      expect(store.streamError).toBe(
        start === 'initialize' ? 'notification.error.streamDegraded' : null
      )
      expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()
      store.stopStream()
    }
  )

  it.each([
    { start: 'initialize', action: 'markAsRead', fails: false, oldFirst: true },
    { start: 'retryStream', action: 'archiveMessage', fails: false, oldFirst: false },
    { start: 'initialize', action: 'archiveMessage', fails: true, oldFirst: false },
    { start: 'retryStream', action: 'markAsRead', fails: true, oldFirst: true },
  ] as const)(
    'uses the summary refreshed by $action during $start (failure: $fails)',
    async ({ start, action, fails, oldFirst }) => {
      const original = Promise.withResolvers<InboxSummary>()
      const replacement = Promise.withResolvers<InboxSummary>()
      const getSummary = vi
        .mocked(inboxService.getInboxSummary)
        .mockReturnValueOnce(original.promise)
        .mockReturnValueOnce(replacement.promise)
      const id = action === 'markAsRead' ? 'read-1' : 'archived-1'
      vi.mocked(inboxService.getInbox).mockResolvedValueOnce({
        items: [createMessage(id)],
        has_more: false,
      })
      const store = useNotificationsStore()
      const starting = store[start]()
      try {
        await flushPromises()
        expect(store.items[0]?.id).toBe(id)
        const writing = store[action](id)
        await flushPromises()
        expect(getSummary.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
        await expect(store.fetchSummary()).resolves.toBe(false)
        expect(getSummary).toHaveBeenCalledTimes(2)

        if (oldFirst) original.resolve(createSummary({ total: 9 }))
        await flushPromises()
        expect(store.streamState).toBe('connecting')
        expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()

        const ready = fails ? null : mockLiveInbox()
        if (fails) replacement.reject(new Error('Summary unavailable'))
        else replacement.resolve(createSummary({ total: 2 }))
        await expect(writing).resolves.toBe(true)
        if (!oldFirst) original.resolve(createSummary({ total: 9 }))

        await expect(starting).resolves.toBe(!fails)
        if (ready) await ready
        expect(store.streamState).toBe(fails ? 'degraded' : 'live')
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(fails ? 0 : 1)
        expect(store.summary.total.count).toBe(fails ? 0 : 2)
        expect(store.summaryError).toBe(fails ? 'notification.error.summaryFailed' : null)
      } finally {
        store.stopStream()
        original.resolve(createSummary())
        replacement.resolve(createSummary())
        await flushPromises()
      }
    }
  )

  it('keeps the reset stream idle when an earlier retry fails late', async () => {
    const list = Promise.withResolvers<InboxListResponse>()
    const summary = Promise.withResolvers<InboxSummary>()
    vi.mocked(inboxService.getInbox).mockReturnValueOnce(list.promise)
    vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)
    const store = useNotificationsStore()
    const pending = store.retryStream()

    store.$reset()
    list.reject(new Error('Previous list request failed'))
    summary.reject(new Error('Previous summary request failed'))

    try {
      await expect(pending).resolves.toBe(false)
      expect(store.streamState).toBe('idle')
      expect(store.hasInitialized).toBe(false)
      expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()
    } finally {
      store.stopStream()
    }
  })

  it.each([
    { start: 'initialize', stop: 'stopStream', fails: false, initialized: true },
    { start: 'retryStream', stop: 'stopStream', fails: true, initialized: false },
    { start: 'initialize', stop: '$reset', fails: false, initialized: false },
  ] as const)(
    'ignores an earlier $start refresh after $stop (failure: $fails)',
    async ({ start, stop, fails, initialized }) => {
      const list = Promise.withResolvers<InboxListResponse>()
      const summary = Promise.withResolvers<InboxSummary>()
      vi.mocked(inboxService.getInbox).mockReturnValueOnce(list.promise)
      vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)
      const store = useNotificationsStore()
      const pending = store[start]()

      store[stop]()
      if (fails) {
        list.reject(new Error('Previous list request failed'))
        summary.reject(new Error('Previous summary request failed'))
      } else {
        list.resolve({ items: [createMessage('previous')], has_more: false })
        summary.resolve(createSummary({ total: 1 }))
      }

      try {
        await expect(pending).resolves.toBe(false)
        expect(store.streamState).toBe('idle')
        expect(store.streamError).toBeNull()
        expect(inboxService.openInboxStreamResponse).not.toHaveBeenCalled()
        expect(store.hasInitialized).toBe(initialized)
      } finally {
        store.stopStream()
      }
    }
  )

  it.each([
    { previousStart: 'initialize', currentStart: 'retryStream' },
    { previousStart: 'retryStream', currentStart: 'initialize' },
  ] as const)(
    'keeps the newer $currentStart live when an earlier $previousStart finishes late',
    async ({ previousStart, currentStart }) => {
      const previousList = Promise.withResolvers<InboxListResponse>()
      const previousSummary = Promise.withResolvers<InboxSummary>()
      const currentMessage = createMessage('current')
      const currentSummary = createSummary({ total: 2 })
      vi.mocked(inboxService.getInbox)
        .mockReturnValueOnce(previousList.promise)
        .mockResolvedValueOnce({ items: [currentMessage], has_more: false })
      vi.mocked(inboxService.getInboxSummary)
        .mockReturnValueOnce(previousSummary.promise)
        .mockResolvedValueOnce(currentSummary)
      const ready = mockLiveInbox()
      const store = useNotificationsStore()
      const previous = store[previousStart]()

      try {
        await expect(store[currentStart]()).resolves.toBe(true)
        await ready
        expect(store.streamState).toBe('live')
        const currentSignal = vi.mocked(inboxService.openInboxStreamResponse).mock.calls[0]?.[0]
          ?.signal

        previousList.resolve({ items: [createMessage('previous')], has_more: false })
        previousSummary.resolve(createSummary({ total: 9 }))
        await expect(previous).resolves.toBe(false)
        await flushPromises()

        expect(store.streamState).toBe('live')
        expect(store.streamError).toBeNull()
        expect(store.hasInitialized).toBe(true)
        expect(store.items).toEqual([currentMessage])
        expect(store.summary).toEqual(currentSummary)
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
        expect(currentSignal).toBeInstanceOf(AbortSignal)
        expect(currentSignal?.aborted).toBe(false)
      } finally {
        store.stopStream()
        previousList.resolve({ items: [], has_more: false })
        previousSummary.resolve(createSummary({ total: 0 }))
        await previous
      }
    }
  )

  it('waits for a read refresh replacing the summary during automatic reconnect', async () => {
    vi.useFakeTimers()
    const previous = Promise.withResolvers<InboxSummary>()
    const current = Promise.withResolvers<InboxSummary>()
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Initial stream failed'))
    const store = useNotificationsStore()
    try {
      await store.initialize()
      await flushPromises()
      vi.mocked(inboxService.getInboxSummary)
        .mockReturnValueOnce(previous.promise)
        .mockReturnValueOnce(current.promise)
      await vi.advanceTimersByTimeAsync(1_000)
      const ready = mockLiveInbox()
      const read = store.markAsRead('read-1')
      await flushPromises()
      previous.resolve(createSummary({ total: 9 }))
      await flushPromises()
      const callsBeforeRead = apiMocks.openInboxStreamResponse.mock.calls.length

      current.resolve(createSummary({ total: 2 }))
      await read
      const emit = await ready
      await emit({ event: 'snapshot', data: createSummary({ total: 3 }) })
      expect(callsBeforeRead).toBe(1)
      expect(store.unreadCount).toBe(3)
      expect(store.streamState).toBe('live')
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
    } finally {
      store.stopStream()
    }
  })

  it('stops the active stream and its idle timer when the store is disposed', async () => {
    vi.useFakeTimers()
    const store = useNotificationsStore()
    const ready = mockLiveInbox()
    await store.initialize()
    await ready
    const signal = vi.mocked(inboxService.openInboxStreamResponse).mock.calls[0]?.[0]?.signal

    store.$dispose()
    expect(signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the new live stream when a stopped reconnect refresh finishes late', async () => {
    vi.useFakeTimers()
    const previousList = Promise.withResolvers<InboxListResponse>()
    const previousSummary = Promise.withResolvers<InboxSummary>()
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Initial stream failed'))
    const store = useNotificationsStore()

    try {
      await expect(store.initialize()).resolves.toBe(true)
      await flushPromises()
      expect(store.streamState).toBe('reconnecting')
      vi.mocked(inboxService.getInbox).mockReturnValueOnce(previousList.promise)
      vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(previousSummary.promise)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(inboxService.getInbox).toHaveBeenCalledTimes(2)
      expect(inboxService.getInboxSummary).toHaveBeenCalledTimes(2)

      store.stopStream()
      const ready = mockLiveInbox()
      await expect(store.initialize()).resolves.toBe(true)
      await ready
      expect(store.streamState).toBe('live')
      const currentSignal = vi.mocked(inboxService.openInboxStreamResponse).mock.calls[1]?.[0]
        ?.signal

      previousList.resolve({ items: [createMessage('previous')], has_more: false })
      previousSummary.resolve(createSummary({ total: 9 }))
      await flushPromises()

      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      expect(store.streamState).toBe('live')
      expect(store.streamError).toBeNull()
      expect(currentSignal).toBeInstanceOf(AbortSignal)
      expect(currentSignal?.aborted).toBe(false)
    } finally {
      store.stopStream()
      previousList.resolve({ items: [], has_more: false })
      previousSummary.resolve(createSummary({ total: 0 }))
      await flushPromises()
    }
  })

  it('cancels the scheduled reconnect before a manual retry starts refreshing', async () => {
    vi.useFakeTimers()
    const list = Promise.withResolvers<InboxListResponse>()
    const summary = Promise.withResolvers<InboxSummary>()
    apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Initial stream failed'))
    const store = useNotificationsStore()

    try {
      await expect(store.initialize()).resolves.toBe(true)
      await flushPromises()
      expect(store.streamState).toBe('reconnecting')
      vi.mocked(inboxService.getInbox).mockReturnValueOnce(list.promise)
      vi.mocked(inboxService.getInboxSummary).mockReturnValueOnce(summary.promise)
      const ready = mockLiveInbox()
      const pending = store.retryStream()
      await vi.advanceTimersByTimeAsync(1_000)
      const callsWhileRetryPending = {
        list: vi.mocked(inboxService.getInbox).mock.calls.length,
        summary: vi.mocked(inboxService.getInboxSummary).mock.calls.length,
        stream: vi.mocked(inboxService.openInboxStreamResponse).mock.calls.length,
      }

      list.resolve({ items: [createMessage('current')], has_more: false })
      summary.resolve(createSummary({ total: 1 }))
      const result = await pending
      await flushPromises()

      expect(callsWhileRetryPending).toEqual({ list: 2, summary: 2, stream: 1 })
      expect(result).toBe(true)
      await ready
      expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
      expect(store.streamState).toBe('live')
    } finally {
      store.stopStream()
      list.resolve({ items: [], has_more: false })
      summary.resolve(createSummary({ total: 0 }))
      await flushPromises()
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

  it.each(['notifications', 'summary'] as const)(
    'retries a failed automatic %s refresh before reopening the stream',
    async (failedRequest) => {
      vi.useFakeTimers()
      const previous = createMessage('previous')
      const missed = createMessage('missed', { last_event_at: '2026-03-30T01:00:00Z' })
      const initialPage = { items: [previous], has_more: false }
      const initialSummary = createSummary({ total: 1 })
      const recoveredSummary = createSummary({ total: 2 })
      const getInbox = vi.mocked(inboxService.getInbox)
      getInbox
        .mockResolvedValue({ items: [previous, missed], has_more: false })
        .mockResolvedValueOnce(initialPage)
      const getSummary = vi.mocked(inboxService.getInboxSummary)
      getSummary.mockResolvedValue(recoveredSummary).mockResolvedValueOnce(initialSummary)
      if (failedRequest === 'notifications') {
        getInbox.mockRejectedValueOnce(new Error('Reconnect list unavailable'))
        getSummary.mockResolvedValueOnce(initialSummary)
      } else {
        getInbox.mockResolvedValueOnce(initialPage)
        getSummary.mockRejectedValueOnce(new Error('Reconnect summary unavailable'))
      }
      apiMocks.consumeInboxStream.mockRejectedValueOnce(new Error('Initial stream failed'))
      const ready = mockLiveInbox()
      const store = useNotificationsStore()

      try {
        await expect(store.initialize()).resolves.toBe(true)
        await flushPromises()
        expect(store.streamState).toBe('reconnecting')
        await vi.advanceTimersByTimeAsync(999)
        expect(getInbox).toHaveBeenCalledTimes(1)
        expect(getSummary).toHaveBeenCalledTimes(1)
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)

        await vi.advanceTimersByTimeAsync(1)
        expect(getInbox).toHaveBeenCalledTimes(2)
        expect(getSummary).toHaveBeenCalledTimes(2)
        expect.soft(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
        expect.soft(store.streamState).toBe('reconnecting')
        expect(store.items).toEqual([previous])
        expect(failedRequest === 'notifications' ? store.error : store.summaryError).not.toBeNull()

        await vi.advanceTimersByTimeAsync(1_999)
        expect(getInbox).toHaveBeenCalledTimes(2)
        expect(getSummary).toHaveBeenCalledTimes(2)
        expect.soft(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)
        const emit = await ready
        await emit({ event: 'heartbeat', data: null })

        expect.soft(getInbox).toHaveBeenCalledTimes(3)
        expect.soft(getSummary).toHaveBeenCalledTimes(3)
        expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
        expect(store.streamState).toBe('live')
        expect.soft(store.items).toEqual([missed, previous])
        expect.soft(store.summary).toEqual(recoveredSummary)
        expect.soft(store.error).toBeNull()
        expect.soft(store.summaryError).toBeNull()
      } finally {
        store.stopStream()
      }
    }
  )

  it.each(['notifications', 'summary'] as const)(
    'stops automatic retries after repeated %s refresh failures without reopening the stream',
    async (failedRequest) => {
      vi.useFakeTimers()
      const previous = createMessage('previous')
      const initialPage = { items: [previous], has_more: false }
      const initialSummary = createSummary({ total: 1 })
      const getInbox = vi.mocked(inboxService.getInbox)
      const getSummary = vi.mocked(inboxService.getInboxSummary)
      getInbox.mockResolvedValue(initialPage)
      getSummary.mockResolvedValue(initialSummary)
      if (failedRequest === 'notifications') {
        getInbox
          .mockRejectedValue(new Error('Reconnect list unavailable'))
          .mockResolvedValueOnce(initialPage)
      } else {
        getSummary
          .mockRejectedValue(new Error('Reconnect summary unavailable'))
          .mockResolvedValueOnce(initialSummary)
      }
      apiMocks.consumeInboxStream
        .mockImplementation(
          (_response, { signal }) =>
            new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true })
            )
        )
        .mockRejectedValueOnce(new Error('Initial stream failed'))
      const store = useNotificationsStore()

      try {
        await expect(store.initialize()).resolves.toBe(true)
        await flushPromises()
        await vi.advanceTimersByTimeAsync(31_000)

        expect.soft(store.streamState).toBe('degraded')
        expect.soft(store.streamError).toBe('notification.error.streamDegraded')
        expect.soft(getInbox).toHaveBeenCalledTimes(6)
        expect.soft(getSummary).toHaveBeenCalledTimes(6)
        expect.soft(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
        expect(store.items).toEqual([previous])
        expect(failedRequest === 'notifications' ? store.error : store.summaryError).not.toBeNull()
        expect.soft(vi.getTimerCount()).toBe(0)

        await vi.advanceTimersByTimeAsync(60_000)
        expect.soft(store.streamState).toBe('degraded')
        expect.soft(getInbox).toHaveBeenCalledTimes(6)
        expect.soft(getSummary).toHaveBeenCalledTimes(6)
        expect.soft(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(1)
      } finally {
        store.stopStream()
      }
    }
  )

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

  it.each(['stop', 'retry'] as const)(
    'cancels a delivered but unread inbox response on %s',
    async (action) => {
      const delivery = Promise.withResolvers<Response>()
      vi.mocked(inboxService.openInboxStreamResponse).mockReturnValueOnce(delivery.promise)
      const cancel = vi.fn()
      const response = new Response(new ReadableStream<Uint8Array>({ cancel }))
      const store = useNotificationsStore()

      try {
        await store.initialize()
        expect(store.streamState).toBe('connecting')
        // Headers have arrived, but the store has not resumed to attach the reader yet.
        delivery.resolve(response)
        if (action === 'retry') {
          const ready = mockLiveInbox()
          await store.retryStream()
          await ready
        } else {
          store.stopStream()
        }
        await flushPromises()

        expect(cancel).toHaveBeenCalledOnce()
        expect(apiMocks.consumeInboxStream).toHaveBeenCalledTimes(action === 'retry' ? 1 : 0)
        expect(store.streamState).toBe(action === 'retry' ? 'live' : 'idle')
        expect(store.streamError).toBeNull()
      } finally {
        store.stopStream()
      }
    }
  )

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
