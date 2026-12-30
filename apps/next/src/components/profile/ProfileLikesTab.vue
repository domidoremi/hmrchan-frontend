<template>
  <div ref="listRoot" tabindex="-1" class="likes-tab" data-testid="profile-likes-tab">
    <ProfileTabHeader v-if="showHeader" :title="$t('profile.tabs.likes')" :count="displayTotal" />

    <StateIndicator
      v-if="error && isEmpty"
      variant="error"
      :description="error"
      @action="fetchLikes"
    />

    <div v-else-if="isLoading && isEmpty" class="loading-skeleton">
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
        tabindex="-1"
        variant="empty"
        :description="$t('profile.noLikes')"
      />

      <div v-else-if="comments.length" class="timeline content-auto-xl">
        <article
          v-for="(comment, idx) in comments"
          :key="profileRowKey(comment.id)"
          :data-pagination-id="profileRowKey(comment.id)"
          tabindex="-1"
          v-memo="[
            ...getLikedCommentMemo(comment),
            idx,
            anyRemovalPending,
            isRemoving(comment.id),
            locale,
          ]"
          class="timeline-item"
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
              <div v-if="comment.target || comment.post_title" class="comment-source">
                <Heart :size="12" class="source-icon" />
                <span>{{ $t('profile.likedOn') }}</span>
                <RouterLink v-if="comment.target" class="post-link" :to="comment.target">
                  {{ comment.post_title?.trim() || $t('nav.postDetail') }}
                </RouterLink>
                <span v-else class="truncate">{{ comment.post_title }}</span>
              </div>
              <button
                type="button"
                class="unlike-btn"
                :disabled="anyRemovalPending"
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
      :title="$t('profile.confirmUnlike')"
      :message="$t('profile.confirmUnlikeMessage')"
      variant="warning"
      :confirm-text="$t('profile.unlike')"
      @confirm="confirmUnlike"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onUnmounted, watch, nextTick } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Heart, MessageCircle, HeartOff } from '@lucide/vue'
import { ApiError, commentService, historyService, type MyLikeHistoryItem } from '@/api'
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
import ProfileTabHeader from '@/components/profile/ProfileTabHeader.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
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
  id: string
  content: string
  target: string | null
  post_title?: string
  like_count: number
  reply_count?: number
  created_at: string
}

function normalizeLikedComment(item: MyLikeHistoryItem): LikedComment {
  return {
    id: String(item.comment_id ?? item.id),
    content: item.content ?? item.comment_content ?? '',
    target: getCommentTarget(item),
    ...(item.post_title === undefined ? {} : { post_title: item.post_title }),
    like_count: item.like_count ?? 0,
    ...(item.reply_count === undefined ? {} : { reply_count: item.reply_count }),
    created_at: item.created_at ?? item.liked_at,
  }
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
} = useHistoryPagination(normalizeLikedComment)
const unlikingIds = ref(new Set<string>())
const showConfirmDialog = ref(false)
const listRoot = ref<HTMLElement | null>(null)
const pendingUnlikeComment = ref<LikedComment | null>(null)
const isLoading = ref(false)
const isLoadingMore = ref(false)
const loadError = ref<{ message?: string } | null>(null)
const error = computed(() =>
  loadError.value ? (loadError.value.message ?? t('common.error')) : null
)
const total = ref<number | null>(null)
const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
let likesController: AbortController | null = null
let likesRequestToken = 0
let likesSummaryController: AbortController | null = null
let likesSummaryRequestToken = 0
const removal = useCommentHistoryRemoval('likes')
const removalFocus = useProfileRemovalFocus(listRoot, '.unlike-btn')
const paginationFocus = useProfilePaginationFocus(listRoot, '.timeline-item')
const actions = new Map<string, symbol>()
const anyRemovalPending = computed(() => unlikingIds.value.size > 0)
let pendingConfirmationScope: (() => boolean) | null = null
let pendingReadRemovals: Set<string> | null = null
function isRemoving(id: string) {
  return unlikingIds.value.has(profileRowKey(id))
}

const displayTotal = computed(() => total.value ?? (comments.value.length || undefined))

function abortLikesRequest() {
  likesRequestToken += 1
  pendingReadRemovals = null
  likesController?.abort()
  likesController = null
  isLoading.value = false
  isLoadingMore.value = false
}

function abortLikesSummary() {
  likesSummaryRequestToken += 1
  likesSummaryController?.abort()
  likesSummaryController = null
}

async function fetchLikes(reset = true): Promise<boolean> {
  const isCurrent = removal.capture()
  if (!isCurrent()) return false
  if (reset) {
    abortLikesRequest()
    abortLikesSummary()
    isLoading.value = true
  } else {
    if (isLoadingMore.value || isLoading.value) return false
    isLoadingMore.value = true
  }
  loadError.value = null
  const controller = new AbortController()
  likesController = controller
  const requestToken = ++likesRequestToken
  const removedIds = new Set<string>()
  pendingReadRemovals = removedIds

  try {
    const ready = removal.ready
    if (ready) await ready
    if (controller.signal.aborted || !isCurrent()) return false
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
    const restoreFocus = reset ? null : paginationFocus.prepareCompletion()
    applyPage(
      Array.isArray(res.items)
        ? {
            ...res,
            items: res.items.filter(
              (item) => !removedIds.has(profileRowKey(String(item.comment_id ?? item.id)))
            ),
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
      void refreshLikesSummary()
    }
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== likesRequestToken)
      return false
    const message = err instanceof ApiError ? err.message : undefined
    if (reset && !isEmpty.value) {
      toastStore.error(message ?? t('common.error'))
    } else {
      loadError.value = message === undefined ? {} : { message }
    }
    return false
  } finally {
    if (isCurrent() && requestToken === likesRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (likesController === controller) {
        likesController = null
        pendingReadRemovals = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchLikes(false)
}

async function refreshLikesSummary() {
  const inScope = removal.capture()
  if (!inScope()) return
  abortLikesSummary()
  const requestToken = ++likesSummaryRequestToken
  const controller = new AbortController()
  likesSummaryController = controller
  const isCurrent = () =>
    inScope() &&
    likesSummaryController === controller &&
    requestToken === likesSummaryRequestToken &&
    !controller.signal.aborted
  const config = { signal: controller.signal, skipErrorToast: true }
  try {
    const summary = await historyService.getSummary(config)
    if (!isCurrent()) return
    let count = normalizeHistorySummaryCounts(summary).likes
    if (count === null) {
      const stats = await historyService.getStats(config)
      if (!isCurrent()) return
      count = normalizeHistorySummaryCounts(stats).likes
    }
    total.value = count ?? total.value
  } catch {
    // A transient summary failure must not replace a known count.
  } finally {
    if (likesSummaryController === controller) likesSummaryController = null
  }
}

function getLikedCommentMemo(comment: LikedComment) {
  return [
    comment.id,
    comment.content,
    comment.target,
    comment.created_at,
    comment.like_count ?? 0,
    comment.reply_count ?? 0,
    comment.post_title ?? '',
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
  const pendingIndex = previousRows.findIndex(
    (row) => profileRowKey(row.id) === profileRowKey(pendingId)
  )
  const previousRow = listRoot.value?.querySelectorAll('.timeline-item')[pendingIndex]
  const active = document.activeElement
  const restoreFocus =
    active instanceof HTMLElement &&
    Boolean(active.closest('[role="alertdialog"]') || previousRow?.contains(active))
  const requestToken = likesRequestToken
  const controller = likesController
  pendingUnlikeComment.value = null
  showConfirmDialog.value = false
  void nextTick(() => {
    const root = listRoot.value
    if (
      !restoreFocus ||
      !root?.isConnected ||
      showConfirmDialog.value ||
      requestToken !== likesRequestToken ||
      controller?.signal.aborted ||
      (document.activeElement !== active && document.activeElement !== document.body)
    )
      return
    const buttons = root.querySelectorAll<HTMLButtonElement>('.unlike-btn:not([disabled])')
    const target = buttons[Math.min(Math.max(pendingIndex, 0), buttons.length - 1)] ?? root
    target.focus({ preventScroll: true })
  })
})

watch(pageSize, () => {
  if (isEmpty.value && !isLoading.value) return
  void fetchLikes(true)
})

function formatDate(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function handleUnlike(comment: LikedComment, event?: MouseEvent) {
  const isCurrent = removal.capture()
  if (!isCurrent() || anyRemovalPending.value) return
  removalFocus.remember(event)
  pendingConfirmationScope = isCurrent
  pendingUnlikeComment.value = comment
  showConfirmDialog.value = true
}

async function confirmUnlike() {
  const isCurrent = pendingConfirmationScope
  if (!pendingUnlikeComment.value || !isCurrent?.()) return
  const comment = pendingUnlikeComment.value
  const key = profileRowKey(comment.id)
  if (anyRemovalPending.value) return
  const previousTotal = total.value
  const action = Symbol(key)
  actions.set(key, action)
  unlikingIds.value.add(key)
  const restoreFocus = removalFocus.prepareRemoval()
  let removalFailed = false
  try {
    await removal.track(commentService.unlikeComment(comment.id, { skipErrorToast: true }))
    if (!isCurrent()) return
    abortLikesRequest()
    abortLikesSummary()
    const index = comments.value.findIndex((row) => profileRowKey(row.id) === key)
    pendingReadRemovals?.add(key)
    comments.value = comments.value.filter((row) => profileRowKey(row.id) !== key)
    total.value = previousTotal === null ? null : Math.max(0, previousTotal - 1)
    void restoreFocus(index, isCurrent)
    if (comments.value.length === 0 && hasMore.value) {
      clear()
      void fetchLikes(true)
    }
    toastStore.success(t('profile.unlikeSuccess'))
  } catch (err) {
    if (!isCurrent()) return
    removalFailed = true
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (!isCurrent()) restoreFocus.dispose()
    if (isCurrent() && actions.get(key) === action) {
      actions.delete(key)
      unlikingIds.value.delete(key)
      if (pendingUnlikeComment.value && profileRowKey(pendingUnlikeComment.value.id) === key) {
        pendingUnlikeComment.value = null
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
    abortLikesRequest()
    abortLikesSummary()
    actions.clear()
    unlikingIds.value.clear()
    clear()
    total.value = null
    loadError.value = null
    showConfirmDialog.value = false
    pendingUnlikeComment.value = null
    pendingConfirmationScope = null
    if (removal.isCurrent()) void fetchLikes()
  },
  { immediate: true, flush: 'sync' }
)

onUnmounted(() => {
  abortLikesRequest()
  abortLikesSummary()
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
.timeline-card:focus-within .unlike-btn {
  opacity: 1;
}

.unlike-btn:hover:not(:disabled) {
  border-color: var(--color-error);
  color: var(--color-error);
  background: rgba(239, 68, 68, 0.08);
  transform: none;
}

.unlike-btn:disabled {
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
