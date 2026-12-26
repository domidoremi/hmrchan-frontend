import { computed, ref, shallowReactive, shallowRef, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import type { RequestConfig } from '@/api/client'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { readOptionalFeedCursor } from '@/utils/feedCursor'
import {
  consumeInboxStream,
  inboxService,
  type InboxBulkActionResponse,
  type InboxCategory,
  type InboxMessage,
  type InboxMessageActionResponse,
  type InboxPreference,
  type InboxStatus,
  type InboxStreamEvent,
  type InboxSummary,
} from '@/api/inboxService'

type InboxCategoryFilter = InboxCategory | 'all'
type NotificationStreamState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'degraded'
type InboxRowSource = 'first-page' | 'continuation' | 'stream' | 'action'
type InboxBulkWrite = 'markAllAsRead' | 'archiveRead'
type InboxWrite = (
  config: RequestConfig
) => Promise<InboxMessageActionResponse | InboxBulkActionResponse>

const PAGE_LIMIT = 20
const CONFIRMED_MESSAGE_CACHE_LIMIT = 300
const MAX_STREAM_RECONNECT_ATTEMPTS = 5
const STREAM_RECONNECT_BASE_DELAY = 1_000
const STREAM_RECONNECT_MAX_DELAY = 30_000
const STREAM_IDLE_TIMEOUT = 75_000 // The server sends a heartbeat every 25 seconds.

function createSummaryCounter(count = 0, isCapped = false) {
  return { count, is_capped: isCapped }
}

function createEmptySummary(): InboxSummary {
  return {
    total: createSummaryCounter(),
    categories: {
      interaction: createSummaryCounter(),
      security: createSummaryCounter(),
      system: createSummaryCounter(),
    },
  }
}

function createDefaultPreferences(): InboxPreference[] {
  return [
    { category: 'interaction', inbox_enabled: true, email_enabled: false },
    { category: 'security', inbox_enabled: true, email_enabled: true },
    { category: 'system', inbox_enabled: true, email_enabled: true },
  ]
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

function normalizeSummary(summary: InboxSummary | null | undefined): InboxSummary {
  const safe = summary ?? createEmptySummary()
  return {
    total: {
      count: safe.total?.count ?? 0,
      is_capped: safe.total?.is_capped ?? false,
    },
    categories: {
      interaction: {
        count: safe.categories?.interaction?.count ?? 0,
        is_capped: safe.categories?.interaction?.is_capped ?? false,
      },
      security: {
        count: safe.categories?.security?.count ?? 0,
        is_capped: safe.categories?.security?.is_capped ?? false,
      },
      system: {
        count: safe.categories?.system?.count ?? 0,
        is_capped: safe.categories?.system?.is_capped ?? false,
      },
    },
  }
}

function formatCappedCount(count: number, isCapped: boolean): string | undefined {
  if (count <= 0) return undefined
  return isCapped ? `${count}+` : `${count}`
}

export const useNotificationsStore = defineStore('notifications', () => {
  const items = shallowRef<InboxMessage[]>([])
  const nextCursor = ref<string | null>(null)
  const seenCursors = new Set<string>()
  const hasMore = computed(() => nextCursor.value !== null)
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
  const hasInitialized = ref(false)
  const savingPreferences = ref<Record<InboxCategory, boolean>>({
    interaction: false,
    security: false,
    system: false,
  })

  let fetchNotificationsController: AbortController | null = null
  let fetchNotificationsToken = 0
  let firstPageRefreshGeneration = 0
  let latestFirstPageRefresh: Promise<boolean> | null = null
  let streamRowsDuringFirstPage: Map<string, InboxMessage> | null = null
  let fetchSummaryController: AbortController | null = null
  let fetchSummaryToken = 0
  let latestSummaryRefresh: Promise<boolean> | null = null
  let fetchPreferencesController: AbortController | null = null
  let fetchPreferencesToken = 0
  let streamController: AbortController | null = null
  let streamConnectionToken = 0
  let streamLifecycleToken = 0
  let streamReconnectTimer: ReturnType<typeof setTimeout> | null = null
  let streamIdleTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectAttempts = 0
  let shouldKeepStreamAlive = false
  let writeSession = new AbortController()
  const pendingReads = new Map<string, { count: number | undefined; request: Promise<boolean> }>()
  const pendingArchives = shallowReactive(new Map<string, Promise<boolean>>())
  const pendingArchiveIds = computed(() => new Set(pendingArchives.keys()))
  const pendingBulk = shallowReactive(new Map<InboxBulkWrite, Promise<boolean>>())
  const isMarkingAllRead = computed(() => pendingBulk.has('markAllAsRead'))
  const isArchivingRead = computed(() => pendingBulk.has('archiveRead'))
  let summaryRevision = 0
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

  function clearPagination() {
    seenCursors.clear()
    nextCursor.value = null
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
    confirmedMessages.delete(message.id)
    confirmedMessages.set(message.id, message)
    if (confirmedMessages.size > CONFIRMED_MESSAGE_CACHE_LIMIT) {
      const oldestId = confirmedMessages.keys().next().value
      if (oldestId !== undefined) confirmedMessages.delete(oldestId)
    }
  }

  function applyInboxRows(nextItems: InboxMessage[], source: InboxRowSource) {
    const visible = new Map(items.value.map((item) => [item.id, item]))
    const previousIds = source === 'continuation' ? new Set(visible.keys()) : undefined
    const merged = source === 'first-page' ? new Map<string, InboxMessage>() : visible
    for (const item of nextItems) {
      const previous = merged.get(item.id) ?? visible.get(item.id)
      const confirmed = confirmedMessages.get(item.id)
      const current = confirmed ? preferInboxMessage(previous, confirmed) : previous
      const row = preferInboxMessage(current, item)
      if (source === 'stream') {
        if (row !== item) continue
        if (streamRowsDuringFirstPage) {
          const previousEvent = streamRowsDuringFirstPage.get(row.id)
          streamRowsDuringFirstPage.set(row.id, preferInboxMessage(previousEvent, row))
        }
      }
      if (confirmed || source === 'action' || row.is_read || row.archived_at) {
        rememberConfirmedMessage(row)
      }
      if (source !== 'action' || visible.has(row.id)) merged.set(row.id, row)
    }

    const nextVisible = sortInboxMessages([...merged.values()].filter(matchesCurrentFilters))
    items.value = nextVisible
    return (
      previousIds && new Set(nextVisible.map(({ id }) => id).filter((id) => !previousIds.has(id)))
    )
  }

  function setSummary(nextSummary: InboxSummary) {
    summaryRevision += 1
    summary.value = normalizeSummary(nextSummary)
    summaryError.value = null
  }

  async function fetchNotificationPage(reset: boolean): Promise<ReadonlySet<string> | null> {
    if (reset) {
      abortFetchNotifications()
    } else if (isLoading.value || !hasMore.value) {
      return null
    }

    const controller = new AbortController()
    fetchNotificationsController = controller
    const requestToken = ++fetchNotificationsToken
    const streamedRows = reset ? new Map<string, InboxMessage>() : null
    streamRowsDuringFirstPage = streamedRows
    isLoading.value = true
    error.value = null

    if (reset) {
      clearPagination()
    }

    try {
      const response = await inboxService.getInbox(
        {
          limit: PAGE_LIMIT,
          cursor: reset ? null : nextCursor.value,
          category: category.value,
          status: status.value,
        },
        {
          signal: controller.signal,
          skipErrorToast: true,
        }
      )

      if (controller.signal.aborted || requestToken !== fetchNotificationsToken) return null

      const cursor = readOptionalFeedCursor(response, seenCursors)
      // The response replaces older pages, but it may omit updates delivered during the request.
      const nextItems = streamedRows?.size
        ? [...response.items, ...streamedRows.values()]
        : response.items
      const addedIds = applyInboxRows(nextItems, reset ? 'first-page' : 'continuation')
      if (cursor === null) clearPagination()
      else {
        seenCursors.add(cursor)
        nextCursor.value = cursor
      }
      hasInitialized.value = true
      return addedIds ?? new Set<string>()
    } catch {
      if (controller.signal.aborted || requestToken !== fetchNotificationsToken) return null
      // Keep filtered rows and live updates visible until a replacement page succeeds.
      error.value = 'notification.error.fetchFailed'
      return null
    } finally {
      if (requestToken === fetchNotificationsToken) {
        if (fetchNotificationsController === controller) {
          fetchNotificationsController = null
          streamRowsDuringFirstPage = null
        }
        isLoading.value = false
      }
    }
  }

  function startFirstPageRefresh(): Promise<boolean> {
    const generation = ++firstPageRefreshGeneration
    const refresh = fetchNotificationPage(true).then((addedIds) => addedIds !== null)
    if (generation === firstPageRefreshGeneration) latestFirstPageRefresh = refresh
    return refresh
  }

  async function fetchNotifications(reset = false): Promise<boolean> {
    if (reset) return startFirstPageRefresh()
    return (await fetchNotificationPage(false)) !== null
  }

  async function refreshStreamData(): Promise<[boolean, boolean]> {
    const lifecycle = streamLifecycleToken
    let listRefresh = startFirstPageRefresh()
    let summaryRefresh = fetchSummary(true)

    while (true) {
      const results = await Promise.all([listRefresh, summaryRefresh])
      if (
        !isCurrentStreamLifecycle(lifecycle) ||
        !latestFirstPageRefresh ||
        !latestSummaryRefresh
      ) {
        return [false, false]
      }
      // Filters and inbox actions can replace either request while the stream is connecting.
      if (listRefresh === latestFirstPageRefresh && summaryRefresh === latestSummaryRefresh)
        return results
      listRefresh = latestFirstPageRefresh
      summaryRefresh = latestSummaryRefresh
    }
  }

  function fetchSummary(force = false): Promise<boolean> {
    if (isSummaryLoading.value && !force) {
      return Promise.resolve(false)
    }
    if (force) {
      abortFetchSummary()
    }

    const requestToken = ++fetchSummaryToken
    const refresh = requestSummary(requestToken)
    if (requestToken === fetchSummaryToken) latestSummaryRefresh = refresh
    return refresh
  }

  async function requestSummary(requestToken: number): Promise<boolean> {
    const controller = new AbortController()
    fetchSummaryController = controller
    const liveConnectionAtStart = streamConnectionToken
    const liveSummaryAtStart = liveSummaryRevision
    isSummaryLoading.value = true
    summaryError.value = null

    try {
      const response = await inboxService.getInboxSummary({
        signal: controller.signal,
        skipErrorToast: true,
      })

      if (controller.signal.aborted || requestToken !== fetchSummaryToken) return false
      // Keep any live update received during the read even if the page has since closed the stream.
      const hasInterveningLiveUpdate =
        liveConnectionAtStart === streamConnectionToken &&
        liveSummaryRevision !== liveSummaryAtStart
      if (!hasInterveningLiveUpdate) setSummary(response)
      return true
    } catch {
      if (controller.signal.aborted || requestToken !== fetchSummaryToken) return false
      summaryError.value = 'notification.error.summaryFailed'
      return false
    } finally {
      if (requestToken === fetchSummaryToken) {
        isSummaryLoading.value = false
        if (fetchSummaryController === controller) {
          fetchSummaryController = null
        }
      }
    }
  }

  async function fetchPreferences(force = false): Promise<boolean> {
    if (preferencesLoaded.value && !force) {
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
      })

      if (controller.signal.aborted || requestToken !== fetchPreferencesToken) return false
      preferences.value = response.items.length > 0 ? response.items : createDefaultPreferences()
      preferencesLoaded.value = true
      return true
    } catch {
      if (controller.signal.aborted || requestToken !== fetchPreferencesToken) return false
      preferencesError.value = 'notification.error.preferencesFailed'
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
    const { signal } = writeSession
    const current = preferencesByCategory.value[inboxCategory]
    const inboxEnabled =
      patch.inbox_enabled ?? (patch.email_enabled === true || current.inbox_enabled)
    const normalized = {
      inbox_enabled: inboxEnabled,
      email_enabled: inboxEnabled && (patch.email_enabled ?? current.email_enabled),
    }

    preferencesError.value = null
    savingPreferences.value = {
      ...savingPreferences.value,
      [inboxCategory]: true,
    }

    try {
      await inboxService.patchInboxPreferences(
        {
          [inboxCategory]: normalized,
        },
        {
          signal,
          skipErrorToast: true,
        }
      )
      if (signal.aborted) return false

      const refresh = fetchPreferences(true)
      const refreshToken = fetchPreferencesToken
      const refreshed = await refresh
      return !signal.aborted && (refreshed || refreshToken !== fetchPreferencesToken)
    } catch {
      if (!signal.aborted) preferencesError.value = 'notification.error.preferencesFailed'
      return false
    } finally {
      if (!signal.aborted) {
        savingPreferences.value = {
          ...savingPreferences.value,
          [inboxCategory]: false,
        }
      }
    }
  }

  function setStatus(nextStatus: InboxStatus) {
    if (status.value === nextStatus) return
    status.value = nextStatus
    items.value = items.value.filter(matchesCurrentFilters)
    void fetchNotifications(true)
  }

  function setCategory(nextCategory: InboxCategoryFilter) {
    if (category.value === nextCategory) return
    category.value = nextCategory
    items.value = items.value.filter(matchesCurrentFilters)
    void fetchNotifications(true)
  }

  async function loadMore(): Promise<boolean> {
    return fetchNotifications(false)
  }

  function loadMoreWithAddedIds(): Promise<ReadonlySet<string> | null> {
    return fetchNotificationPage(false)
  }

  function markAsRead(messageId: string): Promise<boolean> {
    // A later aggregation can reopen the same notification while a read is pending.
    const count = items.value.find((item) => item.id === messageId)?.aggregate_count
    const pending = pendingReads.get(messageId)
    if (pending && pending.count === count) return pending.request

    const request = applyInboxAction(
      (config) => inboxService.markInboxRead(messageId, config),
      false
    ).finally(() => {
      if (pendingReads.get(messageId)?.request === request) pendingReads.delete(messageId)
    })
    pendingReads.set(messageId, { count, request })
    return request
  }

  function shareInboxWrite<K>(pending: Map<K, Promise<boolean>>, key: K, action: InboxWrite) {
    const existing = pending.get(key)
    if (existing) return existing

    const request = applyInboxAction(action).finally(() => {
      if (pending.get(key) === request) pending.delete(key)
    })
    pending.set(key, request)
    return request
  }

  function markAllAsRead(): Promise<boolean> {
    return shareInboxWrite(pendingBulk, 'markAllAsRead', inboxService.markAllInboxRead)
  }

  function archiveMessage(messageId: string): Promise<boolean> {
    return shareInboxWrite(pendingArchives, messageId, (config) =>
      inboxService.archiveInboxMessage(messageId, config)
    )
  }

  function archiveRead(): Promise<boolean> {
    return shareInboxWrite(pendingBulk, 'archiveRead', inboxService.archiveReadInboxMessages)
  }

  async function applyInboxAction(action: InboxWrite, refreshList = true): Promise<boolean> {
    const { signal } = writeSession
    const summaryAtStart = summaryRevision
    try {
      const response = await action({ signal, skipErrorToast: true })
      if (signal.aborted) return false

      if ('message' in response) applyInboxRows([response.message], 'action')
      // The acknowledgement has no summary revision; keep any intervening snapshot until revalidation.
      if (summaryRevision === summaryAtStart) setSummary(response.summary)

      if (refreshList) {
        // Bulk acknowledgements do not identify which rows the server changed.
        await Promise.all([fetchNotifications(true), fetchSummary(true)])
      } else {
        await fetchSummary(true)
      }
      return !signal.aborted
    } catch {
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
    streamReconnectTimer = setTimeout(async () => {
      if (!isCurrentStreamLifecycle(lifecycleToken)) return
      const [notificationsOk, summaryOk] = await refreshStreamData()
      if (!isCurrentStreamLifecycle(lifecycleToken)) return
      if (!notificationsOk || !summaryOk) {
        scheduleReconnect()
        return
      }
      void openStreamConnection()
    }, delay)
  }

  async function openStreamConnection(): Promise<void> {
    if (!shouldKeepStreamAlive) return

    clearReconnectTimer()
    abortStream()

    const controller = new AbortController()
    streamController = controller
    const requestToken = ++streamConnectionToken
    const summaryAtConnectionStart = summaryRevision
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
    streamState.value = reconnectAttempts > 0 ? 'reconnecting' : 'connecting'
    streamError.value = null
    waitForStreamEvent()

    try {
      const response = await inboxService.openInboxStreamResponse({
        signal: controller.signal,
        skipErrorToast: true,
      })

      if (!isCurrentConnection()) {
        // The request stops forwarding aborts after handing off the response headers.
        void response.body?.cancel().catch(() => undefined)
        return
      }

      streamState.value = 'live'
      streamError.value = null

      await consumeInboxStream(response, {
        signal: controller.signal,
        onEvent(event) {
          if (isCurrentConnection()) {
            waitForStreamEvent()
            // The initial snapshot can arrive even when the stream cannot stay open.
            if (event.event === 'heartbeat') reconnectAttempts = 0
            // An opening snapshot can lag an acknowledgement or HTTP refresh on this connection.
            if (event.event === 'snapshot' && summaryRevision !== summaryAtConnectionStart) {
              void fetchSummary()
              return
            }
            handleStreamEvent(event)
          }
        },
      })

      if (isCurrentConnection()) scheduleReconnect('notification.error.streamDisconnected')
    } catch {
      if (isCurrentConnection()) scheduleReconnect('notification.error.streamFailed')
    } finally {
      if (streamController === controller) {
        clearTimeout(streamIdleTimer)
        streamController = null
      }
    }
  }

  function startStreamLifecycle(): number {
    const lifecycleToken = ++streamLifecycleToken
    shouldKeepStreamAlive = true
    clearReconnectTimer()
    abortStream()
    reconnectAttempts = 0
    streamState.value = 'connecting'
    streamError.value = null
    return lifecycleToken
  }

  function isCurrentStreamLifecycle(lifecycleToken: number): boolean {
    return shouldKeepStreamAlive && lifecycleToken === streamLifecycleToken
  }

  async function initialize(): Promise<boolean> {
    const lifecycleToken = startStreamLifecycle()

    const [notificationsOk, summaryOk] = await refreshStreamData()
    if (!isCurrentStreamLifecycle(lifecycleToken)) return false

    if (notificationsOk && summaryOk) {
      hasInitialized.value = true
      void openStreamConnection()
    } else {
      streamState.value = 'degraded'
      streamError.value = 'notification.error.streamDegraded'
    }

    return notificationsOk && summaryOk
  }

  function stopStream() {
    streamLifecycleToken += 1
    shouldKeepStreamAlive = false
    clearReconnectTimer()
    abortStream()
    streamState.value = 'idle'
    streamError.value = null
  }

  async function retryStream(): Promise<boolean> {
    const lifecycleToken = startStreamLifecycle()

    const [notificationsOk, summaryOk] = await refreshStreamData()
    if (!isCurrentStreamLifecycle(lifecycleToken)) return false

    if (!notificationsOk || !summaryOk) {
      streamState.value = 'degraded'
      return false
    }

    void openStreamConnection()
    return true
  }

  function $reset() {
    writeSession.abort()
    writeSession = new AbortController()
    pendingReads.clear()
    pendingArchives.clear()
    pendingBulk.clear()
    confirmedMessages.clear()
    abortFetchNotifications()
    abortFetchSummary()
    abortFetchPreferences()
    stopStream()
    items.value = []
    clearPagination()
    isLoading.value = false
    isSummaryLoading.value = false
    isPreferencesLoading.value = false
    error.value = null
    summaryError.value = null
    preferencesError.value = null
    streamState.value = 'idle'
    status.value = 'all'
    category.value = 'all'
    summary.value = createEmptySummary()
    preferences.value = createDefaultPreferences()
    preferencesLoaded.value = false
    hasInitialized.value = false
    savingPreferences.value = {
      interaction: false,
      security: false,
      system: false,
    }
  }

  onScopeDispose(stopStream)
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
    hasInitialized,
    savingPreferences,
    unreadCount,
    unreadDisplayCount,
    hasUnread,
    hasArchivableReadItems,
    pendingArchiveIds,
    isMarkingAllRead,
    isArchivingRead,
    preferencesByCategory,
    fetchNotifications,
    fetchSummary,
    fetchPreferences,
    savePreferences,
    setStatus,
    setCategory,
    loadMore,
    loadMoreWithAddedIds,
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
