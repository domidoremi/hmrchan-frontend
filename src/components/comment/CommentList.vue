<template>
  <section
    ref="commentSection"
    class="comment-section surface-paper-sketch analog-dot-grid"
    :class="{ 'comment-section--guest': !isAuthenticated }"
  >
    <CommentThreadHeader :title="t('comment.title')" :count="isReady ? commentsCount : null">
      <template #actions>
        <ControlGroup v-if="showSort" class="comment-sort">
          <ControlButton
            v-for="option in sortOptions"
            :key="option.value"
            class="sort-btn"
            size="compact"
            :pressed="currentSort === option.value"
            @click="changeSort(option.value)"
          >
            {{ option.label }}
          </ControlButton>
        </ControlGroup>
      </template>
    </CommentThreadHeader>

    <!-- Comment Form -->
    <div :class="{ 'comment-form-centered': isEmpty }">
      <CommentForm :post-id="postId" @submitted="handleCommentAdded" />
    </div>

    <!-- Comments List -->
    <div
      class="comment-read-feedback"
      :class="{
        'empty-state': showEmptyState,
        'sr-only': isReady && !showEmptyState,
      }"
    >
      <div v-if="isLoading" class="spinner" aria-hidden="true" />
      <AnimatedIcon
        v-else-if="showEmptyState"
        name="explore"
        :fallback-icon="MessageSquare"
        size="xl"
        class="empty-icon"
        aria-hidden="true"
      />
      <p
        :id="readStatusId"
        ref="readStatus"
        class="comment-read-status"
        role="status"
        aria-atomic="true"
        :tabindex="showEmptyState ? -1 : undefined"
      >
        {{ t(readStatusKey) }}
      </p>
      <ControlButton
        v-if="readState === 'failed' || readState === 'retrying'"
        ref="retryControl"
        class="comment-read-retry"
        :aria-describedby="readStatusId"
        :aria-disabled="isLoading || undefined"
        @click="retryComments"
      >
        <template #start><RefreshCw aria-hidden="true" /></template>
        {{ t('common.retry') }}
      </ControlButton>
    </div>

    <CommentCard
      v-if="isReady && preview"
      :key="preview.id"
      class="linked-comment-preview"
      :comment="preview"
      :post-id="postId"
      shared-preview
    />
    <p v-else-if="isReady && unavailableId" :id="`comment-${unavailableId}`" role="status">
      {{ t('comment.sharedUnavailable') }}
    </p>

    <TransitionGroup v-if="isReady && !isEmpty" name="list" tag="div" class="comments-list">
      <CommentCard
        v-for="(comment, index) in comments"
        :key="comment.id"
        :comment="comment"
        :post-id="props.postId"
        :class="{
          'comment-read-anchor': index === 0,
          'comment-page-anchor': comment.id === pageAnchorId,
        }"
        :tabindex="index === 0 || comment.id === pageAnchorId ? -1 : undefined"
      />
    </TransitionGroup>

    <div v-if="hasMore || pageState" class="comment-page-footer">
      <ControlButton
        v-if="hasMore || isLoadingMore"
        ref="loadMoreControl"
        class="load-more-btn"
        :aria-disabled="isLoadingMore || undefined"
        :aria-describedby="pageState === 'failed' ? pageStatusId : undefined"
        @click="loadMore"
      >
        <template #start>
          <RefreshCw v-if="pageState === 'failed'" aria-hidden="true" />
          <ChevronDown v-else aria-hidden="true" />
        </template>
        {{ t(loadMoreLabel) }}
      </ControlButton>
      <p
        :id="pageStatusId"
        ref="pageStatus"
        class="comment-page-status"
        :class="{ 'sr-only': !showPageStatus }"
        role="status"
        aria-atomic="true"
        :tabindex="pageState === 'finished' ? -1 : undefined"
      >
        {{ pageStatusKey ? t(pageStatusKey) : '' }}
      </p>
    </div>

    <ConfirmDialog
      :is-open="!!leaveDecision"
      variant="warning"
      :title="t('spatial.draftFailed')"
      :message="t('comment.discardDraftWarning')"
      :confirm-text="t('comment.discardDraftAndLeave')"
      @cancel="settleLeave(false)"
      @confirm="settleLeave(true)"
    />
  </section>
</template>

<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onScopeDispose,
  provide,
  ref,
  shallowReactive,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from 'vue'
import { routerKey } from 'vue-router'
import { defaultWindow, useEventListener } from '@vueuse/core'
import { ChevronDown, MessageSquare, RefreshCw } from '@lucide/vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useAuthStore, useCommentsStore } from '@/stores'
import { commentService } from '@/api/commentService'
import { cancelPendingCommentScroll } from '@/router/commentAnchor'
import { listenForScrollIntent } from '@/router/scrollIntent'
import { getPreferredScrollBehavior } from '@/utils/performance'
import { useLinkedCommentPreview } from './shared/useLinkedCommentPreview'
import type { Comment } from '@/types'
import CommentCard from './CommentCard.vue'
import CommentForm from './CommentForm.vue'
import { commentTreeContextKey } from './commentTreeContext'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import ControlButton from '@/components/appearance/ControlButton.vue'
import ControlGroup from '@/components/appearance/ControlGroup.vue'
import CommentThreadHeader from '@/components/comment/shared/CommentThreadHeader.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'

interface Props {
  postId: string
}

const props = defineProps<Props>()

const commentsStore = useCommentsStore()
const authStore = useAuthStore()
const { t } = useI18n()
const { isAuthenticated } = storeToRefs(authStore)

const draftChecks = shallowReactive(new Set<() => boolean>())
const hasDraft = computed(() => [...draftChecks].some((check) => check()))
const leaveDecision = shallowRef<(allow: boolean) => void>()
let pendingLeave: Promise<boolean> | undefined

function settleLeave(allow: boolean) {
  leaveDecision.value?.(allow)
  leaveDecision.value = undefined
  pendingLeave = undefined
}

const removeLeaveGuard = inject(routerKey, null)?.beforeResolve((to, from) => {
  if (from.name !== 'post-detail' || from.params['id'] !== props.postId) return
  if (
    !hasDraft.value ||
    (to.name === from.name && to.params['id'] === props.postId) ||
    to.name === 'login' ||
    to.name === 'session-unavailable'
  ) {
    settleLeave(true)
    return
  }
  pendingLeave ??= new Promise<boolean>((resolve) => {
    leaveDecision.value = resolve
  })
  return pendingLeave
})

watch(hasDraft, (dirty) => {
  if (!dirty) settleLeave(true)
})

useEventListener(
  () => (hasDraft.value ? defaultWindow : null),
  'beforeunload',
  (event) => event.preventDefault()
)

onScopeDispose(() => {
  removeLeaveGuard?.()
  settleLeave(false)
})

const currentSort = ref<'newest' | 'oldest' | 'popular'>('popular')
const readState = ref<'loading' | 'retrying' | 'failed' | 'ready'>('loading')
const pageState = ref<'loading' | 'failed' | 'loaded' | 'unchanged' | 'finished' | null>(null)
const pageAnchorId = ref<string | null>(null)
const retryVersion = ref(0)
const keepSortControls = ref(false)
const readStatusId = `post-comments-${useId()}`
const pageStatusId = `${readStatusId}-page`
const commentSection = useTemplateRef<HTMLElement>('commentSection')
const readStatus = useTemplateRef<HTMLParagraphElement>('readStatus')
const retryControl = useTemplateRef<InstanceType<typeof ControlButton>>('retryControl')
const pageStatus = useTemplateRef<HTMLParagraphElement>('pageStatus')
const loadMoreControl = useTemplateRef<InstanceType<typeof ControlButton>>('loadMoreControl')
let readSignal: AbortSignal | undefined

const sortOptions = computed(() => [
  { value: 'newest' as const, label: t('comment.sort.newest') },
  { value: 'popular' as const, label: t('comment.sort.popular') },
  { value: 'oldest' as const, label: t('comment.sort.oldest') },
])

const comments = computed<Comment[]>(() => {
  return commentsStore.getCommentsByPostId(props.postId)
})

const commentsCount = computed(() => {
  return commentsStore.getCommentsCount(props.postId)
})

const isLoading = computed(() => readState.value === 'loading' || readState.value === 'retrying')
const isReady = computed(() => readState.value === 'ready')
const { linkedId, inList, preview, unavailableId } = useLinkedCommentPreview({
  routeName: 'post-detail',
  resourceId: () => props.postId,
  viewerId: () => authStore.user?.id,
  ready: () => isReady.value,
  comments: () => comments.value,
  async load(postId, id, signal) {
    const response = await commentService.getCommentThread(id, { signal, skipErrorToast: true })
    return response.post_id === postId ? response : null
  },
})
const isEmpty = computed(() => isReady.value && comments.value.length === 0)
const showEmptyState = computed(() => isEmpty.value && !preview.value)
const showSort = computed(() => keepSortControls.value || (isReady.value && !isEmpty.value))
const hasMore = computed(
  () =>
    isReady.value && Boolean(commentsStore.getNextCommentsCursor(props.postId, currentSort.value))
)
const isLoadingMore = computed(() => pageState.value === 'loading')
const showPageStatus = computed(
  () =>
    pageState.value === 'failed' ||
    pageState.value === 'unchanged' ||
    pageState.value === 'finished'
)
const loadMoreLabel = computed(() => {
  if (isLoadingMore.value) return 'common.loadingMore'
  return pageState.value === 'failed' ? 'common.retry' : 'common.viewMore'
})
const pageStatusKey = computed(() => {
  switch (pageState.value) {
    case 'loading':
      return 'common.loadingMore'
    case 'failed':
      return 'comment.pagination.failed'
    case 'loaded':
      return 'comment.loaded'
    case 'unchanged':
      return 'comment.pagination.unchanged'
    case 'finished':
      return 'comment.pagination.finished'
    default:
      return null
  }
})
const readStatusKey = computed(() => {
  if (isLoading.value) return 'common.loading'
  if (readState.value === 'failed') return 'comment.error.fetchFailed'
  return showEmptyState.value ? 'comment.empty' : 'comment.loaded'
})

function retryComments() {
  if (readState.value !== 'failed') return
  readState.value = 'retrying'
  retryVersion.value += 1
}

function changeSort(sort: 'newest' | 'oldest' | 'popular') {
  currentSort.value = sort
}

function handleCommentAdded() {}

function handleReplySubmitted() {}

function handleDeleted() {}

provide(commentTreeContextKey, {
  get readSignal() {
    return readSignal
  },
  onDeleted: handleDeleted,
  onReplySubmitted: handleReplySubmitted,
  registerDraft(check) {
    draftChecks.add(check)
    return () => draftChecks.delete(check)
  },
})

async function loadMore() {
  const signal = readSignal
  if (!signal || signal.aborted || !hasMore.value || isLoadingMore.value) return

  pageState.value = 'loading'
  const result = await commentsStore.loadMoreComments(props.postId, currentSort.value, { signal })
  if (signal.aborted) return
  if (!result.success) {
    pageState.value = result.error === 'aborted' ? null : 'failed'
    return
  }
  const hasNextPage = hasMore.value
  const firstAddedId = result.firstAddedId ?? null
  const button = loadMoreControl.value?.$el as HTMLButtonElement | undefined
  const doc = button?.ownerDocument
  pageState.value = hasNextPage ? (firstAddedId ? 'loaded' : 'unchanged') : 'finished'
  if (!doc || doc.activeElement !== button || (hasNextPage && !firstAddedId)) return

  pageAnchorId.value = firstAddedId
  await nextTick()
  // The final page removes the button; earlier pages leave it in place.
  if (signal.aborted || doc.activeElement !== (hasNextPage ? button : doc.body)) return
  const anchor = commentSection.value?.querySelector<HTMLElement>('.comment-page-anchor')
  const target = anchor ?? (hasNextPage ? null : pageStatus.value)
  target?.focus()
}

watch(
  [() => props.postId, currentSort, () => commentsStore.commentReadVersion, retryVersion],
  async ([postId, sort, version, retry], previous, onCleanup) => {
    const sameScope = postId === previous[0] && version === previous[2]
    const isRetry = sameScope && sort === previous[1] && retry !== previous[3]
    keepSortControls.value = sameScope && showSort.value
    readState.value = isRetry ? 'retrying' : 'loading'
    pageState.value = null
    pageAnchorId.value = null

    const controller = new AbortController()
    const { signal } = controller
    readSignal = signal
    const retryId = isRetry ? linkedId.value : null
    let scrollIntent = false
    let changedLink = false
    const stopListening = retryId ? listenForScrollIntent(() => (scrollIntent = true)) : undefined
    const stopWatchingLink = retryId
      ? watch(linkedId, () => (changedLink = true), { flush: 'sync' })
      : undefined
    onCleanup(() => {
      controller.abort()
      stopListening?.()
      stopWatchingLink?.()
    })
    const result = await commentsStore.fetchComments(postId, sort, { signal })
    stopListening?.()
    stopWatchingLink?.()
    if (signal.aborted) return

    if (!result.success) {
      readState.value = 'failed'
      return
    }

    const button = isRetry ? (retryControl.value?.$el as HTMLButtonElement | undefined) : undefined
    const doc = button?.ownerDocument
    const hadRetryFocus = doc && doc.activeElement === button
    const restoreLink = retryId !== null && !changedLink && inList.value
    if (restoreLink) cancelPendingCommentScroll()
    readState.value = 'ready'
    if (!doc || (!hadRetryFocus && !restoreLink)) return

    // The retry button disappears on success; only replace focus lost to that removal.
    await nextTick()
    if (signal.aborted || doc.activeElement !== doc.body) return
    if (retryId && (scrollIntent || changedLink || linkedId.value !== retryId)) return
    if (restoreLink) {
      const linked = doc.getElementById(`comment-${retryId}`)
      if (linked && commentSection.value?.contains(linked)) {
        if (hadRetryFocus) {
          if (!linked.hasAttribute('tabindex')) linked.tabIndex = -1
          linked.focus({ preventScroll: true })
        }
        linked.scrollIntoView({ behavior: getPreferredScrollBehavior() })
        return
      }
    }
    if (!hadRetryFocus) return
    const anchor = commentSection.value?.querySelector<HTMLElement>('.comment-read-anchor')
    const target = anchor ?? readStatus.value
    target?.focus()
  },
  { immediate: true }
)
</script>

<style scoped>
.comment-section {
  display: grid;
  gap: var(--spacing-5);
  padding: clamp(1rem, 2.5vw, 1.35rem);
  min-height: 12.5rem;
  border-radius: clamp(1.1rem, 2vw, 1.35rem);
  border: 1px solid color-mix(in srgb, var(--ui-compat-border) 80%, transparent);
  background: color-mix(in srgb, var(--ui-compat-surface-elevated) 96%, transparent);
  box-shadow: 0 1rem 2.75rem rgba(15, 23, 42, 0.06);
}

.comment-section--guest {
  background: color-mix(in srgb, var(--surface-paper-bg) 84%, rgba(255, 255, 255, 0.3));
}

.comment-form-centered {
  inline-size: 100%;
  max-inline-size: min(100%, 42rem);
  margin-inline: auto;
}

.comment-sort {
  display: flex;
  gap: var(--spacing-1);
}

.list-enter-active,
.list-leave-active,
.list-move {
  transition:
    opacity 220ms ease,
    transform 220ms ease;
}

.list-enter-from,
.list-leave-to {
  opacity: 0;
  transform: translateY(0.35rem) scale(0.98);
}

.sort-btn.page-control {
  box-shadow: none;
}

.sort-btn.page-control:hover,
.sort-btn.page-control:focus-visible {
  background: var(--glass-bg);
  color: var(--color-text-primary);
}

.sort-btn.page-control--active,
.sort-btn[aria-pressed='true'] {
  background: var(--color-primary);
  color: var(--color-on-primary);
  border-color: transparent;
}

.comment-read-feedback {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-8);
  color: var(--color-text-secondary);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  padding: var(--spacing-8) var(--spacing-6);
  text-align: center;
  border-radius: var(--radius-lg);
  border: 1px dashed var(--glass-border);
  background: linear-gradient(
    135deg,
    rgba(var(--color-primary-rgb), 0.08),
    rgba(var(--color-secondary-rgb), 0.04)
  );
  min-height: 13.75rem;
}

@media (max-width: 768px) {
  .empty-state {
    padding: var(--spacing-7) var(--spacing-4);
    min-height: 11.25rem;
  }
}

.comment-read-status {
  margin: 0;
}

.empty-state .comment-read-status {
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-text-primary);
}

.empty-icon {
  color: var(--color-text-tertiary);
  opacity: 0.5;
}

.comment-read-retry[aria-disabled='true'],
.load-more-btn[aria-disabled='true'] {
  cursor: wait;
}

.comment-read-retry:focus-visible,
.sort-btn.page-control:focus-visible,
.load-more-btn:focus-visible,
.comment-read-status:focus,
.comment-read-anchor:focus,
:deep(.comment-card:focus),
.comment-page-status:focus,
.comment-page-anchor:focus {
  outline: 2px solid var(--color-text-primary);
  outline-offset: 0.125rem;
}

.empty-hint {
  font-size: var(--text-sm);
  color: var(--color-text-tertiary);
}

.comments-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
}

.comment-page-footer {
  display: grid;
  gap: var(--spacing-2);
  margin-block-start: var(--spacing-4);
  text-align: center;
}

.comment-page-status {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}

.load-more-btn {
  inline-size: 100%;
  justify-content: center;
}
</style>
