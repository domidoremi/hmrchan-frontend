import { computed, ref, shallowReactive, shallowRef, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import { ApiError, type RequestConfig } from '@/api/client'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { publicIdKey } from '@/types/publicId'
import { readFeedCursor } from '@/utils/feedPagination'
import {
  consumeInboxStream,
  inboxService,
  type InboxBulkActionResponse,
  type InboxCategory,
  type InboxMessage,
  type InboxMessageActionResponse,
  type InboxPreference,
  type InboxPreferencesResponse,
  type InboxStatus,
  type InboxStreamEvent,
  type InboxSummary,
} from '@/api/inboxService'
import {
  createDefaultPreferences,
  createEmptySummary,
  formatCappedCount,
  normalizeSummary,
} from './notificationsModel'

type InboxCategoryFilter = InboxCategory | 'all'
type NotificationStreamState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'degraded'
type InboxRowSource = 'first-page' | 'continuation' | 'stream' | 'action'
type InboxBulkAction = 'markAllAsRead' | 'archiveRead'
type InboxMessageAction = 'read' | 'archive'
type InboxWrite = (
  config: RequestConfig
) => Promise<InboxMessageActionResponse | InboxBulkActionResponse>

const PAGE_LIMIT = 20
// A refresh may re-read several pages, but a reconnect must not replay an unbounded history.
const REFRESH_PAGE_LIMIT = 50
const MAX_REFRESH_PAGES = 6
const CONFIRMED_MESSAGE_CACHE_LIMIT = 300
const MAX_STREAM_RECONNECT_ATTEMPTS = 5
const STREAM_RECONNECT_BASE_DELAY = 1_000
const STREAM_RECONNECT_MAX_DELAY = 30_000
const STREAM_INITIAL_HEAD_START = 150
const STREAM_IDLE_TIMEOUT = 75_000 // The server sends a heartbeat every 25 seconds.

function isUncertainWrite(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.status === 0 || error.status === 408 || (error.status >= 500 && error.status < 600))
  )
}

// A sparse list may omit other categories; ambiguous or incomplete rows cannot confirm a save.
function confirmedPreference(
  response: InboxPreferencesResponse | undefined,
  category: InboxCategory,
  expected?: Pick<InboxPreference, 'inbox_enabled' | 'email_enabled'>
) {
  if (!Array.isArray(response?.items)) return null
  const matches = response.items.filter((item) => item?.category === category)
  if (!matches.length) return undefined
  const row = matches[0]
  if (
    matches.length !== 1 ||
    typeof row?.inbox_enabled !== 'boolean' ||
    typeof row.email_enabled !== 'boolean' ||
    (row.email_enabled && !row.inbox_enabled) ||
    (expected &&
      (row.inbox_enabled !== expected.inbox_enabled ||
        row.email_enabled !== expected.email_enabled))
  ) {
    return null
  }
  return row
}

function compareInboxMessages(a: InboxMessage, b: InboxMessage): number {
  const dateDiff = new Date(b.last_event_at).getTime() - new Date(a.last_event_at).getTime()
  if (dateDiff !== 0) return dateDiff
  return b.id.localeCompare(a.id)
}

function sortInboxMessages(items: InboxMessage[]): InboxMessage[] {
  return [...items].sort(compareInboxMessages)
}

function preferInboxMessage(
  current: InboxMessage | undefined,
  incoming: InboxMessage
): InboxMessage {
  if (!current) return incoming
  if (Boolean(current.archived_at) !== Boolean(incoming.archived_at)) {
    return current.archived_at ? current : incoming
  }

  // Aggregation can reopen a row; reading it does not advance its generation.
  if (current.aggregate_count !== incoming.aggregate_count) {
    return current.aggregate_count > incoming.aggregate_count ? current : incoming
  }
  if (current.is_read !== incoming.is_read) return current.is_read ? current : incoming
  return Date.parse(current.updated_at) > Date.parse(incoming.updated_at) ? current : incoming
}

export const useNotificationsStore = defineStore('notifications', () => {
  const items = shallowRef<InboxMessage[]>([])
  const nextCursor = ref<string | null>(null)
  let seenCursors = new Set<string>()
  let refreshPages = 0
  let retryWindow = false
  const hasMore = ref(false)
  const isLoading = ref(false)
  const isSummaryLoading = ref(false)
  const isPreferencesLoading = ref(false)
  const error = ref<string | null>(null)
  const summaryError = ref<string | null>(null)
  const preferencesError = ref<string | null>(null)
  const streamError = ref<string | null>(null)
  const streamState = ref<NotificationStreamState>('idle')
  const status = ref<InboxStatus>('all')
  const category = ref<InboxCategoryFilter>('all')
  const summary = ref<InboxSummary>(createEmptySummary())
  const preferences = ref<InboxPreference[]>(createDefaultPreferences())
  const preferencesLoaded = ref(false)
  const unconfirmedPreferences = ref<InboxCategory[]>([])
  const hasInitialized = ref(false)
  const savingPreferences = ref<Record<InboxCategory, boolean>>({
    interaction: false,
    security: false,
    system: false,
  })

  let fetchNotificationsController: AbortController | null = null
  let fetchNotificationsToken = 0
  let streamRowsDuringFirstPage: Map<string, InboxMessage> | null = null
  // A replacement read must still reconcile a bulk receipt and any subsequent live rows.
  let rowsSinceBulk: Map<string, InboxMessage> | null = null
  let fetchSummaryController: AbortController | null = null
  let fetchSummaryToken = 0
  let fetchPreferencesController: AbortController | null = null
  let fetchPreferencesToken = 0
  const unverifiedPreferences = new Set<InboxCategory>()
  let streamController: AbortController | null = null
  let streamConnectionToken = 0
  let streamLifecycleToken = 0
  let streamReconnectTimer: ReturnType<typeof setTimeout> | null = null
  let streamIdleTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectAttempts = 0
  let shouldKeepStreamAlive = false
  let waitingForStreamRetry = false
  let waitingForInitialRead = false
  let writeSession = new AbortController()
  const pendingMessageActions = shallowReactive(new Map<string, Promise<boolean>>())
  const pendingBulkAction = shallowRef<{ kind: InboxBulkAction; request: Promise<boolean> } | null>(
    null
  )
  const activeBulkAction = computed(() => pendingBulkAction.value?.kind ?? null)
  let summaryRevision = 0
  let appliedSummaryRevision = 0
  let liveSummaryRevision = 0
  // Keep confirmed updates available even when the active filter removes their row.
  const confirmedMessages = new Map<string, InboxMessage>()

  const unreadCount = computed(() => summary.value.total.count)
  const unreadDisplayCount = computed(() =>
    formatCappedCount(summary.value.total.count, summary.value.total.is_capped)
  )
  const hasUnread = computed(() => unreadCount.value > 0)
  const hasArchivableReadItems = computed(() =>
    items.value.some((item) => !item.archived_at && item.is_read)
  )
  const preferencesByCategory = computed<Record<InboxCategory, InboxPreference>>(() => {
    const record: Record<InboxCategory, InboxPreference> = {
      interaction: { category: 'interaction', inbox_enabled: true, email_enabled: false },
      security: { category: 'security', inbox_enabled: true, email_enabled: true },
      system: { category: 'system', inbox_enabled: true, email_enabled: true },
    }

    for (const item of preferences.value) {
      record[item.category] = item
    }

    return record
  })

  function matchesCurrentFilters(item: InboxMessage): boolean {
    const statusMatch =
      status.value === 'all'
        ? !item.archived_at
        : status.value === 'unread'
          ? !item.archived_at && !item.is_read
          : Boolean(item.archived_at)

    const categoryMatch = category.value === 'all' ? true : item.category === category.value
    return statusMatch && categoryMatch
  }

  function clearReconnectTimer() {
    if (streamReconnectTimer) {
      clearTimeout(streamReconnectTimer)
      streamReconnectTimer = null
    }
  }

  function abortFetchNotifications() {
    streamRowsDuringFirstPage = null
    fetchNotificationsController?.abort()
    fetchNotificationsController = null
  }

  function abortFetchSummary() {
    fetchSummaryController?.abort()
    fetchSummaryController = null
  }

  function abortFetchPreferences() {
    fetchPreferencesController?.abort()
    fetchPreferencesController = null
  }

  function abortStream() {
    clearTimeout(streamIdleTimer)
    streamController?.abort()
    streamController = null
  }

  function rememberConfirmedMessage(message: InboxMessage) {
    const key = publicIdKey(message.id)
    confirmedMessages.delete(key)
    confirmedMessages.set(key, message)
    if (confirmedMessages.size > CONFIRMED_MESSAGE_CACHE_LIMIT) {
      const oldest = confirmedMessages.keys().next().value
      if (oldest !== undefined) confirmedMessages.delete(oldest)
    }
  }

  function applyInboxRows(nextItems: InboxMessage[], source: InboxRowSource) {
    const visible = new Map(items.value.map((item) => [publicIdKey(item.id), item]))
    const previousIds = source === 'continuation' ? new Set(visible.keys()) : undefined
    const merged = source === 'first-page' ? new Map<string, InboxMessage>() : visible
    for (const item of nextItems) {
      const key = publicIdKey(item.id)
      const previous = merged.get(key) ?? visible.get(key)
      const confirmed = confirmedMessages.get(key)
      const current = confirmed ? preferInboxMessage(previous, confirmed) : previous
      // Keep the existing DOM key and action target when another transport changes UUID casing.
      const incoming = current && current.id !== item.id ? { ...item, id: current.id } : item
      const row = preferInboxMessage(current, incoming)
      if (source === 'stream') {
        if (row !== incoming) continue
        if (streamRowsDuringFirstPage) {
          const previousEvent = streamRowsDuringFirstPage.get(key)
          streamRowsDuringFirstPage.set(key, preferInboxMessage(previousEvent, row))
        }
      }
      if (confirmed || source === 'action' || row.is_read || row.archived_at) {
        rememberConfirmedMessage(row)
      }
      if (source !== 'action' || visible.has(key)) merged.set(key, row)
    }

    const nextVisible = sortInboxMessages([...merged.values()].filter(matchesCurrentFilters))
    items.value = nextVisible
    return (
      previousIds &&
      new Set(nextVisible.map(({ id }) => id).filter((id) => !previousIds.has(publicIdKey(id))))
    )
  }

  function setSummary(nextSummary: InboxSummary, sourceRevision = ++summaryRevision) {
    appliedSummaryRevision = Math.max(appliedSummaryRevision, sourceRevision)
    summary.value = normalizeSummary(nextSummary)
    summaryError.value = null
  }

  async function fetchNotificationPage(
    reset: boolean,
    { preserveOnError = false, keepWindow = false } = {}
  ): Promise<ReadonlySet<string> | null> {
    if (reset) {
      abortFetchNotifications()
    } else if (isLoading.value || !hasMore.value || !nextCursor.value) {
      return null
    }

    const controller = new AbortController()
    fetchNotificationsController = controller
    const requestToken = ++fetchNotificationsToken
    const streamedRows = reset ? (rowsSinceBulk ?? new Map<string, InboxMessage>()) : null
    const restoring = reset && keepWindow && refreshPages > 0 && hasInitialized.value
    const preserveLoadedPage = reset && preserveOnError && hasInitialized.value && !rowsSinceBulk
    streamRowsDuringFirstPage = streamedRows
    isLoading.value = true
    if (!preserveLoadedPage) error.value = null

    if (reset && !preserveLoadedPage && !restoring) {
      refreshPages = 0
      retryWindow = false
      seenCursors.clear()
      nextCursor.value = null
      hasMore.value = false
    }

    try {
      // Rebuild from fresh cursors. Do not commit any part of a window until all reads succeed.
      const limit = restoring ? REFRESH_PAGE_LIMIT : PAGE_LIMIT
      const pages = restoring ? refreshPages : 1
      let next = reset ? null : nextCursor.value
      const cursors = reset ? new Set<string>() : seenCursors
      const nextItems: InboxMessage[] = []
      for (let page = 0; page < pages; page++) {
        const response = await inboxService.getInbox(
          { limit, cursor: next, category: category.value, status: status.value },
          { signal: controller.signal, skipErrorToast: true }
        )
        if (controller.signal.aborted || requestToken !== fetchNotificationsToken) return null
        next = readFeedCursor(response, cursors)
        nextItems.push(...response.items)
        if (!next) break
        cursors.add(next)
      }
      if (streamedRows) nextItems.push(...streamedRows.values())
      const addedIds = applyInboxRows(nextItems, reset ? 'first-page' : 'continuation')
      if (reset) rowsSinceBulk = null
      // Only a user continuation expands the window. Leave room for new arrivals; do not
      // grow on each reconnect or shrink when a read removes a row from the unread filter.
      if (!reset) {
        refreshPages = Math.min(
          MAX_REFRESH_PAGES,
          Math.floor(items.value.length / REFRESH_PAGE_LIMIT) + 1
        )
      }
      retryWindow = false
      seenCursors = cursors
      if (!next) seenCursors.clear()
      nextCursor.value = next
      hasMore.value = next !== null
      hasInitialized.value = true
      error.value = null
      return addedIds ?? new Set<string>()
    } catch {
      if (controller.signal.aborted || requestToken !== fetchNotificationsToken) return null
      if (preserveLoadedPage) return null
      retryWindow = restoring
      if (streamedRows && rowsSinceBulk) {
        items.value = items.value.filter(({ id }) => streamedRows.has(publicIdKey(id)))
        rowsSinceBulk = null
      }
      error.value = 'notification.error.fetchFailed'
      return null
    } finally {
      if (requestToken === fetchNotificationsToken) {
        if (fetchNotificationsController === controller) {
          fetchNotificationsController = null
          streamRowsDuringFirstPage = null
        }
        isLoading.value = false
        startStreamWhenReady()
      }
    }
  }

  async function fetchNotifications(reset = false): Promise<boolean> {
    return (await fetchNotificationPage(reset)) !== null
  }

  async function refreshVisibleNotifications() {
    return (await fetchNotificationPage(true, { keepWindow: true })) !== null
  }

  async function fetchSummary(force = false): Promise<boolean> {
    if (isSummaryLoading.value && !force) {
      return false
    }
    if (force) {
      abortFetchSummary()
    }

    const controller = new AbortController()
    fetchSummaryController = controller
    const requestToken = ++fetchSummaryToken
    const requestRevision = ++summaryRevision
    const liveSummaryAtStart = liveSummaryRevision
    isSummaryLoading.value = true
    summaryError.value = null

    try {
      const response = await inboxService.getInboxSummary({
        signal: controller.signal,
        skipErrorToast: true,
      })

      if (controller.signal.aborted || requestToken !== fetchSummaryToken) return false
      // Shared reads can outlive the stream. Only summary.updated, not its opening snapshot, takes priority.
      if (liveSummaryRevision === liveSummaryAtStart) setSummary(response, requestRevision)
      return true
    } catch {
      if (controller.signal.aborted || requestToken !== fetchSummaryToken) return false
      if (liveSummaryRevision === liveSummaryAtStart) {
        summaryError.value = 'notification.error.summaryFailed'
      }
      return false
    } finally {
      if (requestToken === fetchSummaryToken) {
        isSummaryLoading.value = false
        if (fetchSummaryController === controller) {
          fetchSummaryController = null
        }
        startStreamWhenReady()
      }
    }
  }

  async function fetchPreferences(force = false): Promise<boolean> {
    // A full refresh must not replace a category while its PATCH is settling.
    if (Object.values(savingPreferences.value).some(Boolean)) return false
    if (preferencesLoaded.value && !preferencesError.value && !force) {
      return true
    }
    if (isPreferencesLoading.value && !force) {
      return false
    }
    if (force) {
      abortFetchPreferences()
    }

    const controller = new AbortController()
    fetchPreferencesController = controller
    const requestToken = ++fetchPreferencesToken
    isPreferencesLoading.value = true
    preferencesError.value = null

    try {
      const response = await inboxService.getInboxPreferences({
        signal: controller.signal,
        skipErrorToast: true,
        cache: 'no-store',
      })

      if (controller.signal.aborted || requestToken !== fetchPreferencesToken) return false
      const next = { ...preferencesByCategory.value }
      for (const category of ['interaction', 'security', 'system'] as const) {
        const row = confirmedPreference(response, category)
        if (row) next[category] = row
        else if (row === null || unverifiedPreferences.has(category)) {
          preferencesError.value = 'common.loadingFailed'
          return false
        }
      }
      preferences.value = Object.values(next)
      unverifiedPreferences.clear()
      preferencesLoaded.value = true
      unconfirmedPreferences.value = []
      return true
    } catch {
      if (controller.signal.aborted || requestToken !== fetchPreferencesToken) return false
      preferencesError.value = 'common.loadingFailed'
      return false
    } finally {
      if (requestToken === fetchPreferencesToken) {
        isPreferencesLoading.value = false
        if (fetchPreferencesController === controller) {
          fetchPreferencesController = null
        }
      }
    }
  }

  async function savePreferences(
    inboxCategory: InboxCategory,
    patch: {
      inbox_enabled?: boolean
      email_enabled?: boolean
    }
  ): Promise<boolean> {
    if (
      !preferencesLoaded.value ||
      unverifiedPreferences.has(inboxCategory) ||
      isPreferencesLoading.value ||
      savingPreferences.value[inboxCategory]
    ) {
      return false
    }
    const { signal } = writeSession
    const current = preferencesByCategory.value[inboxCategory]
    const inboxEnabled =
      patch.inbox_enabled ?? (patch.email_enabled === true || current.inbox_enabled)
    const normalized = {
      inbox_enabled: inboxEnabled,
      email_enabled: inboxEnabled && (patch.email_enabled ?? current.email_enabled),
    }
    let verifying = false
    savingPreferences.value[inboxCategory] = true
    preferencesError.value = unverifiedPreferences.size
      ? 'notification.error.preferencesUnconfirmed'
      : null

    try {
      const config = { signal, skipErrorToast: true }
      const receipt = await inboxService
        .patchInboxPreferences({ [inboxCategory]: normalized }, config)
        .catch((error: unknown) => {
          if (!isUncertainWrite(error)) throw error
          return undefined
        })
      if (signal.aborted) return false
      let confirmed = confirmedPreference(receipt, inboxCategory, normalized)
      if (!confirmed) {
        verifying = true
        const verification = await inboxService.getInboxPreferences({
          ...config,
          cache: 'no-store',
        })
        if (signal.aborted) return false
        confirmed = confirmedPreference(verification, inboxCategory, normalized)
        if (!confirmed) throw new Error('Unconfirmed notification preference after save')
      }

      // Other categories in the response may predate their own successful saves.
      preferences.value = Object.values({
        ...preferencesByCategory.value,
        [inboxCategory]: confirmed,
      })
      return true
    } catch {
      if (!signal.aborted) {
        if (verifying) unverifiedPreferences.add(inboxCategory)
        unconfirmedPreferences.value = [...unverifiedPreferences]
        preferencesError.value = unverifiedPreferences.size
          ? 'notification.error.preferencesUnconfirmed'
          : 'notification.error.preferencesFailed'
      }
      return false
    } finally {
      if (!signal.aborted) savingPreferences.value[inboxCategory] = false
    }
  }

  function setStatus(nextStatus: InboxStatus) {
    if (status.value === nextStatus) return
    status.value = nextStatus
    resetFilteredList()
  }

  function setCategory(nextCategory: InboxCategoryFilter) {
    if (category.value === nextCategory) return
    category.value = nextCategory
    resetFilteredList()
  }

  function resetFilteredList() {
    // Rows from the old filter must not remain actionable during the new request.
    rowsSinceBulk = null
    items.value = []
    hasInitialized.value = false
    if (!waitingForInitialRead) void fetchNotifications(true)
  }

  async function loadMore(): Promise<boolean> {
    return (await loadMoreWithAddedIds()) !== null
  }

  function loadMoreWithAddedIds(reset = false): Promise<ReadonlySet<string> | null> {
    if (isLoading.value) return Promise.resolve(null)
    return fetchNotificationPage(reset || retryWindow, { keepWindow: retryWindow })
  }

  function messageActionKey(kind: InboxMessageAction, id: string, aggregateCount?: number) {
    // New events can reopen a read notification. Archiving applies to the entire row.
    const key = publicIdKey(id)
    return kind === 'read' ? `read:${aggregateCount}:${key}` : `archive:${key}`
  }

  function isMessageActionPending(message: InboxMessage, kind: InboxMessageAction) {
    return pendingMessageActions.has(messageActionKey(kind, message.id, message.aggregate_count))
  }

  function runMessageAction(kind: InboxMessageAction, id: string, action: InboxWrite) {
    const generation =
      kind === 'read'
        ? items.value.find((row) => publicIdKey(row.id) === publicIdKey(id))?.aggregate_count
        : undefined
    const key = messageActionKey(kind, id, generation)
    const pending = pendingMessageActions.get(key)
    if (pending) return pending

    const request = applyInboxAction(action, kind === 'archive').finally(() => {
      if (pendingMessageActions.get(key) === request) pendingMessageActions.delete(key)
    })
    pendingMessageActions.set(key, request)
    return request
  }

  function markAsRead(messageId: string): Promise<boolean> {
    return runMessageAction('read', messageId, (config) =>
      inboxService.markInboxRead(messageId, config)
    )
  }

  function runBulkAction(kind: InboxBulkAction, action: InboxWrite): Promise<boolean> {
    // Writes outlive the inbox view. Keep both actions locked through the receipt refresh.
    const pending = pendingBulkAction.value
    if (pending) return pending.kind === kind ? pending.request : Promise.resolve(false)

    const request = applyInboxAction(action).finally(() => {
      if (pendingBulkAction.value?.request === request) pendingBulkAction.value = null
    })
    pendingBulkAction.value = { kind, request }
    return request
  }

  function markAllAsRead(): Promise<boolean> {
    return runBulkAction('markAllAsRead', inboxService.markAllInboxRead)
  }

  function archiveMessage(messageId: string): Promise<boolean> {
    return runMessageAction('archive', messageId, (config) =>
      inboxService.archiveInboxMessage(messageId, config)
    )
  }

  function archiveRead(): Promise<boolean> {
    return runBulkAction('archiveRead', inboxService.archiveReadInboxMessages)
  }

  async function applyInboxAction(action: InboxWrite, refreshList = true): Promise<boolean> {
    const { signal } = writeSession
    const summaryAtStart = ++summaryRevision
    const streamActiveAtStart = shouldKeepStreamAlive
    try {
      const response = await action({ signal, skipErrorToast: true })
      if (signal.aborted) return false

      if ('message' in response) applyInboxRows([response.message], 'action')
      else {
        // Bulk receipts contain no individual rows. Restart at the first page.
        refreshPages = 0
        rowsSinceBulk = new Map()
      }
      // Only reads started after this write and intervening updates supersede its acknowledgement.
      if (appliedSummaryRevision < summaryAtStart) setSummary(response.summary)

      if (refreshList && (!streamActiveAtStart || shouldKeepStreamAlive)) {
        await Promise.all([refreshVisibleNotifications(), fetchSummary(true)])
      } else {
        await fetchSummary(true)
      }
      return !signal.aborted
    } catch (error) {
      if (!signal.aborted && isUncertainWrite(error)) {
        // A snapshot can refresh the inbox, but it cannot acknowledge the original write.
        await Promise.all([
          fetchNotificationPage(true, { preserveOnError: true, keepWindow: true }),
          fetchSummary(true),
        ])
      }
      return false
    }
  }

  function handleStreamEvent(event: InboxStreamEvent) {
    switch (event.event) {
      case 'snapshot':
      case 'summary.updated':
        if (event.event === 'summary.updated') liveSummaryRevision += 1
        setSummary(event.data)
        break
      case 'message.created':
      case 'message.updated':
        applyInboxRows([event.data], 'stream')
        break
      case 'heartbeat':
        break
    }
  }

  function scheduleReconnect(errorKey = 'notification.error.streamFailed') {
    clearReconnectTimer()

    if (!shouldKeepStreamAlive) {
      streamState.value = 'idle'
      return
    }

    if (reconnectAttempts >= MAX_STREAM_RECONNECT_ATTEMPTS) {
      streamState.value = 'degraded'
      streamError.value = 'notification.error.streamDegraded'
      return
    }

    streamState.value = 'reconnecting'
    streamError.value = errorKey

    const delay = Math.min(
      STREAM_RECONNECT_BASE_DELAY * 2 ** reconnectAttempts,
      STREAM_RECONNECT_MAX_DELAY
    )
    reconnectAttempts += 1

    const lifecycleToken = streamLifecycleToken
    streamReconnectTimer = setTimeout(() => {
      if (lifecycleToken !== streamLifecycleToken) return
      void openStreamConnection(true)
    }, delay)
  }

  async function catchUpAfterDisconnect(signal: AbortSignal) {
    const results = Promise.all([refreshVisibleNotifications(), fetchSummary(true)])
    const page = fetchNotificationsController
    const summary = fetchSummaryController
    const abort = () => {
      page?.abort()
      summary?.abort()
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const [listReady, summaryReady] = await results
      return listReady && summaryReady
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  async function openStreamConnection(
    catchUp: boolean,
    readInitialData?: (signal: AbortSignal) => void
  ): Promise<void> {
    if (!shouldKeepStreamAlive) return

    clearReconnectTimer()
    abortStream()

    const controller = new AbortController()
    streamController = controller
    const requestToken = ++streamConnectionToken
    const isCurrentConnection = () =>
      !controller.signal.aborted && requestToken === streamConnectionToken && shouldKeepStreamAlive
    const waitForStreamEvent = () => {
      clearTimeout(streamIdleTimer)
      streamIdleTimer = setTimeout(() => {
        if (!isCurrentConnection()) return
        abortStream()
        scheduleReconnect('notification.error.streamDisconnected')
      }, STREAM_IDLE_TIMEOUT)
    }
    const recovering = reconnectAttempts > 0
    streamState.value = recovering ? 'reconnecting' : 'connecting'
    streamError.value = null
    waitForStreamEvent()

    let initialReadStarted = false
    const startInitialRead = () => {
      if (!readInitialData || initialReadStarted) return
      initialReadStarted = true
      clearTimeout(initialReadTimer)
      readInitialData(controller.signal)
    }
    // Give the subscription a chance to cover the first read without blocking it on slow headers.
    const initialReadTimer = readInitialData
      ? setTimeout(startInitialRead, STREAM_INITIAL_HEAD_START)
      : undefined
    if (readInitialData) {
      controller.signal.addEventListener('abort', startInitialRead, { once: true })
    }

    let opened = false
    try {
      const response = await inboxService.openInboxStreamResponse({
        signal: controller.signal,
        skipErrorToast: true,
      })

      if (!isCurrentConnection()) {
        await response.body?.cancel()
        return
      }

      opened = true
      const needsCatchUp = catchUp || initialReadStarted
      startInitialRead()
      // Capture live rows from the first event, including ones delivered while the REST read runs.
      const catchUpRead = needsCatchUp ? catchUpAfterDisconnect(controller.signal) : undefined
      if (!catchUpRead) streamState.value = 'live'
      let receivedHeartbeat = false

      const consumption = consumeInboxStream(response, {
        signal: controller.signal,
        onEvent(event) {
          if (isCurrentConnection()) {
            waitForStreamEvent()
            // The initial snapshot can arrive even when the stream cannot stay open.
            if (event.event === 'heartbeat') {
              receivedHeartbeat = true
              if (streamState.value === 'live') reconnectAttempts = 0
            }
            // A delayed opening snapshot predates the successful post-subscription catch-up read.
            if (event.event !== 'snapshot' || !needsCatchUp || streamState.value !== 'live') {
              handleStreamEvent(event)
            }
          }
        },
      })

      if (catchUpRead) {
        // The server acknowledges its subscription before sending headers. Recover missed rows
        // after that point, while the first-page merge also preserves incoming live events.
        const caughtUp = await Promise.race([catchUpRead, consumption.then(() => null)])
        if (!isCurrentConnection()) return
        if (caughtUp !== true) {
          abortStream()
          scheduleReconnect(caughtUp === null ? 'notification.error.streamDisconnected' : undefined)
          return
        }
        streamState.value = 'live'
        if (receivedHeartbeat) reconnectAttempts = 0
      }

      await consumption
      if (isCurrentConnection()) scheduleReconnect('notification.error.streamDisconnected')
    } catch {
      if (!isCurrentConnection()) return
      startInitialRead()
      if (recovering && !opened) {
        // REST can still refresh the inbox when the stream endpoint is unavailable.
        await catchUpAfterDisconnect(controller.signal)
        if (!isCurrentConnection()) return
      }
      abortStream()
      scheduleReconnect()
    } finally {
      clearTimeout(initialReadTimer)
      controller.signal.removeEventListener('abort', startInitialRead)
      if (streamController === controller) {
        clearTimeout(streamIdleTimer)
        streamController = null
      }
    }
  }

  // Keep the manual retry pending if either REST read needs to be retried independently.
  function startStreamWhenReady() {
    if (!waitingForStreamRetry || isLoading.value || isSummaryLoading.value) return
    if (error.value || summaryError.value) {
      streamState.value = 'degraded'
      return
    }
    waitingForStreamRetry = false
    void openStreamConnection(true)
  }

  function resetStreamLifecycle() {
    const lifecycleToken = ++streamLifecycleToken
    shouldKeepStreamAlive = true
    clearReconnectTimer()
    abortStream()
    reconnectAttempts = 0
    streamState.value = 'connecting'
    streamError.value = null
    waitingForStreamRetry = false
    return lifecycleToken
  }

  function initialize(restoreWindow = false): Promise<boolean> {
    if (!restoreWindow) refreshPages = 0
    const lifecycleToken = resetStreamLifecycle()
    const firstRead = Promise.withResolvers<boolean>()
    abortFetchNotifications()
    waitingForInitialRead = true
    error.value = null
    isLoading.value = true
    void openStreamConnection(false, (signal) => {
      if (signal.aborted || lifecycleToken !== streamLifecycleToken) {
        firstRead.resolve(false)
        return
      }
      waitingForInitialRead = false
      void Promise.all([refreshVisibleNotifications(), fetchSummary(true)]).then(
        ([listReady, summaryReady]) => {
          firstRead.resolve(lifecycleToken === streamLifecycleToken && listReady && summaryReady)
        }
      )
    })
    return firstRead.promise
  }

  function stopStream() {
    streamLifecycleToken += 1
    shouldKeepStreamAlive = false
    waitingForInitialRead = false
    waitingForStreamRetry = false
    clearReconnectTimer()
    abortFetchNotifications()
    // Reconcile a pending bulk receipt on return, without replaying events from before we left.
    rowsSinceBulk?.clear()
    isLoading.value = false
    abortStream()
    streamState.value = 'idle'
    streamError.value = null
  }

  async function retryStream(): Promise<boolean> {
    const lifecycleToken = resetStreamLifecycle()
    waitingForInitialRead = false
    waitingForStreamRetry = true
    await Promise.all([refreshVisibleNotifications(), fetchSummary(true)])
    return lifecycleToken === streamLifecycleToken && !waitingForStreamRetry
  }

  function cancelPendingRequests() {
    writeSession.abort()
    pendingMessageActions.clear()
    pendingBulkAction.value = null
    abortFetchSummary()
    abortFetchPreferences()
    stopStream()

    // Pinia retains the state when a disposed store is recreated.
    isSummaryLoading.value = false
    isPreferencesLoading.value = false
    savingPreferences.value = {
      interaction: false,
      security: false,
      system: false,
    }
  }

  function $reset() {
    cancelPendingRequests()
    writeSession = new AbortController()
    confirmedMessages.clear()
    rowsSinceBulk = null
    unverifiedPreferences.clear()
    items.value = []
    refreshPages = 0
    retryWindow = false
    seenCursors.clear()
    nextCursor.value = null
    hasMore.value = false
    error.value = null
    summaryError.value = null
    preferencesError.value = null
    status.value = 'all'
    category.value = 'all'
    summary.value = createEmptySummary()
    preferences.value = createDefaultPreferences()
    preferencesLoaded.value = false
    unconfirmedPreferences.value = []
    hasInitialized.value = false
  }

  onScopeDispose(cancelPendingRequests)
  onScopeDispose(registerPrivateSessionReset($reset))

  return {
    items,
    nextCursor,
    hasMore,
    isLoading,
    isSummaryLoading,
    isPreferencesLoading,
    error,
    summaryError,
    preferencesError,
    streamError,
    streamState,
    status,
    category,
    summary,
    preferences,
    preferencesLoaded,
    unconfirmedPreferences,
    hasInitialized,
    savingPreferences,
    unreadCount,
    unreadDisplayCount,
    hasUnread,
    hasArchivableReadItems,
    activeBulkAction,
    preferencesByCategory,
    fetchNotifications,
    fetchSummary,
    fetchPreferences,
    savePreferences,
    setStatus,
    setCategory,
    loadMore,
    loadMoreWithAddedIds,
    isMessageActionPending,
    markAsRead,
    markAllAsRead,
    archiveMessage,
    archiveRead,
    initialize,
    stopStream,
    retryStream,
    $reset,
  }
})
