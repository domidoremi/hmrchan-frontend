<template>
  <div ref="notificationsTab" class="notifications-tab" data-testid="profile-notifications-tab">
    <StateIndicator
      v-if="error && !showContinuation && notifications.length === 0"
      class="notifications-result"
      variant="error"
      :description="error"
      tabindex="-1"
      @action="retryInitialPage"
    />

    <div
      v-else-if="isLoading && !showContinuation && notifications.length === 0"
      class="notifications-skeleton"
    >
      <div v-for="i in 4" :key="i" class="notification-skeleton">
        <Skeleton variant="avatar" />
        <div class="notification-skeleton__content">
          <Skeleton width="55%" height="1rem" />
          <Skeleton width="85%" height="0.875rem" />
          <Skeleton width="40%" height="0.875rem" />
        </div>
      </div>
    </div>

    <template v-else>
      <StateIndicator
        v-if="notifications.length === 0"
        class="notifications-result"
        variant="empty"
        :description="emptyDescription"
        tabindex="-1"
      />

      <div v-else class="notifications-list">
        <article
          v-for="message in notifications"
          :key="message.id"
          :data-notification-id="message.id"
          class="notification-item"
          :class="{
            'notification-item--unread': !message.is_read,
            'notification-item--archived': Boolean(message.archived_at),
            'notification-item--actionable': Boolean(resolveActionTarget(message.action_url)),
          }"
          @click="handleMessageClick(message)"
        >
          <div class="notification-item__media">
            <Avatar
              v-if="message.last_actor"
              :src="resolveAvatarSrc(message.last_actor.avatar_url)"
              :fallback="resolveActorFallback(message)"
              :alt="message.last_actor.username"
              size="default"
            />
            <div v-else class="notification-item__icon">
              <AnimatedIcon
                :name="getNotificationAnimation(message)"
                :fallback-icon="getNotificationIcon(message)"
                size="sm"
              />
            </div>
          </div>

          <div class="notification-item__content">
            <div class="notification-item__header">
              <div class="notification-item__headline-wrap">
                <p
                  class="notification-item__title"
                  :tabindex="resolveActionTarget(message.action_url) ? undefined : -1"
                >
                  <button
                    v-if="resolveActionTarget(message.action_url)"
                    type="button"
                    class="notification-item__open"
                    @click.stop="handleMessageClick(message)"
                  >
                    {{ message.title }}
                  </button>
                  <template v-else>{{ message.title }}</template>
                </p>
                <p v-if="message.body" class="notification-item__body">{{ message.body }}</p>
              </div>
              <ChevronRight
                v-if="resolveActionTarget(message.action_url)"
                :size="16"
                class="notification-item__chevron"
              />
            </div>

            <div class="notification-item__meta-row">
              <span v-if="message.last_actor" class="notification-item__actor">
                {{ message.last_actor.username }}
              </span>
              <span class="notification-item__time">{{ formatDate(message.last_event_at) }}</span>
            </div>

            <div class="notification-item__tag-row">
              <span class="notification-chip">
                {{ t(`profile.notificationCategories.${message.category}`) }}
              </span>
              <span class="notification-chip notification-chip--priority">
                {{ t(`profile.notificationPriorities.${message.priority}`) }}
              </span>
              <span
                v-if="message.aggregate_count > 1"
                class="notification-chip notification-chip--count"
              >
                {{ t('profile.notificationAggregated', { count: message.aggregate_count }) }}
              </span>
              <span
                v-if="message.archived_at"
                class="notification-chip notification-chip--archived"
              >
                {{ t('profile.notificationStatus.archived') }}
              </span>
            </div>
          </div>

          <div class="notification-item__actions">
            <Button
              v-if="!message.is_read"
              variant="ghost"
              size="sm"
              :aria-disabled="
                pendingReads.get(message.id)?.count === message.aggregate_count || undefined
              "
              :aria-busy="
                pendingReads.get(message.id)?.count === message.aggregate_count || undefined
              "
              @click.stop="handleMarkAsRead(message, $event)"
            >
              <Loader2
                v-if="pendingReads.get(message.id)?.count === message.aggregate_count"
                :size="14"
                class="animate-spin"
                aria-hidden="true"
              />
              {{ t('profile.markAsRead') }}
            </Button>
            <Button
              v-if="!message.archived_at"
              variant="ghost"
              size="sm"
              :aria-disabled="notifStore.pendingArchiveIds.has(message.id) || undefined"
              :aria-busy="notifStore.pendingArchiveIds.has(message.id) || undefined"
              @click.stop="handleArchive(message.id, $event)"
            >
              <Loader2
                v-if="notifStore.pendingArchiveIds.has(message.id)"
                :size="14"
                class="animate-spin"
                aria-hidden="true"
              />
              {{ t('profile.archiveAction') }}
            </Button>
          </div>
        </article>
      </div>

      <div
        class="notifications-load-more"
        :class="{ 'notifications-load-more--visible': showPageButton || pageComplete }"
      >
        <p
          :id="continuationStatusId"
          ref="continuationStatus"
          class="notifications-load-more__status"
          :class="{
            'sr-only': !continuationError && !pageComplete,
            'notifications-load-more__status--error': continuationError,
          }"
          role="status"
          aria-atomic="true"
          tabindex="-1"
        >
          {{ continuationMessage }}
        </p>
        <Button
          v-if="showPageButton"
          variant="secondary"
          size="sm"
          :aria-disabled="pageBusy || undefined"
          :aria-describedby="continuationError ? continuationStatusId : undefined"
          @click="loadPage"
        >
          {{ loadingLabel || t(continuationError ? 'common.retry' : 'common.loadMore') }}
        </Button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowReactive,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Bell, ChevronRight, Heart, Loader2, MessageCircle, ShieldAlert } from '@lucide/vue'
import { useNotificationsStore, useToastStore } from '@/stores'
import { type InboxMessage } from '@/api/inboxService'
import {
  type AuthSessionSnapshot,
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'
import { formatRelativeTime } from '@/utils/date'
import { isSafeRedirect } from '@/utils/security'
import { resolveAvatarSrc, getAvatarFallbackLabel } from '@/utils/avatarPresentation'
import Button from '@/components/ui/Button.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import Avatar from '@/components/ui/Avatar.vue'

const { t } = useI18n()
const router = useRouter()
const notifStore = useNotificationsStore()
const toastStore = useToastStore()

const notifications = computed(() => notifStore.items)
const isLoading = computed(() => notifStore.isLoading)
const error = computed(() => (notifStore.error ? t(notifStore.error) : null))
const hasMore = computed(() => notifStore.hasMore)
const pendingPage = shallowRef<{ refresh: boolean } | null>(null)
const pageComplete = ref(false)
const continuationStatusId = useId()
const continuationStatus = useTemplateRef<HTMLParagraphElement>('continuationStatus')
const showContinuation = computed(() => hasMore.value || pendingPage.value !== null)
const showPageButton = computed(
  () =>
    showContinuation.value || (notifications.value.length > 0 && (isLoading.value || !!error.value))
)
const pageBusy = computed(() => isLoading.value || pendingPage.value !== null)
const loadingLabel = computed(() => {
  if (!pageBusy.value) return ''
  return t(
    showContinuation.value && !pendingPage.value?.refresh ? 'common.loadingMore' : 'common.loading'
  )
})
const continuationError = computed(() => (pageBusy.value ? null : error.value))
const continuationMessage = computed(
  () =>
    continuationError.value || (pageComplete.value ? t('common.noMoreItems') : loadingLabel.value)
)
const emptyDescription = computed(() => {
  if (notifStore.status === 'archived') return t('profile.noArchivedNotifications')
  if (notifStore.status === 'unread') return t('profile.noUnreadNotifications')
  return t('profile.noNotifications')
})

const pendingReads = shallowReactive(new Map<string, { count: number }>())
const notificationsTab = useTemplateRef<HTMLDivElement>('notificationsTab')
type ActionFocus = {
  button: HTMLButtonElement
  messageId: string | null
  index: number
  session: AuthSessionSnapshot
}
let pendingActionFocus: ActionFocus | null = null
let pendingNavigation: { messageId: string } | null = null
let disposed = false

onBeforeUnmount(() => {
  disposed = true
})

watch(
  [() => notifStore.status, () => notifStore.category],
  () => {
    pendingNavigation = null
    pendingPage.value = null
    pendingActionFocus = null
  },
  { flush: 'sync' }
)

// Live updates can move the same retry action between the list footer and the full-page error.
watch(showPageButton, () => {
  if (error.value) captureRetryFocus()
})

watch([notifications, isLoading], () => {
  const source = pendingActionFocus
  if (!source) return
  const { activeElement, body } = source.button.ownerDocument
  if (
    !isAuthSessionSnapshotCurrent(source.session) ||
    (activeElement !== source.button && activeElement !== body)
  ) {
    pendingActionFocus = null
  }
})

watch(
  [notifications, isLoading, showPageButton],
  () => {
    const source = pendingActionFocus
    if (!source || source.button.isConnected) return
    const { activeElement, body } = source.button.ownerDocument
    if (disposed || !isAuthSessionSnapshotCurrent(source.session) || activeElement !== body) return

    const rows = Array.from(
      notificationsTab.value?.querySelectorAll<HTMLElement>('[data-notification-id]') ?? []
    )
    const row =
      rows.find((item) => item.dataset['notificationId'] === source.messageId) ??
      rows[Math.min(source.index, rows.length - 1)]
    const title = row?.querySelector<HTMLElement>(
      '.notification-item__open, .notification-item__title[tabindex]'
    )
    const result = notificationsTab.value?.querySelector<HTMLElement>('.notifications-result')
    const retry = source.messageId === null && error.value ? findRetryButton() : null
    const target = retry ?? title ?? result
    if (!target) return
    pendingActionFocus = null
    target.focus()
  },
  { flush: 'post' }
)

watch(
  () => isLoading.value && !hasMore.value,
  (refreshing) => {
    if (!refreshing) return
    if (!pendingPage.value?.refresh) pendingPage.value = null
    pageComplete.value = false
  }
)

type NavigationTarget =
  | {
      kind: 'internal'
      to: string
    }
  | {
      kind: 'external'
      to: string
    }

function getNotificationIcon(message: InboxMessage) {
  if (message.category === 'security') return ShieldAlert
  if (message.event_type.includes('like')) return Heart
  if (message.event_type.includes('comment') || message.event_type.includes('reply')) {
    return MessageCircle
  }
  return Bell
}

function getNotificationAnimation(message: InboxMessage) {
  if (message.category === 'security') return 'explore'
  if (message.event_type.includes('like')) return 'heart'
  if (message.event_type.includes('comment') || message.event_type.includes('reply')) {
    return 'sparkle'
  }
  return 'sparkle'
}

function findRetryButton() {
  return notificationsTab.value?.querySelector<HTMLButtonElement>(
    '.notifications-result button, .notifications-load-more button'
  )
}

function captureRetryFocus() {
  const button = findRetryButton()
  if (button && button.ownerDocument.activeElement === button) {
    pendingActionFocus = {
      button,
      messageId: null,
      index: 0,
      session: captureAuthSessionSnapshot(),
    }
  }
}

function retryInitialPage() {
  captureRetryFocus()
  return notifStore.fetchNotifications(true)
}

async function loadPage(event: MouseEvent) {
  if (pageBusy.value || !showPageButton.value) return
  const button = event.currentTarget
  if (!(button instanceof HTMLButtonElement)) return

  const request = { refresh: !hasMore.value }
  pendingPage.value = request
  try {
    let addedIds: ReadonlySet<string> | null = null
    if (request.refresh) {
      if (!(await notifStore.fetchNotifications(true))) return
    } else {
      addedIds = await notifStore.loadMoreWithAddedIds()
      if (!addedIds) return
    }
    if (pendingPage.value !== request || !button.isConnected || hasMore.value) return

    // Keep the button mounted until the final rows and status are ready to receive focus.
    pageComplete.value = true
    await nextTick()
    if (pendingPage.value !== request || button.ownerDocument.activeElement !== button) return

    const rows = button
      .closest('.notifications-tab')
      ?.querySelectorAll<HTMLElement>('[data-notification-id]')
    const firstNew = Array.from(rows ?? []).find(
      (row) => !addedIds || addedIds.has(row.dataset['notificationId'] ?? '')
    )
    const firstTitle = firstNew?.querySelector<HTMLElement>(
      '.notification-item__open, .notification-item__title[tabindex]'
    )
    const target = firstTitle ?? continuationStatus.value
    target?.focus()
  } finally {
    if (pendingPage.value === request) pendingPage.value = null
  }
}

function captureActionFocus(messageId: string, event: MouseEvent, session: AuthSessionSnapshot) {
  const button = event.currentTarget
  const source =
    button instanceof HTMLButtonElement && button.ownerDocument.activeElement === button
      ? {
          button,
          messageId,
          index: notifications.value.findIndex((message) => message.id === messageId),
          session,
        }
      : null
  pendingActionFocus = source
  return source
}

function clearFinishedActionFocus(source: ActionFocus | null) {
  if (pendingActionFocus !== source) return
  // A replacement refresh can outlive the action that removed this button.
  if (source && !source.button.isConnected && isLoading.value) return
  pendingActionFocus = null
}

async function handleMarkAsRead(message: InboxMessage, event: MouseEvent) {
  const messageId = message.id
  const count = message.aggregate_count
  if (pendingReads.get(messageId)?.count === count) return

  const session = captureAuthSessionSnapshot()
  const source = captureActionFocus(messageId, event, session)
  const request = { count }
  pendingReads.set(messageId, request)
  try {
    const ok = await notifStore.markAsRead(messageId)
    if (!ok && !disposed && isAuthSessionSnapshotCurrent(session)) {
      toastStore.error(t('notification.error.fetchFailed'))
    }
  } finally {
    if (pendingReads.get(messageId) === request) pendingReads.delete(messageId)
    clearFinishedActionFocus(source)
  }
}

async function handleArchive(messageId: string, event: MouseEvent) {
  if (notifStore.pendingArchiveIds.has(messageId)) return
  if (pendingNavigation?.messageId === messageId) pendingNavigation = null

  const session = captureAuthSessionSnapshot()
  const source = captureActionFocus(messageId, event, session)
  try {
    const ok = await notifStore.archiveMessage(messageId)
    if (!ok && !disposed && isAuthSessionSnapshotCurrent(session)) {
      toastStore.error(t('notification.error.fetchFailed'))
    }
  } finally {
    clearFinishedActionFocus(source)
  }
}

function resolveActorFallback(message: InboxMessage): string {
  return getAvatarFallbackLabel(message.last_actor?.username, message.title)
}

function resolveActionTarget(actionUrl: string | null | undefined): NavigationTarget | null {
  if (!actionUrl) return null

  if (actionUrl.startsWith('/') && !actionUrl.startsWith('//')) {
    return {
      kind: 'internal',
      to: actionUrl,
    }
  }

  if (!isSafeRedirect(actionUrl)) {
    return null
  }

  try {
    const parsed = new URL(actionUrl, window.location.origin)
    if (parsed.origin === window.location.origin) {
      return {
        kind: 'internal',
        to: `${parsed.pathname}${parsed.search}${parsed.hash}`,
      }
    }

    return {
      kind: 'external',
      to: parsed.toString(),
    }
  } catch {
    return null
  }
}

async function handleMessageClick(message: InboxMessage) {
  const target = resolveActionTarget(message.action_url)
  if (!target) return
  const navigation = { messageId: message.id }
  pendingNavigation = navigation
  const session = captureAuthSessionSnapshot()

  if (!message.is_read) {
    await notifStore.markAsRead(message.id)
  }

  if (disposed || navigation !== pendingNavigation || !isAuthSessionSnapshotCurrent(session)) return
  pendingNavigation = null
  if (target.kind === 'internal') {
    await router.push(target.to)
    return
  }

  window.location.assign(target.to)
}

function formatDate(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}
</script>

<style scoped>
.notifications-tab {
  min-height: 20rem;
}

.notifications-skeleton {
  display: grid;
  gap: var(--spacing-3);
}

.notification-skeleton {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--spacing-3);
  padding: clamp(0.875rem, 2vw, 1rem);
  border: 1px solid var(--profile-surface-border);
  border-radius: var(--profile-section-radius);
  background: var(--profile-surface-bg);
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.notification-skeleton__content {
  display: grid;
  gap: 0.5rem;
}

.notifications-list {
  display: grid;
  gap: var(--spacing-3);
}

.notification-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: var(--spacing-4);
  padding: clamp(0.875rem, 2vw, 1.125rem);
  border: 1px solid var(--profile-surface-border);
  border-radius: var(--profile-section-radius);
  background: var(--profile-surface-bg);
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  transition:
    border-color var(--duration-fast) var(--ease-smooth),
    background var(--duration-fast) var(--ease-smooth),
    box-shadow var(--duration-fast) var(--ease-smooth);
}

.notification-item--actionable {
  cursor: pointer;
}

.notification-item--actionable:hover,
.notification-item--actionable:focus-visible {
  outline: none;
  border-color: var(--profile-surface-border-strong);
  background: var(--profile-muted-bg);
  box-shadow: none;
}

.notification-item--unread {
  border-color: var(--profile-surface-border-strong);
  background: var(--profile-surface-bg);
  box-shadow: inset 0.1875rem 0 0 rgba(var(--color-primary-rgb), 0.3);
}

.notification-item--archived {
  opacity: 0.72;
}

.notification-item__media {
  display: flex;
  align-items: flex-start;
  padding-top: 0.125rem;
}

.notification-item__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.5rem;
  height: 2.5rem;
  border-radius: calc(var(--profile-section-radius) - 0.1rem);
  border: 1px solid var(--profile-muted-border);
  background: var(--profile-muted-bg);
  color: var(--color-text-secondary);
}

.notification-item__content {
  display: grid;
  gap: 0.625rem;
  min-width: 0;
}

.notification-item__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-3);
}

.notification-item__headline-wrap {
  display: grid;
  gap: 0.375rem;
  min-width: 0;
}

.notification-item__title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-text-primary);
  line-height: 1.5;
}

.notification-item__body {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.notification-item__chevron {
  flex-shrink: 0;
  color: var(--color-text-tertiary);
}

.notification-item__meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.notification-item__actor {
  font-weight: var(--font-medium);
  color: var(--color-text-secondary);
}

.notification-item__tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.notification-chip {
  display: inline-flex;
  align-items: center;
  min-height: 1.75rem;
  padding: 0 0.625rem;
  border-radius: 0.6rem;
  border: 1px solid var(--profile-action-border);
  background: var(--profile-muted-bg);
  font-size: 0.75rem;
  color: var(--color-text-secondary);
}

.notification-chip--priority {
  color: var(--color-text-primary);
}

.notification-chip--count {
  color: var(--color-text-secondary);
  border-color: var(--profile-action-border);
}

.notification-chip--archived {
  color: var(--color-text-tertiary);
}

.notification-item__actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.5rem;
  justify-content: center;
}

.notifications-load-more {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-2);
}

.notifications-load-more--visible {
  margin-block-start: var(--spacing-5);
}

.notifications-load-more__status {
  margin: 0;
  color: var(--color-text-secondary);
  text-align: center;
}

.notifications-load-more__status--error {
  color: var(--color-error);
}

.notifications-result:focus-visible,
.notifications-load-more__status:focus-visible,
.notification-item__title[tabindex]:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

@media (max-width: 768px) {
  .notification-item {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .notification-item__actions {
    grid-column: 1 / -1;
    flex-direction: row;
    justify-content: flex-end;
  }
}
</style>
