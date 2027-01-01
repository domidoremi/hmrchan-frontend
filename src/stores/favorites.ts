import { assertUuidV7String, isUuidV7String, matchesPublicId, publicIdKey } from '@/types/publicId'
import { ref, computed, watch, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import {
  favoriteService,
  type FavoriteResponse,
  type FavoriteUpdateRequest,
  type FavoriteFolder,
  type FavoriteTagStats,
  type ListFavoritesParams,
} from '@/api/favoriteService'
import type { RequestConfig } from '@/api/client'
import { normalizeFavoritesSummaryCount } from '@/api/summaryCounts'
import { waitForFeedTask } from '@/utils/feedPagination'
import { readFeedCursor } from '@/utils/feedCursor'
import { mergeByKey } from '@/utils/mergeById'
import { useSettingsStore } from '@/stores/settings'
import { resolvePreferredPageSize } from '@/composables/usePreferredPageSize'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { onOfflineFavoriteChange } from '@/services/favoriteChanges'

export type FavoriteFeedbackConfig = Pick<RequestConfig, 'skipErrorToast' | 'idempotencyKey'>

function feedbackRequestConfig(
  feedback?: FavoriteFeedbackConfig
): FavoriteFeedbackConfig | undefined {
  const skipErrorToast = feedback?.skipErrorToast
  const idempotencyKey = feedback?.idempotencyKey
  return skipErrorToast === undefined && idempotencyKey === undefined
    ? undefined
    : {
        ...(skipErrorToast === undefined ? {} : { skipErrorToast }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      }
}

const CHECKED_POST_CACHE_LIMIT = 300

function normalizeFavoriteRow(item: FavoriteResponse): FavoriteResponse {
  if (typeof item?.post_id === 'string' && item.post_id.trim()) return item
  const postId = item?.post?.id
  if (typeof postId !== 'string' || !postId.trim()) throw new Error('Invalid favorite post id')
  return { ...item, post_id: postId }
}

function favoriteKey(item: FavoriteResponse): string {
  return typeof item.id === 'string' && item.id.trim()
    ? 'favorite:' + publicIdKey(item.id)
    : 'post:' + publicIdKey(item.post_id)
}

interface FavoritesListRead {
  deletedFavoriteIds: Set<string>
  deletedPostIds: Set<string>
  confirmedPostIds: Set<string>
  checkedPostIds: Set<string>
}

interface FavoriteCheckRead {
  confirmedValue?: boolean
  newerValue?: boolean
}

interface PendingPostCheck {
  request: Promise<boolean | undefined>
  waiters: number
  confirmation?: { saved: boolean }
}

type PostWrite = {
  identity?: string
  kind: 'add' | 'remove' | 'custom'
  request: Promise<{ success: boolean; data?: FavoriteResponse; error?: string; cause?: unknown }>
}

export const useFavoritesStore = defineStore('favorites', () => {
  const settingsStore = useSettingsStore()
  const items = ref<FavoriteResponse[]>([])
  const folders = ref<FavoriteFolder[]>([])
  const tags = ref<FavoriteTagStats[]>([])
  const total = ref<number | null>(null)
  const nextCursor = ref<string | null>(null)
  const pageSize = computed(() =>
    resolvePreferredPageSize(settingsStore.settings.postsPerPage, {
      fallback: 20,
      min: 10,
      max: 100,
    })
  )
  const seenCursors = new Set<string>()
  // The same filters can be revisited with a different first page. Keep the
  // identity stable through continuations and edits, never across list resets.
  let listGeneration = Symbol()
  function currentListGeneration() {
    return listGeneration
  }
  function restartPagination() {
    listGeneration = Symbol()
    seenCursors.clear()
  }
  const hasMore = computed(() => nextCursor.value !== null)
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const hasPaginationError = ref(false)

  const checkedPosts = ref<Map<string, boolean>>(new Map())
  const pendingSharedChecks = new Map<string, PendingPostCheck>()
  const pendingChecks = new Map<string, Set<FavoriteCheckRead>>()
  const pendingPostWrites = new Map<string, Set<PostWrite>>()
  const pendingRemovalsByFavoriteId = new Map<string, PostWrite['request']>()
  const pendingFavoriteUpdates = new Map<
    string,
    { pending: number; latest: symbol; overlapped: boolean }
  >()

  // The folder list groups null and empty names as ''; undefined selects every folder.
  const currentFolder = ref<string | undefined>(undefined)
  const currentTag = ref<string | undefined>(undefined)
  let fetchFavoritesController: AbortController | null = null
  let fetchFavoritesToken = 0
  let activeFavoritesRead: FavoritesListRead | null = null
  let restoreSessionVersion = 0
  let removeByPostSession = new AbortController()
  let summaryRequestToken = 0
  let totalRevision = 0
  const pendingTotalChanges = new Set<symbol>()
  let fetchFoldersController: AbortController | null = null
  let fetchFoldersToken = 0
  let fetchTagsController: AbortController | null = null
  let fetchTagsToken = 0

  function abortFetchFavorites() {
    fetchFavoritesController?.abort()
    fetchFavoritesController = null
    activeFavoritesRead = null
  }

  function abortFetchFolders() {
    fetchFoldersController?.abort()
    fetchFoldersController = null
  }

  function abortFetchTags() {
    fetchTagsController?.abort()
    fetchTagsController = null
  }

  function rememberCheckedPost(postId: string, value: boolean): void {
    const cache = checkedPosts.value
    const key = publicIdKey(postId)
    if (cache.has(key)) {
      cache.delete(key)
    } else if (cache.size >= CHECKED_POST_CACHE_LIMIT) {
      const oldestKey = cache.keys().next().value
      if (oldestKey !== undefined) {
        cache.delete(oldestKey)
      }
    }
    cache.set(key, value)
  }

  function confirmCheckedPost(postId: string, saved: boolean, fromList = false): void {
    if (!fromList) activeFavoritesRead?.checkedPostIds.add(publicIdKey(postId))
    const key = publicIdKey(postId)
    const pending = pendingSharedChecks.get(key)
    if (pending) pending.confirmation = { saved }
    pendingChecks.get(key)?.forEach((read) => {
      read.confirmedValue = saved
    })
    rememberCheckedPost(postId, saved)
  }

  function setKnownFavoriteStatus(postId: string, value: boolean): void {
    if (!isUuidV7String(postId)) return
    confirmCheckedPost(postId, value)
  }

  function recordConfirmedFavorite(item: FavoriteResponse): void {
    const read = activeFavoritesRead
    if (!read) return
    const key = publicIdKey(item.post_id)
    read.deletedFavoriteIds.delete(publicIdKey(item.id))
    read.deletedPostIds.delete(key)
    read.confirmedPostIds.add(key)
  }

  async function fetchFavorites(reset = false): Promise<boolean> {
    if (reset) {
      abortFetchFavorites()
      restartPagination()
    } else if (isLoading.value) {
      return false
    }

    const controller = new AbortController()
    fetchFavoritesController = controller
    const requestToken = ++fetchFavoritesToken
    const read: FavoritesListRead = {
      deletedFavoriteIds: new Set(),
      deletedPostIds: new Set(),
      confirmedPostIds: new Set(),
      checkedPostIds: new Set(),
    }
    activeFavoritesRead = read

    isLoading.value = true
    error.value = null
    hasPaginationError.value = false

    try {
      const params: ListFavoritesParams = {
        limit: pageSize.value,
        cursor: reset ? null : nextCursor.value,
        ...(currentFolder.value === ''
          ? { uncategorized: true }
          : currentFolder.value !== undefined
            ? { folder_name: currentFolder.value }
            : {}),
        ...(currentTag.value !== undefined ? { tag: currentTag.value } : {}),
      }

      const request = favoriteService.list(params, {
        signal: controller.signal,
        skipErrorToast: true,
      })
      const res = await (reset ? request : waitForFeedTask(request, controller.signal))
      if (controller.signal.aborted || requestToken !== fetchFavoritesToken) return false

      const next = readFeedCursor(res, seenCursors)
      const incomingItems = res.items.map(normalizeFavoriteRow).filter((item) => {
        const key = publicIdKey(item.post_id)
        return (
          !read.deletedFavoriteIds.has(publicIdKey(item.id)) &&
          !read.deletedPostIds.has(key) &&
          !read.confirmedPostIds.has(key)
        )
      })
      // A current list row confirms a favorite unless a newer check or write superseded it.
      for (const { post_id } of incomingItems) {
        if (isUuidV7String(post_id) && !read.checkedPostIds.has(publicIdKey(post_id))) {
          confirmCheckedPost(post_id, true, true)
        }
      }
      if (reset) {
        items.value.forEach((item, index) => {
          if (read.confirmedPostIds.has(publicIdKey(item.post_id)) && matchesCurrentFilters(item)) {
            incomingItems.splice(Math.min(index, incomingItems.length), 0, item)
          }
        })
      }
      items.value = mergeByKey(reset ? [] : items.value, incomingItems, favoriteKey)
      if (next) seenCursors.add(next)
      else seenCursors.clear()
      nextCursor.value = next
      if (reset) {
        void refreshSummary()
      }
      return true
    } catch {
      if (controller.signal.aborted || requestToken !== fetchFavoritesToken) return false
      error.value = 'favorite.error.fetchFailed'
      hasPaginationError.value = !reset
      return false
    } finally {
      if (activeFavoritesRead === read) activeFavoritesRead = null
      if (requestToken === fetchFavoritesToken) {
        isLoading.value = false
        if (fetchFavoritesController === controller) {
          fetchFavoritesController = null
        }
      }
    }
  }

  async function loadMore(): Promise<boolean> {
    if (!hasMore.value || isLoading.value) return false
    return fetchFavorites(false)
  }

  function beginTotalChange() {
    const change = Symbol()
    pendingTotalChanges.add(change)
    return () => pendingTotalChanges.delete(change)
  }

  function adjustTotal(delta: number) {
    totalRevision += 1
    if (typeof total.value === 'number') {
      total.value = Math.max(0, total.value + delta)
    }
  }

  async function refreshSummary(): Promise<void> {
    const sessionVersion = restoreSessionVersion
    const revision = totalRevision
    const requestToken = ++summaryRequestToken
    try {
      const summary = await favoriteService.getSummary({ skipErrorToast: true })
      if (
        pendingTotalChanges.size > 0 ||
        sessionVersion !== restoreSessionVersion ||
        revision !== totalRevision ||
        requestToken !== summaryRequestToken
      ) {
        return
      }
      total.value = normalizeFavoritesSummaryCount(summary) ?? total.value
    } catch {
      if (
        pendingTotalChanges.size > 0 ||
        sessionVersion !== restoreSessionVersion ||
        revision !== totalRevision ||
        requestToken !== summaryRequestToken
      ) {
        return
      }
      // Retain a known total; an incomplete or unavailable summary is not a zero count.
    }
  }

  async function fetchFolders() {
    abortFetchFolders()
    const controller = new AbortController()
    fetchFoldersController = controller
    const requestToken = ++fetchFoldersToken

    try {
      const res = await favoriteService.getFolders({
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (controller.signal.aborted || requestToken !== fetchFoldersToken) return false
      folders.value = res.folders
      return true
    } catch {
      return false
    } finally {
      if (fetchFoldersController === controller) {
        fetchFoldersController = null
      }
    }
  }

  async function fetchTags() {
    abortFetchTags()
    const controller = new AbortController()
    fetchTagsController = controller
    const requestToken = ++fetchTagsToken

    try {
      const result = await favoriteService.getTags({
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (controller.signal.aborted || requestToken !== fetchTagsToken) return false
      tags.value = result
      return true
    } catch {
      return false
    } finally {
      if (fetchTagsController === controller) {
        fetchTagsController = null
      }
    }
  }

  async function readFavoriteStatus(postId: string): Promise<boolean | undefined> {
    const key = publicIdKey(postId)
    const cached = checkedPosts.value.get(key)
    if (cached !== undefined) return cached

    const sessionVersion = restoreSessionVersion
    const read: FavoriteCheckRead = {}
    let checks = pendingChecks.get(key)
    if (!checks) {
      checks = new Set()
      pendingChecks.set(key, checks)
    }
    checks.add(read)
    try {
      const res = await favoriteService.check(assertUuidV7String(postId, 'favorite post id'))
      if (sessionVersion !== restoreSessionVersion) return undefined
      const supersedingValue = read.confirmedValue ?? read.newerValue
      if (supersedingValue !== undefined) return supersedingValue
      // Set iteration follows request order; later checks can still supply a fresher result.
      for (const older of checks) {
        if (older === read) break
        older.newerValue = res.is_favorited
      }
      activeFavoritesRead?.checkedPostIds.add(key)
      rememberCheckedPost(key, res.is_favorited)
      return res.is_favorited
    } catch {
      if (sessionVersion !== restoreSessionVersion) return undefined
      // A partial or filtered list can confirm a favorite, never its absence.
      return (
        read.confirmedValue ??
        read.newerValue ??
        checkedPosts.value.get(key) ??
        (items.value.some((item) => matchesPublicId(item.post_id, postId)) ? true : undefined)
      )
    } finally {
      checks.delete(read)
      if (!checks.size && pendingChecks.get(key) === checks) pendingChecks.delete(key)
    }
  }

  async function getFavoriteStatus(postId: string): Promise<boolean | undefined> {
    if (!isUuidV7String(postId)) return undefined
    const key = publicIdKey(postId)
    const sessionVersion = restoreSessionVersion
    const writes = pendingPostWrites.get(key)
    if (writes?.size) {
      const results = await Promise.all([...writes].map(({ request }) => request))
      if (results.some(({ success }) => !success) || sessionVersion !== restoreSessionVersion)
        return undefined
    }
    const cached = checkedPosts.value.get(key)
    if (cached !== undefined) return cached
    let pending = pendingSharedChecks.get(key)
    try {
      if (!pending) {
        pending = {
          request: readFavoriteStatus(postId),
          waiters: 0,
        }
        pendingSharedChecks.set(key, pending)
      }
      pending.waiters++
      const saved = await pending.request
      if (sessionVersion !== restoreSessionVersion) return undefined
      if (pending.confirmation) return pending.confirmation.saved
      return saved
    } finally {
      if (pending && --pending.waiters === 0 && pendingSharedChecks.get(key) === pending)
        pendingSharedChecks.delete(key)
    }
  }

  async function checkFavorited(postId: string, options?: { preserveUnknown?: boolean }) {
    return (await readFavoriteStatus(postId)) ?? (options?.preserveUnknown ? null : false)
  }

  function matchesCurrentFilters(favorite: FavoriteResponse): boolean {
    return (
      (currentFolder.value === undefined || currentFolder.value === (favorite.folder_name ?? '')) &&
      (currentTag.value === undefined || favorite.tags?.includes(currentTag.value) === true)
    )
  }

  function writePost(
    postId: string,
    kind: PostWrite['kind'],
    submit: () => PostWrite['request'],
    identity?: string
  ): PostWrite['request'] {
    const key = publicIdKey(postId)
    const writes = pendingPostWrites.get(key) ?? new Set<PostWrite>()
    for (const pending of writes) {
      if (kind === 'add' && pending.kind === 'add') {
        if (pending.identity === identity) return pending.request
        continue
      }
      if (kind === 'remove' && pending.kind === kind) return pending.request
      return Promise.resolve({ success: false })
    }
    const request = submit().finally(() => {
      writes.delete(write)
      if (!writes.size && pendingPostWrites.get(key) === writes) pendingPostWrites.delete(key)
    })
    const write: PostWrite = { kind, request, ...(identity === undefined ? {} : { identity }) }
    writes.add(write)
    pendingPostWrites.set(key, writes)
    return request
  }

  function addFavorite(...args: Parameters<typeof createFavorite>) {
    const [postId, options] = args
    const identity = JSON.stringify([options?.folder_name, options?.notes])
    return writePost(postId, 'add', () => createFavorite(...args), identity)
  }

  function confirmFavoriteAdded(
    item: FavoriteResponse,
    counted = items.value.some((row) => publicIdKey(row.id) === publicIdKey(item.id))
  ): boolean {
    recordConfirmedFavorite(item)
    const receiptId = publicIdKey(item.id)
    const alreadyPresent = items.value.some((row) => publicIdKey(row.id) === receiptId)
    if (!alreadyPresent && matchesCurrentFilters(item)) items.value.unshift(item)
    if (counted) totalRevision += 1
    else adjustTotal(1)
    confirmCheckedPost(item.post_id, true)
    return alreadyPresent
  }

  function confirmFavoriteRemoved(postId: string, removed: boolean): void {
    activeFavoritesRead?.deletedPostIds.add(publicIdKey(postId))
    items.value = items.value.filter((item) => publicIdKey(item.post_id) !== publicIdKey(postId))
    confirmCheckedPost(postId, false)
    if (removed) {
      adjustTotal(-1)
    } else {
      totalRevision += 1
      void refreshSummary()
    }
  }

  async function createFavorite(
    postId: string,
    options?: { folder_name?: string; notes?: string },
    feedback?: FavoriteFeedbackConfig
  ) {
    const sessionVersion = restoreSessionVersion
    const countedFavoriteIds = new Set(items.value.map((item) => publicIdKey(item.id)))
    const finishTotalChange = beginTotalChange()
    try {
      const publicPostId = assertUuidV7String(postId, 'favorite post id')
      const requestConfig = feedbackRequestConfig(feedback)
      const res = requestConfig
        ? await favoriteService.create(publicPostId, options, requestConfig)
        : await favoriteService.create(publicPostId, options)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      if (confirmFavoriteAdded(res, countedFavoriteIds.has(publicIdKey(res.id)))) {
        // Pending writes cannot replace the known summary; a receipt arriving in a list
        // still counts once unless it was already present when this creation began.
        await refreshSummary()
      }
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      confirmCheckedPost(postId, true)
      return { success: true, data: res }
    } catch (cause) {
      return { success: false, error: 'favorite.error.addFailed', cause }
    } finally {
      finishTotalChange()
    }
  }

  function restoreFavorite(...args: Parameters<typeof restoreRemovedFavorite>) {
    return writePost(args[0].post_id, 'custom', () => restoreRemovedFavorite(...args))
  }

  async function restoreRemovedFavorite(
    original: FavoriteResponse,
    position = 0,
    feedback?: FavoriteFeedbackConfig
  ) {
    const sessionVersion = restoreSessionVersion
    const counted = items.value.some((item) => matchesPublicId(item.post_id, original.post_id))
    const finishTotalChange = beginTotalChange()
    try {
      const publicPostId = assertUuidV7String(original.post_id, 'favorite post id')
      const options = {
        ...(original.folder_name == null ? {} : { folder_name: original.folder_name }),
        ...(original.notes == null ? {} : { notes: original.notes }),
        ...(original.tags == null ? {} : { tags: [...original.tags] }),
      }
      const requestConfig = feedbackRequestConfig(feedback)
      const receipt = requestConfig
        ? await favoriteService.create(publicPostId, options, requestConfig)
        : await favoriteService.create(publicPostId, options)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      const restored = { ...options, ...receipt }
      const alreadyPresent = items.value.some(
        (item) => publicIdKey(item.post_id) === publicIdKey(restored.post_id)
      )
      if (!alreadyPresent && matchesCurrentFilters(restored)) {
        items.value.splice(Math.min(position, items.value.length), 0, {
          ...restored,
          ...(restored.post || !original.post ? {} : { post: original.post }),
        })
      }
      recordConfirmedFavorite(restored)
      confirmCheckedPost(original.post_id, true)
      if (counted) totalRevision += 1
      else adjustTotal(1)
      await refreshSummary()
      return { success: sessionVersion === restoreSessionVersion }
    } catch {
      return { success: false }
    } finally {
      finishTotalChange()
    }
  }

  function removeFavorite(favoriteId: string): PostWrite['request'] {
    const key = publicIdKey(favoriteId)
    const pending = pendingRemovalsByFavoriteId.get(key)
    if (pending) return pending
    const request = removeFavoriteOnce(favoriteId).finally(() => {
      if (pendingRemovalsByFavoriteId.get(key) === request) pendingRemovalsByFavoriteId.delete(key)
    })
    pendingRemovalsByFavoriteId.set(key, request)
    return request
  }

  async function removeFavoriteOnce(favoriteId: string) {
    const sessionVersion = restoreSessionVersion
    const finishTotalChange = beginTotalChange()
    try {
      const item = items.value.find((f) => publicIdKey(f.id) === publicIdKey(favoriteId))
      await favoriteService.remove(assertUuidV7String(favoriteId, 'favorite id'))
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      activeFavoritesRead?.deletedFavoriteIds.add(publicIdKey(favoriteId))
      if (item) activeFavoritesRead?.deletedPostIds.add(publicIdKey(item.post_id))
      items.value = items.value.filter((f) => publicIdKey(f.id) !== publicIdKey(favoriteId))
      adjustTotal(-1)
      if (item) {
        confirmCheckedPost(item.post_id, false)
      }
      return { success: true }
    } catch {
      return { success: false, error: 'favorite.error.removeFailed' }
    } finally {
      finishTotalChange()
    }
  }

  function removeFavoriteByPostId(...args: Parameters<typeof removePostFavorite>) {
    const [postId, , expectedFavoriteId] = args
    return writePost(postId, expectedFavoriteId === undefined ? 'remove' : 'custom', () =>
      removePostFavorite(...args)
    )
  }

  async function removePostFavorite(
    postId: string,
    feedback?: FavoriteFeedbackConfig,
    expectedFavoriteId?: FavoriteResponse['id']
  ) {
    const sessionVersion = restoreSessionVersion
    const { signal } = removeByPostSession
    const finishTotalChange = beginTotalChange()
    try {
      const publicPostId = assertUuidV7String(postId, 'favorite post id')
      const requestConfig = { ...feedbackRequestConfig(feedback), signal }
      const removed =
        expectedFavoriteId !== undefined
          ? await favoriteService.removeByPostId(publicPostId, requestConfig, expectedFavoriteId)
          : requestConfig
            ? await favoriteService.removeByPostId(publicPostId, requestConfig)
            : await favoriteService.removeByPostId(publicPostId)
      if (signal.aborted || sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      confirmFavoriteRemoved(postId, removed !== undefined)
      if (!removed) {
        return { success: true }
      }
      return { success: true, data: removed }
    } catch (cause) {
      if (signal.aborted) return { success: false }
      return { success: false, error: 'favorite.error.removeFailed', cause }
    } finally {
      finishTotalChange()
    }
  }

  async function updateFavorite(
    favoriteId: string,
    data: FavoriteUpdateRequest,
    feedback?: FavoriteFeedbackConfig
  ) {
    const sessionVersion = restoreSessionVersion
    const folderAtStart = currentFolder.value
    const tagAtStart = currentTag.value
    const key = publicIdKey(favoriteId)
    const original = items.value.find((item) => publicIdKey(item.id) === key)
    const updateToken = Symbol()
    const updates = pendingFavoriteUpdates.get(key) ?? {
      pending: 0,
      latest: updateToken,
      overlapped: false,
    }
    updates.overlapped ||= updates.pending > 0
    updates.pending += 1
    updates.latest = updateToken
    pendingFavoriteUpdates.set(key, updates)
    let shouldRefresh = false
    try {
      const id = assertUuidV7String(favoriteId, 'favorite id')
      const config = feedbackRequestConfig(feedback)
      const res = config
        ? await favoriteService.update(id, data, config)
        : await favoriteService.update(id, data)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      const idx = items.value.findIndex((f) => publicIdKey(f.id) === key)
      const current = items.value[idx]
      const expected = original ?? current
      if (
        expected &&
        res.post_id !== undefined &&
        !matchesPublicId(expected.post_id, res.post_id)
      ) {
        return { success: false, error: 'favorite.error.updateFailed' }
      }
      if (updates.latest !== updateToken) return { success: true, data: res }
      if (current) {
        const updated = { ...current, ...data, ...res, id: current.id, post_id: current.post_id }
        recordConfirmedFavorite(updated)
        if (matchesCurrentFilters(updated)) items.value[idx] = updated
        else items.value.splice(idx, 1)
      }
      shouldRefresh = currentFolder.value !== folderAtStart || currentTag.value !== tagAtStart
      return { success: true, data: res }
    } catch {
      return { success: false, error: 'favorite.error.updateFailed' }
    } finally {
      updates.pending -= 1
      if (pendingFavoriteUpdates.get(key) === updates) {
        if (updates.pending === 0) {
          pendingFavoriteUpdates.delete(key)
          // Response order does not reveal which overlapping edit the server saved last.
          shouldRefresh ||= updates.overlapped
        }
        if (shouldRefresh) void fetchFavorites(true)
      }
    }
  }

  function setFilter(
    options: { folder?: string | undefined; tag?: string | undefined },
    shouldFetch = true
  ) {
    const filtersChanged =
      currentFolder.value !== options.folder || currentTag.value !== options.tag
    currentFolder.value = options.folder
    currentTag.value = options.tag
    if (filtersChanged) {
      items.value = items.value.filter(matchesCurrentFilters)
      nextCursor.value = null
      restartPagination()
    }
    if (shouldFetch) void fetchFavorites(true)
  }

  function $reset() {
    restoreSessionVersion += 1
    removeByPostSession.abort()
    removeByPostSession = new AbortController()
    totalRevision += 1
    summaryRequestToken += 1
    pendingTotalChanges.clear()
    abortFetchFavorites()
    abortFetchFolders()
    abortFetchTags()
    items.value = []
    folders.value = []
    tags.value = []
    total.value = null
    nextCursor.value = null
    restartPagination()
    isLoading.value = false
    error.value = null
    hasPaginationError.value = false
    checkedPosts.value.clear()
    pendingSharedChecks.clear()
    pendingChecks.clear()
    pendingPostWrites.clear()
    pendingRemovalsByFavoriteId.clear()
    pendingFavoriteUpdates.clear()
    currentFolder.value = undefined
    currentTag.value = undefined
  }

  const stopPrivateSessionReset = registerPrivateSessionReset($reset)
  onScopeDispose(() => {
    stopPrivateSessionReset()
    removeByPostSession.abort()
  })
  onScopeDispose(
    onOfflineFavoriteChange((change) => {
      if (change.saved) {
        if (confirmFavoriteAdded(change.item)) void refreshSummary()
      } else {
        confirmFavoriteRemoved(change.id, change.removed)
      }
    })
  )

  watch(pageSize, (nextPageSize, previousPageSize) => {
    if (nextPageSize === previousPageSize) return
    if (items.value.length === 0 && !isLoading.value) return restartPagination()
    void fetchFavorites(true)
  })

  return {
    items,
    folders,
    tags,
    total,
    nextCursor,
    isLoading,
    error,
    hasPaginationError,
    hasMore,
    currentFolder,
    currentTag,
    currentListGeneration,
    fetchFavorites,
    loadMore,
    fetchFolders,
    fetchTags,
    checkFavorited,
    getFavoriteStatus,
    readFavoriteStatus,
    setKnownFavoriteStatus,
    addFavorite,
    restoreFavorite,
    removeFavorite,
    removeFavoriteByPostId,
    updateFavorite,
    setFilter,
    $reset,
  }
})
