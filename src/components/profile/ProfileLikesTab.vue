<template>
  <div ref="root" class="likes-tab" data-testid="profile-likes-tab" tabindex="-1">
    <ProfileTabHeader v-if="showHeader" :title="$t('profile.tabs.likes')" :count="displayTotal" />

    <StateIndicator
      v-if="error"
      variant="error"
      :description="error"
      tabindex="-1"
      @action="fetchLikes"
    />

    <div v-else-if="isLoading && comments.length === 0" class="loading-skeleton">
      <div v-for="i in 4" :key="i" class="skeleton-item">
        <div class="skeleton-accent" />
        <div class="skeleton-body">
          <Skeleton width="35%" height="0.75rem" />
          <Skeleton width="100%" height="1rem" />
          <Skeleton width="50%" height="0.75rem" />
        </div>
      </div>
    </div>

    <template v-else>
      <StateIndicator
        v-if="isEmpty"
        variant="empty"
        :description="$t('profile.noLikes')"
        tabindex="-1"
      />

      <div v-else-if="comments.length > 0" class="timeline content-auto-xl">
        <article
          v-for="(comment, idx) in comments"
          :key="profileRowKey(comment.id)"
          v-memo="getLikedCommentMemo(comment)"
          class="timeline-item"
          :data-pagination-id="profileRowKey(comment.id)"
          tabindex="-1"
          :style="{ '--stagger': idx }"
        >
          <div class="timeline-rail">
            <span class="timeline-dot">
              <Heart :size="10" />
            </span>
            <span class="timeline-line" />
          </div>

          <div class="timeline-card glass-surface--elevated">
            <div class="card-top">
              <span class="comment-date">{{ formatDate(comment.created_at) }}</span>
              <div class="card-stats">
                <span v-if="comment.reply_count" class="profile-stat-pill">
                  <MessageCircle :size="11" />
                  {{ comment.reply_count }}
                </span>
                <span class="profile-stat-pill">
                  <Heart :size="11" />
                  {{ comment.like_count || 0 }}
                </span>
              </div>
            </div>

            <p class="comment-text">{{ comment.content }}</p>

            <div class="card-bottom">
              <div v-if="comment.target" class="comment-source">
                <Heart :size="12" class="source-icon" />
                <span>{{ $t('profile.likedOn') }}</span>
                <button type="button" class="post-link" @click="goToComment(comment)">
                  {{ comment.post_title || $t('profile.unknownPost') }}
                </button>
              </div>
              <button
                type="button"
                class="unlike-btn"
                :aria-disabled="unlikingId !== null || undefined"
                @click.stop="handleUnlike(comment, $event)"
              >
                <HeartOff :size="12" />
                <span>{{ $t('profile.unlike') }}</span>
              </button>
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
      :title="$t('profile.confirmUnlike')"
      :message="$t('profile.confirmUnlikeMessage')"
      variant="warning"
      :confirm-text="$t('profile.unlike')"
      @confirm="confirmUnlike"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onUnmounted, watch, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Heart, MessageCircle, HeartOff } from '@lucide/vue'
import { ApiError, commentService, historyService, type MyLikeHistoryItem } from '@/api'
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
import ProfileTabHeader from '@/components/profile/ProfileTabHeader.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useProfileRemovalFocus } from './useProfileRemovalFocus'
import { useProfilePaginationFocus } from './useProfilePaginationFocus'
import { profileRowKey, removeProfileRow, useProfilePagination } from './profilePagination'
import { defineAsyncComponent } from 'vue'

const ConfirmDialog = defineAsyncComponent(() => import('@/components/ui/ConfirmDialog.vue'))

withDefaults(
  defineProps<{
    showHeader?: boolean
  }>(),
  {
    showHeader: true,
  }
)

interface LikedComment {
  id: string | number
  content: string
  post_uuid: string
  target: string | null
  post_title?: string
  like_count: number
  reply_count?: number
  created_at: string
}

function normalizeLikedComment(item: MyLikeHistoryItem): LikedComment {
  return {
    id: item.comment_id ?? item.id,
    target: getCommentTarget(item),
    content: item.content ?? item.comment_content ?? '',
    post_uuid: item.post_uuid ?? item.post_id ?? '',
    ...(item.post_title === undefined ? {} : { post_title: item.post_title }),
    like_count: item.like_count ?? 0,
    ...(item.reply_count === undefined ? {} : { reply_count: item.reply_count }),
    created_at: item.created_at ?? item.liked_at,
  }
}

const { t, locale } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const navigate = useNavigationFeedback(() => t('profile.tabs.likes'), [() => authStore.user?.id])
const removal = useProfileHistoryRemoval('likes')
const root = useTemplateRef<HTMLElement>('root')
const paginationFocus = useProfilePaginationFocus(root, '.timeline-item')
const removalFocus = useProfileRemovalFocus(root, '.unlike-btn')

const comments = ref<LikedComment[]>([])
const unlikingId = ref<LikedComment['id'] | null>(null)
const showConfirmDialog = ref(false)
const pendingUnlikeComment = ref<LikedComment | null>(null)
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
let activeLikesScope: (() => boolean) | null = null
let pendingUnlikeScope: (() => boolean) | null = null
let likesController: AbortController | null = null
let likesRequestToken = 0
let pendingLikeRemovals: Set<string> | null = null
let likesSummaryController: AbortController | null = null
let likesSummaryRequestToken = 0
let likesSummaryQueued = false
let unlikeController: AuthSessionOperation | null = null
let unlikeRequestToken = 0

const isEmpty = computed(() => comments.value.length === 0 && !hasMore.value)
const displayTotal = computed(() => total.value ?? (comments.value.length || undefined))

function abortLikesRequest() {
  likesController?.abort()
  likesController = null
  pendingLikeRemovals = null
}

function cancelLikesSummary() {
  likesSummaryRequestToken += 1
  likesSummaryController?.abort()
  likesSummaryController = null
}

function cancelUnlikeRequest() {
  unlikeRequestToken += 1
  unlikeController?.abort()
  unlikeController = null
}

function captureLikesScope() {
  const ownerId = currentUserId.value
  const version = scopeVersion
  const session = captureAuthSessionSnapshot()
  return () =>
    !disposed &&
    scopeVersion === version &&
    currentUserId.value === ownerId &&
    isAuthSessionSnapshotCurrent(session)
}

async function fetchLikes(reset = true): Promise<boolean> {
  const isCurrent = activeLikesScope
  if (!isCurrent?.()) return false
  if (reset) {
    abortLikesRequest()
    cancelLikesSummary()
    isLoading.value = true
    isLoadingMore.value = false
  } else {
    if (isLoadingMore.value || isLoading.value) return false
    isLoadingMore.value = true
  }
  paginationFailed.value = false
  errorSource.value = null
  const controller = new AbortController()
  likesController = controller
  const removedIds = new Set<string>()
  pendingLikeRemovals = removedIds
  const requestToken = ++likesRequestToken

  try {
    const ready = removal.ready
    if (ready) await ready
    if (!isCurrent() || controller.signal.aborted) return false
    const res = await historyService.getMyLikes(
      {
        limit: pageSize.value,
        cursor: reset ? null : nextCursor.value,
      },
      {
        signal: controller.signal,
        skipErrorToast: true,
      }
    )
    if (!isCurrent() || controller.signal.aborted || requestToken !== likesRequestToken)
      return false
    const nextItems = (Array.isArray(res.items) ? res.items : [])
      .map(normalizeLikedComment)
      .filter((comment) => !removedIds.has(profileRowKey(comment.id)))
    const rows = applyPage(res, comments.value, nextItems, reset)
    const restoreFocus = reset || hasMore.value ? null : paginationFocus.prepareCompletion()
    comments.value = rows
    if (reset) {
      void refreshLikesSummary()
    }
    void restoreFocus?.(
      () => isCurrent() && !controller.signal.aborted && requestToken === likesRequestToken
    )
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== likesRequestToken)
      return false
    if (!reset) {
      paginationFailed.value = true
    } else if (isEmpty.value) {
      errorSource.value = err instanceof ApiError ? err : 'common.error'
    }
    return false
  } finally {
    if (isCurrent() && requestToken === likesRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (likesController === controller) {
        likesController = null
        pendingLikeRemovals = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchLikes(false)
}

async function refreshLikesSummary() {
  const isCurrent = activeLikesScope
  if (!isCurrent?.()) return
  if (unlikingId.value !== null) {
    likesSummaryQueued = true
    return
  }
  likesSummaryQueued = false
  cancelLikesSummary()
  const controller = new AbortController()
  likesSummaryController = controller
  const requestToken = likesSummaryRequestToken
  const config = { signal: controller.signal, skipErrorToast: true }

  try {
    const summary = await historyService.getSummary(config)
    if (!isCurrent() || controller.signal.aborted || requestToken !== likesSummaryRequestToken)
      return
    const counts = normalizeHistorySummaryCounts(summary)
    let count = counts.likes
    if (count === null) {
      const stats = await historyService.getStats(config)
      if (!isCurrent() || controller.signal.aborted || requestToken !== likesSummaryRequestToken)
        return
      count = normalizeHistorySummaryCounts(stats).likes
    }
    total.value = count ?? total.value
  } catch {
    // Keep unknown totals unset so the visible row count remains a live fallback.
  } finally {
    if (isCurrent() && likesSummaryController === controller) {
      likesSummaryController = null
    }
  }
}

function getLikedCommentMemo(comment: LikedComment) {
  return [
    comment.id,
    locale.value,
    comment.content,
    comment.created_at,
    comment.like_count ?? 0,
    comment.reply_count ?? 0,
    comment.target,
    comment.post_title ?? '',
    unlikingId.value !== null,
  ]
}

watch(comments, (rows, previousRows) => {
  const pendingId = pendingUnlikeComment.value?.id
  if (
    !showConfirmDialog.value ||
    pendingId === null ||
    pendingId === undefined ||
    rows.some((row) => profileRowKey(row.id) === profileRowKey(pendingId))
  )
    return
  const isCurrent = activeLikesScope
  const pendingIndex = previousRows.findIndex(
    (row) => profileRowKey(row.id) === profileRowKey(pendingId)
  )
  const previousRow = root.value?.querySelectorAll('.timeline-item')[pendingIndex]
  const active = document.activeElement
  const restoreFocus =
    active instanceof HTMLElement &&
    Boolean(active.closest('[role="alertdialog"]') || previousRow?.contains(active))
  const requestToken = likesRequestToken
  const controller = likesController
  pendingUnlikeComment.value = null
  pendingUnlikeScope = null
  showConfirmDialog.value = false
  void nextTick(() => {
    const container = root.value
    if (
      !restoreFocus ||
      !isCurrent?.() ||
      !container?.isConnected ||
      showConfirmDialog.value ||
      requestToken !== likesRequestToken ||
      controller?.signal.aborted ||
      (document.activeElement !== active && document.activeElement !== document.body)
    )
      return
    const buttons = container.querySelectorAll<HTMLButtonElement>(
      '.unlike-btn:not([disabled]):not([aria-disabled="true"])'
    )
    const target = buttons[Math.min(Math.max(pendingIndex, 0), buttons.length - 1)] ?? container
    target.focus({ preventScroll: true })
  })
})
watch(pageSize, () => {
  if (isEmpty.value && !isLoading.value) return
  void fetchLikes(true)
})

watch(
  [currentUserId, sessionEpoch],
  () => {
    activeLikesScope = null
    scopeVersion += 1
    abortLikesRequest()
    cancelLikesSummary()
    likesSummaryQueued = false
    cancelUnlikeRequest()
    comments.value = []
    clearPagination()
    total.value = null
    paginationFailed.value = false
    errorSource.value = null
    isLoading.value = false
    isLoadingMore.value = false
    showConfirmDialog.value = false
    pendingUnlikeComment.value = null
    pendingUnlikeScope = null
    unlikingId.value = null
    if (currentUserId.value) {
      activeLikesScope = captureLikesScope()
      void fetchLikes()
    }
  },
  { immediate: true }
)

function formatDate(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function goToComment(comment: LikedComment) {
  return comment.target ? navigate(comment.target) : undefined
}

function handleUnlike(comment: LikedComment, event?: MouseEvent) {
  const isCurrent = activeLikesScope
  if (!isCurrent?.() || unlikingId.value !== null) return
  removalFocus.remember(event)
  pendingUnlikeScope = isCurrent
  pendingUnlikeComment.value = comment
  showConfirmDialog.value = true
}

async function confirmUnlike() {
  const isCurrent = pendingUnlikeScope
  if (!isCurrent?.() || unlikingId.value !== null) return
  if (!pendingUnlikeComment.value) return
  const comment = pendingUnlikeComment.value
  const controller = createAuthSessionOperation(currentUserId.value)
  if (!controller.isCurrent()) return
  const restoreFocus = removalFocus.prepareRemoval()
  if (likesSummaryController) likesSummaryQueued = true
  cancelLikesSummary()
  unlikeController = controller
  const requestToken = ++unlikeRequestToken
  unlikingId.value = comment.id

  try {
    await removal.track(
      commentService.unlikeComment(String(comment.id), {
        signal: controller.signal,
        skipErrorToast: true,
      })
    )
    if (!isCurrent() || controller.signal.aborted || requestToken !== unlikeRequestToken) return
    const index = removeProfileRow(comments.value, comment.id, pendingLikeRemovals)
    void restoreFocus(index, () => isCurrent() && requestToken === unlikeRequestToken)
    if (typeof total.value === 'number') {
      total.value = Math.max(0, total.value - 1)
    }
    toastStore.success(t('profile.unlikeSuccess'))
    void refreshLikesSummary()
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== unlikeRequestToken) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    controller.dispose()
    if (isCurrent() && requestToken === unlikeRequestToken) {
      unlikingId.value = null
      pendingUnlikeComment.value = null
      if (unlikeController === controller) {
        unlikeController = null
      }
      if (likesSummaryQueued) void refreshLikesSummary()
    }
  }
}

onUnmounted(() => {
  disposed = true
  activeLikesScope = null
  unsubscribeSession()
  cancelLikesSummary()
  likesSummaryQueued = false
  abortLikesRequest()
})
</script>

<style scoped>
.likes-tab {
  min-height: 20rem;
  --profile-tab-header-count-color: var(--color-error);
}

/* Skeleton */
.loading-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
  padding-left: clamp(1.5rem, 3vw, 2.5rem);
}

.skeleton-item {
  display: flex;
  gap: var(--spacing-3);
}

.skeleton-accent {
  width: 3px;
  border-radius: calc(var(--radius-sm) / 2);
  background: rgba(244, 63, 94, 0.15);
  flex-shrink: 0;
}

.skeleton-body {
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
  animation-delay: calc(var(--stagger) * 60ms);
  opacity: 0;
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
  background: rgba(244, 63, 94, 0.1);
  color: var(--color-error);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  z-index: 1;
  transition: transform var(--duration-fast) var(--ease-bounce-soft);
}

.timeline-item:hover .timeline-dot {
  transform: scale(1.01);
  background: rgba(244, 63, 94, 0.2);
}

.timeline-line {
  flex: 1;
  width: 2px;
  background: linear-gradient(to bottom, rgba(244, 63, 94, 0.15), transparent);
  margin-top: var(--spacing-1);
}

/* Card */
.timeline-card {
  flex: 1;
  min-width: 0;
  padding: clamp(0.875rem, 2vw, 1.25rem);
  border-radius: var(--profile-section-radius);
  border: 1px solid var(--profile-surface-border);
  background: var(--profile-surface-bg-soft);
  box-shadow: var(--profile-surface-shadow);
  backdrop-filter: blur(var(--blur-sm));
  -webkit-backdrop-filter: blur(var(--blur-sm));
  transition:
    transform var(--duration-fast) var(--ease-out-smooth),
    border-color var(--duration-fast) var(--ease-smooth),
    box-shadow var(--duration-fast) var(--ease-smooth);
}

.timeline-card:hover {
  transform: none;
  border-color: var(--profile-surface-border-strong);
  box-shadow: var(--profile-surface-shadow-hover);
}

.card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-2);
  gap: var(--spacing-2);
}

.comment-date {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  font-weight: var(--font-medium);
}

.card-stats {
  display: flex;
  gap: var(--spacing-2);
}

.profile-stat-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.1875rem;
  font-size: var(--text-xs);
  color: var(--profile-chip-text);
  padding: 0.0625rem 0.375rem;
  background: var(--profile-chip-bg);
  border: 1px solid var(--profile-chip-border);
  border-radius: var(--radius-full);
}

.comment-text {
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

/* Bottom */
.card-bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: var(--spacing-3);
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--profile-muted-border);
  gap: var(--spacing-3);
}

.comment-source {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  flex: 1;
  min-width: 0;
}

.source-icon {
  color: var(--color-error);
  flex-shrink: 0;
}

.post-link {
  background: none;
  border: none;
  color: var(--color-primary);
  cursor: pointer;
  padding: 0;
  font: inherit;
  font-weight: var(--font-medium);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color var(--duration-fast) var(--ease-smooth);
}

.post-link:hover {
  color: var(--color-primary-dark);
  text-decoration: underline;
}

/* Unlike */
.unlike-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: var(--spacing-1) var(--spacing-2);
  border-radius: var(--radius-full);
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
  background: var(--profile-action-bg);
  border: 1px solid var(--profile-action-border);
  color: var(--color-text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0;
  transition:
    opacity var(--duration-fast) var(--ease-smooth),
    border-color var(--duration-fast) var(--ease-smooth),
    color var(--duration-fast) var(--ease-smooth),
    background var(--duration-fast) var(--ease-smooth),
    transform var(--duration-fast) var(--ease-bounce-soft);
}

.timeline-card:hover .unlike-btn,
.unlike-btn:focus-visible {
  opacity: 1;
}

.unlike-btn:hover:not([aria-disabled='true']) {
  border-color: var(--color-error);
  color: var(--color-error);
  background: rgba(239, 68, 68, 0.08);
  transform: none;
}

.unlike-btn[aria-disabled='true'] {
  opacity: 0.4;
  cursor: not-allowed;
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

  .unlike-btn {
    opacity: 1;
  }

  .card-bottom {
    flex-direction: column;
    align-items: flex-start;
  }

  .unlike-btn {
    align-self: flex-end;
  }
}
</style>
