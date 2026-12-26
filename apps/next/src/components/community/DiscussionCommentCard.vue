<template>
  <div :id="`comment-${comment.id}`" ref="commentAnchor" class="discussion-comment-card">
    <CommentItemShell
      class="discussion-comment-card__shell"
      :author="comment.user.username"
      :time="formatTime(comment.created_at)"
      :avatar-src="avatarUrl"
      :avatar-alt="comment.user.username"
      :avatar-fallback="avatarFallbackLabel"
      :is-reply="isReply"
    >
      <template #badges>
        <Badge v-if="isThreadOwner" variant="success" size="sm">
          {{ $t('comment.threadOwner') }}
        </Badge>
        <Badge v-if="comment.is_pinned" variant="warning" size="sm">
          {{ $t('comment.pinned') }}
        </Badge>
        <Badge v-if="comment.is_featured" variant="default" size="sm">
          {{ $t('comment.featured') }}
        </Badge>
      </template>

      <template #menu>
        <div v-click-outside="showMenu ? closeMenu : undefined" class="comment-menu">
          <button
            type="button"
            class="menu-btn"
            @click.stop="toggleMenu"
            :aria-label="$t('common.more')"
          >
            <AnimatedIcon name="sparkle" :fallback-icon="MoreHorizontal" size="md" />
          </button>
          <Transition name="dropdown">
            <div v-if="showMenu" class="menu-dropdown surface-paper-sketch" @click.stop>
              <button
                v-if="canDelete"
                type="button"
                class="menu-item danger"
                :disabled="isDeleting"
                @click="handleDelete"
              >
                <AnimatedIcon name="loading" :fallback-icon="Trash2" size="sm" />
                <span>{{ $t('common.delete') }}</span>
              </button>
              <button type="button" class="menu-item" @click="handleShare">
                <AnimatedIcon name="explore" :fallback-icon="Share2" size="sm" />
                <span>{{ $t('comment.share') }}</span>
              </button>
              <button type="button" class="menu-item" @click="openReportDialog">
                <AnimatedIcon name="sparkle" :fallback-icon="Flag" size="sm" />
                <span>{{ $t('comment.report') }}</span>
              </button>
            </div>
          </Transition>
        </div>
      </template>

      <div class="comment-content">
        <p class="comment-copy">{{ comment.content }}</p>
      </div>

      <template #actions>
        <button
          type="button"
          class="action-btn"
          :class="{ active: comment.is_liked }"
          :aria-label="comment.is_liked ? $t('profile.unlike') : $t('post.likes')"
          :aria-pressed="comment.is_liked"
          :disabled="!isAuthenticated || isLiking"
          @click="handleLike"
        >
          <AnimatedIcon
            name="heart"
            :fallback-icon="Heart"
            size="sm"
            :active="comment.is_liked ? true : false"
          />
          <span>{{ $t('post.likes') }}</span>
          <span v-if="likeCount > 0" class="action-count">{{ likeCount }}</span>
        </button>

        <button
          v-if="!closed"
          type="button"
          class="action-btn"
          :disabled="!isAuthenticated || !canReply"
          @click="handleReply"
        >
          <AnimatedIcon name="sparkle" :fallback-icon="MessageCircle" size="sm" />
          <span>{{ $t('comment.reply') }}</span>
        </button>
      </template>

      <template v-if="!closed" #reply>
        <Transition name="slide-down">
          <div v-if="showReplyForm" class="reply-form-wrapper">
            <DiscussionCommentForm
              ref="replyFormRef"
              :discussion-id="discussionId"
              :parent-id="replyParentId"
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
          (replyCount > 0 ||
            loadedRepliesCount > 0 ||
            canReadReplies ||
            isLoadingReplies ||
            replyFeedback)
        "
        #replies
      >
        <div class="replies-section">
          <Transition name="slide-down">
            <div v-if="showReplies && loadedRepliesCount > 0" ref="replyList" class="replies-list">
              <DiscussionCommentCard
                v-for="reply in comment.replies"
                :key="reply.id"
                :comment="reply"
                :discussion-id="discussionId"
                :closed="closed"
                v-bind="discussionAuthorId ? { discussionAuthorId } : {}"
                :is-reply="true"
                :depth="currentDepth + 1"
                :root-id="rootId || String(comment.id)"
                :class="{ 'reply-focus-anchor': reply.id === replyFocusId }"
                :tabindex="reply.id === replyFocusId ? -1 : undefined"
              />
            </div>
          </Transition>
          <button
            v-if="!showReplies || canReadReplies || isLoadingReplies"
            ref="repliesAction"
            type="button"
            :class="showReplies ? 'load-more-replies' : 'show-replies-btn'"
            :aria-disabled="isLoadingReplies || undefined"
            :aria-describedby="repliesFailed ? repliesStatusId : undefined"
            @click="handleRepliesAction"
          >
            <AnimatedIcon
              v-if="!showReplies"
              name="explore"
              :fallback-icon="ChevronDown"
              size="sm"
            />
            <span>{{ repliesActionLabel }}</span>
          </button>
          <div
            :id="repliesStatusId"
            ref="replyStatus"
            class="reply-status"
            :class="{ 'sr-only': !replyFeedback || replyFeedback === 'loaded' }"
            role="status"
            aria-atomic="true"
            :tabindex="replyFeedback === 'finished' ? -1 : undefined"
          >
            {{ replyStatusMessage }}
          </div>
        </div>
      </template>
    </CommentItemShell>

    <ConfirmDialog
      v-model:is-open="showDeleteDialog"
      :title="$t('comment.confirmDeleteTitle')"
      :message="$t('comment.confirmDeleteMessage')"
      :confirm-text="$t('common.delete')"
      variant="danger"
      @confirm="confirmDelete"
    />

    <Dialog v-model:isOpen="showReportDialog" :title="$t('comment.reportTitle')" size="sm">
      <div class="report-form">
        <label :for="`${reportFormId}-reason`" class="report-label">
          {{ $t('comment.reportReasonLabel') }}
        </label>
        <Select
          :id="`${reportFormId}-reason`"
          v-model="reportReason"
          size="sm"
          :aria-label="$t('comment.reportReasonLabel')"
        >
          <option value="spam">{{ $t('comment.reportReason.spam') }}</option>
          <option value="harassment">{{ $t('comment.reportReason.harassment') }}</option>
          <option value="inappropriate">{{ $t('comment.reportReason.inappropriate') }}</option>
          <option value="other">{{ $t('comment.reportReason.other') }}</option>
        </Select>

        <label :for="`${reportFormId}-description`" class="report-label">
          {{ $t('comment.reportDescriptionLabel') }}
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
          {{ $t('common.cancel') }}
        </Button>
        <Button size="sm" :loading="isSubmittingReport" @click="submitReport">
          {{ $t('comment.reportSubmit') }}
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import {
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
  MoreHorizontal,
  Trash2,
  Share2,
  Flag,
  ChevronDown,
} from '@lucide/vue'
import { useAuthStore, useToastStore } from '@/stores'
import { discussionService, type DiscussionComment, ApiError } from '@/api'
import { getAvatarFallbackLabel } from '@/utils/avatarPresentation'
import { getUserAvatarUrl } from '@/composables/useUserAvatar'
import { useAuthEntryAttempt } from '@/composables/useAuthEntryAttempt'
import { useSessionConfirmation } from '@/composables/useSessionConfirmation'
import { useCommentAnchor } from '@/composables/useCommentAnchor'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { formatRelativeTime } from '@/utils/date'
import { copyToClipboard } from '@/utils/modernAPIs'
import DiscussionCommentForm from './DiscussionCommentForm.vue'
import { discussionCommentTreeContextKey } from './discussionCommentTreeContext'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import Button from '@/components/ui/Button.vue'
import Textarea from '@/components/ui/Textarea.vue'
import Select from '@/components/ui/Select.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import Badge from '@/components/ui/Badge.vue'
import { CommentItemShell } from '@/components/comment/shared'

interface Props {
  comment: DiscussionComment
  discussionId: string
  discussionAuthorId?: string | undefined
  closed?: boolean
  isReply?: boolean
  depth?: number
  rootId?: string
}

const MAX_REPLY_DEPTH = 2
const MAX_NESTING_DEPTH = 1

const props = withDefaults(defineProps<Props>(), {
  isReply: false,
  depth: 0,
})

useCommentAnchor('discussion-detail', props.discussionId)

const { t } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const { user, isAuthenticated } = storeToRefs(authStore)
const discussionCommentTreeContext = inject(discussionCommentTreeContextKey, null)

const showMenu = ref(false)
const showReplyForm = ref(false)
const showReplies = ref(false)
const liking = useAuthEntryAttempt()
const isLiking = liking.busy
const isLoadingReplies = ref(false)
const repliesNextCursor = ref<string | null>(null)
const repliesCursorReady = ref(false)
const replyFeedback = ref<'failed' | 'loaded' | 'unchanged' | 'finished' | null>(null)
const repliesFailed = computed(() => replyFeedback.value === 'failed')
const replyFocusId = ref<string | null>(null)
const replyList = useTemplateRef<HTMLDivElement>('replyList')
const repliesAction = useTemplateRef<HTMLButtonElement>('repliesAction')
const replyStatus = useTemplateRef<HTMLDivElement>('replyStatus')
const repliesStatusId = `discussion-reply-status-${useId()}`
const seenReplyCursors = new Set<string>()
const deleting = useAuthEntryAttempt()
const isDeleting = deleting.busy
const reportFormId = `discussion-comment-report-${useId()}`
const showReportDialog = ref(false)
useUpdateBlocker(reportFormId, showReportDialog)
const reporting = useAuthEntryAttempt()
const isSubmittingReport = reporting.busy
const reportReason = ref('spam')
const reportDescription = ref('')
const reportDescriptionRevision = ref(0)
const replyFormRef = useTemplateRef<InstanceType<typeof DiscussionCommentForm>>('replyFormRef')
const repliesPageSize = 20
let fetchRepliesController: AbortController | null = null
let fetchRepliesToken = 0

watch(
  showReportDialog,
  (isOpen) => {
    if (!isOpen) reporting.cancel()
  },
  { flush: 'sync' }
)
function cancelCardActions() {
  showDeleteDialog.value = false
  liking.cancel()
  deleting.cancel()
  reporting.cancel()
}

watch([() => props.comment.id, () => props.discussionId, () => user.value?.id], cancelCardActions, {
  flush: 'sync',
})
onDeactivated(cancelCardActions)

watch(
  () => props.closed,
  (closed) => {
    if (closed) showReplyForm.value = false
  }
)

const currentDepth = computed(() => props.depth || 0)
const canReply = computed(() => currentDepth.value < MAX_REPLY_DEPTH)
const canShowNestedReplies = computed(() => currentDepth.value < MAX_NESTING_DEPTH)

const likeCount = computed(() => props.comment.like_count ?? props.comment.likes_count ?? 0)
const replyCount = computed(() => props.comment.reply_count ?? props.comment.replies_count ?? 0)
const loadedRepliesCount = computed(() => props.comment.replies?.length ?? 0)
const needsFirstReplyPage = computed(
  () => !repliesCursorReady.value && loadedRepliesCount.value < replyCount.value
)
const canReadReplies = computed(
  () => repliesFailed.value || needsFirstReplyPage.value || repliesNextCursor.value !== null
)
const repliesActionLabel = computed(() => {
  if (isLoadingReplies.value) return t('common.loading')
  if (repliesFailed.value) return t('common.retry')
  return showReplies.value
    ? t('comment.loadMoreReplies')
    : t('comment.showReplies', { count: replyCount.value })
})
const replyStatusMessage = computed(() => {
  if (isLoadingReplies.value) return t('common.loading')
  if (!replyFeedback.value) return ''
  if (repliesFailed.value) return t('comment.error.fetchRepliesFailed')
  if (replyFeedback.value === 'finished' && !loadedRepliesCount.value) {
    return t('comment.repliesPagination.empty')
  }
  return t(`comment.repliesPagination.${replyFeedback.value}`)
})

const replyParentId = computed(() => props.rootId || String(props.comment.id))

const avatarUrl = computed(() => getUserAvatarUrl(props.comment.user.avatar_url))

const avatarFallbackLabel = computed(() => getAvatarFallbackLabel(props.comment.user.username))

const isThreadOwner = computed(() => {
  if (!props.discussionAuthorId) return false
  return String(props.comment.user.id) === String(props.discussionAuthorId)
})

const isAdmin = computed(() => {
  return Boolean(user.value?.is_admin || user.value?.roles?.includes('admin'))
})

const canDelete = computed(() => {
  if (!isAuthenticated.value || !user.value) return false
  return isAdmin.value || String(user.value.id) === String(props.comment.user.id)
})
const showDeleteDialog = useSessionConfirmation(canDelete)

function formatTime(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

function abortFetchReplies() {
  fetchRepliesController?.abort()
  fetchRepliesController = null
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
  const commentId = String(props.comment.id)
  const wasLiked = props.comment.is_liked
  const config = { signal: attempt.signal, skipErrorToast: true }
  try {
    if (wasLiked) {
      await discussionService.unlikeComment(commentId, config)
    } else {
      await discussionService.likeComment(commentId, config)
    }
    if (!attempt.isCurrent()) return
    discussionCommentTreeContext?.onLikeUpdated({
      commentId,
      isLiked: !wasLiked,
      likeCount: wasLiked
        ? Math.max(0, likeCount.value - (props.comment.is_liked ? 1 : 0))
        : likeCount.value + (props.comment.is_liked ? 0 : 1),
    })
  } catch (err) {
    if (!attempt.isCurrent()) return
    if (err instanceof ApiError) {
      toastStore.error(err.message)
    } else {
      toastStore.error(t('comment.error.likeFailed'))
    }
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
      replyFormRef.value.setContent(`@${props.comment.user.username} `)
    }
    replyFormRef.value?.focus()
  })
}

function handleReplySubmitted(newComment: DiscussionComment) {
  showReplyForm.value = false
  showReplies.value = true
  discussionCommentTreeContext?.onReplySubmitted({
    parentId: replyParentId.value,
    comment: newComment,
  })
}

async function revealReplies() {
  const button = repliesAction.value
  const focusedButton = button?.ownerDocument.activeElement === button ? button : null
  const visibleIds = new Set(showReplies.value ? props.comment.replies?.map(({ id }) => id) : [])
  showReplies.value = true

  // The list merges local submissions and filters deleted replies before updating our props.
  await nextTick()
  const firstNew = props.comment.replies?.find(({ id }) => !visibleIds.has(id))
  replyFeedback.value = !repliesNextCursor.value ? 'finished' : firstNew ? 'loaded' : 'unchanged'
  if (!focusedButton || replyFeedback.value === 'unchanged') return

  replyFocusId.value = firstNew?.id ?? null
  await nextTick()
  const doc = focusedButton.ownerDocument
  if (doc.activeElement !== (focusedButton.isConnected ? focusedButton : doc.body)) return
  const anchor = replyList.value?.querySelector<HTMLElement>('.reply-focus-anchor')
  const target = anchor ?? replyStatus.value
  target?.focus()
}

async function handleRepliesAction() {
  if (isLoadingReplies.value) return
  if (canReadReplies.value) {
    await loadReplies()
  } else {
    await revealReplies()
  }
}

async function loadReplies() {
  const cursor = repliesNextCursor.value
  const controller = new AbortController()
  fetchRepliesController = controller
  const requestToken = ++fetchRepliesToken
  replyFeedback.value = null
  isLoadingReplies.value = true
  try {
    const res = await discussionService.getCommentReplies(
      String(props.comment.id),
      {
        limit: repliesPageSize,
        cursor,
        discussionId: props.discussionId,
      },
      {
        signal: controller.signal,
        skipErrorToast: true,
      }
    )
    if (controller.signal.aborted || requestToken !== fetchRepliesToken) return

    const next = res.has_more ? res.next_cursor : null
    if (res.has_more && (typeof next !== 'string' || !next.trim() || seenReplyCursors.has(next))) {
      throw new Error('Invalid discussion replies continuation cursor')
    }
    discussionCommentTreeContext?.onRepliesLoaded({
      commentId: String(props.comment.id),
      replies: res.items,
      append: cursor !== null,
    })
    repliesNextCursor.value = next ?? null
    if (next) seenReplyCursors.add(next)
    repliesCursorReady.value = true
  } catch (err) {
    if (controller.signal.aborted || isAbortError(err) || requestToken !== fetchRepliesToken) return
    replyFeedback.value = 'failed'
    return
  } finally {
    if (requestToken === fetchRepliesToken) {
      isLoadingReplies.value = false
      if (fetchRepliesController === controller) {
        fetchRepliesController = null
      }
    }
  }
  await revealReplies()
}

function handleDelete() {
  closeMenu()
  showDeleteDialog.value = true
}

async function confirmDelete() {
  if (!showDeleteDialog.value || isDeleting.value || !canDelete.value) return
  const attempt = deleting.begin()
  if (!attempt) return
  const commentId = String(props.comment.id)
  try {
    await discussionService.deleteComment(commentId, { signal: attempt.signal })
    if (!attempt.isCurrent()) return
    toastStore.success(t('comment.deleteSuccess'))
    discussionCommentTreeContext?.onDeleted(commentId)
  } catch (err) {
    if (!attempt.isCurrent()) return
    if (err instanceof ApiError) {
      toastStore.error(err.message)
    } else {
      toastStore.error(t('comment.error.deleteFailed'))
    }
  } finally {
    attempt.dispose()
  }
}

async function handleShare() {
  closeMenu()
  const url = `${window.location.origin}/community/discussions/${props.discussionId}#comment-${props.comment.id}`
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
    await discussionService.reportComment(String(props.comment.id), reason, description, {
      signal: attempt.signal,
      skipErrorToast: true,
    })
    if (!attempt.isCurrent()) return
    toastStore.success(t('comment.reportSubmitted'))
    if (
      reportReason.value === reason &&
      reportDescription.value === description &&
      reportDescriptionRevision.value === descriptionRevision
    ) {
      showReportDialog.value = false
      reportDescription.value = ''
    }
  } catch (err) {
    if (!attempt.isCurrent()) return
    if (err instanceof ApiError) {
      toastStore.error(err.message)
    } else {
      toastStore.error(t('comment.error.reportFailed'))
    }
  } finally {
    attempt.dispose()
  }
}

onUnmounted(abortFetchReplies)
</script>

<style scoped>
.discussion-comment-card {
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

.show-replies-btn:focus-visible,
.load-more-replies:focus-visible,
.reply-focus-anchor:focus,
.reply-status:focus {
  outline: 2px solid var(--color-text-primary);
  outline-offset: 0.125rem;
}

.reply-status {
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}

.replies-list {
  display: grid;
  gap: var(--spacing-2);
}

.load-more-replies {
  margin-top: var(--spacing-2);
  align-self: flex-start;
  font-size: var(--text-xs);
  color: var(--color-primary);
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
