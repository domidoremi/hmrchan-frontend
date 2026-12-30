<template>
  <div :id="`comment-${comment.id}`" class="discussion-comment-card">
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
        <Badge v-if="sharedPreview" variant="secondary" size="sm">{{
          $t('comment.sharedPreview')
        }}</Badge>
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

      <template v-if="!sharedPreview" #menu>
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
                :disabled="pendingActions.has('delete')"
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
        <div class="comment-delete-status" :class="{ 'sr-only': !isDeleting }" role="status">
          {{ isDeleting ? $t('common.loading') : '' }}
        </div>
      </div>

      <template v-if="!sharedPreview" #actions>
        <button
          type="button"
          class="action-btn"
          :class="{ active: comment.is_liked }"
          :aria-label="comment.is_liked ? $t('profile.unlike') : $t('post.likes')"
          :aria-pressed="comment.is_liked"
          :aria-disabled="pendingActions.has('like') || undefined"
          :disabled="!isAuthenticated"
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
          v-if="!discussionCommentTreeContext?.closed"
          ref="replyButton"
          type="button"
          class="action-btn"
          :disabled="!isAuthenticated || !canReply"
          :aria-expanded="showReplyForm"
          @click="handleReply"
        >
          <AnimatedIcon name="sparkle" :fallback-icon="MessageCircle" size="sm" />
          <span>{{ $t('comment.reply') }}</span>
        </button>
      </template>

      <template v-if="!sharedPreview" #reply>
        <Transition name="slide-down">
          <div v-if="showReplyForm" ref="replyWrapper" class="reply-form-wrapper">
            <DiscussionCommentForm
              ref="replyFormRef"
              :discussion-id="discussionId"
              :parent-id="replyParentId"
              :reply-to-id="comment.id"
              :reply-to-username="comment.user.username"
              @cancel="closeReplyForm"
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
            <div
              v-show="showReplies && loadedRepliesCount > 0"
              :id="replyListId"
              ref="replyList"
              class="replies-list"
            >
              <template v-if="showReplies">
                <DiscussionCommentCard
                  v-for="reply in comment.replies"
                  :key="reply.id"
                  :comment="reply"
                  :discussion-id="discussionId"
                  v-bind="discussionAuthorId ? { discussionAuthorId } : {}"
                  :is-reply="true"
                  :depth="currentDepth + 1"
                  :root-id="rootId || String(comment.id)"
                  :class="{ 'reply-focus-anchor': reply.id === replyFocusId }"
                  :tabindex="reply.id === replyFocusId ? -1 : undefined"
                />
              </template>
            </div>
          </Transition>
          <button
            v-if="!showReplies || canReadReplies || isLoadingReplies"
            ref="repliesAction"
            type="button"
            :class="showReplies ? 'load-more-replies' : 'show-replies-btn'"
            :aria-controls="replyListId"
            :aria-expanded="!showReplies ? false : undefined"
            :aria-disabled="isLoadingReplies || undefined"
            :aria-describedby="replyFeedback === 'failed' ? repliesStatusId : undefined"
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
          <p
            :id="repliesStatusId"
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
      :title="$t('comment.confirmDeleteTitle')"
      :message="$t('comment.confirmDeleteMessage')"
      :confirm-text="$t('common.delete')"
      variant="danger"
      @confirm="confirmDelete"
    />

    <Dialog v-model:isOpen="showReportDialog" :title="$t('comment.reportTitle')" size="sm">
      <div class="report-form">
        <label :for="`${reportFormId}-reason`" class="report-label">{{
          $t('comment.reportReasonLabel')
        }}</label>
        <Select
          :id="`${reportFormId}-reason`"
          v-model="reportReason"
          size="sm"
          :disabled="isSubmittingReport"
        >
          <option value="spam">{{ $t('comment.reportReason.spam') }}</option>
          <option value="harassment">{{ $t('comment.reportReason.harassment') }}</option>
          <option value="inappropriate">{{ $t('comment.reportReason.inappropriate') }}</option>
          <option value="other">{{ $t('comment.reportReason.other') }}</option>
        </Select>

        <label :for="`${reportFormId}-description`" class="report-label">{{
          $t('comment.reportDescriptionLabel')
        }}</label>
        <Textarea
          :id="`${reportFormId}-description`"
          v-model="reportDescription"
          size="sm"
          :disabled="isSubmittingReport"
          :maxlength="200"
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
  onDeactivated,
  onUnmounted,
  shallowReactive,
  useId,
  watch,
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
import { formatRelativeTime } from '@/utils/date'
import { copyToClipboard } from '@/utils/modernAPIs'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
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
import { useReplyExpansion } from '@/components/comment/shared/useReplyExpansion'
import { useReplyForm } from '@/components/comment/shared/useReplyForm'
import { useReplyPaginationFeedback } from '@/components/comment/shared/useReplyPaginationFeedback'

interface Props {
  comment: DiscussionComment
  discussionId: string
  discussionAuthorId?: string | undefined
  sharedPreview?: boolean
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

const { t } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const { user, isAuthenticated } = storeToRefs(authStore)
const discussionCommentTreeContext = inject(discussionCommentTreeContextKey, null)

const showMenu = ref(false)
const pendingActions = shallowReactive(new Map<'like' | 'delete', AbortController>())
const { showReplyForm, openReplyForm, closeReplyForm } = useReplyForm()
const currentDepth = computed(() => props.depth || 0)
const canReply = computed(() => currentDepth.value < MAX_REPLY_DEPTH)
const canShowNestedReplies = computed(
  () => !props.sharedPreview && currentDepth.value < MAX_NESTING_DEPTH
)
const showReplies = useReplyExpansion(
  'discussion-detail',
  () => props.discussionId,
  () => (canShowNestedReplies.value ? props.comment.replies : undefined)
)
const loadedRepliesCount = computed(() => props.comment.replies?.length ?? 0)
const {
  isLoadingReplies,
  replyFeedback,
  replyFocusId,
  showReplyStatus,
  replyStatusMessage,
  moveReplyFocus,
} = useReplyPaginationFeedback(loadedRepliesCount)
const repliesNextCursor = ref<string | null>(null)
const repliesCursorReady = ref(false)
const replyListId = `discussion-replies-${useId()}`
const repliesStatusId = `${replyListId}-status`
const seenReplyCursors = new Set<string>()
const showDeleteDialog = ref(false)
const isDeleting = computed(() => pendingActions.has('delete'))
const showReportDialog = ref(false)
const reportFormId = `discussion-comment-report-${useId()}`
const isSubmittingReport = ref(false)
const reportReason = ref('spam')
const reportDescription = ref('')
const repliesPageSize = 20
let fetchRepliesController: AbortController | null = null
let fetchRepliesToken = 0
let reportController: AbortController | null = null

function cancelPendingActions() {
  for (const controller of pendingActions.values()) controller.abort()
  pendingActions.clear()
}

function cancelReportSubmission() {
  reportController?.abort()
  reportController = null
  isSubmittingReport.value = false
}

watch(
  showReportDialog,
  (isOpen) => {
    if (!isOpen) cancelReportSubmission()
  },
  { flush: 'sync' }
)

function resetPendingActions() {
  cancelPendingActions()
  abortFetchReplies()
  isLoadingReplies.value = false
  showDeleteDialog.value = false
  resetReportDialog()
}

watch(
  [() => props.comment.id, () => props.discussionId, () => user.value?.id, isAuthenticated],
  resetPendingActions,
  { flush: 'sync' }
)
const stopSessionObservation = subscribeAuthSessionScope(resetPendingActions)
onDeactivated(resetPendingActions)

const likeCount = computed(() => props.comment.like_count ?? props.comment.likes_count ?? 0)
const replyCount = computed(() => props.comment.reply_count ?? props.comment.replies_count ?? 0)
const needsFirstReplyPage = computed(
  () => !repliesCursorReady.value && loadedRepliesCount.value < replyCount.value
)
const canReadReplies = computed(
  () =>
    replyFeedback.value === 'failed' ||
    needsFirstReplyPage.value ||
    repliesNextCursor.value !== null
)
const repliesActionLabel = computed(() => {
  if (isLoadingReplies.value) return t('common.loading')
  if (replyFeedback.value === 'failed') return t('common.retry')
  return showReplies.value
    ? t('comment.loadMoreReplies')
    : t('comment.showReplies', { count: replyCount.value })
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
  if (!isAuthenticated.value) {
    toastStore.warning(t('comment.loginRequired'))
    return
  }

  if (pendingActions.has('like')) return
  const commentId = props.comment.id
  const isLiked = !props.comment.is_liked
  const action = isLiked ? 'likeComment' : 'unlikeComment'
  const controller = new AbortController()
  pendingActions.set('like', controller)
  try {
    await discussionService[action](commentId, { skipErrorToast: true })
    if (controller.signal.aborted) return
    discussionCommentTreeContext?.onLikeUpdated({
      commentId,
      isLiked,
      likeCount:
        props.comment.is_liked === isLiked
          ? likeCount.value
          : isLiked
            ? likeCount.value + 1
            : Math.max(0, likeCount.value - 1),
    })
  } catch (err) {
    if (controller.signal.aborted) return
    toastStore.error(err instanceof ApiError ? err.message : t('comment.error.likeFailed'))
  } finally {
    if (pendingActions.get('like') === controller) pendingActions.delete('like')
  }
}

function handleReply() {
  if (!isAuthenticated.value) {
    toastStore.warning(t('comment.loginRequired'))
    return
  }

  openReplyForm(props.depth > 0 ? props.comment.user.username : undefined)
}

function handleReplySubmitted(newComment: DiscussionComment) {
  closeReplyForm()
  showReplies.value = true
  discussionCommentTreeContext?.onReplySubmitted({
    parentId: replyParentId.value,
    comment: newComment,
  })
}

async function handleRepliesAction() {
  if (isLoadingReplies.value) return
  if (canReadReplies.value) {
    await loadReplies()
  } else {
    showReplies.value = true
    await moveReplyFocus(props.comment.replies?.[0]?.id ?? null)
  }
}

async function loadReplies() {
  const cursor = repliesNextCursor.value
  const controller = new AbortController()
  fetchRepliesController = controller
  const requestToken = ++fetchRepliesToken
  replyFeedback.value = null
  isLoadingReplies.value = true
  let focusId: string | null
  try {
    const res = await discussionService.getCommentReplies(
      String(props.comment.id),
      {
        limit: repliesPageSize,
        cursor,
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
    const firstAddedId =
      discussionCommentTreeContext?.onRepliesLoaded({
        commentId: String(props.comment.id),
        replies: res.items,
        append: cursor !== null,
      }) ?? null
    focusId = showReplies.value ? firstAddedId : (res.items[0]?.id ?? null)
    replyFeedback.value = !next ? 'finished' : focusId ? 'loaded' : 'unchanged'
    repliesNextCursor.value = next ?? null
    if (next) seenReplyCursors.add(next)
    repliesCursorReady.value = true
    showReplies.value = true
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
  await moveReplyFocus(focusId)
}

function handleDelete() {
  if (!canDelete.value || pendingActions.has('delete')) return
  closeMenu()
  showDeleteDialog.value = true
}

async function confirmDelete() {
  if (!showDeleteDialog.value || !canDelete.value || pendingActions.has('delete')) return
  const commentId = props.comment.id
  const controller = new AbortController()
  pendingActions.set('delete', controller)
  try {
    await discussionService.deleteComment(commentId, {
      skipErrorToast: true,
    })
    if (controller.signal.aborted) return
    toastStore.success(t('comment.deleteSuccess'))
    discussionCommentTreeContext?.onDeleted(commentId)
  } catch (err) {
    if (controller.signal.aborted) return
    toastStore.error(err instanceof ApiError ? err.message : t('comment.error.deleteFailed'))
  } finally {
    if (pendingActions.get('delete') === controller) {
      pendingActions.delete('delete')
      showDeleteDialog.value = false
    }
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

function resetReportDialog() {
  cancelReportSubmission()
  showReportDialog.value = false
  reportReason.value = 'spam'
  reportDescription.value = ''
}

async function submitReport() {
  if (!showReportDialog.value || !reportReason.value || isSubmittingReport.value) return
  const controller = new AbortController()
  reportController = controller
  isSubmittingReport.value = true
  try {
    await discussionService.reportComment(
      String(props.comment.id),
      reportReason.value,
      reportDescription.value,
      { skipErrorToast: true }
    )
    if (controller.signal.aborted) return
    toastStore.success(t('comment.reportSubmitted'))
    resetReportDialog()
  } catch (err) {
    if (controller.signal.aborted) return
    if (err instanceof ApiError) {
      toastStore.error(err.message)
    } else {
      toastStore.error(t('comment.error.reportFailed'))
    }
  } finally {
    if (reportController === controller) {
      reportController = null
      isSubmittingReport.value = false
    }
  }
}

onUnmounted(() => {
  stopSessionObservation()
  resetPendingActions()
})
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

.menu-item:not(:disabled):hover {
  background: color-mix(in srgb, var(--surface-paper-bg) 82%, rgba(255, 255, 255, 0.44));
}

.menu-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.menu-item.danger {
  color: var(--color-error);
}

.comment-content {
  display: grid;
  gap: var(--spacing-2);
}

.comment-delete-status {
  font-size: var(--text-sm);
  color: var(--surface-paper-ink-soft);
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
