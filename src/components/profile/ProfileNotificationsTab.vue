<template>
  <div ref="notificationsTab" class="notifications-tab" data-testid="profile-notifications-tab">
    <StateIndicator
      v-if="error && isEmpty"
      class="notifications-result"
      tabindex="-1"
      variant="error"
      :description="error"
      @action="fetchNotifications"
    />

    <div v-else-if="isLoading && isEmpty" class="notifications-skeleton">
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
        v-if="isEmpty"
        class="notifications-result"
        tabindex="-1"
        variant="empty"
        :description="emptyDescription"
      />

      <div v-else-if="notifications.length" class="notifications-list">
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
              :loading="notifStore.isMessageActionPending(message, 'read')"
              @click.stop="handleMessageAction(message, 'read', $event)"
            >
              {{ t('profile.markAsRead') }}
            </Button>
            <Button
              v-if="!message.archived_at"
              variant="ghost"
              size="sm"
              :loading="notifStore.isMessageActionPending(message, 'archive')"
              @click.stop="handleMessageAction(message, 'archive', $event)"
            >
              {{ t('profile.archiveAction') }}
            </Button>
          </div>
        </article>
      </div>

      <div
        class="notifications-load-more"
        :class="{ 'notifications-load-more--visible': showContinuation || pageComplete }"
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
          v-if="showContinuation"
          variant="secondary"
          size="sm"
          :aria-disabled="isLoadingMore || undefined"
          :aria-describedby="continuationError ? continuationStatusId : undefined"
          @click="loadMore"
        >
          {{
            t(
              isLoadingMore
                ? 'common.loadingMore'
                : continuationError
                  ? 'common.retry'
                  : 'common.loadMore'
            )
          }}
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
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Bell, ChevronRight, Heart, MessageCircle, ShieldAlert } from '@lucide/vue'
import { useNotificationsStore, useToastStore } from '@/stores'
import { type InboxMessage } from '@/api/inboxService'
import { formatRelativeTime } from '@/utils/date'
import { isSafeRedirect } from '@/utils/security'
import { resolveAvatarSrc, getAvatarFallbackLabel } from '@/utils/avatarPresentation'
import {
  type AuthSessionSnapshot,
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'
import Button from '@/components/ui/Button.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import Avatar from '@/components/ui/Avatar.vue'
import { openedNotificationTarget, rememberNotificationReturn } from './notificationNavigation'
import { whenNotificationOpens } from '@/router/notificationDetail'

const { t } = useI18n()
const router = useRouter()
const notifStore = useNotificationsStore()
const toastStore = useToastStore()

const notifications = computed(() => notifStore.items)
const isLoading = computed(() => notifStore.isLoading)
const error = computed(() => (notifStore.error ? t(notifStore.error) : null))
const hasMore = computed(() => notifStore.hasMore)
const firstPageRetryable = computed(
  () =>
    (notifStore.hasInitialized || notifications.value.length > 0) &&
    error.value !== null &&
    !hasMore.value
)
const pendingPage = shallowRef<symbol | null>(null)
const isRetryingFirstPage = ref(false)
const pageComplete = ref(false)
const continuationStatusId = useId()
const continuationStatus = useTemplateRef<HTMLParagraphElement>('continuationStatus')
const showContinuation = computed(
  () =>
    hasMore.value ||
    firstPageRetryable.value ||
    isRetryingFirstPage.value ||
    pendingPage.value !== null
)
const isEmpty = computed(() => notifications.value.length === 0 && !showContinuation.value)
const isLoadingMore = computed(
  () => showContinuation.value && (isLoading.value || pendingPage.value !== null)
)
const continuationError = computed(() =>
  (hasMore.value || firstPageRetryable.value) && !isLoadingMore.value ? error.value : null
)
const continuationMessage = computed(() => {
  if (continuationError.value) return continuationError.value
  if (pageComplete.value) return t('common.noMoreItems')
  return isLoadingMore.value ? t('common.loadingMore') : ''
})
const emptyDescription = computed(() => {
  if (notifStore.status === 'archived') return t('profile.noArchivedNotifications')
  if (notifStore.status === 'unread') return t('profile.noUnreadNotifications')
  return t('profile.noNotifications')
})

const notificationsTab = useTemplateRef<HTMLDivElement>('notificationsTab')
type ActionFocus = {
  button: HTMLButtonElement
  messageId: string | null
  index: number
  session: AuthSessionSnapshot
}
let pendingActionFocus: ActionFocus | null = null
let isUnmounted = false
let navigationRequest = 0
let pendingOpen: { id: string; sequence: number } | null = null

onBeforeUnmount(() => {
  isUnmounted = true
  pendingOpen = null
  pendingActionFocus = null
})

function resetContinuation() {
  pendingPage.value = null
  isRetryingFirstPage.value = false
  pageComplete.value = false
}

watch(
  [() => notifStore.status, () => notifStore.category],
  () => {
    resetContinuation()
    pendingActionFocus = null
    navigationRequest += 1
  },
  { flush: 'sync' }
)

// Live updates can move the same retry action between the list footer and the full-page error.
watch(showContinuation, () => {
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
  [notifications, isLoading, showContinuation],
  () => {
    const source = pendingActionFocus
    if (!source || source.button.isConnected) return
    const { activeElement, body } = source.button.ownerDocument
    if (isUnmounted || !isAuthSessionSnapshotCurrent(source.session) || activeElement !== body)
      return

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
    if (refreshing && !isRetryingFirstPage.value) resetContinuation()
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

function fetchNotifications() {
  captureRetryFocus()
  return notifStore.fetchNotifications(true)
}

async function loadMore(event: MouseEvent) {
  if (isLoadingMore.value || (!hasMore.value && !firstPageRetryable.value)) return
  const button = event.currentTarget
  if (!(button instanceof HTMLButtonElement)) return

  const request = Symbol()
  const retryingFirstPage = firstPageRetryable.value
  pendingPage.value = request
  isRetryingFirstPage.value = retryingFirstPage
  try {
    const addedIds = await notifStore.loadMoreWithAddedIds(retryingFirstPage)
    if (!addedIds || pendingPage.value !== request || !button.isConnected || hasMore.value) return

    // Keep the button mounted until the final rows and status are ready to receive focus.
    pageComplete.value = true
    await nextTick()
    if (pendingPage.value !== request || button.ownerDocument.activeElement !== button) return

    const rows = button
      .closest('.notifications-tab')
      ?.querySelectorAll<HTMLElement>('[data-notification-id]')
    const firstNew = Array.from(rows ?? []).find((row) =>
      addedIds.has(row.dataset['notificationId'] ?? '')
    )
    const firstTitle = firstNew?.querySelector<HTMLElement>(
      '.notification-item__open, .notification-item__title[tabindex]'
    )
    const target = firstTitle ?? continuationStatus.value
    target?.focus()
  } finally {
    if (pendingPage.value === request) {
      pendingPage.value = null
      isRetryingFirstPage.value = false
    }
  }
}

function canActOnMessage(
  message: Pick<InboxMessage, 'id' | 'aggregate_count'>,
  action: 'read' | 'archive'
) {
  const current = notifStore.items.find((row) => row.id === message.id)
  if (!current) return false
  if (action === 'archive') return !current.archived_at
  return !current.is_read && current.aggregate_count === message.aggregate_count
}

function captureActionFocus(
  messageId: string,
  event: MouseEvent | undefined,
  session: AuthSessionSnapshot
) {
  const button = event?.currentTarget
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

async function handleMessageAction(
  message: InboxMessage,
  action: 'read' | 'archive',
  event?: MouseEvent
) {
  if (!canActOnMessage(message, action) || notifStore.isMessageActionPending(message, action))
    return
  const session = captureAuthSessionSnapshot()
  const source = captureActionFocus(message.id, event, session)
  try {
    const ok = await (action === 'read'
      ? notifStore.markAsRead(message.id)
      : notifStore.archiveMessage(message.id))
    if (
      ok ||
      isUnmounted ||
      !isAuthSessionSnapshotCurrent(session) ||
      !canActOnMessage(message, action)
    )
      return
    toastStore.error(t('toast.actionFailed'), undefined, {
      title: t(action === 'read' ? 'profile.markAsRead' : 'profile.archiveAction'),
    })
  } finally {
    await nextTick()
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
  if (!target || pendingOpen?.id === message.id) return

  const request = {
    id: message.id,
    aggregate_count: message.aggregate_count,
    sequence: ++navigationRequest,
  }
  const originRoute = router.currentRoute.value
  const session = captureAuthSessionSnapshot()
  const isCurrent = () =>
    request.sequence === navigationRequest && isAuthSessionSnapshotCurrent(session)
  const acknowledge = () => {
    if (isCurrent() && canActOnMessage(request, 'read')) void notifStore.markAsRead(request.id)
  }
  pendingOpen = request
  try {
    if (target.kind === 'internal') {
      const failure = await router.push(target.to)
      if (failure) return
    } else {
      window.location.assign(target.to)
    }
  } catch {
    if (
      !isUnmounted &&
      pendingOpen === request &&
      router.currentRoute.value === originRoute &&
      isAuthSessionSnapshotCurrent(session)
    ) {
      toastStore.error(t('toast.actionFailed'), undefined, {
        title: t('profile.tabs.notifications'),
      })
    }
    return
  } finally {
    if (pendingOpen === request) pendingOpen = null
  }

  // A successful route change can unmount the tab before the navigation promise resolves.
  if (!isCurrent()) return
  if (target.kind === 'internal') {
    const destination = router.currentRoute.value
    rememberNotificationReturn(originRoute.fullPath, destination.fullPath)
    if (!message.is_read && openedNotificationTarget(destination))
      whenNotificationOpens(destination, acknowledge)
  } else if (!message.is_read) acknowledge()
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
