<template>
  <div
    ref="root"
    class="comment-favorites-tab"
    data-testid="profile-comment-favorites-tab"
    tabindex="-1"
  >
    <ProfileTabHeader
      v-if="showHeader"
      :title="$t('profile.tabs.commentFavorites')"
      :count="displayTotal"
    />

    <StateIndicator
      v-if="error"
      variant="error"
      :description="error"
      tabindex="-1"
      @action="fetchFavorites"
    />

    <div v-else-if="isLoading && items.length === 0" class="loading-skeleton">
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
        :description="$t('profile.noCommentFavorites')"
        tabindex="-1"
      />

      <div v-else-if="items.length > 0" class="timeline content-auto-xl">
        <article
          v-for="(item, idx) in items"
          :key="profileRowKey(item.id)"
          v-memo="getCommentFavoriteMemo(item)"
          class="timeline-item"
          :data-pagination-id="profileRowKey(item.id)"
          tabindex="-1"
          :style="{ '--stagger': idx }"
        >
          <div class="timeline-rail">
            <span class="timeline-dot">
              <Bookmark :size="10" />
            </span>
            <span class="timeline-line" />
          </div>

          <div class="timeline-card glass-surface--elevated">
            <div class="card-top">
              <span v-if="item.author_username" class="card-author">
                @{{ item.author_username }}
              </span>
              <span class="card-date">{{ formatDate(item.created_at) }}</span>
            </div>

            <p class="card-text">{{ item.content }}</p>

            <div class="card-bottom">
              <div v-if="item.target" class="card-source">
                <Bookmark :size="12" class="source-icon" />
                <span>{{ $t('profile.commentOn') }}</span>
                <button type="button" class="post-link" @click="goToComment(item)">
                  {{ item.post_title || $t('profile.unknownPost') }}
                </button>
              </div>
              <div class="card-actions">
                <span class="like-count">
                  <Heart :size="12" />
                  {{ item.likes_count || 0 }}
                </span>
                <button
                  type="button"
                  class="unfav-btn"
                  :aria-disabled="isUnfavoriting(item) || undefined"
                  @click.stop="handleUnfavorite(item, $event)"
                >
                  <BookmarkMinus :size="12" />
                  <span>{{ $t('profile.unfavorite') }}</span>
                </button>
              </div>
            </div>
          </div>
        </article>
      </div>

      <LoadMoreSection
        v-if="hasMore && !isLoading"
        :count="items.length"
        :total="displayTotal"
        :has-more="hasMore"
        :loading="isLoadingMore"
        :error-message="paginationFailed ? $t('journal.browse.moreRetryHint') : null"
        @load-more="loadMore"
      />
    </template>

    <ConfirmDialog
      v-model:is-open="showConfirmDialog"
      :title="$t('profile.confirmUnfavoriteComment')"
      :message="$t('profile.confirmUnfavoriteCommentMessage')"
      variant="warning"
      :confirm-text="$t('profile.unfavorite')"
      :confirm-disabled="unfavoritingId !== null"
      @confirm="confirmUnfavorite"
    />
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  shallowRef,
  computed,
  onUnmounted,
  defineAsyncComponent,
  watch,
  nextTick,
  useTemplateRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { Heart, Bookmark, BookmarkMinus } from '@lucide/vue'
import { ApiError, commentService, historyService, type MyCommentFavoriteItem } from '@/api'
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

const ConfirmDialog = defineAsyncComponent(() => import('@/components/ui/ConfirmDialog.vue'))

withDefaults(
  defineProps<{
    showHeader?: boolean
  }>(),
  {
    showHeader: true,
  }
)

const { t, locale } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const navigate = useNavigationFeedback(
  () => t('profile.tabs.commentFavorites'),
  [() => authStore.user?.id]
)
const removal = useProfileHistoryRemoval('comment-favorites')
const root = useTemplateRef<HTMLElement>('root')
const paginationFocus = useProfilePaginationFocus(root, '.timeline-item')
const removalFocus = useProfileRemovalFocus(root, '.unfav-btn')
const currentUserId = computed(() => authStore.user?.id ?? '')
const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const unsubscribeSession = subscribeAuthSessionScope((session) => {
  sessionEpoch.value = session.epoch
})

type CommentFavorite = MyCommentFavoriteItem & {
  id: MyCommentFavoriteItem['comment_id']
  created_at: string
  content: string
  target: string | null
}
const items = ref<CommentFavorite[]>([])
const unfavoritingId = ref<string | number | null>(null)
const showConfirmDialog = ref(false)
const pendingUnfavoriteItem = ref<CommentFavorite | null>(null)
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
let disposed = false
let scopeVersion = 0
let activeFavoritesScope: (() => boolean) | null = null
let pendingUnfavoriteScope: (() => boolean) | null = null
let commentFavoritesController: AbortController | null = null
let commentFavoritesRequestToken = 0
let pendingFavoriteRemovals: Set<string> | null = null
let commentFavoritesSummaryController: AbortController | null = null
let commentFavoritesSummaryRequestToken = 0
let commentFavoritesSummaryQueued = false
let unfavoriteController: AuthSessionOperation | null = null
let unfavoriteRequestToken = 0

const isEmpty = computed(() => items.value.length === 0 && !hasMore.value)
const displayTotal = computed(() => total.value ?? (items.value.length || undefined))

function captureFavoritesScope() {
  const ownerId = currentUserId.value
  const version = scopeVersion
  const session = captureAuthSessionSnapshot()
  return () =>
    !disposed &&
    scopeVersion === version &&
    currentUserId.value === ownerId &&
    isAuthSessionSnapshotCurrent(session)
}

function abortCommentFavoritesRequest() {
  commentFavoritesRequestToken += 1
  commentFavoritesController?.abort()
  commentFavoritesController = null
  pendingFavoriteRemovals = null
}

function cancelCommentFavoritesSummary() {
  commentFavoritesSummaryRequestToken += 1
  commentFavoritesSummaryController?.abort()
  commentFavoritesSummaryController = null
}

function abortUnfavoriteRequest() {
  unfavoriteRequestToken += 1
  unfavoriteController?.abort()
  unfavoriteController = null
}

async function fetchFavorites(reset = true): Promise<boolean> {
  const isCurrent = activeFavoritesScope
  if (!isCurrent?.()) return false
  if (reset) {
    abortCommentFavoritesRequest()
    cancelCommentFavoritesSummary()
    isLoading.value = true
    isLoadingMore.value = false
  } else {
    if (isLoadingMore.value || isLoading.value) return false
    isLoadingMore.value = true
  }
  paginationFailed.value = false
  errorSource.value = null
  const controller = new AbortController()
  commentFavoritesController = controller
  const removedIds = new Set<string>()
  pendingFavoriteRemovals = removedIds
  const requestToken = ++commentFavoritesRequestToken

  try {
    const ready = removal.ready
    if (ready) await ready
    if (!isCurrent() || controller.signal.aborted) return false
    const res = await historyService.getMyCommentFavorites(
      {
        limit: pageSize.value,
        cursor: reset ? null : nextCursor.value,
      },
      {
        signal: controller.signal,
        skipErrorToast: true,
      }
    )
    if (!isCurrent() || controller.signal.aborted || requestToken !== commentFavoritesRequestToken)
      return false
    const nextItems = (res.items ?? [])
      .map((item): CommentFavorite => ({
        ...item,
        id: item.comment_id ?? item.id,
        target: getCommentTarget(item),
        created_at: item.created_at ?? item.favorited_at,
        content: item.content ?? item.comment_content ?? '',
        author_username: item.author_username ?? item.comment_author ?? '',
      }))
      .filter((item) => !removedIds.has(profileRowKey(item.id)))
    const rows = applyPage(res, items.value, nextItems, reset)
    const restoreFocus = reset || hasMore.value ? null : paginationFocus.prepareCompletion()
    items.value = rows
    if (reset) {
      void refreshCommentFavoritesSummary()
    }
    void restoreFocus?.(
      () =>
        isCurrent() && !controller.signal.aborted && requestToken === commentFavoritesRequestToken
    )
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== commentFavoritesRequestToken)
      return false
    if (!reset) {
      paginationFailed.value = true
    } else if (isEmpty.value) {
      errorSource.value = err instanceof ApiError ? err : 'common.error'
    }
    return false
  } finally {
    if (isCurrent() && requestToken === commentFavoritesRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (commentFavoritesController === controller) {
        commentFavoritesController = null
        pendingFavoriteRemovals = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchFavorites(false)
}

async function refreshCommentFavoritesSummary() {
  const isCurrent = activeFavoritesScope
  if (!isCurrent?.()) return
  if (unfavoritingId.value !== null) {
    commentFavoritesSummaryQueued = true
    return
  }
  commentFavoritesSummaryQueued = false
  cancelCommentFavoritesSummary()
  const controller = new AbortController()
  commentFavoritesSummaryController = controller
  const requestToken = commentFavoritesSummaryRequestToken
  const config = { signal: controller.signal, skipErrorToast: true }

  try {
    const summary = await historyService.getSummary(config)
    if (
      !isCurrent() ||
      controller.signal.aborted ||
      requestToken !== commentFavoritesSummaryRequestToken
    )
      return
    const counts = normalizeHistorySummaryCounts(summary)
    let count = counts.commentFavorites
    if (count === null) {
      const stats = await historyService.getStats(config)
      if (
        !isCurrent() ||
        controller.signal.aborted ||
        requestToken !== commentFavoritesSummaryRequestToken
      )
        return
      count = normalizeHistorySummaryCounts(stats).commentFavorites
    }
    total.value = count ?? total.value
  } catch {
    // Keep unknown totals unset so the visible row count remains a live fallback.
  } finally {
    if (isCurrent() && commentFavoritesSummaryController === controller) {
      commentFavoritesSummaryController = null
    }
  }
}

function isUnfavoriting(item: CommentFavorite) {
  return (
    unfavoritingId.value !== null && profileRowKey(unfavoritingId.value) === profileRowKey(item.id)
  )
}

function getCommentFavoriteMemo(item: CommentFavorite) {
  return [
    item.id,
    locale.value,
    isUnfavoriting(item),
    item.content,
    item.created_at,
    item.likes_count ?? 0,
    item.author_username ?? '',
    item.target,
    item.post_title ?? '',
  ]
}

watch(
  [currentUserId, sessionEpoch],
  () => {
    scopeVersion += 1
    activeFavoritesScope = null
    abortCommentFavoritesRequest()
    cancelCommentFavoritesSummary()
    commentFavoritesSummaryQueued = false
    abortUnfavoriteRequest()
    items.value = []
    clearPagination()
    total.value = null
    paginationFailed.value = false
    errorSource.value = null
    isLoading.value = false
    isLoadingMore.value = false
    unfavoritingId.value = null
    showConfirmDialog.value = false
    pendingUnfavoriteItem.value = null
    pendingUnfavoriteScope = null
    if (currentUserId.value) {
      activeFavoritesScope = captureFavoritesScope()
      void fetchFavorites(true)
    }
  },
  { immediate: true }
)

watch(items, (rows, previousRows) => {
  const pendingId = pendingUnfavoriteItem.value?.id
  if (
    !showConfirmDialog.value ||
    pendingId === null ||
    pendingId === undefined ||
    rows.some((row) => profileRowKey(row.id) === profileRowKey(pendingId))
  )
    return
  const isCurrent = activeFavoritesScope
  const pendingIndex = previousRows.findIndex(
    (row) => profileRowKey(row.id) === profileRowKey(pendingId)
  )
  const previousRow = root.value?.querySelectorAll('.timeline-item')[pendingIndex]
  const active = document.activeElement
  const restoreFocus =
    active instanceof HTMLElement &&
    Boolean(active.closest('[role="alertdialog"]') || previousRow?.contains(active))
  const requestToken = commentFavoritesRequestToken
  const controller = commentFavoritesController
  pendingUnfavoriteItem.value = null
  pendingUnfavoriteScope = null
  showConfirmDialog.value = false
  void nextTick(() => {
    const container = root.value
    if (
      !restoreFocus ||
      !isCurrent?.() ||
      !container?.isConnected ||
      showConfirmDialog.value ||
      requestToken !== commentFavoritesRequestToken ||
      controller?.signal.aborted ||
      (document.activeElement !== active && document.activeElement !== document.body)
    )
      return
    const buttons = container.querySelectorAll<HTMLButtonElement>(
      '.unfav-btn:not([disabled]):not([aria-disabled="true"])'
    )
    const target = buttons[Math.min(Math.max(pendingIndex, 0), buttons.length - 1)] ?? container
    target.focus({ preventScroll: true })
  })
})
watch(pageSize, () => {
  if (isEmpty.value && !isLoading.value) return
  void fetchFavorites(true)
})

function formatDate(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function goToComment(item: CommentFavorite) {
  return item.target ? navigate(item.target) : undefined
}

function handleUnfavorite(item: CommentFavorite, event?: MouseEvent) {
  if (!activeFavoritesScope?.() || isUnfavoriting(item)) return
  removalFocus.remember(event)
  pendingUnfavoriteItem.value = item
  pendingUnfavoriteScope = activeFavoritesScope
  showConfirmDialog.value = true
}

async function confirmUnfavorite() {
  if (unfavoritingId.value !== null || !pendingUnfavoriteItem.value || !pendingUnfavoriteScope?.())
    return
  const isCurrent = pendingUnfavoriteScope
  const item = pendingUnfavoriteItem.value
  const controller = createAuthSessionOperation(currentUserId.value)
  if (!controller.isCurrent()) return
  const restoreFocus = removalFocus.prepareRemoval()
  abortUnfavoriteRequest()
  if (commentFavoritesSummaryController) commentFavoritesSummaryQueued = true
  cancelCommentFavoritesSummary()
  unfavoriteController = controller
  const requestToken = unfavoriteRequestToken
  unfavoritingId.value = item.id

  try {
    await removal.track(
      commentService.unfavoriteComment(String(item.id), {
        signal: controller.signal,
        skipErrorToast: true,
      })
    )
    if (!isCurrent() || controller.signal.aborted || requestToken !== unfavoriteRequestToken) return
    const index = removeProfileRow(items.value, item.id, pendingFavoriteRemovals)
    void restoreFocus(index, () => isCurrent() && requestToken === unfavoriteRequestToken)
    if (typeof total.value === 'number') {
      total.value = Math.max(0, total.value - 1)
    }
    toastStore.success(t('profile.unfavoriteSuccess'))
    void refreshCommentFavoritesSummary()
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== unfavoriteRequestToken) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    controller.dispose()
    if (isCurrent() && requestToken === unfavoriteRequestToken) {
      unfavoritingId.value = null
      if (pendingUnfavoriteItem.value?.id === item.id) {
        pendingUnfavoriteItem.value = null
        pendingUnfavoriteScope = null
      }
      if (unfavoriteController === controller) {
        unfavoriteController = null
      }
      if (commentFavoritesSummaryQueued) void refreshCommentFavoritesSummary()
    }
  }
}

onUnmounted(() => {
  disposed = true
  unsubscribeSession()
  cancelCommentFavoritesSummary()
  commentFavoritesSummaryQueued = false
  abortCommentFavoritesRequest()
})
</script>

<style scoped>
.comment-favorites-tab {
  min-height: 20rem;
  --profile-tab-header-count-color: #f59e0b;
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
  background: rgba(245, 158, 11, 0.15);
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
  background: rgba(245, 158, 11, 0.1);
  color: #f59e0b;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  z-index: 1;
  transition: transform var(--duration-fast) var(--ease-bounce-soft);
}

.timeline-item:hover .timeline-dot {
  transform: scale(1.01);
  background: rgba(245, 158, 11, 0.2);
}

.timeline-line {
  flex: 1;
  width: 2px;
  background: linear-gradient(to bottom, rgba(245, 158, 11, 0.15), transparent);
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

.card-author {
  font-size: var(--text-sm);
  font-weight: var(--font-medium);
  color: var(--color-primary);
}

.card-date {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.card-text {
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

.card-source {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  flex: 1;
  min-width: 0;
}

.source-icon {
  color: #f59e0b;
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

.card-actions {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  flex-shrink: 0;
}

.like-count {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: var(--text-xs);
  color: var(--profile-chip-text);
  padding: 0.0625rem 0.375rem;
  background: var(--profile-chip-bg);
  border: 1px solid var(--profile-chip-border);
  border-radius: var(--radius-full);
}

/* Unfavorite */
.unfav-btn {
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
  opacity: 0;
  transition:
    opacity var(--duration-fast) var(--ease-smooth),
    border-color var(--duration-fast) var(--ease-smooth),
    color var(--duration-fast) var(--ease-smooth),
    background var(--duration-fast) var(--ease-smooth);
}

.timeline-card:hover .unfav-btn,
.unfav-btn:focus-visible {
  opacity: 1;
}

.unfav-btn:hover:not([aria-disabled='true']) {
  border-color: #f59e0b;
  color: #f59e0b;
  background: rgba(245, 158, 11, 0.08);
}

.unfav-btn[aria-disabled='true'] {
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

  .unfav-btn {
    opacity: 1;
  }

  .card-bottom {
    flex-direction: column;
    align-items: flex-start;
  }

  .card-actions {
    width: 100%;
    justify-content: space-between;
  }
}
</style>
