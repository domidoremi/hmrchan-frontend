import { assertUuidV7String, matchesPublicId, publicIdKey } from '@/types/publicId'
import { ref, computed, watch, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import {
  favoriteService,
  type FavoriteCreateRequest,
  type FavoriteResponse,
  type FavoriteFolder,
  type FavoriteTagStats,
  type ListFavoritesParams,
} from '@/api/favoriteService'
import type { RequestConfig } from '@/api/client'
import { normalizeFavoritesSummaryCount } from '@/api/summaryCounts'
import { useSettingsStore } from '@/stores/settings'
import { resolvePreferredPageSize } from '@/composables/usePreferredPageSize'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { onOfflineFavoriteChange } from '@/services/favoriteChanges'
import { readFeedCursor } from '@/utils/feedCursor'
import { mergeByKey } from '@/utils/mergeById'

export type FavoriteFeedbackConfig = Pick<RequestConfig, 'skipErrorToast'>

function feedbackRequestConfig(
  feedback?: FavoriteFeedbackConfig
): FavoriteFeedbackConfig | undefined {
  const skipErrorToast = feedback?.skipErrorToast
  return skipErrorToast === undefined ? undefined : { skipErrorToast }
}

const CHECKED_POST_CACHE_LIMIT = 300

function normalizeFavoriteRow(item: FavoriteResponse): FavoriteResponse {
  if (typeof item?.post_id === 'string' && item.post_id.trim()) return item
  const postId = item?.post?.id
  if (typeof postId !== 'string' || !postId.trim()) throw new Error('Invalid favorite post id')
  return { ...item, post_id: postId }
}

function favoriteKey(item: FavoriteResponse): string {
  // Legacy rows can lack a favorite ID. Keep their post keys separate from real favorite IDs.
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

type FavoriteAdditionOptions = Pick<FavoriteCreateRequest, 'folder_name' | 'notes'>
type FavoriteRemovalFailure = { success: false; error?: 'favorite.error.removeFailed' }
type FavoriteRemovalResult = { success: true } | FavoriteRemovalFailure
type PostRemovalResult =
  { success: true; removed: FavoriteResponse | null } | FavoriteRemovalFailure

interface FavoriteWrite<T> {
  request: Promise<T>
  isCurrent: () => boolean
}

function currentWrite<T>(requests: Map<string, FavoriteWrite<T>>, id: string) {
  const pending = requests.get(publicIdKey(id))
  return pending?.isCurrent() ? pending.request : undefined
}

function shareFavoriteWrite<T>(
  requests: Map<string, FavoriteWrite<T>>,
  id: string,
  write: () => Promise<T>,
  isCurrent: () => boolean = () => true
): Promise<T> {
  const pending = currentWrite(requests, id)
  if (pending) return pending

  const key = publicIdKey(id)
  const request = write().finally(() => {
    if (requests.get(key)?.request === request) requests.delete(key)
  })
  requests.set(key, { request, isCurrent })
  return request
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
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  const checkedPosts = ref<Map<string, boolean>>(new Map())
  const pendingChecks = new Map<string, Set<FavoriteCheckRead>>()
  const pendingFavoriteAdditions = new Map<string, FavoriteWrite<FavoriteResponse | undefined>>()
  const pendingFavoriteRemovals = new Map<
    string,
    FavoriteWrite<FavoriteResponse | null | undefined>
  >()
  const pendingRemovalsByFavoriteId = new Map<string, FavoriteWrite<FavoriteRemovalResult>>()

  const currentFolder = ref<string | undefined>(undefined)
  const currentTag = ref<string | undefined>(undefined)
  let fetchFavoritesController: AbortController | null = null
  let fetchFavoritesToken = 0
  let activeFavoritesRead: FavoritesListRead | null = null
  let restoreSessionVersion = 0
  let favoriteCountRevision = 0
  let summaryRequestToken = 0
  let fetchFoldersController: AbortController | null = null
  let fetchFoldersToken = 0
  let fetchTagsController: AbortController | null = null
  let fetchTagsToken = 0

  const hasMore = computed(() => nextCursor.value !== null)

  function abortFetchFavorites() {
    const read = activeFavoritesRead
    fetchFavoritesController?.abort()
    fetchFavoritesController = null
    if (activeFavoritesRead === read) activeFavoritesRead = null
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

  function confirmCheckedPost(postId: string, value: boolean): void {
    const key = publicIdKey(postId)
    pendingChecks.get(key)?.forEach((read) => {
      read.confirmedValue = value
    })
    rememberCheckedPost(key, value)
  }

  function matchesCurrentFilter(item: FavoriteResponse): boolean {
    return (
      (currentFolder.value === undefined || currentFolder.value === item.folder_name) &&
      (currentTag.value === undefined || item.tags?.includes(currentTag.value) === true)
    )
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
      seenCursors.clear()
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

    try {
      const params: ListFavoritesParams = {
        limit: pageSize.value,
        cursor: reset ? null : nextCursor.value,
        ...(currentFolder.value !== undefined ? { folder_name: currentFolder.value } : {}),
        ...(currentTag.value !== undefined ? { tag: currentTag.value } : {}),
      }

      const res = await favoriteService.list(params, {
        signal: controller.signal,
        skipErrorToast: true,
      })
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
      // Recheck an older negative result when a fresh page includes the post again.
      for (const { post_id } of incomingItems) {
        const key = publicIdKey(post_id)
        if (!read.checkedPostIds.has(key) && checkedPosts.value.get(key) === false) {
          checkedPosts.value.delete(key)
        }
      }
      if (reset) {
        items.value.forEach((item, index) => {
          if (read.confirmedPostIds.has(publicIdKey(item.post_id)) && matchesCurrentFilter(item)) {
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
      if (reset) nextCursor.value = null
      error.value = 'favorite.error.fetchFailed'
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

  async function refreshSummary(): Promise<void> {
    const sessionVersion = restoreSessionVersion
    const countRevision = favoriteCountRevision
    const requestToken = ++summaryRequestToken
    const isCurrentRequest = () =>
      sessionVersion === restoreSessionVersion &&
      countRevision === favoriteCountRevision &&
      requestToken === summaryRequestToken

    try {
      const summary = await favoriteService.getSummary({ skipErrorToast: true })
      if (!isCurrentRequest()) return
      total.value = normalizeFavoritesSummaryCount(summary) ?? total.value
    } catch {
      // Keep unknown totals unset so the visible row count remains a live fallback.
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

  async function checkFavorited(postId: string): Promise<boolean> {
    return (await readFavoriteStatus(postId)) ?? false
  }

  function pendingFavoriteStatus(postId: string): Promise<boolean | undefined> | undefined {
    const adding = currentWrite(pendingFavoriteAdditions, postId)
    const removing = currentWrite(pendingFavoriteRemovals, postId)
    const pending = adding ?? removing
    // A failed or superseded write needs a fresh check, not an assumed reversal.
    return pending?.then(
      (result) => (result === undefined ? undefined : Boolean(adding)),
      () => undefined
    )
  }

  async function addFavorite(
    postId: string,
    options?: FavoriteAdditionOptions,
    feedback?: FavoriteFeedbackConfig
  ) {
    try {
      const data = await addFavoriteOrThrow(postId, options, feedback)
      return data ? { success: true, data } : { success: false }
    } catch {
      return { success: false, error: 'favorite.error.addFailed' }
    }
  }

  function confirmFavoriteAdded(item: FavoriteResponse) {
    recordConfirmedFavorite(item)
    // A refresh can already include this creation and its updated summary.
    if (!items.value.some((row) => matchesPublicId(row.id, item.id))) {
      favoriteCountRevision += 1
      if (matchesCurrentFilter(item)) items.value.unshift(item)
      if (typeof total.value === 'number') total.value += 1
    }
    confirmCheckedPost(item.post_id, true)
  }

  function addFavoriteOrThrow(
    postId: string,
    options?: FavoriteAdditionOptions,
    feedback?: FavoriteFeedbackConfig,
    isCurrentSession?: () => boolean
  ) {
    const sessionVersion = restoreSessionVersion
    const create = async () => {
      const publicPostId = assertUuidV7String(postId, 'favorite post id')
      const requestConfig = feedbackRequestConfig(feedback)
      const res = requestConfig
        ? await favoriteService.create(publicPostId, options, requestConfig)
        : await favoriteService.create(publicPostId, options)
      if (sessionVersion !== restoreSessionVersion || isCurrentSession?.() === false)
        return undefined
      confirmFavoriteAdded(res)
      return res
    }
    // Only plain saves are interchangeable across views, not writes with folder or note data.
    return options === undefined
      ? shareFavoriteWrite(pendingFavoriteAdditions, postId, create, isCurrentSession)
      : create()
  }

  async function restoreFavorite(
    original: FavoriteResponse,
    position = 0,
    feedback?: FavoriteFeedbackConfig
  ) {
    const sessionVersion = restoreSessionVersion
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
      favoriteCountRevision += 1
      recordConfirmedFavorite(restored)
      const alreadyPresent = items.value.some((item) =>
        matchesPublicId(item.post_id, restored.post_id)
      )
      if (!alreadyPresent && matchesCurrentFilter(restored)) {
        items.value.splice(Math.min(position, items.value.length), 0, {
          ...restored,
          ...(restored.post || !original.post ? {} : { post: original.post }),
        })
      }
      confirmCheckedPost(original.post_id, true)
      if (!alreadyPresent && typeof total.value === 'number') total.value += 1
      await refreshSummary()
      return { success: sessionVersion === restoreSessionVersion }
    } catch {
      return { success: false }
    }
  }

  function removeFavorite(favoriteId: string): Promise<FavoriteRemovalResult> {
    return shareFavoriteWrite(pendingRemovalsByFavoriteId, favoriteId, () =>
      removeFavoriteOnce(favoriteId)
    )
  }

  async function removeFavoriteOnce(favoriteId: string): Promise<FavoriteRemovalResult> {
    const sessionVersion = restoreSessionVersion
    try {
      const item = items.value.find((f) => matchesPublicId(f.id, favoriteId))
      await favoriteService.remove(assertUuidV7String(favoriteId, 'favorite id'))
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      favoriteCountRevision += 1
      activeFavoritesRead?.deletedFavoriteIds.add(publicIdKey(favoriteId))
      if (item) activeFavoritesRead?.deletedPostIds.add(publicIdKey(item.post_id))
      items.value = items.value.filter((f) => !matchesPublicId(f.id, favoriteId))
      if (typeof total.value === 'number') {
        total.value = Math.max(0, total.value - 1)
      }
      if (item) {
        confirmCheckedPost(item.post_id, false)
      }
      return { success: true }
    } catch {
      return { success: false, error: 'favorite.error.removeFailed' }
    }
  }

  async function removeFavoriteByPostId(
    postId: string,
    feedback?: FavoriteFeedbackConfig
  ): Promise<PostRemovalResult> {
    try {
      const removed = await removeFavoriteByPostIdOrThrow(postId, feedback)
      return removed === undefined ? { success: false } : { success: true, removed }
    } catch {
      return { success: false, error: 'favorite.error.removeFailed' }
    }
  }

  function confirmFavoriteRemoved(postId: string, removed: boolean) {
    if (removed) favoriteCountRevision += 1
    activeFavoritesRead?.deletedPostIds.add(publicIdKey(postId))
    items.value = items.value.filter((item) => !matchesPublicId(item.post_id, postId))
    if (removed && typeof total.value === 'number') {
      total.value = Math.max(0, total.value - 1)
    }
    confirmCheckedPost(postId, false)
  }

  function removeFavoriteByPostIdOrThrow(
    postId: string,
    feedback?: FavoriteFeedbackConfig,
    isCurrentSession?: () => boolean
  ) {
    const sessionVersion = restoreSessionVersion
    return shareFavoriteWrite(
      pendingFavoriteRemovals,
      postId,
      async () => {
        const publicPostId = assertUuidV7String(postId, 'favorite post id')
        const requestConfig = feedbackRequestConfig(feedback)
        const removed = requestConfig
          ? await favoriteService.removeByPostIdWithSnapshot(publicPostId, requestConfig)
          : await favoriteService.removeByPostIdWithSnapshot(publicPostId)
        if (sessionVersion !== restoreSessionVersion || isCurrentSession?.() === false)
          return undefined
        confirmFavoriteRemoved(postId, removed !== null)
        return removed
      },
      isCurrentSession
    )
  }

  // The action strip needs the original error to decide whether to queue an offline retry.
  async function setPostFavorite(postId: string, saved: boolean, isCurrentSession: () => boolean) {
    const result = saved
      ? await addFavoriteOrThrow(postId, undefined, undefined, isCurrentSession)
      : await removeFavoriteByPostIdOrThrow(postId, undefined, isCurrentSession)
    return result !== undefined
  }

  async function updateFavorite(
    favoriteId: string,
    data: { folder_name?: string | null; notes?: string | null }
  ) {
    const sessionVersion = restoreSessionVersion
    const original = items.value.find((f) => matchesPublicId(f.id, favoriteId))
    try {
      const res = await favoriteService.update(assertUuidV7String(favoriteId, 'favorite id'), data)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      const idx = items.value.findIndex((f) => matchesPublicId(f.id, favoriteId))
      const current = items.value[idx]
      const expected = original ?? current
      if (expected && !matchesPublicId(res.post_id, expected.post_id)) {
        return { success: false, error: 'favorite.error.updateFailed' }
      }
      if (current) {
        const updated = { ...current, ...res, id: current.id, post_id: current.post_id }
        recordConfirmedFavorite(updated)
        if (matchesCurrentFilter(updated)) items.value[idx] = updated
        else items.value.splice(idx, 1)
      }
      return { success: true, data: res }
    } catch {
      return { success: false, error: 'favorite.error.updateFailed' }
    }
  }

  function setFilter(options: { folder?: string | undefined; tag?: string | undefined }) {
    currentFolder.value = options.folder
    currentTag.value = options.tag
    void fetchFavorites(true)
  }

  function $reset() {
    restoreSessionVersion += 1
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
    checkedPosts.value.clear()
    pendingChecks.clear()
    pendingFavoriteAdditions.clear()
    pendingFavoriteRemovals.clear()
    pendingRemovalsByFavoriteId.clear()
    currentFolder.value = undefined
    currentTag.value = undefined
  }

  onScopeDispose(registerPrivateSessionReset($reset))
  onOfflineFavoriteChange((change) => {
    if (change.saved) confirmFavoriteAdded(change.item)
    else confirmFavoriteRemoved(change.id, change.removed)
  })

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
    hasMore,
    currentFolder,
    currentTag,
    fetchFavorites,
    loadMore,
    fetchFolders,
    fetchTags,
    readFavoriteStatus,
    checkFavorited,
    pendingFavoriteStatus,
    setPostFavorite,
    confirmFavoriteAdded,
    confirmFavoriteRemoved,
    addFavorite,
    restoreFavorite,
    removeFavorite,
    removeFavoriteByPostId,
    updateFavorite,
    setFilter,
    $reset,
  }
})
