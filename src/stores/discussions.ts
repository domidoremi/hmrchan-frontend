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
import { publicIdKey } from '@/types/publicId'
import {
  getFallbackDiscussionById,
  getFallbackDiscussionCommentsCursor,
  getFallbackDiscussionsCursor,
} from '@/fallbacks/communityFallback'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { reportClientError } from '@/utils/clientReporter'
import { deletePublicSnapshot, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'

const DISCUSSIONS_LIST_SNAPSHOT_SCOPE = 'community/discussions'
const DISCUSSION_DETAIL_SNAPSHOT_SCOPE = 'community/discussion'
const DISCUSSION_COMMENTS_SNAPSHOT_SCOPE = 'community/discussion-comments'

// The route accepts either case of the same UUID.
function detailKey(id: string) {
  return publicIdKey(id)
}

async function removeDetailSnapshot(id: string) {
  try {
    await deletePublicSnapshot(DISCUSSION_DETAIL_SNAPSHOT_SCOPE, { id })
  } catch (error) {
    reportClientError('discussion_detail_snapshot_delete', error)
  }
}

type DiscussionFeedPage = {
  items: Discussion[]
  next_cursor?: string | null
  has_more: boolean
}

export const useDiscussionsStore = defineStore('discussions', () => {
  const items = ref<Discussion[]>([])
  const total = ref<number | null>(null)
  const nextCursor = ref<string | null>(null)
  const pageSize = ref(20)
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const source = ref<PublicPageDataSource>('live')

  const currentDiscussion = ref<Discussion | null>(null)
  // The shared source can change independently when a list or comments finish loading.
  const detailSource = ref<PublicPageDataSource>('live')
  const discussionError = ref<string | null>(null)
  const currentComments = ref<DiscussionComment[]>([])
  const commentsTotal = ref(0)
  const commentsNextCursor = ref<string | null>(null)
  const commentsLoading = ref(false)
  const hasMoreCommentsState = ref(false)
  let fetchDiscussionToken = 0
  const deletedThrough = new Map<string, number>()
  let detailRead: { id: string; controller: AbortController | null } | null = null
  let fetchDiscussionsController: AbortController | null = null
  let fetchDiscussionsToken = 0
  const seenCursors = new Set<string>()
  // Confirmed public deletions also apply to older snapshots after an account switch.
  const deletedDiscussionKeys = new Set<string>()
  let fetchCommentsController: AbortController | null = null
  let fetchCommentsToken = 0
  const seenCommentCursors = new Set<string>()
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
    detailRead?.controller?.abort()
    detailRead = null
  }

  async function invalidateDeletedDiscussion(id: string, routeId = id) {
    const key = detailKey(id)
    deletedDiscussionKeys.add(key)
    deletedThrough.set(key, fetchDiscussionToken)
    items.value = items.value.filter((item) => detailKey(item.id) !== key)
    if (total.value !== null) total.value = items.value.length
    const displayed = currentDiscussion.value && detailKey(currentDiscussion.value.id) === key
    if (detailRead?.id === key || (!detailRead && displayed)) {
      abortFetchDiscussion()
      discussionError.value = 'common.notFound'
    }
    if (displayed) currentDiscussion.value = null
    await Promise.all([...new Set([key, id, routeId])].map(removeDetailSnapshot))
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
      let res: DiscussionFeedPage
      let responseSource: PublicPageDataSource = 'live'
      try {
        res = await discussionService.list(params, {
          signal: controller.signal,
          skipErrorToast: true,
        })
      } catch (err) {
        if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false
        if (!isServiceUnavailableError(err)) throw err
        const cachedRes = await getPublicSnapshot<DiscussionFeedPage>(
          DISCUSSIONS_LIST_SNAPSHOT_SCOPE,
          params
        )
        if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false
        res = cachedRes ?? getFallbackDiscussionsCursor(params)
        responseSource = cachedRes ? 'cached' : 'fallback'
      }
      if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false

      const next = readFeedCursor(res, reset ? undefined : seenCursors)
      const visibleItems = deletedDiscussionKeys.size
        ? res.items.filter((item) => !deletedDiscussionKeys.has(detailKey(item.id)))
        : res.items
      items.value = mergeById(reset ? [] : items.value, visibleItems)
      if (reset || !next) seenCursors.clear()
      if (next) seenCursors.add(next)
      nextCursor.value = next
      hasMoreState.value = next !== null
      total.value = hasMoreState.value ? null : items.value.length
      source.value = responseSource
      if (responseSource === 'live') {
        await setPublicSnapshot(DISCUSSIONS_LIST_SNAPSHOT_SCOPE, params, {
          ...res,
          items: visibleItems,
        })
      }
      return true
    } catch {
      if (controller.signal.aborted || requestToken !== fetchDiscussionsToken) return false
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

  function setDetail(value: Discussion | null, origin: PublicPageDataSource) {
    currentDiscussion.value = value
    detailSource.value = origin
    source.value = origin
  }

  async function fetchDiscussion(id: string, config?: RequestConfig) {
    abortFetchDiscussion()
    const params = { id: detailKey(id) }
    const requestToken = ++fetchDiscussionToken
    const wasDeleted = () => requestToken <= (deletedThrough.get(params.id) ?? 0)
    const read = { id: params.id, controller: config?.signal ? null : new AbortController() }
    detailRead = read
    const signal = config?.signal ?? read.controller?.signal
    const isStale = () => signal?.aborted || detailRead !== read || wasDeleted()

    try {
      const discussion = await discussionService.get(id, {
        ...config,
        ...(signal ? { signal } : {}),
        skipErrorToast: true,
      })
      if (isStale()) return null
      if (typeof discussion?.id !== 'string' || detailKey(discussion.id) !== params.id)
        throw new Error('Unexpected discussion identity')
      if (deletedDiscussionKeys.has(params.id)) return null
      setDetail(discussion, 'live')
      error.value = null
      discussionError.value = null
      await setPublicSnapshot(DISCUSSION_DETAIL_SNAPSHOT_SCOPE, params, discussion)
      return isStale() ? null : currentDiscussion.value
    } catch (err) {
      if (isStale() || isAbortError(err)) return null

      if (isServiceUnavailableError(err) && !deletedDiscussionKeys.has(params.id)) {
        const snapshot = await getPublicSnapshot<Discussion>(
          DISCUSSION_DETAIL_SNAPSHOT_SCOPE,
          params
        )
        if (isStale()) return null
        const cachedDiscussion =
          typeof snapshot?.id === 'string' && detailKey(snapshot.id) === params.id ? snapshot : null
        const fallbackDiscussion = cachedDiscussion ?? getFallbackDiscussionById(params.id)
        if (fallbackDiscussion) {
          setDetail(fallbackDiscussion, cachedDiscussion ? 'cached' : 'fallback')
          error.value = null
          discussionError.value = null
          return currentDiscussion.value
        }
      }

      setDetail(null, 'live')
      const notFound = err instanceof ApiError && err.status === 404
      error.value = notFound ? 'common.notFound' : 'community.error.fetchFailed'
      discussionError.value = error.value
      if (notFound) await removeDetailSnapshot(params.id)
      return null
    } finally {
      if (wasDeleted()) await removeDetailSnapshot(params.id)
      if (detailRead === read) detailRead = null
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
      let res: DiscussionCommentListResponse
      let responseSource: PublicPageDataSource = 'live'
      try {
        res = await discussionService.getComments(discussionId, params, {
          signal: controller.signal,
          skipErrorToast: true,
        })
      } catch (err) {
        if (controller.signal.aborted || requestToken !== fetchCommentsToken) return false
        if (!isServiceUnavailableError(err)) throw err
        const cachedRes = await getPublicSnapshot<DiscussionCommentListResponse>(
          DISCUSSION_COMMENTS_SNAPSHOT_SCOPE,
          { id: discussionId, cursor: params.cursor, limit: params.limit }
        )
        if (controller.signal.aborted || requestToken !== fetchCommentsToken) return false
        res = cachedRes ?? getFallbackDiscussionCommentsCursor(discussionId, params)
        responseSource = cachedRes ? 'cached' : 'fallback'
      }
      if (controller.signal.aborted || requestToken !== fetchCommentsToken) return false

      const next = readFeedCursor(res, reset ? undefined : seenCommentCursors)
      currentComments.value = mergeById(reset ? [] : currentComments.value, res.items)
      if (reset || !next) seenCommentCursors.clear()
      if (next) seenCommentCursors.add(next)
      commentsTotal.value = currentComments.value.length
      commentsNextCursor.value = next
      hasMoreCommentsState.value = next !== null
      source.value = responseSource
      if (responseSource === 'live') {
        await setPublicSnapshot(
          DISCUSSION_COMMENTS_SNAPSHOT_SCOPE,
          { id: discussionId, cursor: params.cursor, limit: params.limit },
          res
        )
      }
      return true
    } catch {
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
    seenCursors.clear()
    hasMoreState.value = false
    isLoading.value = false
    error.value = null
    setDetail(null, 'live')
    discussionError.value = null
    currentComments.value = []
    commentsTotal.value = 0
    commentsNextCursor.value = null
    seenCommentCursors.clear()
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
    detailSource,
    discussionError,
    currentComments,
    commentsTotal,
    commentsLoading,
    hasMoreComments,
    fetchDiscussions,
    loadMore,
    fetchDiscussion,
    invalidateDeletedDiscussion,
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
