import { computed, ref, shallowRef, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import { ApiError, type RequestConfig } from '@/api/client'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { publicIdKey } from '@/types/publicId'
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

type InboxCategoryFilter = InboxCategory | 'all'
type NotificationStreamState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'degraded'
type InboxRowSource = 'first-page' | 'continuation' | 'stream' | 'action'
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
  const unverifiedPreferences = new Set<InboxCategory>()
  let streamController: AbortController | null = null
  let streamConnectionToken = 0
  let streamLifecycleToken = 0
  let streamReconnectTimer: ReturnType<typeof setTimeout> | null = null
  let streamIdleTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectAttempts = 0
  let shouldKeepStreamAlive = false
  let writeSession = new AbortController()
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
      if (
        confirmed ||
        source === 'action' ||
        (source === 'stream' && (row.is_read || row.archived_at))
      ) {
        confirmedMessages.set(key, row)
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

  function setSummary(nextSummary: InboxSummary) {
    summaryRevision += 1
    summary.value = normalizeSummary(nextSummary)
    summaryError.value = null
  }

  async function fetchNotificationPage(
    reset: boolean,
    { preserveOnError = false } = {}
  ): Promise<ReadonlySet<string> | null> {
    if (reset) {
      abortFetchNotifications()
    } else if (isLoading.value || !hasMore.value || !nextCursor.value) {
      return null
    }

    const controller = new AbortController()
    fetchNotificationsController = controller
    const requestToken = ++fetchNotificationsToken
    const streamedRows = reset ? new Map<string, InboxMessage>() : null
    const preserveLoadedPage = reset && preserveOnError && hasInitialized.value
    streamRowsDuringFirstPage = streamedRows
    isLoading.value = true
    if (!preserveLoadedPage) error.value = null

    if (reset && !preserveLoadedPage) {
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

      // The response replaces older pages, but it may omit updates delivered during the request.
      const nextItems = streamedRows?.size
        ? [...response.items, ...streamedRows.values()]
        : response.items
      const addedIds = applyInboxRows(nextItems, reset ? 'first-page' : 'continuation')
      nextCursor.value = response.next_cursor ?? null
      hasMore.value = Boolean(response.has_more && response.next_cursor)
      hasInitialized.value = true
      error.value = null
      return addedIds ?? new Set<string>()
    } catch {
      if (controller.signal.aborted || requestToken !== fetchNotificationsToken) return null
      if (preserveLoadedPage) return null
      if (reset) {
        items.value = []
        nextCursor.value = null
        hasMore.value = false
        hasInitialized.value = false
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
    const liveConnectionAtStart = streamState.value === 'live' ? streamConnectionToken : null
    const liveSummaryAtStart = liveSummaryRevision
    isSummaryLoading.value = true
    summaryError.value = null

    try {
      const response = await inboxService.getInboxSummary({
        signal: controller.signal,
        skipErrorToast: true,
      })

      if (controller.signal.aborted || requestToken !== fetchSummaryToken) return false
      // Neither transport supplies a revision. Keep updates received during a read on the same live stream.
      const hasInterveningLiveUpdate =
        liveConnectionAtStart === streamConnectionToken &&
        streamState.value === 'live' &&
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
      preferencesError.value ||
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
        const verification = await inboxService.getInboxPreferences(config)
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
    hasInitialized.value = false
    void fetchNotifications(true)
  }

  function setCategory(nextCategory: InboxCategoryFilter) {
    if (category.value === nextCategory) return
    category.value = nextCategory
    hasInitialized.value = false
    void fetchNotifications(true)
  }

  async function loadMore(): Promise<boolean> {
    return fetchNotifications(false)
  }

  function loadMoreWithAddedIds(): Promise<ReadonlySet<string> | null> {
    return fetchNotificationPage(false)
  }

  function markAsRead(messageId: string): Promise<boolean> {
    return applyInboxAction((config) => inboxService.markInboxRead(messageId, config), false)
  }

  function markAllAsRead(): Promise<boolean> {
    return applyInboxAction(inboxService.markAllInboxRead)
  }

  function archiveMessage(messageId: string): Promise<boolean> {
    return applyInboxAction((config) => inboxService.archiveInboxMessage(messageId, config))
  }

  function archiveRead(): Promise<boolean> {
    return applyInboxAction(inboxService.archiveReadInboxMessages)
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
    } catch (error) {
      if (!signal.aborted && isUncertainWrite(error)) {
        // A snapshot can refresh the inbox, but it cannot acknowledge the original write.
        await Promise.all([
          fetchNotificationPage(true, { preserveOnError: true }),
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
    streamReconnectTimer = setTimeout(async () => {
      await Promise.all([fetchNotifications(true), fetchSummary(true)])
      if (!shouldKeepStreamAlive || lifecycleToken !== streamLifecycleToken) return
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

      if (!isCurrentConnection()) return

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

  async function initialize(): Promise<boolean> {
    const lifecycleToken = ++streamLifecycleToken
    shouldKeepStreamAlive = true
    clearReconnectTimer()
    abortStream()
    reconnectAttempts = 0
    streamState.value = 'connecting'
    streamError.value = null

    const [notificationsOk, summaryOk] = await Promise.all([
      fetchNotifications(true),
      fetchSummary(true),
    ])

    if (!shouldKeepStreamAlive || lifecycleToken !== streamLifecycleToken) return false

    if (notificationsOk && summaryOk) {
      hasInitialized.value = true
      void openStreamConnection()
    } else {
      streamState.value = 'degraded'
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

  function retryStream(): Promise<boolean> {
    return initialize()
  }

  function $reset() {
    writeSession.abort()
    writeSession = new AbortController()
    confirmedMessages.clear()
    abortFetchNotifications()
    abortFetchSummary()
    abortFetchPreferences()
    unverifiedPreferences.clear()
    stopStream()
    items.value = []
    nextCursor.value = null
    hasMore.value = false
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
