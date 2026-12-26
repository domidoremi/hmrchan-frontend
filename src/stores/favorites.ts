import { assertUuidV7String, isUuidV7String } from '@/types/publicId'
import { ref, computed, watch, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import {
  favoriteService,
  type FavoriteResponse,
  type FavoriteFolder,
  type FavoriteTagStats,
  type ListFavoritesParams,
} from '@/api/favoriteService'
import type { RequestConfig } from '@/api/client'
import { normalizeFavoritesSummaryCount } from '@/api/summaryCounts'
import { mergeById, readFeedCursor, waitForFeedTask } from '@/utils/feedPagination'
import { useSettingsStore } from '@/stores/settings'
import { resolvePreferredPageSize } from '@/composables/usePreferredPageSize'
import { registerPrivateSessionReset } from '@/services/privateSessionState'

export type FavoriteFeedbackConfig = Pick<RequestConfig, 'skipErrorToast'>

function feedbackRequestConfig(
  feedback?: FavoriteFeedbackConfig
): FavoriteFeedbackConfig | undefined {
  const skipErrorToast = feedback?.skipErrorToast
  return skipErrorToast === undefined ? undefined : { skipErrorToast }
}

const CHECKED_POST_CACHE_LIMIT = 300

type PostWrite = {
  kind: 'add' | 'remove' | 'custom'
  request: Promise<{ success: boolean; data?: FavoriteResponse; error?: string }>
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
  const hasMore = computed(() => nextCursor.value !== null)
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const hasPaginationError = ref(false)

  const checkedPosts = ref<Map<string, boolean>>(new Map())
  const pendingPostChecks = new Map<string, Promise<boolean | undefined>>()
  const pendingPostWrites = new Map<string, PostWrite>()
  const pendingFavoriteUpdates = new Map<
    string,
    { pending: number; latest: symbol; overlapped: boolean }
  >()

  const currentFolder = ref<string | undefined>(undefined)
  const currentTag = ref<string | undefined>(undefined)
  let fetchFavoritesController: AbortController | null = null
  let fetchFavoritesReset = false
  let fetchFavoritesToken = 0
  let restoreSessionVersion = 0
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
  }

  function invalidateFavoritesAfterRemoval() {
    if (fetchFavoritesController && fetchFavoritesReset) void fetchFavorites(true)
    else abortFetchFavorites()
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
    pendingPostChecks.delete(postId)
    const cache = checkedPosts.value
    if (cache.has(postId)) {
      cache.delete(postId)
    } else if (cache.size >= CHECKED_POST_CACHE_LIMIT) {
      const oldestKey = cache.keys().next().value
      if (oldestKey !== undefined) {
        cache.delete(oldestKey)
      }
    }
    cache.set(postId, value)
  }

  function setKnownFavoriteStatus(postId: string, value: boolean): void {
    if (!isUuidV7String(postId)) return
    rememberCheckedPost(postId, value)
  }

  async function fetchFavorites(reset = false): Promise<boolean> {
    if (reset) {
      abortFetchFavorites()
    } else if (isLoading.value) {
      return false
    }

    const controller = new AbortController()
    fetchFavoritesController = controller
    fetchFavoritesReset = reset
    const requestToken = ++fetchFavoritesToken
    const initialIds = reset ? new Set(items.value.map(({ id }) => id)) : null

    isLoading.value = true
    error.value = null
    hasPaginationError.value = false

    try {
      const params: ListFavoritesParams = {
        limit: pageSize.value,
        cursor: reset ? null : nextCursor.value,
        ...(currentFolder.value !== undefined ? { folder_name: currentFolder.value } : {}),
        ...(currentTag.value !== undefined ? { tag: currentTag.value } : {}),
      }

      const request = favoriteService.list(params, {
        signal: controller.signal,
        skipErrorToast: true,
      })
      const res = await (reset ? request : waitForFeedTask(request, controller.signal))
      if (controller.signal.aborted || requestToken !== fetchFavoritesToken) return false

      const next = readFeedCursor(res, reset ? undefined : seenCursors)
      // Keep additions confirmed after this request began; its snapshot may omit them.
      const retained = initialIds
        ? items.value.filter(({ id }) => !initialIds.has(id))
        : items.value
      const merged = mergeById(retained, res.items)
      for (const { post_id } of res.items) {
        if (isUuidV7String(post_id)) rememberCheckedPost(post_id, true)
      }
      items.value = merged
      if (reset || !next) seenCursors.clear()
      if (next) seenCursors.add(next)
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

  async function refreshSummary(fallbackToLoadedItems = true): Promise<void> {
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
      total.value = normalizeFavoritesSummaryCount(summary)
    } catch {
      if (
        pendingTotalChanges.size > 0 ||
        sessionVersion !== restoreSessionVersion ||
        revision !== totalRevision ||
        requestToken !== summaryRequestToken
      ) {
        return
      }
      if (fallbackToLoadedItems) total.value = null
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
      if (controller.signal.aborted || requestToken !== fetchFoldersToken) return
      folders.value = res.folders
    } catch {
      if (controller.signal.aborted || requestToken !== fetchFoldersToken) return
      // silent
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
      if (controller.signal.aborted || requestToken !== fetchTagsToken) return
      tags.value = result
    } catch {
      if (controller.signal.aborted || requestToken !== fetchTagsToken) return
      // silent
    } finally {
      if (fetchTagsController === controller) {
        fetchTagsController = null
      }
    }
  }

  async function getFavoriteStatus(postId: string): Promise<boolean | undefined> {
    // A second surface must not toggle from the value cached before a pending write.
    const sessionVersion = restoreSessionVersion
    const writing = pendingPostWrites.get(postId)
    if (writing) {
      const result = await writing.request
      if (!result.success || sessionVersion !== restoreSessionVersion) return undefined
    }
    const cached = checkedPosts.value.get(postId)
    if (cached !== undefined) return cached
    const pendingCheck = pendingPostChecks.get(postId)
    if (pendingCheck) return pendingCheck

    const request = Promise.resolve()
      .then(async () => {
        try {
          const res = await favoriteService.check(assertUuidV7String(postId, 'favorite post id'))
          if (sessionVersion !== restoreSessionVersion) return undefined
          if (pendingPostChecks.get(postId) !== request) {
            return checkedPosts.value.get(postId)
          }
          rememberCheckedPost(postId, res.is_favorited)
          return res.is_favorited
        } catch {
          return undefined
        }
      })
      .finally(() => {
        if (pendingPostChecks.get(postId) === request) {
          pendingPostChecks.delete(postId)
        }
      })
    pendingPostChecks.set(postId, request)
    return request
  }

  async function checkFavorited(postId: string): Promise<boolean> {
    return (await getFavoriteStatus(postId)) ?? false
  }

  function matchesCurrentFilters(favorite: FavoriteResponse): boolean {
    return (
      (currentFolder.value === undefined || currentFolder.value === favorite.folder_name) &&
      (currentTag.value === undefined || favorite.tags?.includes(currentTag.value) === true)
    )
  }

  function writePost(
    postId: string,
    kind: PostWrite['kind'],
    submit: () => PostWrite['request']
  ): PostWrite['request'] {
    const pending = pendingPostWrites.get(postId)
    if (pending) {
      // Opposite changes, edits and record-specific undo cannot share a success result.
      if (kind !== 'custom' && pending.kind === kind) return pending.request
      return Promise.resolve({ success: false })
    }
    const request = submit().finally(() => {
      if (pendingPostWrites.get(postId)?.request === request) pendingPostWrites.delete(postId)
    })
    pendingPostWrites.set(postId, { kind, request })
    return request
  }

  function addFavorite(...args: Parameters<typeof createFavorite>) {
    const [postId, options] = args
    return writePost(postId, options ? 'custom' : 'add', () => createFavorite(...args))
  }

  async function createFavorite(
    postId: string,
    options?: { folder_name?: string; notes?: string },
    feedback?: FavoriteFeedbackConfig
  ) {
    const sessionVersion = restoreSessionVersion
    const finishTotalChange = beginTotalChange()
    try {
      const publicPostId = assertUuidV7String(postId, 'favorite post id')
      const requestConfig = feedbackRequestConfig(feedback)
      const res = requestConfig
        ? await favoriteService.create(publicPostId, options, requestConfig)
        : await favoriteService.create(publicPostId, options)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      const alreadyPresent = items.value.some((item) => item.post_id === res.post_id)
      if (!alreadyPresent && matchesCurrentFilters(res)) items.value.unshift(res)
      adjustTotal(1)
      rememberCheckedPost(postId, true)
      return { success: true, data: res }
    } catch {
      return { success: false, error: 'favorite.error.addFailed' }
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
    const finishTotalChange = beginTotalChange()
    try {
      const publicPostId = assertUuidV7String(original.post_id, 'favorite post id')
      const options = {
        ...(original.folder_name == null ? {} : { folder_name: original.folder_name }),
        ...(original.notes == null ? {} : { notes: original.notes }),
        ...(original.tags == null ? {} : { tags: [...original.tags] }),
      }
      const requestConfig = feedbackRequestConfig(feedback)
      const restored = requestConfig
        ? await favoriteService.create(publicPostId, options, requestConfig)
        : await favoriteService.create(publicPostId, options)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      const alreadyPresent = items.value.some((item) => item.post_id === restored.post_id)
      if (!alreadyPresent && matchesCurrentFilters(restored)) {
        items.value.splice(Math.min(position, items.value.length), 0, {
          ...restored,
          ...(restored.post || !original.post ? {} : { post: original.post }),
        })
      }
      rememberCheckedPost(original.post_id, true)
      if (alreadyPresent) {
        // A refreshed list can contain the restored favorite before its total is confirmed.
        totalRevision += 1
        total.value = null
      } else {
        adjustTotal(1)
      }
      await refreshSummary(false)
      return { success: sessionVersion === restoreSessionVersion }
    } catch {
      return { success: false }
    } finally {
      finishTotalChange()
    }
  }

  async function removeFavorite(favoriteId: string) {
    const sessionVersion = restoreSessionVersion
    const finishTotalChange = beginTotalChange()
    try {
      const item = items.value.find((f) => f.id === favoriteId)
      await favoriteService.remove(assertUuidV7String(favoriteId, 'favorite id'))
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      items.value = items.value.filter((f) => f.id !== favoriteId)
      adjustTotal(-1)
      if (item) {
        rememberCheckedPost(item.post_id, false)
      }
      invalidateFavoritesAfterRemoval()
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
    const finishTotalChange = beginTotalChange()
    try {
      const publicPostId = assertUuidV7String(postId, 'favorite post id')
      const requestConfig = feedbackRequestConfig(feedback)
      const removed =
        expectedFavoriteId !== undefined
          ? await favoriteService.removeByPostId(publicPostId, requestConfig, expectedFavoriteId)
          : requestConfig
            ? await favoriteService.removeByPostId(publicPostId, requestConfig)
            : await favoriteService.removeByPostId(publicPostId)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      finishTotalChange()
      items.value = items.value.filter((f) => f.post_id !== postId)
      rememberCheckedPost(postId, false)
      invalidateFavoritesAfterRemoval()
      if (!removed) {
        // Another tab may have removed it before the last summary was read.
        totalRevision += 1
        total.value = null
        if (!fetchFavoritesController) void refreshSummary()
        return { success: true }
      }
      adjustTotal(-1)
      return { success: true, data: removed }
    } catch {
      return { success: false, error: 'favorite.error.removeFailed' }
    } finally {
      finishTotalChange()
    }
  }

  async function updateFavorite(
    favoriteId: string,
    data: { folder_name?: string | null; notes?: string | null }
  ) {
    const sessionVersion = restoreSessionVersion
    const folderAtStart = currentFolder.value
    const tagAtStart = currentTag.value
    const updateToken = Symbol()
    const updates = pendingFavoriteUpdates.get(favoriteId) ?? {
      pending: 0,
      latest: updateToken,
      overlapped: false,
    }
    updates.overlapped ||= updates.pending > 0
    updates.pending += 1
    updates.latest = updateToken
    pendingFavoriteUpdates.set(favoriteId, updates)
    let shouldRefresh = false
    try {
      const res = await favoriteService.update(assertUuidV7String(favoriteId, 'favorite id'), data)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      if (updates.latest !== updateToken) return { success: true, data: res }
      const idx = items.value.findIndex((f) => f.id === favoriteId)
      if (idx !== -1) {
        if (matchesCurrentFilters(res)) items.value[idx] = res
        else items.value.splice(idx, 1)
      }
      shouldRefresh =
        fetchFavoritesController !== null ||
        currentFolder.value !== folderAtStart ||
        currentTag.value !== tagAtStart
      return { success: true, data: res }
    } catch {
      return { success: false, error: 'favorite.error.updateFailed' }
    } finally {
      updates.pending -= 1
      if (pendingFavoriteUpdates.get(favoriteId) === updates) {
        if (updates.pending === 0) {
          pendingFavoriteUpdates.delete(favoriteId)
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
      seenCursors.clear()
    }
    if (shouldFetch) void fetchFavorites(true)
  }

  function $reset() {
    restoreSessionVersion += 1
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
    seenCursors.clear()
    isLoading.value = false
    error.value = null
    hasPaginationError.value = false
    checkedPosts.value.clear()
    pendingPostChecks.clear()
    pendingPostWrites.clear()
    pendingFavoriteUpdates.clear()
    currentFolder.value = undefined
    currentTag.value = undefined
  }

  onScopeDispose(registerPrivateSessionReset($reset))

  watch(pageSize, (nextPageSize, previousPageSize) => {
    if (nextPageSize === previousPageSize) return
    if (items.value.length === 0 && !isLoading.value) return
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
    fetchFavorites,
    loadMore,
    fetchFolders,
    fetchTags,
    checkFavorited,
    getFavoriteStatus,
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
