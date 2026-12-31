<template>
  <div ref="root" class="comments-tab" data-testid="profile-comments-tab" tabindex="-1">
    <StateIndicator
      v-if="error"
      variant="error"
      :description="error"
      tabindex="-1"
      @action="fetchComments"
    />

    <div v-else-if="isLoading && comments.length === 0" class="skeleton-timeline">
      <div v-for="i in 4" :key="i" class="skeleton-item">
        <div class="skeleton-dot" />
        <div class="skeleton-card">
          <Skeleton width="40%" height="0.75rem" />
          <Skeleton width="100%" height="1rem" />
          <Skeleton width="60%" height="0.75rem" />
        </div>
      </div>
    </div>

    <template v-else>
      <StateIndicator
        v-if="isEmpty"
        variant="empty"
        :description="$t('profile.noComments')"
        tabindex="-1"
      />

      <div v-else-if="comments.length > 0" class="timeline content-auto-xl">
        <article
          v-for="(comment, idx) in comments"
          :key="profileRowKey(comment.id)"
          v-memo="getUserCommentMemo(comment)"
          class="timeline-item"
          :data-pagination-id="profileRowKey(comment.id)"
          tabindex="-1"
          :class="{ 'timeline-item--deleting': isDeleting(comment.id) }"
          :style="{ '--i': idx }"
        >
          <div class="timeline-rail">
            <div class="timeline-dot">
              <MessageCircle :size="12" />
            </div>
            <div class="timeline-line" />
          </div>

          <div class="timeline-card">
            <div class="card-header">
              <span class="card-time">{{ formatDate(comment.created_at) }}</span>
              <div class="card-actions">
                <span v-if="comment.replies_count" class="reply-count">
                  {{ comment.replies_count }} {{ $t('comment.replies') }}
                </span>
                <button
                  type="button"
                  class="delete-btn"
                  :aria-disabled="isDeleting(comment.id) || undefined"
                  :aria-label="$t('common.delete')"
                  @click.stop="handleDelete(comment.id, $event)"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>

            <p class="card-body">{{ comment.content }}</p>

            <div class="card-footer">
              <button
                v-if="comment.target"
                type="button"
                class="post-link"
                @click="goToComment(comment)"
              >
                <ExternalLink :size="12" />
                {{ comment.post_title || $t('profile.unknownPost') }}
              </button>
              <span class="like-count">
                <Heart :size="12" :class="{ liked: comment.likes_count > 0 }" />
                {{ comment.likes_count || 0 }}
              </span>
            </div>
          </div>
        </article>
      </div>

      <LoadMoreSection
        v-if="hasMore && !isLoading"
        :count="comments.length"
        :total="displayTotal"
        :has-more="hasMore"
        :loading="isLoadingMore"
        :error-message="paginationFailed ? $t('journal.browse.moreRetryHint') : null"
        @load-more="loadMore"
      />
    </template>

    <ConfirmDialog
      v-model:is-open="showConfirmDialog"
      :title="$t('comment.confirmDeleteTitle')"
      :message="$t('comment.confirmDeleteMessage')"
      variant="danger"
      :confirm-text="$t('common.delete')"
      @confirm="confirmDelete"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onUnmounted, watch, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Heart, MessageCircle, Trash2, ExternalLink } from '@lucide/vue'
import { ApiError, commentService, historyService, type MyCommentHistoryItem } from '@/api'
import { normalizeHistorySummaryCounts } from '@/api/summaryCounts'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { useAuthStore, useToastStore } from '@/stores'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
  type AuthSessionOperation,
} from '@/services/authSessionScope'
import { formatRelativeTime } from '@/utils/date'
import { useProfileHistoryRemoval } from './useProfileHistoryRemoval'
import { getCommentTarget } from './commentTarget'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useProfileRemovalFocus } from './useProfileRemovalFocus'
import { useProfilePaginationFocus } from './useProfilePaginationFocus'
import { profileRowKey, removeProfileRow, useProfilePagination } from './profilePagination'
import { defineAsyncComponent } from 'vue'

const ConfirmDialog = defineAsyncComponent(() => import('@/components/ui/ConfirmDialog.vue'))

interface UserComment {
  id: string
  content: string
  post_id: string
  target: string | null
  post_title?: string
  parent_id?: string | null
  likes_count: number
  replies_count?: number
  created_at: string
}

const { t, locale } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const navigate = useNavigationFeedback(() => t('profile.tabs.comments'), [() => authStore.user?.id])
const removal = useProfileHistoryRemoval('comments')
const root = useTemplateRef<HTMLElement>('root')
const paginationFocus = useProfilePaginationFocus(root, '.timeline-item')
const removalFocus = useProfileRemovalFocus(root, '.delete-btn')

const comments = ref<UserComment[]>([])
const showConfirmDialog = ref(false)
const pendingDeleteId = ref<string | null>(null)
const deletingIds = ref(new Set<string>())
const isLoading = ref(false)
const isLoadingMore = ref(false)
const paginationFailed = ref(false)
const errorSource = shallowRef<ApiError | 'common.error' | null>(null)
const error = computed(() => {
  const source = errorSource.value
  if (source instanceof ApiError) return source.message
  return source ? t(source) : null
})
const { nextCursor, hasMore, applyPage, clearPagination } = useProfilePagination()
const total = ref<number | null>(null)
const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
const currentUserId = computed(() => authStore.user?.id ?? '')
const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const unsubscribeSession = subscribeAuthSessionScope((session) => {
  sessionEpoch.value = session.epoch
})
let disposed = false
let scopeVersion = 0
let activeCommentsScope: (() => boolean) | null = null
let pendingDeleteScope: (() => boolean) | null = null
let commentsController: AbortController | null = null
let commentsRequestToken = 0
let pendingCommentRemovals: Set<string> | null = null
let summaryController: AbortController | null = null
let summaryRequestToken = 0
let summaryQueued = false
const deleteControllers = new Map<string, AuthSessionOperation>()

const isEmpty = computed(() => comments.value.length === 0 && !hasMore.value)
const displayTotal = computed(() => total.value ?? (comments.value.length || undefined))

function captureCommentsScope() {
  const ownerId = currentUserId.value
  const version = scopeVersion
  const session = captureAuthSessionSnapshot()
  return () =>
    !disposed &&
    scopeVersion === version &&
    currentUserId.value === ownerId &&
    isAuthSessionSnapshotCurrent(session)
}

function normalizeUserComment(item: MyCommentHistoryItem): UserComment {
  return {
    id: String(item.id),
    content: item.content,
    post_id: item.post_id ?? item.post_uuid ?? '',
    target: getCommentTarget(item),
    ...(item.post_title ? { post_title: item.post_title } : {}),
    ...(item.parent_id !== undefined ? { parent_id: item.parent_id } : {}),
    likes_count: item.likes_count ?? item.like_count ?? 0,
    replies_count: item.replies_count ?? item.reply_count,
    created_at: item.created_at,
  }
}

function abortCommentsRequest() {
  commentsRequestToken += 1
  commentsController?.abort()
  commentsController = null
  pendingCommentRemovals = null
}

function abortDeleteRequests() {
  for (const controller of deleteControllers.values()) controller.abort()
  deleteControllers.clear()
  deletingIds.value.clear()
}

async function fetchComments(reset = true): Promise<boolean> {
  const isCurrent = activeCommentsScope
  if (!isCurrent?.()) return false
  if (reset) {
    cancelCommentsSummary()
    abortCommentsRequest()
    isLoading.value = true
    isLoadingMore.value = false
  } else {
    if (isLoadingMore.value || isLoading.value) return false
    isLoadingMore.value = true
  }
  paginationFailed.value = false
  errorSource.value = null
  const controller = new AbortController()
  commentsController = controller
  const removedIds = new Set<string>()
  pendingCommentRemovals = removedIds
  const requestToken = ++commentsRequestToken

  try {
    const ready = removal.ready
    if (ready) await ready
    if (!isCurrent() || controller.signal.aborted) return false
    const res = await historyService.getMyComments(
      {
        limit: pageSize.value,
        cursor: reset ? null : nextCursor.value,
      },
      {
        signal: controller.signal,
        skipErrorToast: true,
      }
    )
    if (!isCurrent() || controller.signal.aborted || requestToken !== commentsRequestToken)
      return false
    const nextItems = (Array.isArray(res.items) ? res.items : [])
      .map(normalizeUserComment)
      .filter((comment) => !removedIds.has(profileRowKey(comment.id)))
    const rows = applyPage(res, comments.value, nextItems, reset)
    const restoreFocus = reset || hasMore.value ? null : paginationFocus.prepareCompletion()
    comments.value = rows
    if (reset) {
      void refreshCommentsSummary()
    }
    void restoreFocus?.(
      () => isCurrent() && !controller.signal.aborted && requestToken === commentsRequestToken
    )
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== commentsRequestToken)
      return false
    if (!reset) {
      paginationFailed.value = true
    } else if (isEmpty.value) {
      errorSource.value = err instanceof ApiError ? err : 'common.error'
    }
    return false
  } finally {
    if (isCurrent() && requestToken === commentsRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (commentsController === controller) {
        commentsController = null
        pendingCommentRemovals = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchComments(false)
}

function cancelCommentsSummary() {
  summaryRequestToken += 1
  summaryController?.abort()
  summaryController = null
}

async function refreshCommentsSummary() {
  const isCurrent = activeCommentsScope
  if (!isCurrent?.()) return
  if (deleteControllers.size > 0) {
    summaryQueued = true
    return
  }
  summaryQueued = false
  cancelCommentsSummary()
  const controller = new AbortController()
  summaryController = controller
  const requestToken = summaryRequestToken
  const config = { signal: controller.signal, skipErrorToast: true }

  try {
    const summary = await historyService.getSummary(config)
    if (!isCurrent() || controller.signal.aborted || requestToken !== summaryRequestToken) return
    let commentCount = normalizeHistorySummaryCounts(summary).comments
    if (commentCount === null) {
      const stats = await historyService.getStats(config)
      if (!isCurrent() || controller.signal.aborted || requestToken !== summaryRequestToken) return
      commentCount = normalizeHistorySummaryCounts(stats).comments
    }
    total.value = commentCount ?? total.value
  } catch {
    // Keep unknown totals unset so the visible row count remains a live fallback.
  } finally {
    if (isCurrent() && requestToken === summaryRequestToken && summaryController === controller) {
      summaryController = null
    }
  }
}

function isDeleting(id: string) {
  return deletingIds.value.has(profileRowKey(id))
}

function getUserCommentMemo(comment: UserComment) {
  return [
    comment.id,
    locale.value,
    isDeleting(comment.id),
    comment.content,
    comment.created_at,
    comment.likes_count ?? 0,
    comment.replies_count ?? 0,
    comment.target,
    comment.post_title ?? '',
  ]
}

watch(comments, (rows, previousRows) => {
  const pendingId = pendingDeleteId.value
  if (
    !showConfirmDialog.value ||
    pendingId === null ||
    pendingId === undefined ||
    rows.some((row) => profileRowKey(row.id) === profileRowKey(pendingId))
  )
    return
  const isCurrent = activeCommentsScope
  const pendingIndex = previousRows.findIndex(
    (row) => profileRowKey(row.id) === profileRowKey(pendingId)
  )
  const previousRow = root.value?.querySelectorAll('.timeline-item')[pendingIndex]
  const active = document.activeElement
  const restoreFocus =
    active instanceof HTMLElement &&
    Boolean(active.closest('[role="alertdialog"]') || previousRow?.contains(active))
  const requestToken = commentsRequestToken
  const controller = commentsController
  pendingDeleteId.value = null
  pendingDeleteScope = null
  showConfirmDialog.value = false
  void nextTick(() => {
    const container = root.value
    if (
      !restoreFocus ||
      !isCurrent?.() ||
      !container?.isConnected ||
      showConfirmDialog.value ||
      requestToken !== commentsRequestToken ||
      controller?.signal.aborted ||
      (document.activeElement !== active && document.activeElement !== document.body)
    )
      return
    const buttons = container.querySelectorAll<HTMLButtonElement>(
      '.delete-btn:not([disabled]):not([aria-disabled="true"])'
    )
    const target = buttons[Math.min(Math.max(pendingIndex, 0), buttons.length - 1)] ?? container
    target.focus({ preventScroll: true })
  })
})
watch(pageSize, () => {
  if (isEmpty.value && !isLoading.value) return
  void fetchComments(true)
})

function formatDate(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function goToComment(comment: UserComment) {
  return comment.target ? navigate(comment.target) : undefined
}

function handleDelete(commentId: string, event?: MouseEvent) {
  const isCurrent = activeCommentsScope
  if (!isCurrent?.() || isDeleting(commentId)) return
  removalFocus.remember(event)
  pendingDeleteScope = isCurrent
  pendingDeleteId.value = commentId
  showConfirmDialog.value = true
}

async function confirmDelete() {
  const isCurrent = pendingDeleteScope
  if (!pendingDeleteId.value || !isCurrent?.()) return
  const commentId = pendingDeleteId.value
  const key = profileRowKey(commentId)
  if (deleteControllers.has(key)) return
  const controller = createAuthSessionOperation(currentUserId.value)
  if (!controller.isCurrent()) return
  const restoreFocus = removalFocus.prepareRemoval()
  deleteControllers.set(key, controller)
  deletingIds.value.add(key)
  if (summaryController) summaryQueued = true
  cancelCommentsSummary()

  try {
    await removal.track(
      commentService.deleteComment(commentId, {
        signal: controller.signal,
        skipErrorToast: true,
      })
    )
    if (!isCurrent() || controller.signal.aborted) return
    const removedComment = comments.value.find((row) => profileRowKey(row.id) === key)
    const index = removeProfileRow(comments.value, commentId, pendingCommentRemovals)
    if (index >= 0 && removedComment?.parent_id) {
      const parent = comments.value.find(
        (row) => profileRowKey(row.id) === profileRowKey(removedComment.parent_id!)
      )
      if (parent && typeof parent.replies_count === 'number') {
        parent.replies_count = Math.max(0, parent.replies_count - 1)
      }
    }
    void restoreFocus(index, () => isCurrent() && !controller.signal.aborted)
    if (typeof total.value === 'number') {
      total.value = Math.max(0, total.value - 1)
    }
    void refreshCommentsSummary()
    toastStore.success(t('comment.deleteSuccess'))
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted) return
    toastStore.error(err instanceof ApiError ? err.message : t('comment.error.deleteFailed'))
  } finally {
    controller.dispose()
    if (isCurrent() && deleteControllers.get(key) === controller) {
      if (pendingDeleteId.value === commentId) {
        pendingDeleteId.value = null
        pendingDeleteScope = null
      }
      deletingIds.value.delete(key)
      deleteControllers.delete(key)
      if (summaryQueued && deleteControllers.size === 0) void refreshCommentsSummary()
    }
  }
}

watch(
  [currentUserId, sessionEpoch],
  () => {
    activeCommentsScope = null
    scopeVersion += 1
    abortCommentsRequest()
    cancelCommentsSummary()
    summaryQueued = false
    abortDeleteRequests()
    comments.value = []
    clearPagination()
    total.value = null
    paginationFailed.value = false
    errorSource.value = null
    isLoading.value = false
    isLoadingMore.value = false
    showConfirmDialog.value = false
    pendingDeleteId.value = null
    pendingDeleteScope = null
    if (currentUserId.value) {
      activeCommentsScope = captureCommentsScope()
      void fetchComments()
    }
  },
  { immediate: true }
)

onUnmounted(() => {
  disposed = true
  activeCommentsScope = null
  unsubscribeSession()
  cancelCommentsSummary()
  summaryQueued = false
  abortCommentsRequest()
})
</script>

<style scoped>
.comments-tab {
  min-height: 20rem;
}

/* ===== Skeleton ===== */
.skeleton-timeline {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
  padding-left: clamp(1.5rem, 3vw, 2.5rem);
}

.skeleton-item {
  display: flex;
  gap: var(--spacing-3);
  align-items: flex-start;
}

.skeleton-dot {
  width: 1.25rem;
  height: 1.25rem;
  border-radius: var(--radius-full);
  background: var(--glass-bg-medium);
  flex-shrink: 0;
  animation: skeleton-pulse 1.5s ease-in-out infinite;
}

@keyframes skeleton-pulse {
  0%,
  100% {
    opacity: 0.4;
  }
  50% {
    opacity: 0.8;
  }
}

.skeleton-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  padding: var(--spacing-4);
  background: var(--profile-surface-bg-soft);
  border: 1px solid var(--profile-surface-border);
  border-radius: var(--profile-section-radius);
}

/* ===== Timeline ===== */
.timeline {
  display: flex;
  flex-direction: column;
  gap: clamp(0.5rem, 1.5vw, 0.75rem);
}

.timeline-item {
  display: flex;
  gap: clamp(0.75rem, 2vw, 1.25rem);
  animation: stagger-fade-in var(--duration-slow) var(--ease-out-smooth) forwards;
  animation-delay: calc(var(--i) * 60ms);
  opacity: 0;
}

.timeline-item--deleting {
  opacity: 0.4;
  pointer-events: none;
  transform: scale(0.97);
  transition:
    opacity var(--duration-normal) var(--ease-smooth),
    transform var(--duration-normal) var(--ease-smooth);
}

/* Rail */
.timeline-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex-shrink: 0;
  width: 1.25rem;
  padding-top: clamp(1rem, 2vw, 1.25rem);
}

.timeline-dot {
  width: 1.25rem;
  height: 1.25rem;
  border-radius: var(--radius-full);
  background: rgba(var(--color-primary-rgb), 0.1);
  color: var(--color-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  z-index: 1;
  transition: transform var(--duration-fast) var(--ease-bounce-soft);
}

.timeline-item:hover .timeline-dot {
  transform: scale(1.01);
  background: rgba(var(--color-primary-rgb), 0.2);
}

.timeline-line {
  flex: 1;
  width: 2px;
  background: linear-gradient(to bottom, rgba(var(--color-primary-rgb), 0.15), transparent);
  margin-top: var(--spacing-1);
}

/* Card */
.timeline-card {
  flex: 1;
  min-width: 0;
  padding: clamp(0.875rem, 2vw, 1.25rem);
  background: var(--profile-surface-bg-soft);
  backdrop-filter: blur(var(--blur-md));
  -webkit-backdrop-filter: blur(var(--blur-md));
  border: 1px solid var(--profile-surface-border);
  border-radius: var(--profile-section-radius);
  box-shadow: var(--profile-surface-shadow);
  position: relative;
  overflow: hidden;
  transition:
    transform var(--duration-normal) var(--ease-out-smooth),
    box-shadow var(--duration-normal) var(--ease-out-smooth),
    border-color var(--duration-fast) var(--ease-smooth);
}

.timeline-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 0.0625rem;
  background: var(--highlight-gradient);
  opacity: 0.6;
}

.timeline-card:hover {
  transform: var(--lift-sm);
  box-shadow: var(--profile-surface-shadow-hover);
  border-color: var(--profile-surface-border-strong);
}

/* Card Header */
.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-2);
  gap: var(--spacing-2);
}

.card-time {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  font-weight: var(--font-medium);
}

.card-actions {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.reply-count {
  font-size: var(--text-xs);
  color: var(--profile-chip-text);
  padding: 0.0625rem 0.375rem;
  background: var(--profile-chip-bg);
  border: 1px solid var(--profile-chip-border);
  border-radius: var(--radius-full);
}

.delete-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: var(--radius-full);
  background: var(--profile-action-bg);
  border: 1px solid var(--profile-action-border);
  color: var(--color-text-secondary);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity var(--duration-fast) var(--ease-smooth),
    color var(--duration-fast) var(--ease-smooth),
    background var(--duration-fast) var(--ease-smooth),
    border-color var(--duration-fast) var(--ease-smooth),
    transform var(--duration-fast) var(--ease-bounce-soft);
}

.timeline-card:hover .delete-btn,
.delete-btn:focus-visible {
  opacity: 1;
}

.delete-btn:hover:not([aria-disabled='true']) {
  color: var(--color-error);
  background: rgba(239, 68, 68, 0.08);
  border-color: rgba(239, 68, 68, 0.2);
  transform: none;
}

.delete-btn[aria-disabled='true'] {
  opacity: 0.3;
  cursor: not-allowed;
}

/* Card Body */
.card-body {
  margin: 0;
  color: var(--color-text-primary);
  line-height: 1.6;
  font-size: var(--text-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
}

/* Card Footer */
.card-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: var(--spacing-3);
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--profile-muted-border);
  gap: var(--spacing-3);
}

.post-link {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  background: none;
  border: none;
  color: var(--color-primary);
  cursor: pointer;
  padding: 0;
  font: inherit;
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
  transition: color var(--duration-fast) var(--ease-smooth);
}

.post-link:hover {
  color: var(--color-primary-dark);
  text-decoration: underline;
}

.like-count {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  flex-shrink: 0;
}

.liked {
  color: var(--color-error);
}

/* ===== Responsive ===== */
@media (max-width: 768px) {
  .timeline-rail {
    width: 1rem;
  }

  .timeline-dot {
    width: 1rem;
    height: 1rem;
  }

  .delete-btn {
    opacity: 1;
  }

  .card-footer {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
