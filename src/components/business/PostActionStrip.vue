<template>
  <div class="post-action-strip" :class="`post-action-strip--${variant}`">
    <span v-if="subtitlesAvailable" class="subtitles-pill" :title="t('post.subtitlesAvailable')">
      CC
      <span v-if="showLabels" class="subtitles-pill__text">
        {{ t('post.subtitlesAvailable') }}
      </span>
      <span v-else class="sr-only">
        {{ t('post.subtitlesAvailable') }}
      </span>
    </span>

    <template v-for="link in normalizedExternalLinks" :key="`${link.platform}:${link.url}`">
      <a :href="link.url" target="_blank" rel="noopener noreferrer" class="action-btn">
        <ExternalLink :size="18" aria-hidden="true" />
        <span>{{ externalLinkLabel(link.platform) }}</span>
      </a>

      <RouterLink
        v-if="link.target_post_id"
        v-slot="{ href, navigate }"
        :to="`/post/${link.target_post_id}`"
        custom
      >
        <a
          :href="href"
          class="action-btn"
          @click="navigateToLinkedPost($event, link.target_post_id, navigate)"
        >
          <MessagesSquare :size="18" aria-hidden="true" />
          <span>{{ t('post.viewLinkedPost') }}</span>
        </a>
      </RouterLink>
    </template>

    <button
      v-if="showFavorite"
      type="button"
      class="action-btn"
      :class="{ active: isFavorited, 'action-btn--status': needsFavoriteCheck }"
      :disabled="!canCheckFavorite || isFavoriteLoading"
      :aria-label="favoriteLabel"
      :title="queuedFavorite ? favoriteLabel : undefined"
      :aria-busy="isFavoriteLoading"
      :aria-pressed="favoriteStatus"
      @click="toggleFavorite"
    >
      <Clock3 v-if="queuedFavorite && !isFavoriteLoading" :size="18" aria-hidden="true" />
      <RefreshCw v-else-if="needsFavoriteCheck" :size="18" aria-hidden="true" />
      <AnimatedIcon v-else name="heart" :fallback-icon="Bookmark" size="md" :active="isFavorited" />
      <span :class="{ 'sr-only': !showLabels }">{{ favoriteLabel }}</span>
    </button>

    <button
      v-if="showShare"
      type="button"
      class="action-btn"
      :aria-label="t('post.share')"
      @click="sharePost"
    >
      <AnimatedIcon name="explore" :fallback-icon="Share2" size="md" />
      <span v-if="showLabels">{{ t('post.share') }}</span>
      <span v-else class="sr-only">{{ t('post.share') }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Bookmark, Clock3, ExternalLink, MessagesSquare, RefreshCw, Share2 } from '@lucide/vue'
import {
  favoriteService,
  ApiError,
  ApiNetworkError,
  normalizePostExternalLinks,
  type PostExternalLink,
  type PostExternalLinkPlatform,
} from '@/api'
import { useAuthStore, useToastStore } from '@/stores'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { copyToClipboard } from '@/utils/modernAPIs'
import { generateUUID } from '@/utils/crypto'
import { addOfflineAction, getQueuedFavoriteChange } from '@/utils/cache/offlineQueue'
import { isUuidV7String, type PublicResourceId } from '@/types/publicId'

const props = withDefaults(
  defineProps<{
    postId: string
    variant?: 'default' | 'compact'
    showFavorite?: boolean
    showShare?: boolean
    subtitlesAvailable?: boolean
    externalLinks?: PostExternalLink[] | unknown
  }>(),
  {
    variant: 'default',
    showFavorite: true,
    showShare: true,
    subtitlesAvailable: false,
    externalLinks: () => [],
  }
)

const emit = defineEmits<{
  internalNavigate: [postId: string]
}>()

const router = useRouter()
const authStore = useAuthStore()
const toastStore = useToastStore()
const { t } = useI18n()

const showLabels = computed(() => props.variant === 'default')
const normalizedExternalLinks = computed(() =>
  normalizePostExternalLinks(props.externalLinks, props.postId)
)

function externalLinkLabel(platform: PostExternalLinkPlatform): string {
  return t(platform === 'tiktok' ? 'post.viewOnTikTok' : 'post.viewOnYouTube')
}

function isUnmodifiedPrimaryClick(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.defaultPrevented &&
    !event.metaKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.shiftKey
  )
}

function navigateToLinkedPost(
  event: MouseEvent,
  postId: string,
  navigate: (event?: MouseEvent) => Promise<unknown>
) {
  if (isUnmodifiedPrimaryClick(event)) {
    emit('internalNavigate', postId)
  }
  return navigate(event)
}

const favoriteStatus = ref<boolean>()
const queuedFavorite = ref<'favorite' | 'unfavorite'>()
const isFavoriteLoading = ref(false)
const isFavorited = computed(() => favoriteStatus.value === true)
const canCheckFavorite = computed(() => !!authStore.user?.id && isUuidV7String(props.postId))
const needsFavoriteCheck = computed(
  () => canCheckFavorite.value && favoriteStatus.value === undefined
)
const favoriteLabel = computed(() => {
  if (needsFavoriteCheck.value) {
    if (isFavoriteLoading.value) return t('post.checkingFavorite')
    if (queuedFavorite.value === 'favorite') return t('post.favoritePending')
    if (queuedFavorite.value === 'unfavorite') return t('post.unfavoritePending')
    return t('post.retryFavoriteCheck')
  }
  return isFavorited.value ? t('post.unfavorite') : t('post.favorite')
})
let favoriteScope: AbortSignal | undefined

async function fetchFavoriteStatus(
  postId: PublicResourceId,
  ownerId: string,
  signal: AbortSignal,
  retry = false
) {
  isFavoriteLoading.value = true
  let failureKey = 'favorite.error.fetchFailed'
  try {
    const pending = await getQueuedFavoriteChange(ownerId, postId).catch((error: unknown) => {
      if (!(error instanceof DOMException)) throw error
      // Browsers can disable storage altogether. Keep online actions available, but
      // never discard a known queued change just because we can no longer read it.
      if (
        !queuedFavorite.value &&
        (error.name === 'SecurityError' || error.name === 'NotSupportedError')
      )
        return undefined
      if (error.name === 'TimeoutError') failureKey = 'post.favoriteQueueTimeout'
      throw error
    })
    if (signal.aborted) return
    queuedFavorite.value = pending
    if (pending) {
      if (retry) toastStore.info(t('post.favoriteSyncWaiting'))
      return
    }
    // An entry can disappear after a failed sync, too. Only trust a fresh server check.
    const result = await favoriteService.check(postId, { signal })
    if (!signal.aborted) favoriteStatus.value = result.is_favorited
  } catch {
    if (!signal.aborted && retry) toastStore.error(t(failureKey))
  } finally {
    if (!signal.aborted) isFavoriteLoading.value = false
  }
}

watch(
  [() => props.postId, () => authStore.user?.id, () => props.showFavorite],
  ([postId, ownerId, visible], _, onCleanup) => {
    favoriteStatus.value = undefined
    queuedFavorite.value = undefined
    isFavoriteLoading.value = false
    if (!visible || !ownerId || !isUuidV7String(postId)) return

    const controller = new AbortController()
    favoriteScope = controller.signal
    onCleanup(() => {
      controller.abort()
      favoriteScope = undefined
    })
    void fetchFavoriteStatus(postId, ownerId, controller.signal)
  },
  { immediate: true, flush: 'sync' }
)

async function queueFavoriteChange(
  action: 'favorite' | 'unfavorite',
  postId: PublicResourceId,
  ownerId: string,
  signal: AbortSignal,
  idempotencyKey?: string
) {
  try {
    await addOfflineAction(action, postId, ownerId, undefined, idempotencyKey)
    if (signal.aborted) return
    favoriteStatus.value = undefined
    queuedFavorite.value = action
    toastStore.info(t('post.offlineQueued'))
  } catch {
    if (!signal.aborted) toastStore.error(t('common.error'))
  }
}

async function toggleFavorite() {
  const signal = favoriteScope
  const postId = props.postId
  const ownerId = authStore.user?.id
  if (!signal || signal.aborted || isFavoriteLoading.value || !ownerId || !isUuidV7String(postId)) {
    return
  }
  if (favoriteStatus.value === undefined) {
    await fetchFavoriteStatus(postId, ownerId, signal, true)
    return
  }

  const actionType = isFavorited.value ? 'unfavorite' : 'favorite'
  let idempotencyKey: string | undefined
  isFavoriteLoading.value = true
  try {
    const config = { signal, skipErrorToast: true }
    if (actionType === 'unfavorite') {
      await favoriteService.removeByPostId(postId, config)
    } else {
      idempotencyKey = generateUUID()
      await favoriteService.create(postId, {}, { ...config, idempotencyKey })
    }
    if (signal.aborted) return
    favoriteStatus.value = actionType === 'favorite'
    toastStore.success(actionType === 'favorite' ? t('post.favorite') : t('post.unfavorite'))
  } catch (err) {
    if (signal.aborted) return
    if (!navigator.onLine && err instanceof ApiNetworkError) {
      await queueFavoriteChange(actionType, postId, ownerId, signal, idempotencyKey)
      return
    }

    if (err instanceof ApiError) {
      if (err.message.includes('502') || err.message.includes('网关')) {
        toastStore.error(t('post.favoriteServerError'))
      } else {
        toastStore.error(err.message)
      }
    } else {
      toastStore.error(t('common.error'))
    }
  } finally {
    if (!signal.aborted) isFavoriteLoading.value = false
  }
}

let shareController: AbortController | null = null

function cancelShare() {
  shareController?.abort()
  shareController = null
}

watch([() => props.postId, () => authStore.user?.id], cancelShare, { flush: 'sync' })
onDeactivated(cancelShare)
onBeforeUnmount(cancelShare)

async function sharePost() {
  if (typeof window === 'undefined' || !props.postId) return

  cancelShare()
  const controller = new AbortController()
  shareController = controller
  const href = router.resolve({ path: `/post/${props.postId}` }).href
  const url = new URL(href, window.location.origin).toString()

  const copied = await copyToClipboard(url, controller.signal)
  if (controller.signal.aborted) return
  if (shareController === controller) shareController = null
  if (copied) {
    toastStore.success(t('comment.shareSuccess'))
    return
  }
  toastStore.error(t('common.error'))
}
</script>

<style scoped>
.post-action-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-2);
  --action-text: rgba(15, 23, 42, 0.86);
  --action-bg: rgba(15, 23, 42, 0.06);
  --action-border: rgba(15, 23, 42, 0.12);
  --action-hover-bg: rgba(15, 23, 42, 0.1);
  --action-pill-bg: rgba(15, 23, 42, 0.08);
  --action-pill-border: rgba(15, 23, 42, 0.14);
  --action-active-text: rgba(var(--color-primary-rgb), 0.95);
  --action-active-bg: rgba(var(--color-primary-rgb), 0.12);
  --action-active-border: rgba(var(--color-primary-rgb), 0.45);
}

.subtitles-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.75rem);
  padding-block: 0.25rem;
  padding-inline: max(0.75rem, calc(var(--appearance-chip-padding-inline) * 0.72));
  border-radius: var(--radius-full);
  font-size: 0.6875rem;
  line-height: var(--appearance-ui-line-height);
  color: var(--action-text);
  background: var(--action-pill-bg);
  border: 1px solid var(--action-pill-border);
  white-space: nowrap;
}

.subtitles-pill__text {
  font-size: 0.6875rem;
}

.action-btn {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  min-height: var(--ui-control-min-size, 2.75rem);
  padding: var(--spacing-2) var(--spacing-4);
  border-radius: var(--radius-lg);
  font-size: var(--text-sm);
  color: var(--action-text);
  background: var(--action-bg);
  border: 1px solid var(--action-border);
  white-space: nowrap;
  transition:
    background-color var(--transition-fast),
    color var(--transition-fast),
    border-color var(--transition-fast),
    box-shadow var(--transition-fast),
    opacity var(--transition-fast);
}

.action-btn--status {
  max-inline-size: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}

.action-btn:hover:not(:disabled) {
  background: var(--action-hover-bg);
}

.action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.action-btn.active {
  color: var(--action-active-text);
  border-color: var(--action-active-border);
  background: var(--action-active-bg);
  --animated-icon-fallback-fill: currentColor;
}

.post-action-strip--compact .action-btn {
  padding: var(--spacing-2) var(--spacing-3);
}

.post-action-strip--compact .subtitles-pill {
  padding-block: 0.1875rem;
  padding-inline: max(0.625rem, calc(var(--appearance-chip-padding-inline) * 0.64));
}
</style>
