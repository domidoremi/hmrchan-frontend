import { ref, shallowReactive, shallowRef, triggerRef, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import type { Comment, CommentAttachment, CommentFormData } from '@/types'
import { matchesPublicId } from '@/types/publicId'
import { normalizeCommentText, validateComment, commentRateLimiter } from '@/utils/security'
import { apiClient, commentService, type CommentListResponse, type RequestConfig } from '@/api'

const MAX_CACHED_POSTS = 20
type CommentSort = 'newest' | 'oldest' | 'popular'
type CommentInteractionPatch = Partial<
  Pick<Comment, 'is_liked' | 'like_count' | 'likes_count' | 'is_favorited'>
>

interface CommentPagination {
  sort: CommentSort
  nextCursor: string
  seenCursors: Set<string>
}

interface FirstPageRead {
  postId: string
  signal: AbortSignal | undefined
  confirmedRootIds: Set<string>
  confirmedInteractions: Map<string, CommentInteractionPatch>
  confirmedReplies: Map<string, { replies: Map<string, Comment>; replyCount: number }>
  deletedIds: Set<string>
}

type CommentChange =
  | { type: 'update'; apply: (comment: Comment) => Comment }
  | { type: 'delete'; read: FirstPageRead | null }

interface ReplyReadOptions extends RequestConfig {
  cursor?: string | null
  seenCursors?: ReadonlySet<string>
}

interface ReplyRead {
  postId: string
  controller: AbortController
  deletedIds: Set<string>
}

type ReplyReadResult =
  | { success: true; nextCursor: string | null; firstAddedId: string | null }
  | { success: false; error: 'aborted' | 'comment.notFound' | 'comment.error.fetchRepliesFailed' }

export const useCommentsStore = defineStore('comments', () => {
  const comments = shallowRef<Map<string, Comment[]>>(new Map())
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const commentReadVersion = ref(0)
  const currentFetchingPostId = ref<string | null>(null)
  const paginationByPost = shallowReactive(new Map<string, CommentPagination>())
  let firstPageRead: FirstPageRead | null = null
  let fetchCommentsController: AbortController | null = null
  let pendingLoadMore: {
    postId: string
    signal: AbortSignal | undefined
    controller: AbortController | null
    deletedIds: Set<string>
  } | null = null
  const replyReads = new Map<string, ReplyRead>()
  const repliesAwaitingPosition = new WeakSet<Comment>()
  const pendingCommentCreates = new Set<{ postId: string; deletedIds: Set<string> }>()

  function touchComments() {
    triggerRef(comments)
  }

  function isAbortError(err: unknown): boolean {
    return err instanceof DOMException
      ? err.name === 'AbortError'
      : err instanceof Error && err.name === 'AbortError'
  }

  function abortFetchCommentsRequest() {
    firstPageRead = null
    fetchCommentsController?.abort()
    fetchCommentsController = null
  }

  function activeFirstPageRead(postId: string) {
    return firstPageRead?.postId === postId && !firstPageRead.signal?.aborted ? firstPageRead : null
  }

  function invalidateLoadMoreRequest(postId?: string) {
    const pending = pendingLoadMore
    if (!pending || (postId !== undefined && pending.postId !== postId)) return
    pendingLoadMore = null
    pending.controller?.abort()
  }

  function abortFetchRepliesRequest(requestKey: string) {
    const read = replyReads.get(requestKey)
    replyReads.delete(requestKey)
    read?.controller.abort()
  }

  function abortFetchRepliesRequestsByPost(postId: string) {
    for (const [requestKey, read] of replyReads) {
      if (read.postId === postId) abortFetchRepliesRequest(requestKey)
    }
  }

  function getCommentsByPostId(postId: string): Comment[] {
    return comments.value.get(postId) || []
  }

  function getNextCommentsCursor(postId: string, sort: CommentSort): string | null {
    if (currentFetchingPostId.value !== null) return null
    const pagination = paginationByPost.get(postId)
    return pagination?.sort === sort ? pagination.nextCursor : null
  }

  function getCommentLikeCount(comment: Comment): number {
    return comment.like_count ?? comment.likes_count ?? 0
  }

  function getCommentReplyCount(comment: Comment): number {
    return comment.reply_count ?? comment.replies_count ?? comment.replies?.length ?? 0
  }

  function normalizeCommentTree(
    comment: Comment,
    confirmedInteractions?: ReadonlyMap<string, CommentInteractionPatch>
  ): Comment {
    const replies = comment.replies?.map((reply) =>
      normalizeCommentTree(reply, confirmedInteractions)
    )
    const likeCount = getCommentLikeCount(comment)
    const replyCount = comment.reply_count ?? comment.replies_count ?? replies?.length ?? 0

    return {
      ...comment,
      like_count: likeCount,
      likes_count: likeCount,
      reply_count: replyCount,
      replies_count: replyCount,
      replies,
      ...confirmedInteractions?.get(comment.id),
    }
  }

  function reconcileFirstPage(data: Comment[], read: FirstPageRead): Comment[] {
    const seen = new Set(read.deletedIds)
    const serverItems: Comment[] = []
    for (const item of data) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      serverItems.push(normalizeCommentTree(item, read.confirmedInteractions))
    }

    // Carry only creates acknowledged while this page was in flight, not the old page's other rows.
    const confirmed = getCommentsByPostId(read.postId).filter(
      ({ id }) => read.confirmedRootIds.has(id) && !seen.has(id)
    )
    return [...confirmed, ...reconcileConfirmedReplies(serverItems, read)]
  }

  function reconcileConfirmedReplies(data: Comment[], read: FirstPageRead): Comment[] {
    return data.flatMap((comment) => {
      if (read.deletedIds.has(comment.id)) return []

      const replies = comment.replies?.length
        ? reconcileConfirmedReplies(comment.replies, read)
        : comment.replies
      const confirmed = read.confirmedReplies.get(comment.id)
      const deletedReplyCount =
        comment.replies?.filter(({ id }) => read.deletedIds.has(id)).length ?? 0
      if (!confirmed && !deletedReplyCount) {
        return [replies === comment.replies ? comment : { ...comment, replies }]
      }

      const mergedReplies: Comment[] = []
      const seen = new Set<string>()
      for (const reply of replies ?? []) {
        if (read.deletedIds.has(reply.id)) continue
        const localReply = confirmed?.replies.get(reply.id)
        mergedReplies.push(
          localReply ? normalizeCommentTree(localReply, read.confirmedInteractions) : reply
        )
        seen.add(reply.id)
      }
      for (const [replyId, reply] of confirmed?.replies ?? []) {
        if (read.deletedIds.has(replyId) || seen.has(replyId)) continue
        // A reply missing from the preview still needs its position from the replies page.
        const pending = normalizeCommentTree(reply, read.confirmedInteractions)
        repliesAwaitingPosition.add(pending)
        mergedReplies.push(pending)
      }

      const replyCount = Math.max(
        0,
        getCommentReplyCount(comment) - deletedReplyCount,
        confirmed?.replyCount ?? 0,
        mergedReplies.length
      )
      return [
        {
          ...comment,
          replies: mergedReplies,
          reply_count: replyCount,
          replies_count: replyCount,
        },
      ]
    })
  }

  function readNextCommentsCursor(data: CommentListResponse, seenCursors?: ReadonlySet<string>) {
    if (
      !Array.isArray(data?.items) ||
      !data.items.every((item) => typeof item?.id === 'string' && item.id.length > 0) ||
      typeof data.has_more !== 'boolean'
    ) {
      throw new Error('Invalid post comments response')
    }
    if (!data.has_more) return null

    const cursor = data.next_cursor
    if (typeof cursor !== 'string' || !cursor.trim() || seenCursors?.has(cursor)) {
      throw new Error('Invalid post comments continuation cursor')
    }
    return cursor
  }

  async function hydrateCommentImages(
    imageIds: string[] | undefined
  ): Promise<CommentAttachment[]> {
    if (!imageIds?.length) return []

    // Optional previews must not turn a confirmed post into a failed submission.
    const settled = await Promise.allSettled(
      imageIds.map((imageId) => commentService.getImage(imageId, { skipErrorToast: true }))
    )

    return settled.flatMap((result, index) => {
      const imageId = imageIds[index]
      if (result.status !== 'fulfilled' || !imageId || !matchesPublicId(result.value?.id, imageId))
        return []

      return [
        {
          id: result.value.id,
          url: result.value.url,
          ...(result.value.thumbnail_url !== undefined
            ? { thumbnail_url: result.value.thumbnail_url }
            : {}),
          ...(result.value.filename !== undefined ? { filename: result.value.filename } : {}),
          ...(result.value.file_size !== undefined ? { file_size: result.value.file_size } : {}),
          ...(result.value.mime_type !== undefined ? { mime_type: result.value.mime_type } : {}),
          ...(result.value.width !== undefined ? { width: result.value.width } : {}),
          ...(result.value.height !== undefined ? { height: result.value.height } : {}),
        },
      ]
    })
  }

  function getCommentsCount(postId: string): number {
    const postComments = comments.value.get(postId)
    if (!postComments) return 0
    return postComments.reduce((acc, c) => acc + 1 + (c.replies?.length || 0), 0)
  }

  async function fetchComments(
    postId: string,
    sort: CommentSort = 'newest',
    config?: RequestConfig
  ) {
    if (!postId || postId === 'undefined') return { success: false, error: 'Invalid postId' }
    const externalSignal = config?.signal
    invalidateLoadMoreRequest()
    abortFetchRepliesRequestsByPost(postId)
    abortFetchCommentsRequest()
    const controller = externalSignal ? null : new AbortController()
    if (controller) {
      fetchCommentsController = controller
    }
    const signal = externalSignal ?? controller?.signal
    const read: FirstPageRead = {
      postId,
      signal,
      confirmedRootIds: new Set(),
      confirmedInteractions: new Map(),
      confirmedReplies: new Map(),
      deletedIds: new Set(),
    }
    firstPageRead = read
    currentFetchingPostId.value = postId

    isLoading.value = true
    error.value = null

    try {
      const data = await commentService.getPostComments(
        postId,
        { sort },
        { ...config, ...(signal ? { signal } : {}), skipErrorToast: true }
      )

      if (firstPageRead !== read || signal?.aborted) {
        return { success: false, error: 'aborted' as const }
      }

      const nextCursor = readNextCommentsCursor(data)
      const items = reconcileFirstPage(data.items, read)
      comments.value.set(postId, items)
      if (nextCursor) {
        paginationByPost.set(postId, { sort, nextCursor, seenCursors: new Set([nextCursor]) })
      } else {
        paginationByPost.delete(postId)
      }

      while (comments.value.size > MAX_CACHED_POSTS) {
        const oldestKey = comments.value.keys().next().value
        if (oldestKey !== undefined) {
          comments.value.delete(oldestKey)
          paginationByPost.delete(oldestKey)
          abortFetchRepliesRequestsByPost(oldestKey)
        }
      }
      touchComments()

      return { success: true, data: items }
    } catch (err) {
      if (isAbortError(err) || signal?.aborted || firstPageRead !== read) {
        return { success: false, error: 'aborted' as const }
      }
      error.value = 'comment.error.fetchFailed'
      return { success: false, error: err }
    } finally {
      if (firstPageRead === read) {
        firstPageRead = null
        isLoading.value = false
        currentFetchingPostId.value = null
        if (controller && fetchCommentsController === controller) {
          fetchCommentsController = null
        }
      }
    }
  }

  async function loadMoreComments(postId: string, sort: CommentSort, config?: RequestConfig) {
    const pagination = paginationByPost.get(postId)
    if (
      !pagination ||
      pagination.sort !== sort ||
      currentFetchingPostId.value !== null ||
      config?.signal?.aborted ||
      (pendingLoadMore && !pendingLoadMore.signal?.aborted)
    ) {
      return { success: false, error: 'aborted' as const }
    }

    const controller = config?.signal ? null : new AbortController()
    const signal = config?.signal ?? controller?.signal
    const request = { postId, signal, controller, deletedIds: new Set<string>() }
    pendingLoadMore = request
    const isStale = () =>
      pendingLoadMore !== request || signal?.aborted || paginationByPost.get(postId) !== pagination
    // Keep IDs present at request start so an overlapping page cannot restore a deleted comment.
    const existingIds = new Set(getCommentsByPostId(postId).map((item) => item.id))

    try {
      const data = await commentService.getPostComments(
        postId,
        { sort, cursor: pagination.nextCursor },
        { ...config, ...(signal ? { signal } : {}), skipErrorToast: true }
      )
      if (isStale()) return { success: false, error: 'aborted' as const }

      const nextCursor = readNextCommentsCursor(data, pagination.seenCursors)
      const currentItems = getCommentsByPostId(postId)
      for (const item of currentItems) existingIds.add(item.id)
      const newItems: Comment[] = []
      for (const item of data.items) {
        if (existingIds.has(item.id) || request.deletedIds.has(item.id)) continue
        newItems.push(normalizeCommentTree(item))
        existingIds.add(item.id)
      }

      if (newItems.length) comments.value.set(postId, [...currentItems, ...newItems])
      if (nextCursor) {
        pagination.seenCursors.add(nextCursor)
        paginationByPost.set(postId, { ...pagination, nextCursor })
      } else {
        paginationByPost.delete(postId)
      }
      if (newItems.length) touchComments()

      return { success: true, firstAddedId: newItems[0]?.id ?? null }
    } catch (err) {
      if (isStale() || isAbortError(err)) return { success: false, error: 'aborted' as const }
      return { success: false, error: err }
    } finally {
      if (pendingLoadMore === request) pendingLoadMore = null
    }
  }

  function reconcileReplyPage(
    existing: Comment[],
    items: Comment[],
    deletedIds: ReadonlySet<string>
  ) {
    const replies: Comment[] = []
    const pending = new Map<string, Comment>()
    const seen = new Set(deletedIds)
    for (const reply of existing) {
      if (seen.has(reply.id)) continue
      if (repliesAwaitingPosition.has(reply)) {
        pending.set(reply.id, reply)
      } else {
        replies.push(reply)
        seen.add(reply.id)
      }
    }

    let firstAddedId: string | null = null
    for (const item of items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      const local = pending.get(item.id)
      if (local) {
        pending.delete(item.id)
        repliesAwaitingPosition.delete(local)
        replies.push(local)
      } else {
        replies.push(normalizeCommentTree(item))
        firstAddedId ??= item.id
      }
    }
    // The preview and pages share one order. Keep local posts after that prefix until a page places them.
    for (const reply of pending.values()) replies.push(reply)
    return { replies, firstAddedId }
  }

  async function fetchReplies(
    commentId: string,
    postId: string,
    options: ReplyReadOptions = {}
  ): Promise<ReplyReadResult> {
    const { cursor, seenCursors, signal: callerSignal, ...config } = options
    if (callerSignal?.aborted) return { success: false, error: 'aborted' }
    if (!getCommentsByPostId(postId).some(({ id }) => id === commentId)) {
      return { success: false, error: 'comment.notFound' }
    }

    const requestKey = `${postId}:${commentId}`
    abortFetchRepliesRequest(requestKey)
    const controller = new AbortController()
    const read: ReplyRead = { postId, controller, deletedIds: new Set() }
    replyReads.set(requestKey, read)
    const abortFromCaller = () => controller.abort()
    callerSignal?.addEventListener('abort', abortFromCaller, { once: true })
    const isStale = () => controller.signal.aborted || replyReads.get(requestKey) !== read

    try {
      const data = await commentService.getCommentReplies(
        commentId,
        { limit: 20, cursor: cursor ?? null },
        { ...config, signal: controller.signal, skipErrorToast: true }
      )
      if (isStale()) return { success: false, error: 'aborted' }

      const nextCursor = readNextCommentsCursor(data, seenCursors)
      if (nextCursor && nextCursor === cursor)
        throw new Error('Invalid replies continuation cursor')

      const postComments = getCommentsByPostId(postId)
      const parent = postComments.find(({ id }) => id === commentId)
      if (!parent) return { success: false, error: 'aborted' }

      const existing = parent.replies ?? []
      const { replies, firstAddedId } = reconcileReplyPage(existing, data.items, read.deletedIds)
      if (
        existing.length !== replies.length ||
        existing.some((reply, index) => reply !== replies[index])
      ) {
        const count = Math.max(getCommentReplyCount(parent), replies.length)
        const updated = { ...parent, replies, reply_count: count, replies_count: count }
        comments.value.set(
          postId,
          postComments.map((item) => (item === parent ? updated : item))
        )
        touchComments()
      }

      return { success: true, nextCursor, firstAddedId }
    } catch (err) {
      if (isStale() || isAbortError(err)) {
        return { success: false, error: 'aborted' }
      }
      return { success: false, error: 'comment.error.fetchRepliesFailed' }
    } finally {
      callerSignal?.removeEventListener('abort', abortFromCaller)
      if (replyReads.get(requestKey) === read) replyReads.delete(requestKey)
    }
  }

  function matchesCommentReceipt(comment: Comment, postId: string, parentId: string | null) {
    // Compact receipts can omit the target, but must not contradict the submitted thread.
    return (
      typeof comment?.id === 'string' &&
      comment.id.trim().length > 0 &&
      typeof comment.content === 'string' &&
      comment.content.trim().length > 0 &&
      (comment.post_id === undefined || matchesPublicId(comment.post_id, postId)) &&
      (comment.parent_id === undefined ||
        (parentId === null
          ? comment.parent_id === null
          : matchesPublicId(comment.parent_id, parentId)))
    )
  }

  async function addComment(postId: string, formData: CommentFormData) {
    if (!commentRateLimiter.canProceed()) {
      const remaining = Math.ceil(commentRateLimiter.getRemainingTime() / 1000)
      return {
        success: false,
        error: 'comment.error.rateLimited',
        remainingSeconds: remaining,
      }
    }

    const validation = validateComment(formData.content)
    if (!validation.valid) {
      return { success: false, error: validation.error }
    }

    const normalizedContent = normalizeCommentText(formData.content)
    const parentId = formData.parent_id || null
    const sessionVersion = commentReadVersion.value
    const pendingCreate = { postId, deletedIds: new Set<string>() }
    pendingCommentCreates.add(pendingCreate)

    isLoading.value = true
    error.value = null

    try {
      const newComment = await apiClient.post<Comment>(
        `/posts/${postId}/comments`,
        {
          content: normalizedContent,
          parent_id: parentId,
          image_ids: formData.image_ids?.length ? formData.image_ids : undefined,
        },
        { skipErrorToast: true }
      )
      if (!matchesCommentReceipt(newComment, postId, parentId)) {
        if (sessionVersion === commentReadVersion.value) {
          error.value = 'comment.error.addUnconfirmed'
        }
        return { success: false, error: 'comment.error.addUnconfirmed' }
      }
      const hydratedImages =
        newComment.images && newComment.images.length > 0
          ? newComment.images
          : sessionVersion === commentReadVersion.value
            ? await hydrateCommentImages(formData.image_ids)
            : []
      const normalizedNewComment = normalizeCommentTree({
        ...newComment,
        ...((newComment.image_ids ?? formData.image_ids)
          ? { image_ids: newComment.image_ids ?? formData.image_ids ?? [] }
          : {}),
        images: hydratedImages,
      })
      if (sessionVersion !== commentReadVersion.value) {
        return { success: true, data: normalizedNewComment }
      }

      commentRateLimiter.record()
      if (pendingCreate.deletedIds.has(normalizedNewComment.id)) {
        return { success: true, data: normalizedNewComment }
      }

      const postComments = comments.value.get(postId) || []
      if (parentId) {
        const read = activeFirstPageRead(postId)
        const updated = changeCommentTree(postComments, parentId, {
          type: 'update',
          apply(comment) {
            if (comment.replies?.some(({ id }) => id === normalizedNewComment.id)) return comment
            repliesAwaitingPosition.add(normalizedNewComment)
            const replyCount = getCommentReplyCount(comment) + 1
            if (read) {
              const confirmed = read.confirmedReplies.get(comment.id)
              const replies = new Map(confirmed?.replies)
              replies.set(normalizedNewComment.id, normalizedNewComment)
              read.confirmedReplies.set(comment.id, { replies, replyCount })
            }
            return {
              ...comment,
              replies: [...(comment.replies || []), normalizedNewComment],
              reply_count: replyCount,
              replies_count: replyCount,
            }
          },
        })
        if (updated !== postComments) comments.value.set(postId, updated)
      } else {
        const id = normalizedNewComment.id
        const read = activeFirstPageRead(postId)
        if (!read?.deletedIds.has(id)) {
          read?.confirmedRootIds.add(id)
          if (!postComments.some((item) => item.id === id)) {
            comments.value.set(postId, [normalizedNewComment, ...postComments])
          }
        }
      }
      touchComments()

      return { success: true, data: normalizedNewComment }
    } catch {
      if (sessionVersion === commentReadVersion.value) error.value = 'comment.error.addFailed'
      return { success: false, error: 'comment.error.addFailed' }
    } finally {
      pendingCommentCreates.delete(pendingCreate)
      if (sessionVersion === commentReadVersion.value && !firstPageRead) isLoading.value = false
    }
  }

  async function deleteComment(postId: string, commentId: string) {
    try {
      await apiClient.delete(`/comments/${commentId}`, { skipErrorToast: true })

      // A confirmed deletion applies to this ID regardless of the current viewer.
      const read = activeFirstPageRead(postId)
      read?.deletedIds.add(commentId)
      const continuation = pendingLoadMore
      if (continuation?.postId === postId && !continuation.signal?.aborted) {
        continuation.deletedIds.add(commentId)
      }
      // The list can expose a new comment before its create response arrives.
      for (const create of pendingCommentCreates) {
        if (create.postId === postId) create.deletedIds.add(commentId)
      }
      for (const read of replyReads.values()) {
        if (read.postId === postId) read.deletedIds.add(commentId)
      }
      const postComments = getCommentsByPostId(postId)
      const updated = changeCommentTree(postComments, String(commentId), { type: 'delete', read })
      if (updated !== postComments) {
        comments.value.set(postId, updated)
        touchComments()
      }

      return { success: true }
    } catch {
      return { success: false, error: 'comment.error.deleteFailed' }
    }
  }

  async function likeComment(commentId: string) {
    const sessionVersion = commentReadVersion.value
    try {
      await commentService.likeComment(commentId, { skipErrorToast: true })
      if (sessionVersion !== commentReadVersion.value) return { success: true }

      updateCommentInAll(commentId, (comment) => {
        const nextLikeCount = getCommentLikeCount(comment) + (comment.is_liked ? 0 : 1)
        return { is_liked: true, like_count: nextLikeCount, likes_count: nextLikeCount }
      })

      return { success: true }
    } catch {
      return { success: false, error: 'comment.error.likeFailed' }
    }
  }

  async function unlikeComment(commentId: string) {
    const sessionVersion = commentReadVersion.value
    try {
      await commentService.unlikeComment(commentId, { skipErrorToast: true })
      if (sessionVersion !== commentReadVersion.value) return { success: true }

      updateCommentInAll(commentId, (comment) => {
        const nextLikeCount = Math.max(0, getCommentLikeCount(comment) - (comment.is_liked ? 1 : 0))
        return { is_liked: false, like_count: nextLikeCount, likes_count: nextLikeCount }
      })

      return { success: true }
    } catch {
      return { success: false, error: 'comment.error.unlikeFailed' }
    }
  }

  async function favoriteComment(commentId: string) {
    const sessionVersion = commentReadVersion.value
    try {
      await commentService.favoriteComment(commentId, { skipErrorToast: true })
      if (sessionVersion !== commentReadVersion.value) return { success: true }

      updateCommentInAll(commentId, () => ({ is_favorited: true }))

      return { success: true }
    } catch {
      return { success: false, error: 'comment.error.favoriteFailed' }
    }
  }

  async function unfavoriteComment(commentId: string) {
    const sessionVersion = commentReadVersion.value
    try {
      await commentService.unfavoriteComment(commentId, { skipErrorToast: true })
      if (sessionVersion !== commentReadVersion.value) return { success: true }

      updateCommentInAll(commentId, () => ({ is_favorited: false }))

      return { success: true }
    } catch {
      return { success: false, error: 'comment.error.unfavoriteFailed' }
    }
  }

  async function reportComment(
    commentId: string,
    reason: string,
    description?: string,
    config: RequestConfig = { skipErrorToast: true }
  ) {
    try {
      await commentService.reportComment(commentId, reason, description, config)

      return { success: true }
    } catch {
      return { success: false, error: 'comment.error.reportFailed' }
    }
  }

  // The cache is shallow. Replace only the changed card and its ancestors so Vue sees new props.
  function changeCommentTree(list: Comment[], commentId: string, change: CommentChange): Comment[] {
    for (const [index, comment] of list.entries()) {
      let updated: Comment
      if (String(comment.id) === commentId) {
        if (change.type === 'delete') return [...list.slice(0, index), ...list.slice(index + 1)]
        updated = change.apply(comment)
        if (updated === comment) return list
      } else {
        if (!comment.replies?.length) continue
        const replies = changeCommentTree(comment.replies, commentId, change)
        if (replies === comment.replies) continue
        updated = { ...comment, replies }
        if (change.type === 'delete') {
          const count = Math.max(0, getCommentReplyCount(comment) - 1)
          updated.reply_count = count
          updated.replies_count = count
          const confirmed = change.read?.confirmedReplies.get(comment.id)
          if (confirmed) confirmed.replyCount = count
        }
      }
      if (repliesAwaitingPosition.has(comment)) repliesAwaitingPosition.add(updated)
      const result = list.slice()
      result[index] = updated
      return result
    }
    return list
  }

  function updateCommentInAll(
    commentId: string,
    updater: (comment: Comment) => CommentInteractionPatch
  ) {
    let hasUpdated = false
    comments.value.forEach((postComments, postId) => {
      const updated = changeCommentTree(postComments, String(commentId), {
        type: 'update',
        apply(comment) {
          const patch = updater(comment)
          const read = activeFirstPageRead(postId)
          if (read) {
            read.confirmedInteractions.set(comment.id, {
              ...read.confirmedInteractions.get(comment.id),
              ...patch,
            })
          }
          return { ...comment, ...patch }
        },
      })
      if (updated !== postComments) {
        comments.value.set(postId, updated)
        hasUpdated = true
      }
    })
    if (hasUpdated) {
      touchComments()
    }
  }

  function clearPostComments(postId: string) {
    invalidateLoadMoreRequest(postId)
    paginationByPost.delete(postId)
    if (currentFetchingPostId.value === postId) {
      abortFetchCommentsRequest()
      currentFetchingPostId.value = null
      isLoading.value = false
    }
    abortFetchRepliesRequestsByPost(postId)
    if (comments.value.delete(postId)) {
      touchComments()
    }
  }

  function clearAllComments() {
    invalidateLoadMoreRequest()
    abortFetchCommentsRequest()
    for (const requestKey of replyReads.keys()) abortFetchRepliesRequest(requestKey)
    pendingCommentCreates.clear()
    paginationByPost.clear()
    comments.value.clear()
    touchComments()
    isLoading.value = false
    error.value = null
    currentFetchingPostId.value = null
    commentReadVersion.value += 1
  }

  onScopeDispose(registerPrivateSessionReset(clearAllComments))

  return {
    comments,
    isLoading,
    error,
    commentReadVersion,
    getCommentsByPostId,
    getCommentsCount,
    getNextCommentsCursor,
    fetchComments,
    loadMoreComments,
    addComment,
    deleteComment,
    likeComment,
    unlikeComment,
    favoriteComment,
    unfavoriteComment,
    reportComment,
    clearPostComments,
    clearAllComments,
    fetchReplies,
  }
})
