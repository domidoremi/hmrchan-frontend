<template>
  <div class="history-tab" data-testid="profile-history-tab">
    <ProfileTabHeader
      v-if="showHeader || !isEmpty"
      :title="$t('profile.tabs.history')"
      :count="displayTotal"
      :actions-only="!showHeader"
    >
      <template #actions>
        <Button
          v-if="!isEmpty"
          variant="ghost"
          size="sm"
          :loading="isClearing"
          @click="showClearDialog = true"
        >
          <Trash2 class="clear-history-icon" aria-hidden="true" />
          {{ $t('profile.clearHistory') }}
        </Button>
      </template>
    </ProfileTabHeader>

    <StateIndicator
      v-if="error && isEmpty"
      variant="error"
      :description="error"
      @action="fetchHistory"
    />

    <div v-else-if="isLoading && isEmpty" class="history-skeleton">
      <div v-for="i in 4" :key="i" class="skeleton-row">
        <div class="skeleton-thumb skeleton-enhanced" />
        <div class="skeleton-info">
          <Skeleton width="70%" height="1rem" />
          <Skeleton width="40%" height="0.75rem" />
        </div>
      </div>
    </div>

    <template v-else>
      <StateIndicator v-if="isEmpty" variant="empty" :description="$t('profile.noHistory')" />

      <div v-else-if="history.length" class="history-groups">
        <section v-for="group in groupedHistory" :key="group.labelKey" class="history-group">
          <div class="group-header">
            <span class="group-label">{{ t(group.labelKey) }}</span>
            <span class="group-count">{{ group.items.length }}</span>
            <span class="group-line" />
          </div>

          <div class="group-grid">
            <ProfilePostPreviewCard
              v-for="(item, idx) in group.items"
              :key="item.id"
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
              <template v-if="item.timeLabel" #badge>
                <span class="card-time">{{ item.timeLabel }}</span>
              </template>
            </ProfilePostPreviewCard>
          </div>
        </section>
      </div>

      <LoadMoreSection
        v-if="hasMore"
        :count="history.length"
        :total="displayTotal"
        :has-more="hasMore"
        :loading="isLoading"
        :error-message="error"
        @load-more="fetchHistory(false)"
      />
    </template>

    <ConfirmDialog
      v-model:is-open="showClearDialog"
      :title="$t('profile.confirmClearHistoryTitle')"
      :message="$t('profile.confirmClearHistory')"
      :confirm-text="$t('common.confirm')"
      variant="warning"
      @confirm="confirmClearHistory"
    />
  </div>
</template>

<script lang="ts">
import type { AuthSessionSnapshot } from '@/services/authSessionScope'

// A confirmed clear continues after the route unmounts.
let pendingHistoryClear: { session: AuthSessionSnapshot; request: Promise<void> } | undefined
</script>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { defaultDocument, defaultWindow, useEventListener } from '@vueuse/core'
import { Trash2 } from '@lucide/vue'
import { useToastStore } from '@/stores'
import { ApiError, historyService, type BrowsingHistoryItem } from '@/api'
import { normalizeHistorySummaryCounts } from '@/api/summaryCounts'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { clearViewRecords } from '@/composables/useViewTracking'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'
import { parseServerDate } from '@/utils/date'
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
import {
  clearHistoryReturnState,
  saveHistoryReturnState,
  takeHistoryReturnState,
} from './historyReturnState'
import { useHistoryPagination } from './useHistoryPagination'

withDefaults(
  defineProps<{
    showHeader?: boolean
  }>(),
  {
    showHeader: true,
  }
)

interface HistoryGroup {
  labelKey: 'common.today' | 'common.yesterday' | 'common.thisWeek' | 'common.earlier'
  items: (HistoryPreviewRecord & { timeLabel: string })[]
}

const { t, locale } = useI18n()
const toastStore = useToastStore()
const currentDay = ref(new Date().setHours(0, 0, 0, 0))
let dayRolloverTimer: ReturnType<typeof setTimeout> | undefined
const timeFormatter = computed(
  () => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' })
)

const {
  items: historyRecords,
  nextCursor,
  hasMore,
  isEmpty,
  applyPage,
  capture: captureHistory,
  restore: restoreHistory,
  clear: clearHistory,
} = useHistoryPagination((item: BrowsingHistoryItem) => ({ ...item, id: String(item.id) }))
const history = computed(() =>
  historyRecords.value.map((item) =>
    buildHistoryPostPreview(
      item,
      t(item.content_type === 'author' ? 'nav.authorDetail' : 'profile.unknownPost')
    )
  )
)
const navigate = useNavigationFeedback(() => t('profile.tabs.history'), [isEmpty])
const isLoading = ref(false)
const loadError = ref<{ message?: string } | null>(null)
const error = computed(() =>
  loadError.value ? (loadError.value.message ?? t('common.error')) : null
)
const total = ref<number | null>(null)
const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
const showClearDialog = ref(false)
const isClearing = ref(false)
const tabSession = captureAuthSessionSnapshot()
let historyController: AbortController | null = null
let historyRequestToken = 0
let historySummaryController: AbortController | null = null
let historySummaryRequestToken = 0
let isUnmounted = false
let loadedPageSize: number | undefined

const displayTotal = computed(() => total.value ?? (history.value.length || undefined))

function abortHistoryRequest() {
  historyRequestToken += 1
  historyController?.abort()
  historyController = null
}

function abortHistorySummary() {
  historySummaryRequestToken += 1
  historySummaryController?.abort()
  historySummaryController = null
}

const groupedHistory = computed<HistoryGroup[]>(() => {
  const today = new Date(currentDay.value)
  const year = today.getFullYear()
  const month = today.getMonth()
  const day = today.getDate()
  const yesterday = new Date(year, month, day - 1)
  const weekAgo = new Date(year, month, day - 7)

  const groups = new Map<HistoryGroup['labelKey'], HistoryGroup>()

  for (const item of history.value) {
    const d = parseServerDate(item.viewedAt)
    let labelKey: HistoryGroup['labelKey']
    if (d >= today) {
      labelKey = 'common.today'
    } else if (d >= yesterday) {
      labelKey = 'common.yesterday'
    } else if (d >= weekAgo) {
      labelKey = 'common.thisWeek'
    } else {
      labelKey = 'common.earlier'
    }
    let group = groups.get(labelKey)
    if (!group) {
      group = { labelKey, items: [] }
      groups.set(labelKey, group)
    }
    group.items.push({
      ...item,
      timeLabel: Number.isFinite(d.getTime()) ? timeFormatter.value.format(d) : '',
    })
  }

  return [...groups.values()]
})

async function fetchHistory(reset = true) {
  if (reset) {
    abortHistoryRequest()
  } else if (isLoading.value || !hasMore.value) {
    return
  }
  isLoading.value = true
  loadError.value = null
  const controller = new AbortController()
  historyController = controller
  const requestToken = ++historyRequestToken

  try {
    const clearing = pendingHistoryClear
    if (clearing && isAuthSessionSnapshotCurrent(clearing.session)) {
      // The original tab owns feedback. Reload the actual history after either outcome.
      await Promise.allSettled([clearing.request])
      if (controller.signal.aborted || !isAuthSessionSnapshotCurrent(clearing.session)) return
    }
    const limit = pageSize.value
    const res = await historyService.getBrowsingHistory(
      {
        limit,
        cursor: reset ? null : nextCursor.value,
        include_preview: true,
      },
      {
        signal: controller.signal,
        skipErrorToast: true,
      }
    )
    if (controller.signal.aborted || requestToken !== historyRequestToken) return

    applyPage(res, reset)
    if (reset) {
      loadedPageSize = limit
      void refreshHistorySummary()
    }
  } catch (err) {
    if (controller.signal.aborted || requestToken !== historyRequestToken) return
    const message = err instanceof ApiError ? err.message : undefined
    if (reset && !isEmpty.value) {
      toastStore.error(message ?? t('common.error'))
    } else {
      loadError.value = message === undefined ? {} : { message }
    }
  } finally {
    if (requestToken === historyRequestToken) {
      isLoading.value = false
      if (historyController === controller) {
        historyController = null
      }
    }
  }
}

async function refreshHistorySummary() {
  abortHistorySummary()
  const requestToken = ++historySummaryRequestToken
  const controller = new AbortController()
  historySummaryController = controller
  const isCurrent = () =>
    historySummaryController === controller &&
    requestToken === historySummaryRequestToken &&
    !controller.signal.aborted

  try {
    const stats = await historyService.getStats({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (!isCurrent()) return
    total.value = normalizeHistorySummaryCounts(stats).history
    if (total.value === null) {
      const summary = await historyService.getSummary({
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (!isCurrent()) return
      total.value = normalizeHistorySummaryCounts(summary).history
    }
  } catch {
    if (!isCurrent()) return
    total.value = null
  } finally {
    if (historySummaryController === controller) {
      historySummaryController = null
    }
  }
}

async function confirmClearHistory() {
  if (isClearing.value || isEmpty.value) return
  clearHistoryReturnState()
  const session = captureAuthSessionSnapshot()
  isClearing.value = true
  try {
    const request = historyService.clearBrowsingHistory({ skipErrorToast: true })
    pendingHistoryClear = { session, request }
    await request
    if (session.principalId) void clearViewRecords(session.principalId)
    if (isUnmounted || !isAuthSessionSnapshotCurrent(session)) return

    abortHistoryRequest()
    abortHistorySummary()
    isLoading.value = false
    loadError.value = null
    clearHistory()
    total.value = 0
    toastStore.success(t('profile.historyCleared'))
  } catch (err) {
    if (isUnmounted || !isAuthSessionSnapshotCurrent(session)) return

    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (pendingHistoryClear?.session === session) pendingHistoryClear = undefined
    isClearing.value = false
  }
}

function goToPreview(preview: HistoryPreviewRecord['preview']) {
  if (
    !isClearing.value &&
    loadedPageSize === pageSize.value &&
    isAuthSessionSnapshotCurrent(tabSession)
  ) {
    saveHistoryReturnState(preview.target, loadedPageSize, {
      pagination: captureHistory(),
      total: total.value,
    })
  }
  if ('postId' in preview) cachePostThumbnailPreview(preview.postId, preview.thumbnailUrl)
  return navigate(preview.target)
}

function scheduleDayRollover() {
  clearTimeout(dayRolloverTimer)
  if (defaultDocument?.hidden) return
  const now = Date.now()
  currentDay.value = new Date(now).setHours(0, 0, 0, 0)
  const nextMidnight = new Date(now).setHours(24, 0, 0, 0)
  dayRolloverTimer = setTimeout(scheduleDayRollover, nextMidnight - now)
}

useEventListener(defaultDocument, 'visibilitychange', scheduleDayRollover)
useEventListener(defaultWindow, ['focus', 'pageshow'], scheduleDayRollover)

onMounted(() => {
  scheduleDayRollover()
  const snapshot = takeHistoryReturnState(pageSize.value)
  if (snapshot) {
    restoreHistory(snapshot.pagination)
    total.value = snapshot.total
    loadedPageSize = snapshot.pageSize
    void refreshHistorySummary()
  } else {
    void fetchHistory()
  }
})

watch(pageSize, () => {
  if (isEmpty.value && !isLoading.value) return
  void fetchHistory(true)
})

onUnmounted(() => {
  isUnmounted = true
  clearTimeout(dayRolloverTimer)
  abortHistoryRequest()
  abortHistorySummary()
})
</script>

<style scoped>
.history-tab {
  min-height: 20rem;
}

.clear-history-icon {
  inline-size: 1em;
  block-size: 1em;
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
