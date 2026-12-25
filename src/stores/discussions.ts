import { ref, computed, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import {
  discussionService,
  type Discussion,
  type DiscussionComment,
  type DiscussionCommentListResponse,
  type ListDiscussionsParams,
} from '@/api/discussionService'
import { ApiError, type RequestConfig } from '@/api/client'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { matchesPublicId } from '@/types/publicId'
import {
  getFallbackDiscussionById,
  getFallbackDiscussionCommentsCursor,
  getFallbackDiscussionsCursor,
} from '@/fallbacks/communityFallback'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'

const DISCUSSIONS_LIST_SNAPSHOT_SCOPE = 'community/discussions'
const DISCUSSION_DETAIL_SNAPSHOT_SCOPE = 'community/discussion'
const DISCUSSION_COMMENTS_SNAPSHOT_SCOPE = 'community/discussion-comments'

export const useDiscussionsStore = defineStore('discussions', () => {
  const items = ref<Discussion[]>([])
  const total = ref<number | null>(null)
  const nextCursor = ref<string | null>(null)
  const pageSize = ref(20)
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const source = ref<PublicPageDataSource>('live')

  const currentDiscussion = ref<Discussion | null>(null)
  const currentComments = ref<DiscussionComment[]>([])
  const commentsTotal = ref(0)
  const commentsNextCursor = ref<string | null>(null)
  const commentsLoading = ref(false)
  const hasMoreCommentsState = ref(false)
  let fetchDiscussionController: AbortController | null = null
  let fetchDiscussionToken = 0
  let fetchDiscussionsController: AbortController | null = null
  let fetchDiscussionsToken = 0
  let fetchCommentsController: AbortController | null = null
  let fetchCommentsToken = 0
  // Mutations do not own a fetch controller, so invalidate their local writes
  // when private state is reset during an account transition.
  let privateSessionVersion = 0

  const hasMoreState = ref(false)
  const hasMore = computed(() => hasMoreState.value)
  const hasMoreComments = computed(() => hasMoreCommentsState.value)

  function abortFetchDiscussions() {
    fetchDiscussionsController?.abort()
    fetchDiscussionsController = null
  }

  function abortFetchComments() {
    fetchCommentsController?.abort()
    fetchCommentsController = null
  }

  function abortFetchDiscussion() {
    fetchDiscussionController?.abort()
    fetchDiscussionController = null
  }

  function isAbortError(err: unknown): boolean {
    return err instanceof DOMException
      ? err.name === 'AbortError'
      : err instanceof Error && err.name === 'AbortError'
  }

  async function fetchDiscussions(reset = false): Promise<boolean> {
    if (reset) {
      abortFetchDiscussions()
    } else if (isLoading.value) {
      return false
    }

    const controller = new AbortController()
    fetchDiscussionsController = controller
    const requestToken = ++fetchDiscussionsToken
    isLoading.value = true
    error.value = null

    try {
      const params: ListDiscussionsParams = {
        limit: pageSize.value,
        cursor: reset ? null : nextCursor.value,
      }

      const res = await discussionService.list(params, {
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false

      if (reset) {
        items.value = res.items
      } else {
        const existingIds = new Set(items.value.map((d) => d.id))
        const newItems = res.items.filter((d) => !existingIds.has(d.id))
        items.value = [...items.value, ...newItems]
      }

      nextCursor.value = res.next_cursor ?? null
      hasMoreState.value = Boolean(res.has_more && res.next_cursor)
      total.value = hasMoreState.value ? null : items.value.length
      source.value = 'live'
      try {
        await setPublicSnapshot(DISCUSSIONS_LIST_SNAPSHOT_SCOPE, params, res)
      } catch {
        // Snapshot persistence is best effort; keep the successful live response.
      }
      if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false
      return true
    } catch (err) {
      if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false

      if (isServiceUnavailableError(err)) {
        const params: ListDiscussionsParams = {
          limit: pageSize.value,
          cursor: reset ? null : nextCursor.value,
        }
        const cachedRes = await getPublicSnapshot<{
          items: Discussion[]
          next_cursor?: string | null
          has_more: boolean
        }>(DISCUSSIONS_LIST_SNAPSHOT_SCOPE, params)
        if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false
        const fallbackRes = cachedRes ?? getFallbackDiscussionsCursor(params)

        if (reset) {
          items.value = fallbackRes.items
        } else {
          const existingIds = new Set(items.value.map((d) => d.id))
          const newItems = fallbackRes.items.filter((d) => !existingIds.has(d.id))
          items.value = [...items.value, ...newItems]
        }

        nextCursor.value = fallbackRes.next_cursor ?? null
        hasMoreState.value = Boolean(fallbackRes.has_more && fallbackRes.next_cursor)
        total.value = hasMoreState.value ? null : items.value.length
        source.value = cachedRes ? 'cached' : 'fallback'
        error.value = null
        return true
      }

      error.value = 'community.error.fetchFailed'
      return false
    } finally {
      if (requestToken === fetchDiscussionsToken) {
        isLoading.value = false
        if (fetchDiscussionsController === controller) {
          fetchDiscussionsController = null
        }
      }
    }
  }

  async function loadMore(): Promise<boolean> {
    if (!hasMore.value || isLoading.value) return false
    return fetchDiscussions(false)
  }

  async function fetchDiscussion(id: string, config?: RequestConfig) {
    const externalSignal = config?.signal
    if (!externalSignal) {
      abortFetchDiscussion()
    }
    const controller = externalSignal ? null : new AbortController()
    if (controller) {
      fetchDiscussionController = controller
    }
    const signal = externalSignal ?? controller?.signal
    const requestToken = ++fetchDiscussionToken

    try {
      const discussion = await discussionService.get(id, {
        ...config,
        ...(signal ? { signal } : {}),
        skipErrorToast: true,
      })
      if (signal?.aborted || requestToken !== fetchDiscussionToken) return null
      currentDiscussion.value = discussion
      error.value = null
      source.value = 'live'
      try {
        await setPublicSnapshot(DISCUSSION_DETAIL_SNAPSHOT_SCOPE, { id }, discussion)
      } catch {
        // Snapshot persistence is best effort; keep the successful live response.
      }
      if (signal?.aborted || requestToken !== fetchDiscussionToken) return null
      return currentDiscussion.value
    } catch (err) {
      if (signal?.aborted || isAbortError(err) || requestToken !== fetchDiscussionToken) return null

      if (isServiceUnavailableError(err)) {
        const snapshot = await getPublicSnapshot<Discussion>(DISCUSSION_DETAIL_SNAPSHOT_SCOPE, {
          id,
        })
        if (signal?.aborted || requestToken !== fetchDiscussionToken) return null
        const cachedDiscussion = matchesPublicId(snapshot?.id, id) ? snapshot : undefined
        const fallbackDiscussion = cachedDiscussion ?? getFallbackDiscussionById(id)
        if (fallbackDiscussion) {
          currentDiscussion.value = fallbackDiscussion
          source.value = cachedDiscussion ? 'cached' : 'fallback'
          error.value = null
          return currentDiscussion.value
        }
      }

      currentDiscussion.value = null
      source.value = 'live'
      error.value =
        err instanceof ApiError && err.status === 404
          ? 'common.notFound'
          : 'community.error.fetchFailed'
      return null
    } finally {
      if (
        controller &&
        fetchDiscussionController === controller &&
        requestToken === fetchDiscussionToken
      ) {
        fetchDiscussionController = null
      }
    }
  }

  async function fetchComments(discussionId: string, reset = false): Promise<boolean> {
    if (reset) {
      abortFetchComments()
    } else if (commentsLoading.value) {
      return false
    }

    const controller = new AbortController()
    fetchCommentsController = controller
    const requestToken = ++fetchCommentsToken
    commentsLoading.value = true

    try {
      const params = {
        limit: 20,
        cursor: reset ? null : commentsNextCursor.value,
      }
      const res = await discussionService.getComments(discussionId, params, {
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (controller.signal.aborted || requestToken !== fetchCommentsToken) return false

      if (reset) {
        currentComments.value = res.items
      } else {
        const existingIds = new Set(currentComments.value.map((c) => c.id))
        const newItems = res.items.filter((c) => !existingIds.has(c.id))
        currentComments.value = [...currentComments.value, ...newItems]
      }

      commentsTotal.value = currentComments.value.length
      commentsNextCursor.value = res.next_cursor ?? null
      hasMoreCommentsState.value = Boolean(res.has_more && res.next_cursor)
      source.value = 'live'
      try {
        await setPublicSnapshot(
          DISCUSSION_COMMENTS_SNAPSHOT_SCOPE,
          { id: discussionId, cursor: params.cursor, limit: params.limit },
          res
        )
      } catch {
        // Snapshot persistence is best effort; keep the successful live response.
      }
      if (controller.signal.aborted || requestToken !== fetchCommentsToken) return false
      return true
    } catch (err) {
      if (controller.signal.aborted || requestToken !== fetchCommentsToken) return false

      if (isServiceUnavailableError(err)) {
        const snapshotParams = {
          id: discussionId,
          cursor: reset ? null : commentsNextCursor.value,
          limit: 20,
        }
        const cachedRes = await getPublicSnapshot<DiscussionCommentListResponse>(
          DISCUSSION_COMMENTS_SNAPSHOT_SCOPE,
          snapshotParams
        )
        if (controller.signal.aborted || requestToken !== fetchCommentsToken) return false
        const fallbackRes: DiscussionCommentListResponse =
          cachedRes ??
          getFallbackDiscussionCommentsCursor(discussionId, {
            limit: 20,
            cursor: reset ? null : commentsNextCursor.value,
          })

        if (reset) {
          currentComments.value = fallbackRes.items
        } else {
          const existingIds = new Set(currentComments.value.map((c) => c.id))
          const newItems = fallbackRes.items.filter((c) => !existingIds.has(c.id))
          currentComments.value = [...currentComments.value, ...newItems]
        }

        commentsTotal.value = currentComments.value.length
        commentsNextCursor.value = fallbackRes.next_cursor ?? null
        hasMoreCommentsState.value = Boolean(fallbackRes.has_more && fallbackRes.next_cursor)
        source.value = cachedRes ? 'cached' : 'fallback'
        return true
      }

      return false
    } finally {
      if (requestToken === fetchCommentsToken) {
        commentsLoading.value = false
        if (fetchCommentsController === controller) {
          fetchCommentsController = null
        }
      }
    }
  }

  async function loadMoreComments(discussionId: string): Promise<boolean> {
    if (!hasMoreComments.value || commentsLoading.value) return false
    return fetchComments(discussionId)
  }

  async function likeDiscussion(discussionId: string) {
    const sessionVersion = privateSessionVersion
    try {
      const res = await discussionService.like(discussionId)
      if (sessionVersion !== privateSessionVersion) return { success: true }
      updateDiscussionLocally(discussionId, {
        is_liked: true,
        likes_count: res.like_count,
        like_count: res.like_count,
      })
      return { success: true }
    } catch {
      return { success: false }
    }
  }

  async function unlikeDiscussion(discussionId: string) {
    const sessionVersion = privateSessionVersion
    try {
      const res = await discussionService.unlike(discussionId)
      if (sessionVersion !== privateSessionVersion) return { success: true }
      updateDiscussionLocally(discussionId, {
        is_liked: false,
        likes_count: res.like_count,
        like_count: res.like_count,
      })
      return { success: true }
    } catch {
      return { success: false }
    }
  }

  async function likeComment(commentId: string) {
    const sessionVersion = privateSessionVersion
    try {
      await discussionService.likeComment(commentId)
      if (sessionVersion !== privateSessionVersion) return { success: true }
      updateCommentLocally(commentId, (c) => {
        c.is_liked = true
        c.like_count++
        if (c.likes_count !== undefined) c.likes_count++
      })
      return { success: true }
    } catch {
      return { success: false }
    }
  }

  async function unlikeComment(commentId: string) {
    const sessionVersion = privateSessionVersion
    try {
      await discussionService.unlikeComment(commentId)
      if (sessionVersion !== privateSessionVersion) return { success: true }
      updateCommentLocally(commentId, (c) => {
        c.is_liked = false
        c.like_count = Math.max(0, c.like_count - 1)
        if (c.likes_count !== undefined) {
          c.likes_count = Math.max(0, c.likes_count - 1)
        }
      })
      return { success: true }
    } catch {
      return { success: false }
    }
  }

  function updateDiscussionLocally(id: string, patch: Partial<Discussion>) {
    const idx = items.value.findIndex((d) => d.id === id)
    if (idx !== -1) {
      items.value[idx] = { ...items.value[idx]!, ...patch }
    }
    if (currentDiscussion.value?.id === id) {
      currentDiscussion.value = {
        ...currentDiscussion.value,
        ...patch,
      }
    }
  }

  function updateCommentLocally(commentId: string, updater: (c: DiscussionComment) => void) {
    const find = (list: DiscussionComment[]): boolean => {
      for (const c of list) {
        if (c.id === commentId) {
          updater(c)
          return true
        }
        if (c.replies && find(c.replies)) return true
      }
      return false
    }
    find(currentComments.value)
  }

  function $reset() {
    privateSessionVersion += 1
    fetchDiscussionToken += 1
    fetchDiscussionsToken += 1
    fetchCommentsToken += 1
    abortFetchDiscussion()
    abortFetchDiscussions()
    abortFetchComments()
    items.value = []
    total.value = null
    nextCursor.value = null
    hasMoreState.value = false
    isLoading.value = false
    error.value = null
    source.value = 'live'
    currentDiscussion.value = null
    currentComments.value = []
    commentsTotal.value = 0
    commentsNextCursor.value = null
    commentsLoading.value = false
    hasMoreCommentsState.value = false
  }

  onScopeDispose(registerPrivateSessionReset($reset))

  return {
    items,
    total,
    nextCursor,
    isLoading,
    error,
    source,
    hasMore,
    currentDiscussion,
    currentComments,
    commentsTotal,
    commentsLoading,
    hasMoreComments,
    fetchDiscussions,
    loadMore,
    fetchDiscussion,
    fetchComments,
    loadMoreComments,
    likeDiscussion,
    unlikeDiscussion,
    likeComment,
    unlikeComment,
    updateDiscussionLocally,
    $reset,
  }
})
