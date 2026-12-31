<template>
  <div ref="root" class="history-tab" data-testid="profile-history-tab" tabindex="-1">
    <ProfileTabHeader
      v-if="showHeader || history.length > 0"
      :title="$t('profile.tabs.history')"
      :count="displayTotal"
      :actions-only="!showHeader"
    >
      <template #actions>
        <Button
          v-if="history.length > 0"
          class="clear-history-btn"
          variant="ghost"
          size="sm"
          :aria-disabled="isClearing || undefined"
          :aria-busy="isClearing || undefined"
          @click="clearHistory"
        >
          <Loader2 v-if="isClearing" :size="14" class="animate-spin" aria-hidden="true" />
          <Trash2 v-else :size="14" />
          {{ $t('profile.clearHistory') }}
        </Button>
      </template>
    </ProfileTabHeader>

    <StateIndicator
      v-if="error"
      variant="error"
      :description="error"
      tabindex="-1"
      @action="fetchHistory"
    />

    <div v-else-if="isLoading && history.length === 0" class="history-skeleton">
      <div v-for="i in 4" :key="i" class="skeleton-row">
        <div class="skeleton-thumb skeleton-enhanced" />
        <div class="skeleton-info">
          <Skeleton width="70%" height="1rem" />
          <Skeleton width="40%" height="0.75rem" />
        </div>
      </div>
    </div>

    <template v-else>
      <StateIndicator
        v-if="history.length === 0 && !hasMore"
        variant="empty"
        :description="$t('profile.noHistory')"
        tabindex="-1"
      />

      <div v-else-if="history.length > 0" class="history-groups">
        <section v-for="group in groupedHistory" :key="group.label" class="history-group">
          <div class="group-header">
            <span class="group-label">{{ group.label }}</span>
            <span class="group-count">{{ group.items.length }}</span>
            <span class="group-line" />
          </div>

          <div class="group-grid">
            <ProfilePostPreviewCard
              v-for="(item, idx) in group.items"
              :key="item.id"
              :data-pagination-id="item.id"
              class="history-card glass-surface--elevated"
              :style="{ '--stagger': idx }"
              :preview="item.preview"
              variant="grid"
              :empty-label="
                'authorId' in item.preview ? $t('nav.authors') : $t('profile.unknownPost')
              "
              :empty-hint="'authorId' in item.preview ? '' : $t('profile.noHistory')"
              @select="goToPreview"
            >
              <template #badge>
                <span class="card-time">
                  {{ formatTime(item.viewedAt) }}
                </span>
              </template>
            </ProfilePostPreviewCard>
          </div>
        </section>
      </div>

      <LoadMoreSection
        v-if="hasMore && !isLoading"
        :count="history.length"
        :total="displayTotal"
        :has-more="hasMore"
        :loading="isLoadingMore"
        :error-message="paginationFailed ? $t('journal.browse.moreRetryHint') : null"
        @load-more="loadMore"
      />
    </template>

    <ConfirmDialog
      v-model:is-open="showClearDialog"
      :title="$t('profile.confirmClearHistoryTitle')"
      :message="$t('profile.confirmClearHistory')"
      :confirm-text="$t('common.confirm')"
      :loading="isClearing"
      variant="warning"
      @confirm="confirmClearHistory"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onUnmounted, watch, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDocumentVisibility } from '@vueuse/core'
import { Loader2, Trash2 } from '@lucide/vue'
import { useAuthStore, useToastStore } from '@/stores'
import { ApiError, historyService, type BrowsingHistoryItem } from '@/api'
import { normalizeHistorySummaryCounts } from '@/api/summaryCounts'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
  type AuthSessionOperation,
} from '@/services/authSessionScope'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'
import ProfileTabHeader from '@/components/profile/ProfileTabHeader.vue'
import Button from '@/components/ui/Button.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import ProfilePostPreviewCard from '@/components/profile/ProfilePostPreviewCard.vue'
import {
  buildHistoryPostPreview,
  type HistoryPreviewRecord,
} from '@/components/profile/postPreview'
import { useProfileRemovalFocus } from './useProfileRemovalFocus'
import { useProfileHistoryRemoval } from './useProfileHistoryRemoval'
import { useProfilePaginationFocus } from './useProfilePaginationFocus'
import { useProfilePagination } from './profilePagination'
import {
  clearHistoryReturnState,
  saveHistoryReturnState,
  takeHistoryReturnState,
} from './historyReturnState'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { parseServerDate } from '@/utils/date'

withDefaults(
  defineProps<{
    showHeader?: boolean
  }>(),
  {
    showHeader: true,
  }
)

interface HistoryGroup {
  label: string
  items: HistoryPreviewRecord[]
}

const { t, locale } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const root = useTemplateRef<HTMLElement>('root')
const paginationFocus = useProfilePaginationFocus(root, '.history-card')
const removalFocus = useProfileRemovalFocus(root, '.clear-history-btn')
const removal = useProfileHistoryRemoval('browsing')

const historyRecords = ref<BrowsingHistoryItem[]>([])
const history = computed(() =>
  historyRecords.value.map((item) =>
    buildHistoryPostPreview(
      item,
      t(item.content_type === 'author' ? 'nav.authorDetail' : 'profile.unknownPost')
    )
  )
)
const navigate = useNavigationFeedback(() => t('profile.tabs.history'), [() => authStore.user?.id])
let loadedPageSize: number | undefined
let initializedSession = false
const isLoading = ref(false)
const isLoadingMore = ref(false)
const paginationFailed = ref(false)
const errorSource = shallowRef<ApiError | 'common.error' | null>(null)
const error = computed(() => {
  const source = errorSource.value
  if (source instanceof ApiError) return source.message
  return source ? t(source) : null
})
const { nextCursor, hasMore, applyPage, clearPagination, capture, restore } = useProfilePagination()
const total = ref<number | null>(null)
const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
const showClearDialog = ref(false)
const isClearing = ref(false)
const currentUserId = computed(() => authStore.user?.id ?? '')
const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const unsubscribeSession = subscribeAuthSessionScope((session) => {
  sessionEpoch.value = session.epoch
})
let disposed = false
let scopeVersion = 0
let activeHistoryScope: (() => boolean) | null = null
let pendingClearScope: (() => boolean) | null = null
let historyController: AbortController | null = null
let historyRequestToken = 0
let summaryController: AbortController | null = null
let summaryRequestToken = 0
let clearController: AuthSessionOperation | null = null
let clearRequestToken = 0

const displayTotal = computed(() => total.value ?? (history.value.length || undefined))

function captureHistoryScope() {
  const ownerId = currentUserId.value
  const version = scopeVersion
  const session = captureAuthSessionSnapshot()
  return () =>
    !disposed &&
    scopeVersion === version &&
    currentUserId.value === ownerId &&
    isAuthSessionSnapshotCurrent(session)
}

const visibility = useDocumentVisibility()
const localMidnight = ref(new Date().setHours(0, 0, 0, 0))

watch(
  () => visibility.value === 'visible' && history.value.length > 0,
  (active, _, onCleanup) => {
    if (!active) return
    let timer: ReturnType<typeof setTimeout>
    function refreshDay() {
      const now = new Date()
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      const delay = tomorrow.getTime() - now.getTime()
      localMidnight.value = now.setHours(0, 0, 0, 0)
      timer = setTimeout(refreshDay, delay)
    }
    refreshDay()
    onCleanup(() => clearTimeout(timer))
  }
)

const groupedHistory = computed<HistoryGroup[]>(() => {
  const today = new Date(localMidnight.value)
  const year = today.getFullYear()
  const month = today.getMonth()
  const day = today.getDate()
  const yesterday = new Date(year, month, day - 1)
  const weekAgo = new Date(year, month, day - 7)

  const groups: Record<string, HistoryPreviewRecord[]> = {}
  const order: string[] = []

  for (const item of history.value) {
    const d = parseServerDate(item.viewedAt)
    let label: string
    if (d >= today) {
      label = t('common.today')
    } else if (d >= yesterday) {
      label = t('common.yesterday')
    } else if (d >= weekAgo) {
      label = t('common.thisWeek')
    } else {
      label = t('common.earlier')
    }
    if (!groups[label]) {
      groups[label] = []
      order.push(label)
    }
    groups[label]!.push(item)
  }

  return order.map((label) => ({ label, items: groups[label]! }))
})

async function fetchHistory(reset = true): Promise<boolean> {
  const isCurrent = activeHistoryScope
  if (!isCurrent?.()) return false
  if (reset) {
    cancelHistorySummary()
    historyController?.abort()
    historyController = null
    isLoading.value = true
    isLoadingMore.value = false
  } else {
    if (isLoadingMore.value || isLoading.value) return false
    isLoadingMore.value = true
  }
  errorSource.value = null
  paginationFailed.value = false
  const controller = new AbortController()
  historyController = controller
  const requestToken = ++historyRequestToken
  const requestedPageSize = pageSize.value

  try {
    const ready = removal.ready
    if (ready) await ready
    if (!isCurrent() || controller.signal.aborted) return false
    const res = await historyService.getBrowsingHistory(
      {
        limit: requestedPageSize,
        cursor: reset ? null : nextCursor.value,
        include_preview: true,
      },
      {
        signal: controller.signal,
        skipErrorToast: true,
      }
    )
    if (!isCurrent() || controller.signal.aborted || requestToken !== historyRequestToken)
      return false
    const incoming = (Array.isArray(res.items) ? res.items : []).map((item) => ({
      ...item,
      id: String(item.id),
    }))
    const rows = applyPage(res, historyRecords.value, incoming, reset)
    const restoreFocus = reset || hasMore.value ? null : paginationFocus.prepareCompletion()
    historyRecords.value = rows
    loadedPageSize = requestedPageSize
    if (reset) {
      void refreshHistorySummary()
    }
    void restoreFocus?.(
      () => isCurrent() && !controller.signal.aborted && requestToken === historyRequestToken
    )
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== historyRequestToken)
      return false
    if (!reset) {
      paginationFailed.value = true
    } else if (history.value.length === 0) {
      errorSource.value = err instanceof ApiError ? err : 'common.error'
    }
    return false
  } finally {
    if (isCurrent() && requestToken === historyRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (historyController === controller) {
        historyController = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchHistory(false)
}

function cancelHistorySummary() {
  summaryRequestToken += 1
  summaryController?.abort()
  summaryController = null
}

async function refreshHistorySummary() {
  const isCurrent = activeHistoryScope
  if (!isCurrent?.()) return
  cancelHistorySummary()
  const controller = new AbortController()
  summaryController = controller
  const requestToken = summaryRequestToken
  const config = { signal: controller.signal, skipErrorToast: true }

  try {
    const stats = await historyService.getStats(config)
    if (!isCurrent() || controller.signal.aborted || requestToken !== summaryRequestToken) return
    let count = normalizeHistorySummaryCounts(stats).history
    if (count === null) {
      const summary = await historyService.getSummary(config)
      if (!isCurrent() || controller.signal.aborted || requestToken !== summaryRequestToken) return
      count = normalizeHistorySummaryCounts(summary).history
    }
    total.value = count ?? total.value
  } catch {
    // Keep unknown totals unset so the visible row count remains a live fallback.
  } finally {
    if (isCurrent() && summaryController === controller) {
      summaryController = null
    }
  }
}

function cancelClearRequest() {
  clearRequestToken += 1
  clearController?.abort()
  clearController = null
  pendingClearScope = null
}

function clearHistory(event?: MouseEvent) {
  const isCurrent = activeHistoryScope
  if (!isCurrent?.() || isClearing.value) return
  removalFocus.remember(event)
  pendingClearScope = isCurrent
  showClearDialog.value = true
}

async function confirmClearHistory() {
  const isCurrent = pendingClearScope
  if (!isCurrent?.() || disposed || isClearing.value) return
  const controller = createAuthSessionOperation(currentUserId.value)
  if (!controller.isCurrent()) return
  const restoreFocus = removalFocus.prepareRemoval()
  clearHistoryReturnState()
  clearController = controller
  const requestToken = ++clearRequestToken
  isClearing.value = true
  try {
    await removal.track(
      historyService.clearBrowsingHistory({
        signal: controller.signal,
        skipErrorToast: true,
      })
    )
    if (!isCurrent() || controller.signal.aborted || requestToken !== clearRequestToken) return
    cancelHistorySummary()
    historyRequestToken += 1
    historyController?.abort()
    historyController = null
    isLoading.value = false
    isLoadingMore.value = false
    paginationFailed.value = false
    errorSource.value = null
    historyRecords.value = []
    loadedPageSize = undefined
    total.value = 0
    clearPagination()
    showClearDialog.value = false
    pendingClearScope = null
    void restoreFocus(0, () => isCurrent() && requestToken === clearRequestToken)
    toastStore.success(t('profile.historyCleared'))
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== clearRequestToken) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    controller.dispose()
    if (isCurrent() && requestToken === clearRequestToken) {
      isClearing.value = false
      if (clearController === controller) {
        clearController = null
      }
    }
  }
}

function formatTime(dateStr: string): string {
  const d = parseServerDate(dateStr)
  return Number.isFinite(d.getTime())
    ? d.toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
    : '—'
}

function goToPreview(preview: HistoryPreviewRecord['preview']) {
  if (!isClearing.value && loadedPageSize === pageSize.value && activeHistoryScope?.()) {
    saveHistoryReturnState(preview.target, loadedPageSize, {
      pagination: capture(historyRecords.value),
      total: total.value,
    })
  }
  if ('postId' in preview) cachePostThumbnailPreview(preview.postId, preview.thumbnailUrl)
  return navigate(preview.target)
}

watch(
  [currentUserId, sessionEpoch],
  () => {
    activeHistoryScope = null
    scopeVersion += 1
    cancelHistorySummary()
    historyRequestToken += 1
    historyController?.abort()
    historyController = null
    cancelClearRequest()
    historyRecords.value = []
    loadedPageSize = undefined
    clearPagination()
    total.value = null
    errorSource.value = null
    isLoading.value = false
    isLoadingMore.value = false
    paginationFailed.value = false
    isClearing.value = false
    showClearDialog.value = false
    if (initializedSession) clearHistoryReturnState()
    initializedSession = true
    if (currentUserId.value) {
      activeHistoryScope = captureHistoryScope()
      const snapshot = takeHistoryReturnState(pageSize.value)
      if (snapshot) {
        historyRecords.value = restore(snapshot.pagination)
        total.value = snapshot.total
        loadedPageSize = snapshot.pageSize
        void refreshHistorySummary()
      } else void fetchHistory()
    }
  },
  { immediate: true }
)

watch(pageSize, () => {
  if (history.value.length === 0 && !isLoading.value) return
  void fetchHistory(true)
})

onUnmounted(() => {
  disposed = true
  activeHistoryScope = null
  unsubscribeSession()
  cancelHistorySummary()
  historyController?.abort()
  historyController = null
})
</script>

<style scoped>
.history-tab {
  min-height: 20rem;
}

/* ===== Skeleton ===== */
.history-skeleton {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr));
  gap: var(--spacing-3);
}

.skeleton-row {
  border-radius: var(--profile-section-radius);
  overflow: hidden;
  background: var(--profile-surface-bg-soft);
  border: 1px solid var(--profile-surface-border);
  box-shadow: var(--profile-surface-shadow);
}

.skeleton-thumb {
  width: 100%;
  aspect-ratio: 1;
  background: var(--glass-bg-medium);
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

.skeleton-info {
  padding: var(--spacing-3);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

/* ===== Grouped History ===== */
.history-groups {
  display: flex;
  flex-direction: column;
  gap: clamp(1.5rem, 4vw, 2.5rem);
}

.group-header {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  margin-bottom: clamp(0.75rem, 2vw, 1rem);
}

.group-label {
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-text-primary);
  white-space: nowrap;
}

.group-count {
  font-size: var(--text-xs);
  color: var(--profile-chip-text);
  padding: 0.0625rem 0.375rem;
  background: var(--profile-chip-bg);
  border: 1px solid var(--profile-chip-border);
  border-radius: var(--radius-full);
}

.group-line {
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--profile-muted-border), transparent);
}

/* ===== Grid ===== */
.group-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr));
  gap: clamp(0.625rem, 1.5vw, 1rem);
}

/* ===== History Card ===== */
.history-card {
  animation: stagger-fade-in var(--duration-slow) var(--ease-out-smooth) forwards;
  animation-delay: calc(var(--stagger) * 50ms);
  opacity: 0;
}

.card-time {
  display: inline-flex;
  align-items: center;
  padding: 0.0625rem 0.375rem;
  background: rgba(0, 0, 0, 0.6);
  color: var(--color-white);
  font-size: 0.625rem;
  font-weight: var(--font-medium);
  border-radius: var(--radius-sm);
  backdrop-filter: blur(0.25rem);
  font-variant-numeric: tabular-nums;
}

/* ===== Responsive ===== */
@media (max-width: 768px) {
  .group-grid {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 8rem), 1fr));
    gap: var(--spacing-2);
  }
}

@media (max-width: 480px) {
  .group-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
