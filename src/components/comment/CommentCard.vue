<template>
  <div :id="`comment-${comment.id}`" ref="commentAnchor" class="comment-card">
    <CommentItemShell
      class="comment-card__shell"
      :author="getUserDisplayName(comment.user)"
      :time="formatTime(comment.created_at)"
      :avatar-src="avatarUrl"
      :avatar-alt="getUserDisplayName(comment.user)"
      :avatar-fallback="avatarFallbackLabel"
      :is-reply="isReply"
    >
      <template #badges>
        <Badge v-if="comment.is_thread_owner" variant="success" size="sm">
          {{ t('comment.threadOwner') }}
        </Badge>
        <Badge
          v-if="userLevelBadge"
          :variant="comment.user.level === 'admin' ? 'destructive' : 'secondary'"
          size="sm"
        >
          {{ userLevelBadge }}
        </Badge>
      </template>

      <template #menu>
        <div
          v-if="showActions"
          v-click-outside="showMenu ? closeMenu : undefined"
          class="comment-menu"
        >
          <button
            type="button"
            class="menu-btn"
            @click.stop="toggleMenu"
            :aria-label="t('common.more')"
          >
            <AnimatedIcon name="sparkle" :fallback-icon="MoreHorizontal" size="md" />
          </button>
          <Transition name="dropdown">
            <div v-if="showMenu" class="menu-dropdown surface-paper-sketch" @click.stop>
              <button
                type="button"
                class="menu-item"
                :disabled="isFavoriting"
                @click="handleFavorite"
              >
                <AnimatedIcon
                  name="explore"
                  :fallback-icon="Bookmark"
                  size="sm"
                  :active="comment.is_favorited"
                />
                <span>{{ comment.is_favorited ? t('post.unfavorite') : t('post.favorite') }}</span>
              </button>
              <button
                v-if="canDelete"
                type="button"
                class="menu-item danger"
                :disabled="isDeleting"
                @click="handleDelete"
              >
                <AnimatedIcon name="loading" :fallback-icon="Trash2" size="sm" />
                <span>{{ t('common.delete') }}</span>
              </button>
              <button type="button" class="menu-item" @click="handleShare">
                <AnimatedIcon name="explore" :fallback-icon="Share2" size="sm" />
                <span>{{ t('comment.share') }}</span>
              </button>
              <button type="button" class="menu-item" @click="openReportDialog">
                <AnimatedIcon name="sparkle" :fallback-icon="Flag" size="sm" />
                <span>{{ t('comment.report') }}</span>
              </button>
            </div>
          </Transition>
        </div>
      </template>

      <div class="comment-content">
        <div v-if="comment.replied_to_user" class="reply-indicator">
          <span class="reply-icon">↩</span>
          <span class="reply-label">{{ t('comment.replyingTo') }}</span>
          <span class="reply-to-user">{{ getUserDisplayName(comment.replied_to_user) }}</span>
        </div>
        <p class="comment-copy">{{ comment.content }}</p>
        <div v-if="commentImages.length > 0" class="comment-gallery">
          <a
            v-for="image in commentImages"
            :key="image.id"
            class="comment-gallery__item"
            :href="image.url"
            target="_blank"
            rel="noopener noreferrer"
          >
            <img
              v-if="image.candidates[image.activeIndex]"
              :src="image.candidates[image.activeIndex]"
              :alt="image.filename || comment.content"
              class="comment-gallery__image"
              loading="lazy"
              decoding="async"
              @error="handleCommentImageError(image)"
            />
          </a>
        </div>
      </div>

      <template v-if="showActions" #actions>
        <button
          type="button"
          class="action-btn"
          :class="{ active: comment.is_liked }"
          :aria-label="comment.is_liked ? t('profile.unlike') : t('post.likes')"
          :aria-pressed="comment.is_liked"
          :disabled="!isAuthenticated || isLiking"
          @click="handleLike"
        >
          <AnimatedIcon name="heart" :fallback-icon="Heart" size="sm" :active="comment.is_liked" />
          <span>{{ t('post.likes') }}</span>
          <span v-if="likeCount > 0" class="action-count">{{ likeCount }}</span>
        </button>

        <button
          type="button"
          class="action-btn"
          :disabled="!isAuthenticated || !canReply"
          @click="handleReply"
        >
          <AnimatedIcon name="sparkle" :fallback-icon="MessageCircle" size="sm" />
          <span>{{ t('comment.reply') }}</span>
        </button>
      </template>

      <template #reply>
        <Transition name="slide-down">
          <div v-if="showReplyForm" class="reply-form-wrapper">
            <CommentForm
              ref="replyFormRef"
              :post-id="postId"
              :reply-to="depth === 0 ? String(comment.id) : String(rootId || comment.id)"
              :reply-to-username="comment.user.username"
              @cancel="showReplyForm = false"
              @submitted="handleReplySubmitted"
            />
          </div>
        </Transition>
      </template>

      <template
        v-if="
          canShowNestedReplies &&
          (actualRepliesCount > 0 || canReadReplyPage || isLoadingReplies || replyFeedback)
        "
        #replies
      >
        <div class="replies-section">
          <Transition name="slide-down">
            <div v-show="showReplies" :id="replyListId" ref="replyList" class="replies-list">
              <template v-if="showReplies">
                <CommentCard
                  v-for="reply in comment.replies"
                  :key="reply.id"
                  :comment="reply"
                  :post-id="postId"
                  :is-reply="true"
                  :depth="currentDepth + 1"
                  :root-id="depth === 0 ? String(comment.id) : rootId || ''"
                  :class="{ 'reply-focus-anchor': reply.id === replyFocusId }"
                  :tabindex="reply.id === replyFocusId ? -1 : undefined"
                />
              </template>
            </div>
          </Transition>

          <button
            v-if="!showReplies || canReadReplyPage || isLoadingReplies"
            ref="repliesAction"
            type="button"
            class="show-replies-btn"
            :aria-controls="replyListId"
            :aria-expanded="!showReplies ? false : undefined"
            :aria-disabled="isLoadingReplies || undefined"
            :aria-describedby="replyFeedback === 'failed' ? replyStatusId : undefined"
            @click="handleShowReplies"
          >
            <RefreshCw v-if="replyFeedback === 'failed'" aria-hidden="true" />
            <AnimatedIcon
              v-else
              name="explore"
              :fallback-icon="ChevronDown"
              size="sm"
              aria-hidden="true"
            />
            <span>{{ replyActionLabel }}</span>
          </button>
          <p
            :id="replyStatusId"
            ref="replyStatus"
            class="reply-status"
            :class="{ 'sr-only': !showReplyStatus }"
            role="status"
            aria-atomic="true"
            :tabindex="replyFeedback === 'finished' ? -1 : undefined"
          >
            {{ replyStatusMessage }}
          </p>
        </div>
      </template>
    </CommentItemShell>

    <ConfirmDialog
      v-model:is-open="showDeleteDialog"
      :title="t('comment.confirmDeleteTitle')"
      :message="t('comment.confirmDeleteMessage')"
      :confirm-text="t('common.delete')"
      variant="danger"
      @confirm="confirmDelete"
    />

    <Dialog v-model:isOpen="showReportDialog" :title="t('comment.reportTitle')" size="sm">
      <div class="report-form">
        <label :for="`${reportFormId}-reason`" class="report-label">
          {{ t('comment.reportReasonLabel') }}
        </label>
        <Select
          :id="`${reportFormId}-reason`"
          v-model="reportReason"
          size="sm"
          :aria-label="t('comment.reportReasonLabel')"
        >
          <option value="spam">{{ t('comment.reportReason.spam') }}</option>
          <option value="harassment">{{ t('comment.reportReason.harassment') }}</option>
          <option value="inappropriate">{{ t('comment.reportReason.inappropriate') }}</option>
          <option value="other">{{ t('comment.reportReason.other') }}</option>
        </Select>

        <label :for="`${reportFormId}-description`" class="report-label">
          {{ t('comment.reportDescriptionLabel') }}
        </label>
        <Textarea
          :id="`${reportFormId}-description`"
          v-model="reportDescription"
          size="sm"
          :maxlength="200"
          @input="reportDescriptionRevision++"
        />
      </div>

      <template #footer>
        <Button variant="ghost" size="sm" @click="showReportDialog = false">
          {{ t('common.cancel') }}
        </Button>
        <Button size="sm" :loading="isSubmittingReport" @click="submitReport">
          {{ t('comment.reportSubmit') }}
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import {
  reactive,
  ref,
  computed,
  inject,
  nextTick,
  onUnmounted,
  onDeactivated,
  watch,
  useId,
  useTemplateRef,
} from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import {
  Heart,
  MessageCircle,
  Bookmark,
  MoreHorizontal,
  Trash2,
  Share2,
  Flag,
  ChevronDown,
  RefreshCw,
} from '@lucide/vue'
import { useAuthStore, useCommentsStore, useToastStore } from '@/stores'
import type { Comment } from '@/types'
import { getAvatarFallbackLabel } from '@/utils/avatarPresentation'
import { getUserDisplayName } from '@/utils/user'
import { getUserAvatarUrl } from '@/composables/useUserAvatar'
import { useAuthEntryAttempt } from '@/composables/useAuthEntryAttempt'
import { useSessionConfirmation } from '@/composables/useSessionConfirmation'
import { useCommentAnchor } from '@/composables/useCommentAnchor'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { formatRelativeTime } from '@/utils/date'
import { normalizeHttpUrl } from '@/utils/security'
import { copyToClipboard } from '@/utils/modernAPIs'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'
import CommentForm from './CommentForm.vue'
import { commentTreeContextKey } from './commentTreeContext'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import Button from '@/components/ui/Button.vue'
import Textarea from '@/components/ui/Textarea.vue'
import Select from '@/components/ui/Select.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import Badge from '@/components/ui/Badge.vue'
import CommentItemShell from '@/components/comment/shared/CommentItemShell.vue'

interface Props {
  comment: Comment
  postId: string
  isReply?: boolean
  showActions?: boolean
  depth?: number
  rootId?: string
}

const MAX_REPLY_DEPTH = 2
const MAX_NESTING_DEPTH = 1

const props = withDefaults(defineProps<Props>(), {
  isReply: false,
  showActions: true,
  depth: 0,
})

const currentDepth = computed(() => props.depth || 0)
const canReply = computed(() => currentDepth.value < MAX_REPLY_DEPTH)
const canShowNestedReplies = computed(() => currentDepth.value < MAX_NESTING_DEPTH)

useCommentAnchor('post-detail', props.postId)

const { t } = useI18n()
const authStore = useAuthStore()
const commentsStore = useCommentsStore()
const toastStore = useToastStore()
const commentTreeContext = inject(commentTreeContextKey, null)

const { user, isAuthenticated } = storeToRefs(authStore)

const showMenu = ref(false)
const showReplyForm = ref(false)
const showReplies = ref(false)
const isLoadingReplies = ref(false)
const replyFeedback = ref<'failed' | 'loaded' | 'unchanged' | 'finished' | null>(null)
const nextReplyCursor = ref<string | null>()
const seenReplyCursors = new Set<string>()
const replyFocusId = ref<string | null>(null)
const replyListId = `post-replies-${useId()}`
const replyStatusId = `${replyListId}-status`
const replyList = useTemplateRef<HTMLDivElement>('replyList')
const replyStatus = useTemplateRef<HTMLParagraphElement>('replyStatus')
const repliesAction = useTemplateRef<HTMLButtonElement>('repliesAction')
const isDeleting = ref(false)
const liking = useAuthEntryAttempt()
const isLiking = liking.busy
const favoriting = useAuthEntryAttempt()
const isFavoriting = favoriting.busy
const reportFormId = `comment-report-${useId()}`
const showReportDialog = ref(false)
useUpdateBlocker(reportFormId, showReportDialog)
const reporting = useAuthEntryAttempt()
const isSubmittingReport = reporting.busy
const reportReason = ref('spam')
const reportDescription = ref('')
const reportDescriptionRevision = ref(0)
const replyFormRef = useTemplateRef<InstanceType<typeof CommentForm>>('replyFormRef')
let fetchRepliesController: AbortController | null = null
let openedFromReplyForm = false
let isUnmounted = false

function cancelCardActions() {
  showDeleteDialog.value = false
  liking.cancel()
  favoriting.cancel()
  reporting.cancel()
}

watch(
  showReportDialog,
  (isOpen) => {
    if (!isOpen) reporting.cancel()
  },
  { flush: 'sync' }
)
watch([() => props.comment.id, () => props.postId, () => user.value?.id], cancelCardActions, {
  flush: 'sync',
})
onDeactivated(cancelCardActions)

async function moveReplyFocus(id: string | null) {
  const button = repliesAction.value
  const doc = button?.ownerDocument
  const list = replyList.value
  if (!button || doc?.activeElement !== button || (!id && replyFeedback.value !== 'finished')) {
    return
  }

  replyFocusId.value = id
  await nextTick()
  if (!list?.isConnected || !doc) return
  if (doc.activeElement !== button && (button.isConnected || doc.activeElement !== doc.body)) return
  const anchor = id ? list.querySelector<HTMLElement>('.reply-focus-anchor') : null
  const target = anchor ?? replyStatus.value
  target?.focus()
}

async function handleShowReplies() {
  if (isLoadingReplies.value) return
  if (!canReadReplyPage.value) {
    if (showReplies.value) return
    showReplies.value = true
    await moveReplyFocus(props.comment.replies?.[0]?.id ?? null)
    return
  }

  const controller = new AbortController()
  const isFirstExpansion = nextReplyCursor.value === undefined && !openedFromReplyForm
  fetchRepliesController = controller
  isLoadingReplies.value = true
  if (loadedRepliesCount.value) showReplies.value = true
  let firstAddedId: string | null
  try {
    const result = await commentsStore.fetchReplies(props.comment.id, props.postId, {
      signal: controller.signal,
      cursor: nextReplyCursor.value ?? null,
      seenCursors: seenReplyCursors,
    })
    if (controller.signal.aborted) return
    if (!result.success) {
      if (result.error !== 'aborted') replyFeedback.value = 'failed'
      return
    }
    firstAddedId = result.firstAddedId
    nextReplyCursor.value = result.nextCursor
    if (result.nextCursor) seenReplyCursors.add(result.nextCursor)
    replyFeedback.value = !result.nextCursor ? 'finished' : firstAddedId ? 'loaded' : 'unchanged'
    showReplies.value = true
  } finally {
    fetchRepliesController = null
    isLoadingReplies.value = false
  }
  const focusId = isFirstExpansion ? (props.comment.replies?.[0]?.id ?? firstAddedId) : firstAddedId
  await moveReplyFocus(focusId)
}

const avatarUrl = computed(() => getUserAvatarUrl(props.comment.user.avatar_url))

const avatarFallbackLabel = computed(() =>
  getAvatarFallbackLabel(props.comment.user.username, getUserDisplayName(props.comment.user))
)

const userLevelBadge = computed(() => {
  const badges: Record<string, string> = {
    vip: 'VIP',
    moderator: 'MOD',
    admin: 'ADMIN',
  }
  return props.comment.user.level ? badges[props.comment.user.level] || null : null
})

// Keep each image's fallback position when an interaction replaces the comment object.
const imageAttachments = computed(() => props.comment.images)
const commentImages = computed(() =>
  (imageAttachments.value ?? []).flatMap((image) => {
    const url = normalizeHttpUrl(image.url)
    if (!url) return []

    const thumbnailUrl = normalizeHttpUrl(image.thumbnail_url)
    return [
      reactive({
        ...image,
        url,
        candidates: Array.from(
          new Set([url, thumbnailUrl].filter((value): value is string => Boolean(value)))
        ),
        activeIndex: 0,
      }),
    ]
  })
)

function handleCommentImageError(image: { candidates: string[]; activeIndex: number }): void {
  image.activeIndex += 1
}

const likeCount = computed(() => props.comment.like_count ?? props.comment.likes_count ?? 0)
const replyCount = computed(() => props.comment.reply_count ?? props.comment.replies_count ?? 0)
const isAdmin = computed(() => {
  const roles = (user.value as { roles?: string[] } | null)?.roles
  return Boolean(user.value?.is_admin || roles?.includes('admin') || roles?.includes('moderator'))
})

const canDelete = computed(() => {
  if (!isAuthenticated.value || !user.value) return false
  return isAdmin.value || user.value.id === props.comment.user.id
})
const showDeleteDialog = useSessionConfirmation(canDelete)

const loadedRepliesCount = computed(() => props.comment.replies?.length ?? 0)
const actualRepliesCount = computed(() => Math.max(loadedRepliesCount.value, replyCount.value))
const canReadReplyPage = computed(
  () =>
    replyFeedback.value === 'failed' ||
    (nextReplyCursor.value === undefined
      ? loadedRepliesCount.value < replyCount.value
      : nextReplyCursor.value !== null)
)
const replyActionLabel = computed(() => {
  if (isLoadingReplies.value) return t('common.loading')
  if (replyFeedback.value === 'failed') return t('common.retry')
  return showReplies.value
    ? t('comment.loadMoreReplies')
    : t('comment.showReplies', { count: actualRepliesCount.value })
})
const showReplyStatus = computed(
  () => !isLoadingReplies.value && replyFeedback.value !== null && replyFeedback.value !== 'loaded'
)
const replyStatusMessage = computed(() => {
  if (isLoadingReplies.value) return t('common.loading')
  if (!replyFeedback.value) return ''
  if (replyFeedback.value === 'failed') return t('comment.error.fetchRepliesFailed')
  if (replyFeedback.value === 'finished' && !loadedRepliesCount.value) {
    return t('comment.repliesPagination.empty')
  }
  return t(`comment.repliesPagination.${replyFeedback.value}`)
})

function formatTime(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function toggleMenu() {
  showMenu.value = !showMenu.value
}

function closeMenu() {
  showMenu.value = false
}

async function handleLike() {
  if (isLiking.value) return
  if (!isAuthenticated.value) {
    toastStore.warning(t('comment.loginRequired'))
    return
  }

  const attempt = liking.begin()
  if (!attempt) return
  const wasLiked = props.comment.is_liked
  try {
    const result = wasLiked
      ? await commentsStore.unlikeComment(props.comment.id)
      : await commentsStore.likeComment(props.comment.id)
    if (attempt.isCurrent() && !result.success) {
      const errorKey = wasLiked ? 'comment.error.unlikeFailed' : 'comment.error.likeFailed'
      toastStore.error(t(result.error || errorKey))
    }
  } finally {
    attempt.dispose()
  }
}

async function handleFavorite() {
  if (isFavoriting.value) return
  closeMenu()
  if (!isAuthenticated.value) {
    toastStore.warning(t('comment.loginRequired'))
    return
  }

  const attempt = favoriting.begin()
  if (!attempt) return
  const wasFavorited = props.comment.is_favorited
  try {
    const result = wasFavorited
      ? await commentsStore.unfavoriteComment(props.comment.id)
      : await commentsStore.favoriteComment(props.comment.id)
    if (!attempt.isCurrent()) return

    if (!result.success) {
      const errorKey = wasFavorited
        ? 'comment.error.unfavoriteFailed'
        : 'comment.error.favoriteFailed'
      toastStore.error(t(result.error || errorKey))
      return
    }
    if (!wasFavorited) toastStore.success(t('comment.favoriteSuccess'))
  } finally {
    attempt.dispose()
  }
}

function handleReply() {
  if (!isAuthenticated.value) {
    toastStore.warning(t('comment.loginRequired'))
    return
  }
  if (showReplyForm.value) {
    replyFormRef.value?.focus()
    return
  }

  showReplyForm.value = true
  nextTick(() => {
    if (props.depth > 0 && replyFormRef.value) {
      const mentionText = `@${props.comment.user.username} `
      replyFormRef.value.setContent(mentionText)
    }
    replyFormRef.value?.focus()
  })
}

function handleReplySubmitted() {
  showReplyForm.value = false
  if (!showReplies.value) openedFromReplyForm = true
  showReplies.value = true
  commentTreeContext?.onReplySubmitted(props.rootId || String(props.comment.id))
}

function handleDelete() {
  closeMenu()
  showDeleteDialog.value = true
}

async function confirmDelete() {
  if (!showDeleteDialog.value || isDeleting.value || !canDelete.value) return
  const session = captureAuthSessionSnapshot()
  const commentId = String(props.comment.id)
  isDeleting.value = true
  try {
    const result = await commentsStore.deleteComment(props.postId, commentId)
    // A successful deletion can unmount this card before the store returns.
    if (!isAuthSessionSnapshotCurrent(session)) return
    if (result.success) {
      toastStore.success(t('comment.deleteSuccess'))
      commentTreeContext?.onDeleted(commentId)
    } else if (!isUnmounted) {
      toastStore.error(t('comment.error.deleteFailed'))
    }
  } finally {
    isDeleting.value = false
  }
}

async function handleShare() {
  closeMenu()

  const url = `${window.location.origin}/post/${props.postId}#comment-${props.comment.id}`
  if (await copyToClipboard(url)) {
    toastStore.success(t('comment.shareSuccess'))
    return
  }

  toastStore.error(t('common.error'))
}

function openReportDialog() {
  closeMenu()
  showReportDialog.value = true
}

async function submitReport() {
  if (!showReportDialog.value || !reportReason.value || isSubmittingReport.value) return
  const attempt = reporting.begin()
  if (!attempt) return
  const reason = reportReason.value
  const description = reportDescription.value
  const descriptionRevision = reportDescriptionRevision.value
  try {
    const result = await commentsStore.reportComment(
      String(props.comment.id),
      reason,
      description || undefined,
      { signal: attempt.signal, skipErrorToast: true }
    )
    if (!attempt.isCurrent()) return

    if (!result.success) {
      toastStore.error(t(result.error || 'comment.error.reportFailed'))
      return
    }

    toastStore.success(t('comment.reportSubmitted'))
    if (
      reportReason.value === reason &&
      reportDescription.value === description &&
      reportDescriptionRevision.value === descriptionRevision
    ) {
      showReportDialog.value = false
      reportReason.value = 'spam'
      reportDescription.value = ''
    }
  } finally {
    attempt.dispose()
  }
}

onUnmounted(() => {
  isUnmounted = true
  fetchRepliesController?.abort()
})
</script>

<style scoped>
.comment-card {
  width: 100%;
}

.comment-menu {
  position: relative;
}

.menu-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border-radius: var(--radius-md);
  color: var(--surface-paper-ink-soft);
  transition:
    background var(--transition-fast),
    color var(--transition-fast);
}

.menu-btn:hover {
  background: color-mix(in srgb, var(--surface-paper-bg) 84%, rgba(255, 255, 255, 0.4));
  color: var(--surface-paper-ink);
}

.menu-dropdown {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: var(--spacing-1);
  min-width: 10rem;
  padding: var(--spacing-1);
  z-index: 2;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  width: 100%;
  padding: var(--spacing-2) var(--spacing-3);
  border-radius: var(--radius-md);
  font-size: var(--text-sm);
  color: var(--surface-paper-ink);
  transition: background var(--transition-fast);
}

.menu-item:hover {
  background: color-mix(in srgb, var(--surface-paper-bg) 82%, rgba(255, 255, 255, 0.44));
}

.menu-item.danger {
  color: var(--color-error);
}

.comment-content {
  display: grid;
  gap: var(--spacing-2);
}

.comment-copy {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--surface-paper-ink);
  white-space: pre-wrap;
  word-break: break-word;
}

.comment-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
  gap: var(--spacing-2);
}

.comment-gallery__item {
  display: block;
  overflow: hidden;
  border: 0.0625rem solid var(--surface-paper-border);
  border-radius: 1rem;
  background: color-mix(in srgb, var(--surface-paper-bg) 84%, rgba(255, 255, 255, 0.42));
}

.comment-gallery__image {
  display: block;
  inline-size: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
}

.reply-indicator {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: var(--spacing-1) var(--spacing-2);
  background: color-mix(in srgb, var(--surface-paper-bg) 86%, rgba(255, 255, 255, 0.4));
  border-radius: var(--radius-sm);
  font-size: var(--text-xs);
}

.reply-icon {
  color: var(--color-primary);
  font-weight: bold;
  font-size: var(--text-base);
}

.reply-label {
  color: var(--surface-paper-ink-soft);
}

.reply-to-user {
  color: var(--color-primary);
  font-weight: var(--font-medium);
}

.action-btn {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  min-block-size: 2rem;
  padding: 0.375rem 0.75rem;
  border-radius: 999rem;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  background: color-mix(in srgb, var(--ui-compat-surface-interactive) 88%, transparent);
  border: 1px solid color-mix(in srgb, var(--ui-compat-border) 72%, transparent);
  transition:
    background var(--transition-fast),
    color var(--transition-fast),
    border-color var(--transition-fast),
    opacity var(--transition-fast);
}

.action-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-compat-surface-interactive) 96%, transparent);
  color: var(--color-text-primary);
  border-color: color-mix(in srgb, var(--ui-compat-border) 90%, transparent);
}

.action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.action-btn.active {
  color: var(--color-primary);
}

.action-count {
  font-variant-numeric: tabular-nums;
}

.reply-form-wrapper {
  padding-top: 0.125rem;
}

.replies-section {
  display: grid;
  gap: 0.75rem;
}

.show-replies-btn {
  display: flex;
  justify-self: start;
  align-items: center;
  gap: var(--spacing-1);
  padding: var(--spacing-2);
  font-size: var(--text-sm);
  color: var(--color-primary);
  border-radius: var(--radius-md);
  transition: background var(--transition-fast);
}

.show-replies-btn:hover {
  background: color-mix(in srgb, var(--ui-compat-surface-interactive) 88%, transparent);
}

.show-replies-btn > svg {
  inline-size: 1em;
  block-size: 1em;
}

.show-replies-btn[aria-disabled='true'] {
  cursor: wait;
}

.show-replies-btn:focus-visible,
.reply-focus-anchor:focus,
.reply-status:focus {
  outline: 2px solid var(--color-text-primary);
  outline-offset: 0.125rem;
}

.reply-status {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}

.replies-list {
  display: grid;
  gap: var(--spacing-2);
}

.report-form {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
}

.report-label {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

@media (max-width: 768px) {
  .action-btn {
    padding-inline: 0.625rem;
  }
}
</style>
