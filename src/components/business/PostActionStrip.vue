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
      :class="{ active: isFavorited }"
      :disabled="!isAuthenticated || isFavoriteLoading"
      :aria-label="isFavorited ? t('post.unfavorite') : t('post.favorite')"
      :aria-pressed="isFavorited"
      @click="toggleFavorite"
    >
      <AnimatedIcon name="heart" :fallback-icon="Bookmark" size="md" :active="isFavorited" />
      <span v-if="showLabels">{{ isFavorited ? t('post.unfavorite') : t('post.favorite') }}</span>
      <span v-else class="sr-only">{{
        isFavorited ? t('post.unfavorite') : t('post.favorite')
      }}</span>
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
import { computed, ref, watch, onWatcherCleanup, onBeforeUnmount, onDeactivated } from 'vue'
import { defaultDocument, useEventListener } from '@vueuse/core'
import { RouterLink, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { Bookmark, ExternalLink, MessagesSquare, Share2 } from '@lucide/vue'
import {
  favoriteService,
  ApiError,
  normalizePostExternalLinks,
  type PostExternalLink,
  type PostExternalLinkPlatform,
} from '@/api'
import { useAuthStore, useFavoritesStore, useToastStore } from '@/stores'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { notifyFavoriteChange } from '@/features/journal/feedback'
import { copyToClipboard } from '@/utils/modernAPIs'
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
const favoritesStore = useFavoritesStore()
const toastStore = useToastStore()
const { isAuthenticated } = storeToRefs(authStore)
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

function syncConfirmedFavoriteStatus(
  postId: PublicResourceId,
  ownerId: string | undefined,
  saved: boolean
) {
  if (!ownerId || authStore.user?.id !== ownerId) return
  favoritesStore.setKnownFavoriteStatus(postId, saved)
  notifyFavoriteChange(postId, saved)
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

const favoriteStatus = ref<boolean | 'checking'>()
const isFavorited = computed(() => favoriteStatus.value === true)
const isSavingFavorite = ref(false)
const isFavoriteLoading = computed(
  () => favoriteStatus.value === 'checking' || isSavingFavorite.value
)
let favoriteScope: AbortSignal | undefined
let shareController: AbortController | null = null

useEventListener(defaultDocument, 'journalfavoritechange', (event) => {
  const detail = (event as CustomEvent<{ id: string; saved: boolean }>).detail
  if (!isAuthenticated.value || detail?.id !== props.postId || typeof detail.saved !== 'boolean')
    return
  // A confirmed change supersedes an outstanding read, never an in-flight write lock.
  favoriteStatus.value = detail.saved
})

async function readFavoriteStatus(postId: PublicResourceId, signal: AbortSignal) {
  try {
    const result = await favoriteService.check(postId, { signal })
    return result.is_favorited
  } catch {
    // A failed read is not evidence that the post is missing from favorites.
    return undefined
  }
}

watch(
  [() => props.postId, isAuthenticated, () => authStore.user?.id],
  async ([postId, authenticated]) => {
    shareController?.abort()
    shareController = null
    favoriteStatus.value = undefined
    isSavingFavorite.value = false
    if (!authenticated || !isUuidV7String(postId)) return

    const controller = new AbortController()
    favoriteScope = controller.signal
    onWatcherCleanup(() => controller.abort())
    favoriteStatus.value = 'checking'
    const status = await readFavoriteStatus(postId, controller.signal)
    if (controller.signal.aborted || favoriteStatus.value !== 'checking') return
    favoriteStatus.value = status
  },
  { immediate: true }
)

async function toggleFavorite() {
  const signal = favoriteScope
  if (!isAuthenticated.value || !signal || signal.aborted || isFavoriteLoading.value) return
  if (!isUuidV7String(props.postId)) return
  const postId = props.postId
  const ownerId = authStore.user?.id
  const isCurrentAction = () =>
    !signal.aborted && props.postId === postId && authStore.user?.id === ownerId
  const actionType = isFavorited.value ? 'unfavorite' : 'favorite'

  if (favoriteStatus.value === undefined) {
    favoriteStatus.value = 'checking'
    const status = await readFavoriteStatus(postId, signal)
    if (!isCurrentAction() || favoriteStatus.value !== 'checking') return
    favoriteStatus.value = status
    if (status === undefined) {
      toastStore.error(t('favorite.error.fetchFailed'))
      return
    }
    // The user chose Favorite, not Unfavorite, while the status was unknown.
    if (status) return
  }

  isSavingFavorite.value = true
  try {
    if (actionType === 'unfavorite') {
      const removed = await favoriteService.removeByPostId(postId)
      syncConfirmedFavoriteStatus(postId, ownerId, false)
      if (!isCurrentAction()) return
      favoriteStatus.value = false
      if (removed) toastStore.success(t('post.unfavorite'))
      return
    }

    await favoriteService.create(postId)
    syncConfirmedFavoriteStatus(postId, ownerId, true)
    if (!isCurrentAction()) return
    favoriteStatus.value = true
    toastStore.success(t('post.favorite'))
  } catch (err) {
    if (!isCurrentAction()) return
    if (!navigator.onLine && ownerId && authStore.user?.id === ownerId && props.postId === postId) {
      try {
        const { addOfflineAction } = await import('@/utils/cache/offlineQueue')
        if (!isCurrentAction()) return
        await addOfflineAction(actionType, postId, ownerId)
        if (isCurrentAction()) {
          toastStore.info(t('post.offlineQueued'))
        }
      } catch {
        if (isCurrentAction()) toastStore.error(t('common.error'))
      }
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
    if (isCurrentAction()) isSavingFavorite.value = false
  }
}

async function sharePost() {
  if (typeof window === 'undefined' || !props.postId) return

  shareController?.abort()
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

onDeactivated(() => {
  shareController?.abort()
  shareController = null
})

onBeforeUnmount(() => {
  shareController?.abort()
  shareController = null
})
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
