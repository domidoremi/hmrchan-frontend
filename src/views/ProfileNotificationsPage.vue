<template>
  <div class="notifications-page profile-sub-page" data-testid="profile-notifications-page">
    <div class="container">
      <ProfileSubPageHeader
        :title="$t('profile.tabs.notifications')"
        :subtitle="$t('profile.notificationsSubtitle')"
      >
        <template #actions>
          <div class="notifications-header-actions">
            <Button
              variant="ghost"
              size="sm"
              :aria-expanded="preferencesOpen"
              @click="togglePreferencesPanel"
            >
              <SlidersHorizontal :size="14" />
              {{ $t('profile.notificationPreferences') }}
            </Button>
            <Button
              v-if="showArchiveReadAction"
              variant="ghost"
              size="sm"
              :disabled="isSessionInvalidated || activeBulkAction !== null"
              :loading="activeBulkAction === 'archiveRead'"
              @click="handleBulkAction('archiveRead')"
            >
              <Archive :size="14" />
              {{ $t('profile.archiveRead') }}
            </Button>
            <Button
              v-if="showMarkAllReadAction"
              ref="markAllReadButton"
              variant="ghost"
              size="sm"
              :disabled="isSessionInvalidated || activeBulkAction !== null"
              :loading="activeBulkAction === 'markAllAsRead'"
              @click="handleBulkAction('markAllAsRead')"
            >
              <CheckCheck :size="14" />
              {{ $t('profile.markAllRead') }}
            </Button>
          </div>
        </template>
      </ProfileSubPageHeader>

      <section class="notifications-overview glass-surface--editorial">
        <div class="notifications-overview__hero">
          <div class="notifications-overview__copy">
            <p class="notifications-overview__eyebrow">{{ $t('profile.unreadNotifications') }}</p>
            <h2 ref="unreadOverview" tabindex="-1" class="notifications-overview__count">
              {{ unreadDisplayCount }}
            </h2>
            <p class="notifications-overview__subtitle">
              {{ $t('profile.notificationCategories.interaction') }},
              {{ $t('profile.notificationCategories.security') }},
              {{ $t('profile.notificationCategories.system') }}
            </p>
          </div>

          <div class="notifications-live-pill" :class="streamStateClass">
            <component :is="streamIcon" :size="14" class="notifications-live-pill__icon" />
            <span ref="streamStatus" tabindex="-1">{{ $t(streamLabelKey) }}</span>
            <button
              v-if="notifStore.streamState === 'degraded' || isRetryingStream"
              type="button"
              class="notifications-live-pill__retry"
              :aria-disabled="isRetryingStream || undefined"
              :aria-busy="isRetryingStream || undefined"
              @click="handleRetryStream"
            >
              <Loader2 v-if="isRetryingStream" :size="14" class="animate-spin" aria-hidden="true" />
              {{ $t('profile.retryRealtime') }}
            </button>
          </div>
        </div>

        <div class="notifications-summary-grid">
          <article
            v-for="card in summaryCards"
            :key="card.key"
            class="notifications-summary-card"
            :class="`notifications-summary-card--${card.key}`"
          >
            <p class="notifications-summary-card__label">{{ card.label }}</p>
            <strong class="notifications-summary-card__value">{{ card.value }}</strong>
          </article>
        </div>

        <div
          v-if="notifStore.summaryError || notifStore.streamError"
          class="notifications-feedback"
        >
          <template v-if="notifStore.summaryError">
            <p role="status">{{ $t(notifStore.summaryError) }}</p>
            <Button
              v-if="notifStore.streamState === 'live' && !isSessionInvalidated"
              class="notifications-feedback__retry"
              variant="secondary"
              size="sm"
              @click="notifStore.fetchSummary()"
            >
              {{ $t('common.retry') }}
            </Button>
          </template>
          <p v-if="notifStore.streamError">{{ $t(notifStore.streamError) }}</p>
        </div>
      </section>

      <section class="notifications-filters glass-surface--editorial">
        <div class="notifications-filter-group">
          <p class="notifications-filter-group__label">
            {{ $t('profile.notificationStatusLabel') }}
          </p>
          <ControlGroup
            class="notifications-filter-row"
            role="group"
            :aria-label="$t('profile.notificationStatusLabel')"
          >
            <ControlButton
              v-for="option in statusOptions"
              :key="option.value"
              class="notification-filter-chip"
              size="compact"
              :class="{ 'notification-filter-chip--active': notifStore.status === option.value }"
              :pressed="notifStore.status === option.value"
              @click="notifStore.setStatus(option.value)"
            >
              <span>{{ option.label }}</span>
              <span v-if="option.badge" class="notification-filter-chip__badge">
                {{ option.badge }}
              </span>
            </ControlButton>
          </ControlGroup>
        </div>

        <div class="notifications-filter-group">
          <p class="notifications-filter-group__label">
            {{ $t('profile.notificationCategoryLabel') }}
          </p>
          <ControlGroup
            class="notifications-filter-row"
            role="group"
            :aria-label="$t('profile.notificationCategoryLabel')"
          >
            <ControlButton
              v-for="option in categoryOptions"
              :key="option.value"
              class="notification-filter-chip"
              size="compact"
              :class="{ 'notification-filter-chip--active': notifStore.category === option.value }"
              :pressed="notifStore.category === option.value"
              @click="notifStore.setCategory(option.value)"
            >
              <template #start>
                <component :is="option.icon" :size="14" />
              </template>
              <span>{{ option.label }}</span>
              <span v-if="option.badge" class="notification-filter-chip__badge">
                {{ option.badge }}
              </span>
            </ControlButton>
          </ControlGroup>
        </div>
      </section>

      <Transition name="notifications-panel">
        <section v-if="preferencesOpen" class="notifications-preferences glass-surface--editorial">
          <div class="notifications-preferences__header">
            <div>
              <h2 class="notifications-preferences__title">
                {{ $t('profile.notificationPreferences') }}
              </h2>
              <p class="notifications-preferences__hint">
                {{ $t('profile.notificationPreferencesHint') }}
              </p>
            </div>

            <Button
              variant="ghost"
              size="sm"
              :loading="notifStore.isPreferencesLoading"
              :disabled="isSavingPreferences"
              @click="refreshPreferences"
            >
              <RefreshCw :size="14" />
              {{ $t('common.refresh') }}
            </Button>
          </div>

          <div
            v-if="notifStore.unconfirmedPreferences.length || notifStore.preferencesError"
            :role="notifStore.preferencesError ? 'alert' : 'status'"
            class="notifications-feedback notifications-feedback--inline"
          >
            <p v-if="notifStore.unconfirmedPreferences.length">
              {{ $t('notification.error.preferencesUnconfirmed') }}
            </p>
            <p v-else-if="notifStore.preferencesError">{{ $t(notifStore.preferencesError) }}</p>
          </div>

          <p v-else-if="!notifStore.preferencesLoaded" role="status">{{ $t('common.loading') }}</p>

          <div v-if="notifStore.preferencesLoaded" class="notification-preference-list">
            <article
              v-for="row in preferenceRows"
              :key="row.category"
              class="notification-preference-row"
            >
              <div class="notification-preference-row__copy">
                <p class="notification-preference-row__title">{{ row.label }}</p>
                <p class="notification-preference-row__description">
                  {{ $t('profile.notificationPreferencesHint') }}
                </p>
              </div>

              <div class="notification-preference-row__controls">
                <label class="notification-preference-toggle">
                  <span>{{ $t('profile.notificationInApp') }}</span>
                  <Switch
                    :model-value="row.preference.inbox_enabled"
                    :label="`${row.label} · ${$t('profile.notificationInApp')}`"
                    size="sm"
                    :disabled="row.disabled"
                    @update:model-value="
                      handlePreferenceChange(row.category, { inbox_enabled: $event })
                    "
                  />
                </label>

                <label class="notification-preference-toggle">
                  <span>{{ $t('profile.notificationEmail') }}</span>
                  <Switch
                    :model-value="row.preference.email_enabled"
                    :label="`${row.label} · ${$t('profile.notificationEmail')}`"
                    size="sm"
                    :disabled="row.disabled || !row.preference.inbox_enabled"
                    @update:model-value="
                      handlePreferenceChange(row.category, { email_enabled: $event })
                    "
                  />
                </label>
              </div>
            </article>
          </div>
        </section>
      </Transition>

      <section class="notifications-body glass-surface--editorial">
        <ProfileNotificationsTab />
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ProfileNotificationsPage' })

import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Archive,
  BellDot,
  CheckCheck,
  Inbox,
  Loader2,
  MessageCircleMore,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Wifi,
  WifiOff,
} from '@lucide/vue'
import { useNotificationsStore, useToastStore } from '@/stores'
import type { InboxCategory } from '@/api/inboxService'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import { ControlButton, ControlGroup } from '@/components/appearance'
import ProfileNotificationsTab from '@/components/profile/ProfileNotificationsTab.vue'
import { takeNotificationReturn } from '@/components/profile/notificationNavigation'
import ProfileSubPageHeader from '@/components/profile/ProfileSubPageHeader.vue'
import Button from '@/components/ui/Button.vue'
import Switch from '@/components/ui/Switch.vue'
import { registerPrivateSessionReset } from '@/services/privateSessionState'

const { t } = useI18n()
const notifStore = useNotificationsStore()
const toastStore = useToastStore()

const preferencesOpen = ref(false)
const isSavingPreferences = computed(() =>
  Object.values(notifStore.savingPreferences).some(Boolean)
)
const activeBulkAction = computed(() => notifStore.activeBulkAction)
const isSessionInvalidated = ref(false)
const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const isRetryingStream = ref(false)
const streamStatus = useTemplateRef<HTMLSpanElement>('streamStatus')
const markAllReadButton = useTemplateRef<InstanceType<typeof Button>>('markAllReadButton')
const unreadOverview = useTemplateRef<HTMLHeadingElement>('unreadOverview')
let disposed = false
let preferencesRevision = 0
let filterRevision = 0
let streamRetryRequest = 0
function invalidateSession() {
  isSessionInvalidated.value = true
  isRetryingStream.value = false
  preferencesOpen.value = false
  preferencesRevision += 1
  streamRetryRequest += 1
}
const stopSessionObservation = subscribeAuthSessionScope((session) => {
  invalidateSession()
  sessionEpoch.value = session.epoch
})
watch(sessionEpoch, () => {
  if (disposed || !captureAuthSessionSnapshot().principalId) return
  isSessionInvalidated.value = false
  void notifStore.initialize()
})
const unregisterSessionReset = registerPrivateSessionReset(invalidateSession)
watch(
  () => [notifStore.status, notifStore.category],
  () => {
    filterRevision += 1
  },
  { flush: 'sync' }
)

const unreadDisplayCount = computed(() => notifStore.unreadDisplayCount ?? '0')
// Both endpoints apply across all categories, including messages outside the loaded page.
const showMarkAllReadAction = computed(
  () =>
    notifStore.category === 'all' && notifStore.status !== 'archived' && notifStore.unreadCount > 0
)
const showArchiveReadAction = computed(
  () => notifStore.category === 'all' && notifStore.status === 'all'
)

const streamLabelKey = computed(() => {
  switch (notifStore.streamState) {
    case 'live':
      return 'profile.notificationRealtimeLive'
    case 'reconnecting':
      return 'profile.notificationRealtimeReconnecting'
    case 'degraded':
      return 'profile.notificationRealtimeDegraded'
    case 'connecting':
    case 'idle':
    default:
      return 'profile.notificationRealtimeConnecting'
  }
})

const streamIcon = computed(() => {
  if (notifStore.streamState === 'degraded') return WifiOff
  return Wifi
})

const streamStateClass = computed(() => `notifications-live-pill--${notifStore.streamState}`)

const summaryCards = computed(() => [
  {
    key: 'interaction',
    label: t('profile.notificationCategories.interaction'),
    value: formatSummaryCount(
      notifStore.summary.categories.interaction.count,
      notifStore.summary.categories.interaction.is_capped
    ),
  },
  {
    key: 'security',
    label: t('profile.notificationCategories.security'),
    value: formatSummaryCount(
      notifStore.summary.categories.security.count,
      notifStore.summary.categories.security.is_capped
    ),
  },
  {
    key: 'system',
    label: t('profile.notificationCategories.system'),
    value: formatSummaryCount(
      notifStore.summary.categories.system.count,
      notifStore.summary.categories.system.is_capped
    ),
  },
])

const statusOptions = computed(() => [
  {
    value: 'all' as const,
    label: t('profile.notificationStatus.all'),
    badge: undefined,
  },
  {
    value: 'unread' as const,
    label: t('profile.notificationStatus.unread'),
    badge: notifStore.unreadDisplayCount,
  },
  {
    value: 'archived' as const,
    label: t('profile.notificationStatus.archived'),
    badge: undefined,
  },
])

const categoryOptions = computed(() => [
  {
    value: 'all' as const,
    label: t('common.all'),
    icon: Inbox,
    badge: undefined,
  },
  {
    value: 'interaction' as const,
    label: t('profile.notificationCategories.interaction'),
    icon: MessageCircleMore,
    badge: formatOptionalCount(
      notifStore.summary.categories.interaction.count,
      notifStore.summary.categories.interaction.is_capped
    ),
  },
  {
    value: 'security' as const,
    label: t('profile.notificationCategories.security'),
    icon: Shield,
    badge: formatOptionalCount(
      notifStore.summary.categories.security.count,
      notifStore.summary.categories.security.is_capped
    ),
  },
  {
    value: 'system' as const,
    label: t('profile.notificationCategories.system'),
    icon: BellDot,
    badge: formatOptionalCount(
      notifStore.summary.categories.system.count,
      notifStore.summary.categories.system.is_capped
    ),
  },
])

const preferenceRows = computed(() =>
  (['interaction', 'security', 'system'] as const).map((category) => ({
    category,
    label: t(`profile.notificationCategories.${category}`),
    preference: notifStore.preferencesByCategory[category],
    disabled:
      !notifStore.preferencesLoaded ||
      notifStore.isPreferencesLoading ||
      notifStore.savingPreferences[category] ||
      notifStore.unconfirmedPreferences.includes(category),
  }))
)

onMounted(() => {
  void notifStore.initialize(takeNotificationReturn())
})

watch([showMarkAllReadAction, sessionEpoch], async ([visible, epoch], [, previousEpoch]) => {
  if (visible || epoch !== previousEpoch) return
  // Capture focus before the visibility change removes the button.
  const button: unknown = markAllReadButton.value?.$el
  if (!(button instanceof HTMLButtonElement) || button.ownerDocument.activeElement !== button) {
    return
  }

  await nextTick()
  if (disposed || sessionEpoch.value !== epoch || button.isConnected) return
  if (button.ownerDocument.activeElement === button.ownerDocument.body) {
    unreadOverview.value?.focus()
  }
})

onBeforeUnmount(() => {
  disposed = true
  stopSessionObservation()
  unregisterSessionReset()
  invalidateSession()
  notifStore.stopStream()
})

function formatSummaryCount(count: number, isCapped: boolean): string {
  return isCapped ? `${count}+` : `${count}`
}

function formatOptionalCount(count: number, isCapped: boolean): string | undefined {
  if (count <= 0) return undefined
  return formatSummaryCount(count, isCapped)
}

async function ensurePreferencesLoaded() {
  const mustRefresh = Boolean(
    notifStore.preferencesError || notifStore.unconfirmedPreferences.length
  )
  if (!notifStore.preferencesLoaded || mustRefresh) {
    await notifStore.fetchPreferences(mustRefresh)
  }
}

async function togglePreferencesPanel() {
  if (disposed || isSessionInvalidated.value) return
  preferencesRevision += 1
  preferencesOpen.value = !preferencesOpen.value

  if (preferencesOpen.value) {
    await ensurePreferencesLoaded()
  }
}

async function refreshPreferences() {
  if (
    disposed ||
    isSessionInvalidated.value ||
    isSavingPreferences.value ||
    notifStore.isPreferencesLoading
  )
    return
  await notifStore.fetchPreferences(true)
}

async function handleBulkAction(action: 'markAllAsRead' | 'archiveRead') {
  if (disposed || isSessionInvalidated.value || activeBulkAction.value !== null) return
  const session = captureAuthSessionSnapshot()
  const revision = filterRevision
  const markRead = action === 'markAllAsRead'
  if (!(markRead ? showMarkAllReadAction.value : showArchiveReadAction.value)) return
  const ok = await notifStore[action]()
  if (
    disposed ||
    isSessionInvalidated.value ||
    revision !== filterRevision ||
    !isAuthSessionSnapshotCurrent(session)
  )
    return
  if (ok) {
    toastStore.success(t(markRead ? 'profile.allMarkedRead' : 'profile.archiveReadSuccess'))
  } else {
    toastStore.error(t('notification.error.fetchFailed'))
  }
}

async function handleRetryStream(event?: MouseEvent) {
  if (disposed || isSessionInvalidated.value) return
  const session = captureAuthSessionSnapshot()
  const request = ++streamRetryRequest
  const button = event?.currentTarget
  isRetryingStream.value = true
  try {
    const ok = await notifStore.retryStream()
    if (
      request !== streamRetryRequest ||
      disposed ||
      isSessionInvalidated.value ||
      !isAuthSessionSnapshotCurrent(session)
    )
      return
    if (!ok && notifStore.streamState === 'degraded')
      toastStore.error(t(notifStore.streamError ?? 'notification.error.streamFailed'))
  } finally {
    if (request === streamRetryRequest) {
      const hadFocus =
        button instanceof HTMLButtonElement && button.ownerDocument.activeElement === button
      isRetryingStream.value = false
      await nextTick()
      if (
        hadFocus &&
        button instanceof HTMLButtonElement &&
        !disposed &&
        isAuthSessionSnapshotCurrent(session) &&
        !button.isConnected &&
        button.ownerDocument.activeElement === button.ownerDocument.body
      )
        streamStatus.value?.focus()
    }
  }
}

function isPreferenceDisabled(category: InboxCategory) {
  return (
    !notifStore.preferencesLoaded ||
    notifStore.isPreferencesLoading ||
    notifStore.savingPreferences[category] ||
    notifStore.unconfirmedPreferences.includes(category)
  )
}

async function handlePreferenceChange(
  category: InboxCategory,
  patch: { inbox_enabled: boolean } | { email_enabled: boolean }
) {
  if (
    disposed ||
    isSessionInvalidated.value ||
    !preferencesOpen.value ||
    isPreferenceDisabled(category)
  )
    return
  if ('email_enabled' in patch && !notifStore.preferencesByCategory[category].inbox_enabled) return
  const session = captureAuthSessionSnapshot()
  const revision = preferencesRevision
  const ok = await notifStore.savePreferences(category, patch)
  if (
    !ok &&
    !disposed &&
    !isSessionInvalidated.value &&
    preferencesOpen.value &&
    revision === preferencesRevision &&
    isAuthSessionSnapshotCurrent(session) &&
    !notifStore.unconfirmedPreferences.includes(category)
  ) {
    toastStore.error(t(notifStore.preferencesError ?? 'notification.error.preferencesFailed'))
  }
}
</script>

<style scoped src="../styles/page-systems/profile-notifications-page-view.css"></style>
