<template>
  <div class="discussion-detail-page">
    <div class="container">
      <Button variant="ghost" size="sm" class="back-btn" @click="goBack">
        <AnimatedIcon name="explore" :fallback-icon="ArrowLeft" size="sm" />
        {{ $t('common.back') }}
      </Button>

      <StateIndicator
        ref="readState"
        v-if="error"
        tabindex="-1"
        :variant="'key' in error && error.key === 'common.notFound' ? 'not-found' : 'error'"
        :description="errorDescription"
        @action="retryDiscussion"
      />

      <div v-else>
        <div
          v-if="isLoading"
          ref="discussionSkeleton"
          class="discussion-skeleton empty-surface"
          tabindex="-1"
          role="status"
          :aria-label="t('common.loading')"
          aria-busy="true"
        >
          <Skeleton variant="title" width="60%" />
          <Skeleton width="40%" height="1rem" />
          <Skeleton width="100%" height="7.5rem" />
        </div>

        <article
          v-else-if="discussion"
          class="discussion-card surface-paper-sketch analog-dot-grid"
        >
          <header class="discussion-header">
            <div class="title-row">
              <h1 ref="discussionTitle" class="discussion-title" tabindex="-1">
                {{ discussion.title }}
              </h1>
              <span v-if="discussion.is_pinned" class="discussion-pin">
                {{ $t('community.pinned') }}
              </span>
            </div>
            <div class="discussion-meta">
              <span class="meta-item">
                <AnimatedIcon name="sparkle" :fallback-icon="MessageSquare" size="sm" />
                {{ discussion.comments_count }}
              </span>
              <span class="meta-item">
                <AnimatedIcon name="explore" :fallback-icon="Eye" size="sm" />
                {{ discussion.view_count }} {{ $t('post.views') }}
              </span>
              <span class="meta-item">{{
                formatTime(discussion.updated_at || discussion.created_at)
              }}</span>
            </div>
            <div class="discussion-author">
              <Avatar
                :src="resolvedDiscussionAuthorAvatarSrc"
                :alt="discussion.author.username"
                class="author-avatar"
                size="custom"
                loading="eager"
                decoding="async"
                fetch-priority="high"
                :fallback="discussionAuthorFallbackLabel"
              />
              <span class="author-name">{{ discussion.author.username }}</span>
              <span class="category-pill">{{ formatCategory(discussion.category) }}</span>
            </div>
            <div v-if="discussion.tags.length > 0" class="discussion-tags">
              <span v-for="tag in discussion.tags" :key="tag" class="discussion-tag glass-tag">
                #{{ tag }}
              </span>
            </div>

            <div v-if="canDelete" class="discussion-actions">
              <Button
                variant="ghost"
                size="sm"
                class="action-danger"
                :aria-busy="isDeleting || undefined"
                :aria-disabled="isDeleting || undefined"
                @click="requestDeletion"
              >
                <span v-if="isDeleting" class="spinner spinner-sm" aria-hidden="true" />
                <AnimatedIcon v-else name="loading" :fallback-icon="Trash2" size="sm" />
                {{ $t('community.deleteDiscussion') }}
              </Button>
            </div>
          </header>

          <div class="discussion-content paper-rule">
            {{ discussion.content }}
          </div>

          <ReferencedPostPreview
            v-if="discussion.referenced_post"
            :post="discussion.referenced_post"
            class="discussion-reference page-list-card"
          />
        </article>

        <section v-if="!isLoading && discussion" class="discussion-comments">
          <DiscussionCommentList
            :discussion-id="discussion.id"
            :discussion-author-id="discussion.author.id"
            :closed="discussion.is_closed === true"
          />
        </section>
      </div>
    </div>

    <ConfirmDialog
      :is-open="!!deleteTarget"
      @update:is-open="deleteTarget = null"
      :title="$t('community.confirmDeleteTitle')"
      :message="$t('community.confirmDeleteMessage')"
      :confirm-text="$t('common.delete')"
      variant="danger"
      :loading="isDeleting"
      @confirm="handleDeleteDiscussion"
    />
    <DraftLeaveGuard
      route-name="discussion-detail"
      :dirty="hasCommentDrafts"
      :title="$t('comment.discardTitle')"
      :message="$t('comment.discardMessage')"
      :confirm-text="$t('comment.discardAndLeave')"
    />
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'DiscussionDetailPage' })

import {
  ref,
  computed,
  watch,
  nextTick,
  useTemplateRef,
  onScopeDispose,
  onWatcherCleanup,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, Eye, MessageSquare, Trash2 } from '@lucide/vue'
import { useAuthStore, useToastStore, useDiscussionsStore } from '@/stores'
import { discussionService, ApiError } from '@/api'
import { isVerificationCancelledError } from '@/api/verificationBridge'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { isUuidV7String } from '@/types/publicId'
import { hasKnownRouterBackEntry } from '@/router/backEntry'
import { notificationDetailReady } from '@/router/notificationDetail'
import { getAvatarFallbackLabel, resolveAvatarSrc } from '@/utils/avatarPresentation'
import { formatRelativeTime } from '@/utils/date'
import Button from '@/components/ui/Button.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Avatar from '@/components/ui/Avatar.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import DiscussionCommentList from '@/components/community/DiscussionCommentList.vue'
import { provideCommentDrafts } from '@/components/comment/shared/useCommentDrafts'
import ReferencedPostPreview from '@/components/community/ReferencedPostPreview.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DraftLeaveGuard from '@/components/ui/DraftLeaveGuard.vue'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const discStore = useDiscussionsStore()
const { user } = storeToRefs(authStore)
const { hasCommentDrafts } = provideCommentDrafts()

const discussionId = computed(() => route.params['id'] as string)
const discussion = computed(() => {
  const current = discStore.currentDiscussion
  const id = discussionId.value
  if (!current || !id) return null
  if (current.id === id) return current
  return isUuidV7String(id) && current.id.toLowerCase() === id.toLowerCase() ? current : null
})
const isLoading = ref(false)
const requestError = ref<{ key: string } | { message: string } | null>(null)
const error = computed(() => {
  if (isLoading.value) return null
  return (
    requestError.value ?? (discStore.discussionError ? { key: discStore.discussionError } : null)
  )
})
const errorDescription = computed(() => {
  const failure = error.value
  if (!failure) return ''
  if ('key' in failure) return failure.key === 'common.notFound' ? '' : t(failure.key)
  return failure.message || t('common.error')
})
const deleteTarget = ref<{ id: string; routeId: string } | null>(null)
const isDeleting = ref(false)
let deletionVersion = 0
const reloadVersion = ref(0)
const readState = useTemplateRef<InstanceType<typeof StateIndicator>>('readState')
const discussionSkeleton = useTemplateRef<HTMLElement>('discussionSkeleton')
const discussionTitle = useTemplateRef<HTMLHeadingElement>('discussionTitle')
let retryOwnsFocus = false

function getRetryButton() {
  return (readState.value?.$el as HTMLElement | undefined)?.querySelector<HTMLButtonElement>(
    'button'
  )
}

function retryDiscussion() {
  retryOwnsFocus = getRetryButton()?.matches(':focus') ?? false
  reloadVersion.value += 1
}
const resolvedDiscussionAuthorAvatarSrc = computed(() =>
  resolveAvatarSrc(discussion.value?.author.avatar_url)
)
const discussionAuthorFallbackLabel = computed(() =>
  getAvatarFallbackLabel(discussion.value?.author.username)
)

const isAdmin = computed(() => {
  return Boolean(user.value?.is_admin || user.value?.roles?.includes('admin'))
})

const canDelete = computed(() => {
  if (!user.value || !discussion.value) return false
  return isAdmin.value || String(user.value.id) === String(discussion.value.author.id)
})

function formatTime(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function formatCategory(category: string): string {
  return category ? category.charAt(0).toUpperCase() + category.slice(1) : ''
}

function goBack() {
  if (hasKnownRouterBackEntry()) {
    router.back()
  } else {
    void router.push('/community')
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

async function fetchDiscussion(targetDiscussionId: string, signal: AbortSignal) {
  if (!targetDiscussionId) return
  const ownsFocus = retryOwnsFocus
  retryOwnsFocus = false
  isLoading.value = true
  requestError.value = null

  if (ownsFocus) {
    await nextTick()
    if (signal.aborted) return
    if (document.activeElement === document.body) discussionSkeleton.value?.focus()
  }

  let liveId: string | undefined
  try {
    await authStore.ensureAuthInitialized()
    if (signal.aborted) return
    const loaded = await discStore.fetchDiscussion(targetDiscussionId, { signal })
    if (loaded && discStore.detailSource === 'live') liveId = loaded.id
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    requestError.value =
      err instanceof ApiError ? { message: err.message } : { key: 'common.error' }
  } finally {
    if (!signal.aborted) {
      const restoreFocus = ownsFocus && discussionSkeleton.value?.matches(':focus')
      isLoading.value = false
      if (liveId) void notificationDetailReady(route, 'discussion-detail', liveId, signal)
      if (restoreFocus) {
        await nextTick()
        if (!signal.aborted && document.activeElement === document.body) {
          if (error.value) getRetryButton()?.focus()
          else discussionTitle.value?.focus()
        }
      }
    }
  }
}

function requestDeletion() {
  if (!discussion.value || !canDelete.value || isDeleting.value) return
  deleteTarget.value = { id: discussion.value.id, routeId: discussionId.value }
}

async function handleDeleteDiscussion() {
  const target = deleteTarget.value
  if (
    !target ||
    isDeleting.value ||
    !canDelete.value ||
    target.id !== discussion.value?.id ||
    target.routeId !== discussionId.value
  ) {
    return
  }
  const version = ++deletionVersion
  const isCurrent = () => version === deletionVersion && discussionId.value === target.routeId
  isDeleting.value = true
  try {
    await discussionService.delete(target.id, { skipErrorToast: true })
    void discStore.invalidateDeletedDiscussion(target.id, target.routeId)
    if (!isCurrent()) return
    toastStore.success(t('community.deleteSuccess'))
    router.replace('/community')
  } catch (err) {
    if (!isCurrent() || isVerificationCancelledError(err)) return
    if (err instanceof ApiError) {
      toastStore.error(err.message)
    } else {
      toastStore.error(t('common.error'))
    }
  } finally {
    if (isCurrent()) isDeleting.value = false
  }
}

function resetDeletion() {
  deletionVersion += 1
  deleteTarget.value = null
  isDeleting.value = false
}

onScopeDispose(
  registerPrivateSessionReset(() => {
    retryOwnsFocus = false
    resetDeletion()
    reloadVersion.value += 1
  })
)

watch(
  [discussionId, () => user.value?.id, reloadVersion],
  ([nextDiscussionId]) => {
    const controller = new AbortController()
    void fetchDiscussion(nextDiscussionId, controller.signal)
    onWatcherCleanup(() => {
      controller.abort()
      resetDeletion()
    })
  },
  { immediate: true }
)
</script>

<style scoped>
.discussion-detail-page {
  padding: var(--spacing-4) 0 var(--spacing-8);
}

.container {
  display: grid;
  gap: var(--spacing-4);
}

.fallback-preview {
  display: grid;
  gap: var(--spacing-2);
}

.fallback-preview__label {
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-text-tertiary);
}

.fallback-preview p {
  margin: 0;
  max-width: 52ch;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.fallback-preview__detail {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.back-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-2);
  justify-self: start;
}

.discussion-card {
  display: grid;
  gap: var(--spacing-4);
  padding: var(--spacing-5);
}

.discussion-header {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  margin-bottom: var(--spacing-4);
}

.title-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  flex-wrap: wrap;
}

.discussion-title {
  font-size: var(--text-xl);
  font-weight: var(--font-semibold);
  margin: 0;
  color: var(--surface-paper-ink);
}

.discussion-pin {
  font-size: var(--text-xs);
  display: inline-flex;
  align-items: center;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.75rem);
  padding-block: 0.1875rem;
  padding-inline: max(0.6875rem, calc(var(--appearance-chip-padding-inline) * 0.68));
  border-radius: var(--radius-full);
  background: rgba(var(--color-primary-rgb), 0.12);
  line-height: var(--appearance-ui-line-height);
  color: var(--color-primary);
}

.discussion-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-3);
  color: var(--surface-paper-ink-soft);
  font-size: var(--text-xs);
}

.meta-item {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
}

.discussion-author {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  flex-wrap: wrap;
}

.author-avatar {
  --avatar-size: 2rem;
  border: 0;
}

.author-name {
  font-size: var(--text-sm);
  color: var(--surface-paper-ink-soft);
}

.category-pill {
  margin-left: auto;
  font-size: var(--text-xs);
  display: inline-flex;
  align-items: center;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.6875rem);
  padding-block: 0.25rem;
  padding-inline: max(0.75rem, calc(var(--appearance-chip-padding-inline) * 0.72));
  border-radius: var(--radius-full);
  background: color-mix(in srgb, var(--surface-paper-bg) 80%, rgba(255, 255, 255, 0.42));
  line-height: var(--appearance-ui-line-height);
  color: var(--surface-paper-ink-soft);
}

.discussion-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-1);
}

.discussion-tag {
  font-size: var(--text-xs);
}

.discussion-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-2);
  padding-top: var(--spacing-3);
  border-top: 0.0625rem solid var(--surface-paper-border);
}

.action-danger {
  color: var(--color-error);
}

.action-danger[aria-disabled='true'] {
  cursor: wait;
}

.action-danger:not([aria-disabled]):hover {
  background: var(--color-error-alpha);
}

.discussion-content {
  padding-top: var(--spacing-3);
  white-space: pre-wrap;
  font-size: var(--text-base);
  color: var(--surface-paper-ink);
  line-height: var(--leading-relaxed);
}

.discussion-comments {
  margin-top: var(--spacing-6);
}

.discussion-reference {
  margin-top: var(--spacing-4);
}

@media (max-width: 640px) {
  .discussion-title {
    font-size: var(--text-lg);
  }

  .category-pill {
    margin-left: 0;
  }
}
</style>
