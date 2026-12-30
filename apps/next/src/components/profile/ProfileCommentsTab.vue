<template>
  <div ref="listRoot" tabindex="-1" class="comments-tab" data-testid="profile-comments-tab">
    <StateIndicator
      v-if="error && isEmpty"
      variant="error"
      :description="error"
      @action="fetchComments"
    />

    <div v-else-if="isLoading && isEmpty" class="skeleton-timeline">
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
        tabindex="-1"
        variant="empty"
        :description="$t('profile.noComments')"
      />

      <div v-else-if="comments.length" class="timeline content-auto-xl">
        <article
          v-for="(comment, idx) in comments"
          :key="profileRowKey(comment.id)"
          :data-pagination-id="profileRowKey(comment.id)"
          tabindex="-1"
          v-memo="[
            ...getUserCommentMemo(comment),
            idx,
            anyRemovalPending,
            isRemoving(comment.id),
            locale,
          ]"
          class="timeline-item"
          :class="{ 'timeline-item--deleting': isRemoving(comment.id) }"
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
                  :disabled="anyRemovalPending"
                  :aria-label="$t('common.delete')"
                  @click.stop="handleDelete(comment.id, $event)"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>

            <p class="card-body">{{ comment.content }}</p>

            <div class="card-footer">
              <RouterLink v-if="comment.target" class="post-link" :to="comment.target">
                <ExternalLink :size="12" />
                {{ comment.post_title?.trim() || $t('nav.postDetail') }}
              </RouterLink>
              <span v-else-if="comment.post_title" class="truncate">{{ comment.post_title }}</span>
              <span class="like-count">
                <Heart :size="12" :class="{ liked: comment.likes_count > 0 }" />
                {{ comment.likes_count || 0 }}
              </span>
            </div>
          </div>
        </article>
      </div>

      <LoadMoreSection
        v-if="hasMore"
        :count="comments.length"
        :total="displayTotal"
        :has-more="hasMore"
        :loading="isLoading || isLoadingMore"
        :error-message="error"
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
import { ref, computed, onUnmounted, watch, nextTick } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Heart, MessageCircle, Trash2, ExternalLink } from '@lucide/vue'
import { ApiError, commentService, historyService, type MyCommentHistoryItem } from '@/api'
import { normalizeHistorySummaryCounts } from '@/api/summaryCounts'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { useToastStore } from '@/stores'
import { formatRelativeTime } from '@/utils/date'
import { getCommentTarget } from './commentTarget'
import { useCommentHistoryRemoval } from './useCommentHistoryRemoval'
import { useHistoryPagination } from './useHistoryPagination'
import { useProfileRemovalFocus } from './useProfileRemovalFocus'
import { useProfilePaginationFocus } from './useProfilePaginationFocus'
import { profileRowKey } from './profilePagination'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { defineAsyncComponent } from 'vue'

const ConfirmDialog = defineAsyncComponent(() => import('@/components/ui/ConfirmDialog.vue'))

interface UserComment {
  id: string
  content: string
  target: string | null
  post_title?: string
  parent_id?: string | null
  likes_count: number
  replies_count?: number
  created_at: string
}

const { t, locale } = useI18n()
const toastStore = useToastStore()

const {
  items: comments,
  nextCursor,
  hasMore,
  isEmpty,
  applyPage,
  clear,
} = useHistoryPagination(normalizeUserComment)
const showConfirmDialog = ref(false)
const listRoot = ref<HTMLElement | null>(null)
const pendingDeleteId = ref<string | null>(null)
const deletingIds = ref(new Set<string>())
const isLoading = ref(false)
const isLoadingMore = ref(false)
const loadError = ref<{ message?: string } | null>(null)
const error = computed(() =>
  loadError.value ? (loadError.value.message ?? t('common.error')) : null
)
const total = ref<number | null>(null)
const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
let commentsController: AbortController | null = null
let commentsRequestToken = 0
let commentsSummaryController: AbortController | null = null
let commentsSummaryRequestToken = 0
const removal = useCommentHistoryRemoval('comments')
const removalFocus = useProfileRemovalFocus(listRoot, '.delete-btn')
const paginationFocus = useProfilePaginationFocus(listRoot, '.timeline-item')
const actions = new Map<string, symbol>()
const anyRemovalPending = computed(() => deletingIds.value.size > 0)
let pendingConfirmationScope: (() => boolean) | null = null
let pendingReadRemovals: Set<string> | null = null
function isRemoving(id: string) {
  return deletingIds.value.has(profileRowKey(id))
}

const displayTotal = computed(() => total.value ?? (comments.value.length || undefined))

function normalizeUserComment(item: MyCommentHistoryItem): UserComment {
  return {
    id: String(item.id),
    content: item.content,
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
  pendingReadRemovals = null
  commentsController?.abort()
  commentsController = null
  isLoading.value = false
  isLoadingMore.value = false
}

function abortCommentsSummary() {
  commentsSummaryRequestToken += 1
  commentsSummaryController?.abort()
  commentsSummaryController = null
}

async function fetchComments(reset = true): Promise<boolean> {
  const isCurrent = removal.capture()
  if (!isCurrent()) return false
  if (reset) {
    abortCommentsRequest()
    abortCommentsSummary()
    isLoading.value = true
  } else {
    if (isLoadingMore.value || isLoading.value) return false
    isLoadingMore.value = true
  }
  loadError.value = null
  const controller = new AbortController()
  commentsController = controller
  const requestToken = ++commentsRequestToken
  const removedIds = new Set<string>()
  pendingReadRemovals = removedIds

  try {
    const ready = removal.ready
    if (ready) await ready
    if (controller.signal.aborted || !isCurrent()) return false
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
    const restoreFocus = reset ? null : paginationFocus.prepareCompletion()
    applyPage(
      Array.isArray(res.items)
        ? {
            ...res,
            items: res.items.filter((item) => !removedIds.has(profileRowKey(String(item.id)))),
          }
        : res,
      reset
    )
    const seen = new Set<string>()
    comments.value = comments.value.filter((row) => {
      const key = profileRowKey(row.id)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (!hasMore.value) void restoreFocus?.(isCurrent)
    if (reset) {
      void refreshCommentsSummary()
    }
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== commentsRequestToken)
      return false
    const message = err instanceof ApiError ? err.message : undefined
    if (reset && !isEmpty.value) {
      toastStore.error(message ?? t('common.error'))
    } else {
      loadError.value = message === undefined ? {} : { message }
    }
    return false
  } finally {
    if (isCurrent() && requestToken === commentsRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (commentsController === controller) {
        commentsController = null
        pendingReadRemovals = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchComments(false)
}

async function refreshCommentsSummary() {
  const inScope = removal.capture()
  if (!inScope()) return
  abortCommentsSummary()
  const requestToken = ++commentsSummaryRequestToken
  const controller = new AbortController()
  commentsSummaryController = controller
  const isCurrent = () =>
    inScope() &&
    commentsSummaryController === controller &&
    requestToken === commentsSummaryRequestToken &&
    !controller.signal.aborted
  const config = { signal: controller.signal, skipErrorToast: true }
  try {
    const summary = await historyService.getSummary(config)
    if (!isCurrent()) return
    let count = normalizeHistorySummaryCounts(summary).comments
    if (count === null) {
      const stats = await historyService.getStats(config)
      if (!isCurrent()) return
      count = normalizeHistorySummaryCounts(stats).comments
    }
    total.value = count ?? total.value
  } catch {
    // A transient summary failure must not replace a known count.
  } finally {
    if (commentsSummaryController === controller) commentsSummaryController = null
  }
}

function getUserCommentMemo(comment: UserComment) {
  return [
    comment.id,
    comment.content,
    comment.target,
    comment.created_at,
    comment.likes_count ?? 0,
    comment.replies_count ?? 0,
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
  const pendingIndex = previousRows.findIndex(
    (row) => profileRowKey(row.id) === profileRowKey(pendingId)
  )
  const previousRow = listRoot.value?.querySelectorAll('.timeline-item')[pendingIndex]
  const active = document.activeElement
  const restoreFocus =
    active instanceof HTMLElement &&
    Boolean(active.closest('[role="alertdialog"]') || previousRow?.contains(active))
  const requestToken = commentsRequestToken
  const controller = commentsController
  pendingDeleteId.value = null
  showConfirmDialog.value = false
  void nextTick(() => {
    const root = listRoot.value
    if (
      !restoreFocus ||
      !root?.isConnected ||
      showConfirmDialog.value ||
      requestToken !== commentsRequestToken ||
      controller?.signal.aborted ||
      (document.activeElement !== active && document.activeElement !== document.body)
    )
      return
    const buttons = root.querySelectorAll<HTMLButtonElement>('.delete-btn:not([disabled])')
    const target = buttons[Math.min(Math.max(pendingIndex, 0), buttons.length - 1)] ?? root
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

function handleDelete(commentId: string, event?: MouseEvent) {
  const isCurrent = removal.capture()
  if (!isCurrent() || anyRemovalPending.value) return
  removalFocus.remember(event)
  pendingConfirmationScope = isCurrent
  pendingDeleteId.value = commentId
  showConfirmDialog.value = true
}

async function confirmDelete() {
  const isCurrent = pendingConfirmationScope
  if (!pendingDeleteId.value || !isCurrent?.()) return
  const commentId = pendingDeleteId.value
  const key = profileRowKey(commentId)
  if (anyRemovalPending.value) return
  const previousTotal = total.value
  const action = Symbol(key)
  actions.set(key, action)
  deletingIds.value.add(key)
  const restoreFocus = removalFocus.prepareRemoval()
  let removalFailed = false
  try {
    await removal.track(commentService.deleteComment(commentId, { skipErrorToast: true }))
    if (!isCurrent()) return
    abortCommentsRequest()
    abortCommentsSummary()
    const index = comments.value.findIndex((row) => profileRowKey(row.id) === key)
    pendingReadRemovals?.add(key)
    const parentId = comments.value[index]?.parent_id
    comments.value = comments.value.flatMap((row) => {
      if (profileRowKey(row.id) === key) return []
      if (!parentId || profileRowKey(row.id) !== profileRowKey(parentId) || !row.replies_count)
        return row
      return { ...row, replies_count: Math.max(0, row.replies_count - 1) }
    })
    total.value = previousTotal === null ? null : Math.max(0, previousTotal - 1)
    void restoreFocus(index, isCurrent)
    if (comments.value.length === 0 && hasMore.value) {
      clear()
      void fetchComments(true)
    }
    toastStore.success(t('comment.deleteSuccess'))
  } catch (err) {
    if (!isCurrent()) return
    removalFailed = true
    toastStore.error(err instanceof ApiError ? err.message : t('comment.error.deleteFailed'))
  } finally {
    if (!isCurrent()) restoreFocus.dispose()
    if (isCurrent() && actions.get(key) === action) {
      actions.delete(key)
      deletingIds.value.delete(key)
      if (pendingDeleteId.value && profileRowKey(pendingDeleteId.value) === key) {
        pendingDeleteId.value = null
        pendingConfirmationScope = null
      }
    }
    if (removalFailed && isCurrent())
      void restoreFocus(
        comments.value.findIndex((row) => profileRowKey(row.id) === key),
        isCurrent,
        true
      )
  }
}

watch(
  removal.version,
  () => {
    abortCommentsRequest()
    abortCommentsSummary()
    actions.clear()
    deletingIds.value.clear()
    clear()
    total.value = null
    loadError.value = null
    showConfirmDialog.value = false
    pendingDeleteId.value = null
    pendingConfirmationScope = null
    if (removal.isCurrent()) void fetchComments()
  },
  { immediate: true, flush: 'sync' }
)

onUnmounted(() => {
  abortCommentsRequest()
  abortCommentsSummary()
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
.timeline-card:focus-within .delete-btn {
  opacity: 1;
}

.delete-btn:hover:not(:disabled) {
  color: var(--color-error);
  background: rgba(239, 68, 68, 0.08);
  border-color: rgba(239, 68, 68, 0.2);
  transform: none;
}

.delete-btn:disabled {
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
