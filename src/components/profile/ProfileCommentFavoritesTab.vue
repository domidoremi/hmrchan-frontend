<template>
  <div
    ref="listRoot"
    tabindex="-1"
    class="comment-favorites-tab"
    data-testid="profile-comment-favorites-tab"
  >
    <ProfileTabHeader
      v-if="showHeader"
      :title="$t('profile.tabs.commentFavorites')"
      :count="displayTotal"
    />

    <StateIndicator
      v-if="error && isEmpty"
      variant="error"
      :description="error"
      @action="fetchFavorites"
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
        :description="$t('profile.noCommentFavorites')"
      />

      <div v-else-if="items.length" class="timeline content-auto-xl">
        <article
          v-for="(item, idx) in items"
          :key="profileRowKey(item.id)"
          :data-pagination-id="profileRowKey(item.id)"
          tabindex="-1"
          v-memo="[
            ...getCommentFavoriteMemo(item),
            idx,
            anyRemovalPending,
            isRemoving(item.id),
            locale,
          ]"
          class="timeline-item"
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
              <div v-if="item.target || item.post_title" class="card-source">
                <Bookmark :size="12" class="source-icon" />
                <span>{{ $t('profile.commentOn') }}</span>
                <RouterLink v-if="item.target" class="post-link" :to="item.target">
                  {{ item.post_title?.trim() || $t('nav.postDetail') }}
                </RouterLink>
                <span v-else class="truncate">{{ item.post_title }}</span>
              </div>
              <div class="card-actions">
                <span class="like-count">
                  <Heart :size="12" />
                  {{ item.likes_count || 0 }}
                </span>
                <button
                  type="button"
                  class="unfav-btn"
                  :disabled="anyRemovalPending"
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
        v-if="hasMore"
        :count="items.length"
        :total="displayTotal"
        :has-more="hasMore"
        :loading="isLoading || isLoadingMore"
        :error-message="error"
        @load-more="loadMore"
      />
    </template>

    <ConfirmDialog
      v-model:is-open="showConfirmDialog"
      :title="$t('profile.confirmUnfavoriteComment')"
      :message="$t('profile.confirmUnfavoriteCommentMessage')"
      variant="warning"
      :confirm-text="$t('profile.unfavorite')"
      @confirm="confirmUnfavorite"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onUnmounted, defineAsyncComponent, watch, nextTick } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Heart, Bookmark, BookmarkMinus } from '@lucide/vue'
import { ApiError, commentService, historyService, type MyCommentFavoriteItem } from '@/api'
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
const toastStore = useToastStore()

type CommentFavorite = Omit<MyCommentFavoriteItem, 'id'> & {
  id: string
  target: string | null
  created_at: string
  content: string
}

function normalizeCommentFavorite(item: MyCommentFavoriteItem): CommentFavorite {
  return {
    ...item,
    id: String(item.comment_id ?? item.id),
    target: getCommentTarget(item),
    author_username: item.author_username ?? item.comment_author ?? '',
    created_at: item.created_at ?? item.favorited_at,
    content: item.content ?? item.comment_content ?? '',
  }
}

const { items, nextCursor, hasMore, isEmpty, applyPage, clear } =
  useHistoryPagination(normalizeCommentFavorite)
const unfavoritingIds = ref(new Set<string>())
const showConfirmDialog = ref(false)
const listRoot = ref<HTMLElement | null>(null)
const pendingUnfavoriteItem = ref<CommentFavorite | null>(null)
const isLoading = ref(false)
const isLoadingMore = ref(false)
const loadError = ref<{ message?: string } | null>(null)
const error = computed(() =>
  loadError.value ? (loadError.value.message ?? t('common.error')) : null
)
const total = ref<number | null>(null)
const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
let commentFavoritesController: AbortController | null = null
let commentFavoritesRequestToken = 0
let commentFavoritesSummaryController: AbortController | null = null
let commentFavoritesSummaryRequestToken = 0
const removal = useCommentHistoryRemoval('comment-favorites')
const removalFocus = useProfileRemovalFocus(listRoot, '.unfav-btn')
const paginationFocus = useProfilePaginationFocus(listRoot, '.timeline-item')
const actions = new Map<string, symbol>()
const anyRemovalPending = computed(() => unfavoritingIds.value.size > 0)
let pendingConfirmationScope: (() => boolean) | null = null
let pendingReadRemovals: Set<string> | null = null
function isRemoving(id: string) {
  return unfavoritingIds.value.has(profileRowKey(id))
}

const displayTotal = computed(() => total.value ?? (items.value.length || undefined))

function abortCommentFavoritesRequest() {
  commentFavoritesRequestToken += 1
  pendingReadRemovals = null
  commentFavoritesController?.abort()
  commentFavoritesController = null
  isLoading.value = false
  isLoadingMore.value = false
}

function abortCommentFavoritesSummary() {
  commentFavoritesSummaryRequestToken += 1
  commentFavoritesSummaryController?.abort()
  commentFavoritesSummaryController = null
}

async function fetchFavorites(reset = true): Promise<boolean> {
  const isCurrent = removal.capture()
  if (!isCurrent()) return false
  if (reset) {
    abortCommentFavoritesRequest()
    abortCommentFavoritesSummary()
    isLoading.value = true
  } else {
    if (isLoadingMore.value || isLoading.value) return false
    isLoadingMore.value = true
  }
  loadError.value = null
  const controller = new AbortController()
  commentFavoritesController = controller
  const requestToken = ++commentFavoritesRequestToken
  const removedIds = new Set<string>()
  pendingReadRemovals = removedIds

  try {
    const ready = removal.ready
    if (ready) await ready
    if (controller.signal.aborted || !isCurrent()) return false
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
    items.value = items.value.filter((row) => {
      const key = profileRowKey(row.id)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (!hasMore.value) void restoreFocus?.(isCurrent)
    if (reset) {
      void refreshCommentFavoritesSummary()
    }
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== commentFavoritesRequestToken)
      return false
    const message = err instanceof ApiError ? err.message : undefined
    if (reset && !isEmpty.value) {
      toastStore.error(message ?? t('common.error'))
    } else {
      loadError.value = message === undefined ? {} : { message }
    }
    return false
  } finally {
    if (isCurrent() && requestToken === commentFavoritesRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (commentFavoritesController === controller) {
        commentFavoritesController = null
        pendingReadRemovals = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchFavorites(false)
}

async function refreshCommentFavoritesSummary() {
  const inScope = removal.capture()
  if (!inScope()) return
  abortCommentFavoritesSummary()
  const requestToken = ++commentFavoritesSummaryRequestToken
  const controller = new AbortController()
  commentFavoritesSummaryController = controller
  const isCurrent = () =>
    inScope() &&
    commentFavoritesSummaryController === controller &&
    requestToken === commentFavoritesSummaryRequestToken &&
    !controller.signal.aborted
  const config = { signal: controller.signal, skipErrorToast: true }
  try {
    const summary = await historyService.getSummary(config)
    if (!isCurrent()) return
    let count = normalizeHistorySummaryCounts(summary).commentFavorites
    if (count === null) {
      const stats = await historyService.getStats(config)
      if (!isCurrent()) return
      count = normalizeHistorySummaryCounts(stats).commentFavorites
    }
    total.value = count ?? total.value
  } catch {
    // A transient summary failure must not replace a known count.
  } finally {
    if (commentFavoritesSummaryController === controller) commentFavoritesSummaryController = null
  }
}

function getCommentFavoriteMemo(item: CommentFavorite) {
  return [
    item.id,
    item.content,
    item.target,
    item.created_at,
    item.likes_count ?? 0,
    item.author_username ?? '',
    item.post_title ?? '',
  ]
}

watch(items, (rows, previousRows) => {
  const pendingId = pendingUnfavoriteItem.value?.id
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
  const requestToken = commentFavoritesRequestToken
  const controller = commentFavoritesController
  pendingUnfavoriteItem.value = null
  showConfirmDialog.value = false
  void nextTick(() => {
    const root = listRoot.value
    if (
      !restoreFocus ||
      !root?.isConnected ||
      showConfirmDialog.value ||
      requestToken !== commentFavoritesRequestToken ||
      controller?.signal.aborted ||
      (document.activeElement !== active && document.activeElement !== document.body)
    )
      return
    const buttons = root.querySelectorAll<HTMLButtonElement>('.unfav-btn:not([disabled])')
    const target = buttons[Math.min(Math.max(pendingIndex, 0), buttons.length - 1)] ?? root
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

function handleUnfavorite(item: CommentFavorite, event?: MouseEvent) {
  const isCurrent = removal.capture()
  if (!isCurrent() || anyRemovalPending.value) return
  removalFocus.remember(event)
  pendingConfirmationScope = isCurrent
  pendingUnfavoriteItem.value = item
  showConfirmDialog.value = true
}

async function confirmUnfavorite() {
  const isCurrent = pendingConfirmationScope
  if (!pendingUnfavoriteItem.value || !isCurrent?.()) return
  const item = pendingUnfavoriteItem.value
  const key = profileRowKey(item.id)
  if (anyRemovalPending.value) return
  const previousTotal = total.value
  const action = Symbol(key)
  actions.set(key, action)
  unfavoritingIds.value.add(key)
  const restoreFocus = removalFocus.prepareRemoval()
  let removalFailed = false
  try {
    await removal.track(commentService.unfavoriteComment(item.id, { skipErrorToast: true }))
    if (!isCurrent()) return
    abortCommentFavoritesRequest()
    abortCommentFavoritesSummary()
    const index = items.value.findIndex((row) => profileRowKey(row.id) === key)
    pendingReadRemovals?.add(key)
    items.value = items.value.filter((row) => profileRowKey(row.id) !== key)
    total.value = previousTotal === null ? null : Math.max(0, previousTotal - 1)
    void restoreFocus(index, isCurrent)
    if (items.value.length === 0 && hasMore.value) {
      clear()
      void fetchFavorites(true)
    }
    toastStore.success(t('profile.unfavoriteSuccess'))
  } catch (err) {
    if (!isCurrent()) return
    removalFailed = true
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (!isCurrent()) restoreFocus.dispose()
    if (isCurrent() && actions.get(key) === action) {
      actions.delete(key)
      unfavoritingIds.value.delete(key)
      if (pendingUnfavoriteItem.value && profileRowKey(pendingUnfavoriteItem.value.id) === key) {
        pendingUnfavoriteItem.value = null
        pendingConfirmationScope = null
      }
    }
    if (removalFailed && isCurrent())
      void restoreFocus(
        items.value.findIndex((row) => profileRowKey(row.id) === key),
        isCurrent,
        true
      )
  }
}

watch(
  removal.version,
  () => {
    abortCommentFavoritesRequest()
    abortCommentFavoritesSummary()
    actions.clear()
    unfavoritingIds.value.clear()
    clear()
    total.value = null
    loadError.value = null
    showConfirmDialog.value = false
    pendingUnfavoriteItem.value = null
    pendingConfirmationScope = null
    if (removal.isCurrent()) void fetchFavorites()
  },
  { immediate: true, flush: 'sync' }
)

onUnmounted(() => {
  abortCommentFavoritesRequest()
  abortCommentFavoritesSummary()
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
.timeline-card:focus-within .unfav-btn {
  opacity: 1;
}

.unfav-btn:hover:not(:disabled) {
  border-color: #f59e0b;
  color: #f59e0b;
  background: rgba(245, 158, 11, 0.08);
}

.unfav-btn:disabled {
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
