import { computed, ref, shallowReactive, shallowRef, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import { ApiError, type RequestConfig } from '@/api/client'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { readFeedCursor } from '@/utils/feedPagination'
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
type InboxBulkAction = 'markAllAsRead' | 'archiveRead'
type InboxMessageAction = 'read' | 'archive'
type InboxWrite = (
  config: RequestConfig
) => Promise<InboxMessageActionResponse | InboxBulkActionResponse>

const PAGE_LIMIT = 20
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
  let fetchSummaryController: AbortController | null = null
  let fetchSummaryToken = 0
  let fetchPreferencesController: AbortController | null = null
  let fetchPreferencesToken = 0
  let streamController: AbortController | null = null
  let streamConnectionToken = 0
  let streamLifecycleToken = 0
  let streamReconnectTimer: ReturnType<typeof setTimeout> | null = null
  let streamIdleTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectAttempts = 0
  let shouldKeepStreamAlive = false
  let waitingForStreamData = false
  let writeSession = new AbortController()
  const pendingMessageActions = shallowReactive(new Map<string, Promise<boolean>>())
  const pendingBulkAction = shallowRef<{ kind: InboxBulkAction; request: Promise<boolean> } | null>(
    null
  )
  const activeBulkAction = computed(() => pendingBulkAction.value?.kind ?? null)
  let sessionVersion = 0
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
      if (
        confirmed ||
        source === 'action' ||
        (source === 'stream' && (row.is_read || row.archived_at))
      ) {
        confirmedMessages.set(row.id, row)
      }
      if (source !== 'action' || visible.has(row.id)) merged.set(row.id, row)
    }

    const nextVisible = sortInboxMessages([...merged.values()].filter(matchesCurrentFilters))
    items.value = nextVisible
    return (
      previousIds && new Set(nextVisible.map(({ id }) => id).filter((id) => !previousIds.has(id)))
    )
  }

  function setSummary(nextSummary: InboxSummary, sourceRevision = ++summaryRevision) {
    appliedSummaryRevision = Math.max(appliedSummaryRevision, sourceRevision)
    summary.value = normalizeSummary(nextSummary)
    summaryError.value = null
  }

  async function fetchNotificationPage(
    reset: boolean,
    afterWrite = false
  ): Promise<ReadonlySet<string> | null> {
    if (reset) {
      abortFetchNotifications()
    } else if (isLoading.value || !hasMore.value || !nextCursor.value) {
      return null
    }

    const controller = new AbortController()
    fetchNotificationsController = controller
    const requestToken = ++fetchNotificationsToken
    const retryingFirstPage = !afterWrite && error.value !== null && !hasMore.value
    const streamedRows = reset ? new Map<string, InboxMessage>() : null
    streamRowsDuringFirstPage = streamedRows
    isLoading.value = true
    error.value = null

    if (reset) {
      seenCursors.clear()
      nextCursor.value = null
      hasMore.value = false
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

      const next = readFeedCursor(response, seenCursors)
      // The response replaces older pages, but it may omit updates delivered during the request.
      const nextItems = streamedRows?.size
        ? [...response.items, ...streamedRows.values()]
        : response.items
      const addedIds = applyInboxRows(nextItems, reset ? 'first-page' : 'continuation')
      if (next) seenCursors.add(next)
      else seenCursors.clear()
      nextCursor.value = next
      hasMore.value = next !== null
      hasInitialized.value = true
      return addedIds ?? new Set<string>()
    } catch {
      if (controller.signal.aborted || requestToken !== fetchNotificationsToken) return null
      if (streamedRows && !retryingFirstPage) {
        // Older pages may be stale after a bulk action. Live rows already match the filters.
        items.value = items.value.filter(({ id }) => streamedRows.has(id))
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
        cache: 'no-store',
      })

      if (controller.signal.aborted || requestToken !== fetchPreferencesToken) return false
      // Display defaults do not confirm what happened to a write with a missing acknowledgement.
      const readback = response.items.filter(
        (item) =>
          !unconfirmedPreferences.value.includes(item.category) ||
          (typeof item.inbox_enabled === 'boolean' && typeof item.email_enabled === 'boolean')
      )
      const unconfirmed = unconfirmedPreferences.value.filter(
        (category) => !readback.some((item) => item.category === category)
      )
      readback.push(...unconfirmed.map((category) => preferencesByCategory.value[category]))
      preferences.value = readback.length > 0 ? readback : createDefaultPreferences()
      preferencesLoaded.value = true
      unconfirmedPreferences.value = unconfirmed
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
      isPreferencesLoading.value ||
      savingPreferences.value[inboxCategory] ||
      unconfirmedPreferences.value.includes(inboxCategory)
    ) {
      return false
    }

    const requestSession = writeSession
    const requestSessionVersion = sessionVersion
    const current = preferencesByCategory.value[inboxCategory]
    const normalized = {
      inbox_enabled: patch.inbox_enabled ?? current.inbox_enabled,
      email_enabled: patch.email_enabled ?? current.email_enabled,
    }

    if (patch.inbox_enabled === false || normalized.inbox_enabled === false) {
      normalized.inbox_enabled = false
      normalized.email_enabled = false
    } else if (normalized.email_enabled) {
      normalized.inbox_enabled = true
    }

    preferencesError.value = null
    savingPreferences.value = {
      ...savingPreferences.value,
      [inboxCategory]: true,
    }

    try {
      const { items } = await inboxService.patchInboxPreferences(
        {
          [inboxCategory]: normalized,
        },
        {
          signal: requestSession.signal,
          skipErrorToast: true,
        }
      )

      if (requestSession.signal.aborted || requestSessionVersion !== sessionVersion) return false
      // Another category's save can supersede the refresh. Keep this acknowledgement independently.
      const confirmed = items.find((item) => item.category === inboxCategory) ?? {
        category: inboxCategory,
        ...normalized,
      }
      const index = preferences.value.findIndex((item) => item.category === inboxCategory)
      if (index === -1) preferences.value.push(confirmed)
      else preferences.value[index] = confirmed
      await fetchPreferences(true)
      return !requestSession.signal.aborted && requestSessionVersion === sessionVersion
    } catch (error) {
      if (requestSession.signal.aborted || requestSessionVersion !== sessionVersion) return false

      if (
        error instanceof ApiError &&
        (error.status === 0 || error.status === 408 || error.status >= 500)
      ) {
        // The server may have saved both channels even though we did not receive the acknowledgement.
        unconfirmedPreferences.value.push(inboxCategory)
        await fetchPreferences(true)
        if (
          requestSession.signal.aborted ||
          requestSessionVersion !== sessionVersion ||
          unconfirmedPreferences.value.includes(inboxCategory)
        ) {
          return false
        }

        const reloaded = preferencesByCategory.value[inboxCategory]
        if (
          reloaded.inbox_enabled === normalized.inbox_enabled &&
          reloaded.email_enabled === normalized.email_enabled
        ) {
          return true
        }
      }

      preferencesError.value = 'notification.error.preferencesFailed'
      return false
    } finally {
      if (requestSessionVersion === sessionVersion) {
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
    // A filter change invalidates the currently rendered page. Clear it before
    // the replacement request settles so rows from the previous filter cannot
    // be acted on while the new page is loading.
    items.value = []
    void fetchNotifications(true)
  }

  function setCategory(nextCategory: InboxCategoryFilter) {
    if (category.value === nextCategory) return
    category.value = nextCategory
    // Keep the list aligned with the newly selected category while it reloads.
    items.value = []
    void fetchNotifications(true)
  }

  async function loadMore(): Promise<boolean> {
    return fetchNotifications(false)
  }

  function loadMoreWithAddedIds(reset = false): Promise<ReadonlySet<string> | null> {
    return fetchNotificationPage(reset)
  }

  function messageActionKey(kind: InboxMessageAction, id: string, aggregateCount?: number) {
    // New events can reopen a read notification. Archiving applies to the entire row.
    return kind === 'read' ? `read:${aggregateCount}:${id}` : `archive:${id}`
  }

  function isMessageActionPending(message: InboxMessage, kind: InboxMessageAction) {
    return pendingMessageActions.has(messageActionKey(kind, message.id, message.aggregate_count))
  }

  function runMessageAction(kind: InboxMessageAction, id: string, action: InboxWrite) {
    const generation =
      kind === 'read' ? items.value.find((row) => row.id === id)?.aggregate_count : undefined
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
      // Only reads started after this write and intervening updates supersede its acknowledgement.
      if (appliedSummaryRevision < summaryAtStart) setSummary(response.summary)

      if (refreshList && (!streamActiveAtStart || shouldKeepStreamAlive)) {
        // Bulk acknowledgements do not identify which rows the server changed.
        await Promise.all([fetchNotificationPage(true, true), fetchSummary(true)])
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
      await Promise.all([fetchNotifications(true), fetchSummary(true)])
      if (lifecycleToken !== streamLifecycleToken) return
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
        await response.body?.cancel()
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

  // A filter change or retry can replace either request while initialization is pending.
  function startStreamWhenReady() {
    if (!waitingForStreamData || isLoading.value || isSummaryLoading.value) return
    if (error.value || summaryError.value) {
      streamState.value = 'degraded'
      return
    }
    waitingForStreamData = false
    void openStreamConnection()
  }

  async function initialize(): Promise<boolean> {
    const lifecycleToken = ++streamLifecycleToken
    shouldKeepStreamAlive = true
    clearReconnectTimer()
    abortStream()
    reconnectAttempts = 0
    streamError.value = null
    streamState.value = 'connecting'
    waitingForStreamData = true

    await Promise.all([fetchNotifications(true), fetchSummary(true)])
    return lifecycleToken === streamLifecycleToken && !waitingForStreamData
  }

  function stopStream() {
    shouldKeepStreamAlive = false
    waitingForStreamData = false
    streamLifecycleToken += 1
    clearReconnectTimer()
    abortFetchNotifications()
    isLoading.value = false
    abortStream()
    streamState.value = 'idle'
    streamError.value = null
  }

  function retryStream(): Promise<boolean> {
    return initialize()
  }

  function cancelPendingRequests() {
    sessionVersion += 1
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
    items.value = []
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
