<template>
  <section
    ref="commentSection"
    class="discussion-comment-section surface-paper-sketch analog-dot-grid"
    :class="{ 'comment-section--guest': !isAuthenticated }"
  >
    <CommentThreadHeader :title="$t('comment.title')" :count="commentsCount" />

    <p v-if="closed" role="status">{{ $t('journal.community.closed') }}</p>
    <DiscussionCommentForm v-else :discussion-id="discussionId" @submitted="handleCommentAdded" />

    <div v-if="isLoading || error" class="read-feedback" :class="{ 'loading-state': isLoading }">
      <div v-if="isLoading" class="spinner" aria-hidden="true" />
      <span :id="readStatusId" role="status" aria-atomic="true">
        {{ isLoading ? $t('common.loading') : error }}
      </span>
      <ControlButton
        v-if="error"
        ref="retryControl"
        class="retry-btn"
        :aria-describedby="readStatusId"
        :aria-disabled="isLoading || undefined"
        @click="retryComments"
      >
        <template #start><RefreshCw aria-hidden="true" /></template>
        {{ $t('common.retry') }}
      </ControlButton>
    </div>

    <div
      v-else-if="commentsCount === 0"
      class="empty-state"
      :class="{ 'empty-state--guest': !isAuthenticated }"
    >
      <AnimatedIcon name="explore" :fallback-icon="MessageSquare" size="xl" class="empty-icon" />
      <h4 ref="emptyTitle" class="empty-title" tabindex="-1">{{ $t('comment.empty') }}</h4>
    </div>

    <TransitionGroup v-if="comments.length > 0" name="list" tag="div" class="comments-list">
      <DiscussionCommentCard
        v-for="comment in comments"
        :key="comment.id"
        :comment="comment"
        :discussion-id="discussionId"
        :discussion-author-id="discussionAuthorId"
        :closed="closed"
        :class="{ 'pagination-anchor': comment.id === pageAnchorId }"
        :tabindex="comment.id === pageAnchorId ? -1 : undefined"
      />
    </TransitionGroup>

    <div v-if="hasMore || (paginationFeedback && commentsCount !== 0)" class="comment-pagination">
      <ControlButton
        v-if="hasMore"
        ref="loadMoreControl"
        class="load-more-btn"
        :aria-disabled="isLoadingMore || undefined"
        :aria-describedby="paginationFeedback === 'failed' ? paginationStatusId : undefined"
        @click="fetchComments(false)"
      >
        {{ $t(loadMoreLabel) }}
      </ControlButton>
      <div
        :id="paginationStatusId"
        ref="paginationStatus"
        class="comment-pagination__status"
        :class="{ 'sr-only': !paginationFeedback }"
        role="status"
        aria-atomic="true"
        :tabindex="paginationFeedback === 'finished' ? -1 : undefined"
      >
        {{ paginationFeedback ? $t(`comment.pagination.${paginationFeedback}`) : '' }}
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  ref,
  shallowRef,
  computed,
  provide,
  watch,
  nextTick,
  onUnmounted,
  onWatcherCleanup,
  useId,
  useTemplateRef,
} from 'vue'
import { MessageSquare, RefreshCw } from '@lucide/vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores'
import { discussionService, type DiscussionComment, ApiError } from '@/api'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import DiscussionCommentForm from './DiscussionCommentForm.vue'
import DiscussionCommentCard from './DiscussionCommentCard.vue'
import { discussionCommentTreeContextKey } from './discussionCommentTreeContext'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import ControlButton from '@/components/appearance/ControlButton.vue'
import { CommentThreadHeader } from '@/components/comment/shared'

interface Props {
  discussionId: string
  discussionAuthorId?: string
  closed?: boolean
}

const props = defineProps<Props>()

const authStore = useAuthStore()
const { isAuthenticated } = storeToRefs(authStore)
const { t } = useI18n()

const comments = ref<DiscussionComment[]>([])
const nextCursor = ref<string | null>(null)
const hasMore = computed(() => nextCursor.value !== null)
const pageSize = 20
const isLoading = ref(false)
const isLoadingMore = ref(false)
const requestError = shallowRef<ApiError | 'comment.error.fetchFailed' | null>(null)
const error = computed(() => {
  const failure = requestError.value
  if (failure instanceof ApiError) {
    return failure.messageKey ? t(failure.messageKey) : failure.message
  }
  return failure ? t(failure) : null
})
const readStatusId = `comment-read-${useId()}`
const retryControl = useTemplateRef<InstanceType<typeof ControlButton>>('retryControl')
const emptyTitle = useTemplateRef<HTMLElement>('emptyTitle')
const paginationFeedback = ref<'failed' | 'unchanged' | 'finished' | null>(null)
const pageAnchorId = ref<string | null>(null)
const paginationStatusId = `comment-pagination-${useId()}`
const commentSection = useTemplateRef<HTMLElement>('commentSection')
const paginationStatus = useTemplateRef<HTMLElement>('paginationStatus')
const loadMoreControl = useTemplateRef<InstanceType<typeof ControlButton>>('loadMoreControl')
const seenCursors = new Set<string>()
const unconfirmedReplyIds = new Set<string>()
const deletedCommentIds = new Set<string>()
let latestFetchId = 0
let fetchCommentsController: AbortController | null = null

function countComments(items: DiscussionComment[]): number {
  return items.reduce((total, item) => total + 1 + countComments(item.replies || []), 0)
}

const commentsCount = computed(() => {
  if (isLoading.value || error.value) return null
  if (comments.value.length === 0 && hasMore.value) return null
  return countComments(comments.value)
})
const loadMoreLabel = computed(() => {
  if (isLoadingMore.value) return 'common.loading'
  return paginationFeedback.value === 'failed' ? 'common.retry' : 'common.viewMore'
})

function sortPinnedFirst(items: DiscussionComment[]) {
  const pinned = items.filter((item) => item.is_pinned)
  const rest = items.filter((item) => !item.is_pinned)
  return [...pinned, ...rest]
}

function incomingComments(
  items: DiscussionComment[],
  seen = new Set<string>()
): DiscussionComment[] {
  const additions: DiscussionComment[] = []
  for (const item of items) {
    const key = publicIdKey(item.id)
    if (deletedCommentIds.has(key) || seen.has(key)) continue
    seen.add(key)
    additions.push(
      item.replies?.length ? { ...item, replies: incomingComments(item.replies) } : item
    )
  }
  return additions
}

function patchCommentById(
  list: DiscussionComment[],
  commentId: string,
  patcher: (comment: DiscussionComment) => DiscussionComment
): { items: DiscussionComment[]; updated: boolean } {
  let updated = false
  const items = list.map((item) => {
    if (matchesPublicId(String(item.id), commentId)) {
      updated = true
      return patcher(item)
    }
    if (item.replies && item.replies.length > 0) {
      const child = patchCommentById(item.replies, commentId, patcher)
      if (child.updated) {
        updated = true
        return { ...item, replies: child.items }
      }
    }
    return item
  })
  return { items: updated ? items : list, updated }
}

function removeNestedComment(
  list: DiscussionComment[],
  commentId: string
): { items: DiscussionComment[]; removedCount: number } {
  let removedCount = 0
  const items: DiscussionComment[] = []

  for (const item of list) {
    if (matchesPublicId(String(item.id), commentId)) {
      removedCount += 1
      continue
    }

    let nextItem = item
    if (item.replies && item.replies.length > 0) {
      const nested = removeNestedComment(item.replies, commentId)
      if (nested.removedCount > 0) {
        const baseReplyCount = item.reply_count ?? item.replies_count ?? item.replies.length
        const nextReplyCount = Math.max(0, baseReplyCount - nested.removedCount)
        nextItem = {
          ...item,
          replies: nested.items,
          reply_count: nextReplyCount,
          replies_count: nextReplyCount,
        }
        removedCount += nested.removedCount
      }
    }

    items.push(nextItem)
  }

  return { items, removedCount }
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

function abortFetchCommentsRequest() {
  fetchCommentsController?.abort()
  fetchCommentsController = null
}

function retryComments() {
  if (error.value && !isLoading.value) void fetchComments()
}

function getFocusedButton(control: InstanceType<typeof ControlButton> | null) {
  const button = control?.$el as HTMLButtonElement | undefined
  return button && button.ownerDocument.activeElement === button ? button : undefined
}

async function fetchComments(reset = true, signal?: AbortSignal) {
  if (!reset && (!hasMore.value || isLoading.value || isLoadingMore.value)) return

  abortFetchCommentsRequest()
  const controller = signal ? null : new AbortController()
  if (controller) {
    fetchCommentsController = controller
  }
  const requestSignal = signal ?? controller?.signal
  const fetchId = ++latestFetchId

  if (reset) {
    isLoading.value = true
    isLoadingMore.value = false
    nextCursor.value = null
    seenCursors.clear()
    pageAnchorId.value = null
  } else {
    isLoadingMore.value = true
  }

  paginationFeedback.value = null
  let focusedButton: HTMLButtonElement | undefined

  try {
    const res = await discussionService.getComments(
      props.discussionId,
      {
        limit: pageSize,
        cursor: reset ? null : nextCursor.value,
      },
      {
        skipErrorToast: true,
        ...(requestSignal ? { signal: requestSignal } : {}),
      }
    )

    if (requestSignal?.aborted || fetchId !== latestFetchId) return

    const cursor = res.has_more ? res.next_cursor : null
    if (res.has_more && (typeof cursor !== 'string' || !cursor.trim() || seenCursors.has(cursor))) {
      throw new Error('Invalid discussion comments continuation cursor')
    }

    const currentItems = comments.value
    const seenRootIds = new Set(currentItems.map((item) => publicIdKey(item.id)))
    const items = sortPinnedFirst(incomingComments(res.items, seenRootIds))
    if (reset || items.length > 0) {
      comments.value = sortPinnedFirst([...currentItems, ...items])
    }
    nextCursor.value = cursor ?? null
    if (cursor) seenCursors.add(cursor)
    if (reset) {
      focusedButton = getFocusedButton(retryControl.value)
      if (focusedButton) {
        pageAnchorId.value = items[0]?.id ?? comments.value[0]?.id ?? null
      }
      requestError.value = null
    } else if (cursor && items.length === 0) {
      paginationFeedback.value = 'unchanged'
    } else {
      focusedButton = getFocusedButton(loadMoreControl.value)
      pageAnchorId.value = items[0]?.id ?? null
      if (!cursor) paginationFeedback.value = 'finished'
    }
  } catch (err) {
    if (requestSignal?.aborted || isAbortError(err) || fetchId !== latestFetchId) return

    if (reset) {
      requestError.value =
        err instanceof ApiError && (err.messageKey || err.message)
          ? err
          : 'comment.error.fetchFailed'
    } else {
      paginationFeedback.value = 'failed'
    }
  } finally {
    if (!requestSignal?.aborted && fetchId === latestFetchId) {
      isLoading.value = false
      isLoadingMore.value = false
    }
    if (controller && fetchCommentsController === controller && fetchId === latestFetchId) {
      fetchCommentsController = null
    }
  }

  if (!focusedButton) return
  await nextTick()
  if (requestSignal?.aborted || fetchId !== latestFetchId) return

  // Successful retries and final pages remove the button that owned focus.
  const doc = focusedButton.ownerDocument
  if (doc.activeElement !== (focusedButton.isConnected ? focusedButton : doc.body)) return
  const anchor = commentSection.value?.querySelector<HTMLElement>('.pagination-anchor')
  const more = loadMoreControl.value?.$el as HTMLButtonElement | undefined
  const target = anchor ?? emptyTitle.value ?? more ?? paginationStatus.value
  target?.focus()
}

function handleCommentAdded(newComment: DiscussionComment) {
  if (deletedCommentIds.has(publicIdKey(newComment.id))) return
  if (comments.value.some((item) => matchesPublicId(item.id, newComment.id))) return
  comments.value = sortPinnedFirst([newComment, ...comments.value])
}

function handleReplySubmitted({
  parentId,
  comment,
}: {
  parentId: string
  comment: DiscussionComment
}) {
  const key = publicIdKey(comment.id)
  if (deletedCommentIds.has(key)) return
  const patched = patchCommentById(comments.value, parentId, (item) => {
    const existingReplies = item.replies || []
    if (existingReplies.some((reply) => publicIdKey(reply.id) === key)) return item
    unconfirmedReplyIds.add(key)
    const updatedReplies = [...existingReplies, comment]
    const existingCount = item.reply_count ?? item.replies_count ?? existingReplies.length
    const updatedCount = Math.max(existingCount + 1, updatedReplies.length)
    return {
      ...item,
      replies: updatedReplies,
      reply_count: updatedCount,
      replies_count: updatedCount,
    }
  })
  if (patched.updated) {
    comments.value = patched.items
  }
}

function handleDeleted(commentId: string) {
  const updated = removeNestedComment(comments.value, commentId)
  if (updated.removedCount === 0) return
  const key = publicIdKey(commentId)
  unconfirmedReplyIds.delete(key)
  deletedCommentIds.add(key)
  comments.value = sortPinnedFirst(updated.items)
}

function handleLikeUpdated(payload: { commentId: string; isLiked: boolean; likeCount: number }) {
  const patched = patchCommentById(comments.value, payload.commentId, (item) => ({
    ...item,
    is_liked: payload.isLiked,
    like_count: payload.likeCount,
    likes_count: payload.likeCount,
  }))
  if (patched.updated) {
    comments.value = patched.items
  }
}

function handleRepliesLoaded(payload: {
  commentId: string
  replies: DiscussionComment[]
  append: boolean
}) {
  const patched = patchCommentById(comments.value, payload.commentId, (item) => {
    const currentReplies = item.replies || []
    const currentById = new Map(currentReplies.map((reply) => [publicIdKey(reply.id), reply]))
    const merged = new Map<string, DiscussionComment>()

    // Keep server order across pages; locally submitted rows stay at the end until echoed.
    if (payload.append) {
      for (const [key, reply] of currentById) {
        if (!unconfirmedReplyIds.has(key)) merged.set(key, reply)
      }
    }
    for (const reply of incomingComments(payload.replies)) {
      const key = publicIdKey(reply.id)
      if (!merged.has(key)) merged.set(key, currentById.get(key) ?? reply)
      unconfirmedReplyIds.delete(key)
    }
    for (const [key, reply] of currentById) {
      if (unconfirmedReplyIds.has(key)) merged.set(key, reply)
    }
    const replies = [...merged.values()]
    const existingCount = item.reply_count ?? item.replies_count ?? currentReplies.length
    const updatedCount = Math.max(existingCount, replies.length)

    return {
      ...item,
      replies,
      reply_count: updatedCount,
      replies_count: updatedCount,
    }
  })
  if (patched.updated) {
    comments.value = patched.items
  }
}

provide(discussionCommentTreeContextKey, {
  onDeleted: handleDeleted,
  onReplySubmitted: handleReplySubmitted,
  onLikeUpdated: handleLikeUpdated,
  onRepliesLoaded: handleRepliesLoaded,
})

watch(
  () => props.discussionId,
  () => {
    requestError.value = null
    comments.value = []
    unconfirmedReplyIds.clear()
    deletedCommentIds.clear()
    const controller = new AbortController()
    void fetchComments(true, controller.signal)
    onWatcherCleanup(() => controller.abort())
  },
  { immediate: true }
)

onUnmounted(() => {
  latestFetchId += 1
  abortFetchCommentsRequest()
  isLoading.value = false
  isLoadingMore.value = false
})
</script>

<style scoped>
.discussion-comment-section {
  display: grid;
  gap: var(--spacing-5);
  padding: clamp(1rem, 2.5vw, 1.35rem);
  min-height: 12.5rem;
  border-radius: clamp(1.1rem, 2vw, 1.35rem);
  border: 1px solid color-mix(in srgb, var(--ui-compat-border) 80%, transparent);
  background: color-mix(in srgb, var(--ui-compat-surface-elevated) 96%, transparent);
  box-shadow: 0 1rem 2.75rem rgba(15, 23, 42, 0.06);
}

.comment-section--guest {
  background: color-mix(in srgb, var(--surface-paper-bg) 84%, rgba(255, 255, 255, 0.3));
}

.read-feedback {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-8);
  color: var(--color-text-secondary);
  text-align: center;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  padding: var(--spacing-8) var(--spacing-6);
  text-align: center;
  border-radius: var(--radius-lg);
  border: 1px dashed var(--glass-border);
  background: linear-gradient(
    135deg,
    rgba(var(--color-primary-rgb), 0.08),
    rgba(var(--color-secondary-rgb), 0.04)
  );
  min-height: 13.75rem;
}

.empty-state--guest {
  border-style: solid;
  background: var(--glass-bg-light);
  box-shadow: var(--shadow-sm);
}

.empty-title {
  margin: 0;
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-text-primary);
}

.empty-icon {
  color: var(--color-text-tertiary);
  opacity: 0.5;
}

.empty-hint {
  font-size: var(--text-sm);
  color: var(--color-text-tertiary);
}

.comments-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
}

.list-enter-active,
.list-leave-active,
.list-move {
  transition:
    opacity 220ms ease,
    transform 220ms ease;
}

.list-enter-from,
.list-leave-to {
  opacity: 0;
  transform: translateY(0.35rem) scale(0.98);
}

.comment-pagination {
  display: grid;
  gap: var(--spacing-2);
  margin-block-start: var(--spacing-4);
}

.comment-pagination__status {
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}

.load-more-btn {
  inline-size: 100%;
  justify-content: center;
}

.retry-btn[aria-disabled='true'],
.load-more-btn[aria-disabled='true'] {
  cursor: wait;
}

.retry-btn:focus-visible,
.empty-title:focus,
.load-more-btn:focus-visible,
.pagination-anchor:focus,
.comment-pagination__status:focus {
  outline: 2px solid var(--color-text-primary);
  outline-offset: 0.125rem;
}
</style>
