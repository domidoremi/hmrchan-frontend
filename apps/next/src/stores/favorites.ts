import { assertUuidV7String, publicIdKey } from '@/types/publicId'
import { ref, computed, watch, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import {
  favoriteService,
  type FavoriteCheckResponse,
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

export type FavoriteFeedbackConfig = Pick<RequestConfig, 'skipErrorToast'>

function feedbackRequestConfig(
  feedback?: FavoriteFeedbackConfig
): FavoriteFeedbackConfig | undefined {
  const skipErrorToast = feedback?.skipErrorToast
  return skipErrorToast === undefined ? undefined : { skipErrorToast }
}

const CHECKED_POST_CACHE_LIMIT = 300

interface PendingPostCheck {
  request: Promise<FavoriteCheckResponse>
  waiters: number
  confirmation?: { saved: boolean }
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
  const hasMoreState = ref(false)
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  const checkedPosts = ref<Map<string, boolean>>(new Map())
  const pendingChecks = new Map<string, PendingPostCheck>()
  const pendingFavoriteAdds = new Map<string, Promise<FavoriteResponse>>()

  const currentFolder = ref<string | undefined>(undefined)
  const currentTag = ref<string | undefined>(undefined)
  let fetchFavoritesController: AbortController | null = null
  let fetchFavoritesToken = 0
  let restoreSessionVersion = 0
  let removeByPostSession = new AbortController()
  let fetchFoldersController: AbortController | null = null
  let fetchFoldersToken = 0
  let fetchTagsController: AbortController | null = null
  let fetchTagsToken = 0

  const hasMore = computed(() => hasMoreState.value)

  function abortFetchFavorites() {
    fetchFavoritesController?.abort()
    fetchFavoritesController = null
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

  function confirmCheckedPost(postId: string, saved: boolean): void {
    const pending = pendingChecks.get(publicIdKey(postId))
    if (pending) pending.confirmation = { saved }
    rememberCheckedPost(postId, saved)
  }

  async function fetchFavorites(reset = false): Promise<boolean> {
    if (reset) {
      abortFetchFavorites()
    } else if (isLoading.value) {
      return false
    }

    const controller = new AbortController()
    fetchFavoritesController = controller
    const requestToken = ++fetchFavoritesToken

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

      if (reset) {
        items.value = res.items
      } else {
        const existingIds = new Set(items.value.map((f) => f.id))
        const newItems = res.items.filter((f) => !existingIds.has(f.id))
        items.value = [...items.value, ...newItems]
      }

      nextCursor.value = res.next_cursor ?? null
      hasMoreState.value = Boolean(res.has_more && res.next_cursor)
      if (reset) {
        void refreshSummary()
      }
      return true
    } catch {
      if (controller.signal.aborted || requestToken !== fetchFavoritesToken) return false
      error.value = 'favorite.error.fetchFailed'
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

  async function refreshSummary(): Promise<void> {
    const sessionVersion = restoreSessionVersion
    try {
      const summary = await favoriteService.getSummary({ skipErrorToast: true })
      if (sessionVersion !== restoreSessionVersion) return
      total.value = normalizeFavoritesSummaryCount(summary)
    } catch {
      if (sessionVersion !== restoreSessionVersion) return
      total.value = items.value.length > 0 ? items.value.length : null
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

  async function checkFavorited(postId: string, options?: { preserveUnknown?: boolean }) {
    const key = publicIdKey(postId)
    const cached = checkedPosts.value.get(key)
    if (cached !== undefined) return cached

    const unknown = options?.preserveUnknown ? null : false
    const sessionVersion = restoreSessionVersion
    let pending = pendingChecks.get(key)
    try {
      if (!pending) {
        pending = {
          request: favoriteService.check(assertUuidV7String(postId, 'favorite post id')),
          waiters: 0,
        }
        pendingChecks.set(key, pending)
      }
      pending.waiters++
      const res = await pending.request
      if (sessionVersion !== restoreSessionVersion) return unknown
      // Retain confirmed writes even after their bounded cache entry is evicted.
      if (pending.confirmation) return pending.confirmation.saved
      rememberCheckedPost(postId, res.is_favorited)
      return res.is_favorited
    } catch {
      return sessionVersion === restoreSessionVersion
        ? (pending?.confirmation?.saved ?? checkedPosts.value.get(key) ?? unknown)
        : unknown
    } finally {
      if (pending && --pending.waiters === 0 && pendingChecks.get(key) === pending) {
        pendingChecks.delete(key)
      }
    }
  }

  async function addFavorite(
    postId: string,
    options?: { folder_name?: string; notes?: string },
    feedback?: FavoriteFeedbackConfig
  ) {
    const sessionVersion = restoreSessionVersion
    try {
      const publicPostId = assertUuidV7String(postId, 'favorite post id')
      // Cards and dialogs share a write only when the submitted metadata matches.
      const key = JSON.stringify([publicIdKey(publicPostId), options?.folder_name, options?.notes])
      const pending = pendingFavoriteAdds.get(key)
      let request = pending
      if (!request) {
        const requestConfig = feedbackRequestConfig(feedback)
        request = requestConfig
          ? favoriteService.create(publicPostId, options, requestConfig)
          : favoriteService.create(publicPostId, options)
        pendingFavoriteAdds.set(key, request)
      }
      try {
        const res = await request
        if (sessionVersion !== restoreSessionVersion) return { success: false }
        if (!pending) {
          const receiptId = publicIdKey(res.id)
          if (!items.value.some((item) => publicIdKey(item.id) === receiptId)) {
            items.value.unshift(res)
            if (typeof total.value === 'number') total.value += 1
          }
          confirmCheckedPost(publicPostId, true)
        }
        return { success: true, data: res }
      } finally {
        if (!pending && sessionVersion === restoreSessionVersion) pendingFavoriteAdds.delete(key)
      }
    } catch {
      return { success: false, error: 'favorite.error.addFailed' }
    }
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
      const alreadyPresent = items.value.some(
        (item) => publicIdKey(item.post_id) === publicIdKey(restored.post_id)
      )
      const matchesFolder =
        currentFolder.value === undefined || currentFolder.value === restored.folder_name
      const matchesTag = currentTag.value === undefined || restored.tags?.includes(currentTag.value)
      if (!alreadyPresent && matchesFolder && matchesTag) {
        items.value.splice(Math.min(position, items.value.length), 0, {
          ...restored,
          ...(restored.post || !original.post ? {} : { post: original.post }),
        })
      }
      confirmCheckedPost(original.post_id, true)
      if (!alreadyPresent && typeof total.value === 'number') total.value += 1
      try {
        const summary = await favoriteService.getSummary({ skipErrorToast: true })
        if (sessionVersion === restoreSessionVersion)
          total.value = normalizeFavoritesSummaryCount(summary)
      } catch {
        /* Keep the confirmed local count when the summary is unavailable. */
      }
      return { success: sessionVersion === restoreSessionVersion }
    } catch {
      return { success: false }
    }
  }

  async function removeFavorite(favoriteId: string) {
    const sessionVersion = restoreSessionVersion
    try {
      const item = items.value.find((f) => f.id === favoriteId)
      await favoriteService.remove(assertUuidV7String(favoriteId, 'favorite id'))
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      items.value = items.value.filter((f) => f.id !== favoriteId)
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

  async function removeFavoriteByPostId(postId: string, feedback?: FavoriteFeedbackConfig) {
    const { signal } = removeByPostSession
    try {
      const publicPostId = assertUuidV7String(postId, 'favorite post id')
      const removed = await favoriteService.removeByPostId(publicPostId, {
        ...feedbackRequestConfig(feedback),
        signal,
      })
      if (signal.aborted) return { success: false }
      const key = publicIdKey(publicPostId)
      items.value = items.value.filter((f) => publicIdKey(f.post_id) !== key)
      if (removed && typeof total.value === 'number') {
        total.value = Math.max(0, total.value - 1)
      }
      confirmCheckedPost(postId, false)
      return removed ? { success: true, data: removed } : { success: true }
    } catch {
      if (signal.aborted) return { success: false }
      return { success: false, error: 'favorite.error.removeFailed' }
    }
  }

  async function updateFavorite(
    favoriteId: string,
    data: { folder_name?: string | null; notes?: string | null }
  ) {
    const sessionVersion = restoreSessionVersion
    try {
      const res = await favoriteService.update(assertUuidV7String(favoriteId, 'favorite id'), data)
      if (sessionVersion !== restoreSessionVersion) return { success: false }
      const idx = items.value.findIndex((f) => f.id === favoriteId)
      if (idx !== -1) items.value[idx] = res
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
    removeByPostSession.abort()
    removeByPostSession = new AbortController()
    abortFetchFavorites()
    abortFetchFolders()
    abortFetchTags()
    items.value = []
    folders.value = []
    tags.value = []
    total.value = null
    nextCursor.value = null
    hasMoreState.value = false
    isLoading.value = false
    error.value = null
    checkedPosts.value.clear()
    pendingChecks.clear()
    pendingFavoriteAdds.clear()
    currentFolder.value = undefined
    currentTag.value = undefined
  }

  const stopPrivateSessionReset = registerPrivateSessionReset($reset)
  onScopeDispose(() => {
    stopPrivateSessionReset()
    removeByPostSession.abort()
  })

  watch(pageSize, (nextPageSize, previousPageSize) => {
    if (nextPageSize === previousPageSize) return
    if (items.value.length === 0) return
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
    checkFavorited,
    addFavorite,
    restoreFavorite,
    removeFavorite,
    removeFavoriteByPostId,
    updateFavorite,
    setFilter,
    $reset,
  }
})
