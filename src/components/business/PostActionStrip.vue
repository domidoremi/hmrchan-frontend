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
        :replace="replaceLinkedNavigation"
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
      <AnimatedIcon
        name="heart"
        :fallback-icon="Bookmark"
        size="md"
        :active="isFavorited === true"
      />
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
import { computed, ref, watch, onBeforeUnmount, onMounted } from 'vue'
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
import { announceFavorite, type FavoriteChange } from '@/features/journal/feedback'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { copyToClipboard } from '@/utils/modernAPIs'
import { isUuidV7String, matchesPublicId } from '@/types/publicId'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'

const props = withDefaults(
  defineProps<{
    postId: string
    variant?: 'default' | 'compact'
    showFavorite?: boolean
    showShare?: boolean
    subtitlesAvailable?: boolean
    replaceLinkedNavigation?: boolean
    externalLinks?: PostExternalLink[] | unknown
  }>(),
  {
    variant: 'default',
    showFavorite: true,
    showShare: true,
    subtitlesAvailable: false,
    replaceLinkedNavigation: false,
    externalLinks: () => [],
  }
)

const emit = defineEmits<{
  internalNavigate: [postId: string]
}>()

const router = useRouter()
const authStore = useAuthStore()
const favorites = useFavoritesStore()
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

const isFavorited = ref<boolean>()
const isFavoriteLoading = ref(false)
let favoriteStatusController: AbortController | null = null
let favoriteRequestToken = 0
let disposed = false
const authSessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const stopSessionSubscription = subscribeAuthSessionScope((session) => {
  authSessionEpoch.value = session.epoch
})

function captureFavoriteRequest() {
  const postId = props.postId
  const ownerId = authStore.user?.id
  const session = captureAuthSessionSnapshot()
  const token = favoriteRequestToken
  const isCurrentSession = () =>
    authStore.user?.id === ownerId && isAuthSessionSnapshotCurrent(session)
  return {
    ownerId,
    isCurrentSession,
    isCurrent: () =>
      !disposed && token === favoriteRequestToken && props.postId === postId && isCurrentSession(),
  }
}

function abortFavoriteStatusRequest() {
  if (favoriteStatusController) {
    favoriteStatusController.abort()
    favoriteStatusController = null
  }
  favoriteRequestToken += 1
}

async function fetchFavoriteStatus(): Promise<boolean | undefined> {
  const postId = props.postId
  if (!isAuthenticated.value || !isUuidV7String(postId)) return

  const controller = new AbortController()
  favoriteStatusController = controller
  const request = captureFavoriteRequest()

  try {
    const res = await favoriteService.check(postId, { signal: controller.signal })
    if (!request.isCurrent()) return
    isFavorited.value = res.is_favorited
    return res.is_favorited
  } catch {
    return undefined
  } finally {
    if (favoriteStatusController === controller) {
      favoriteStatusController = null
    }
  }
}

async function initializeFavoriteStatus() {
  if (!isAuthenticated.value || !isUuidV7String(props.postId)) return
  const pending = favorites.pendingFavoriteStatus(props.postId)
  if (pending) {
    const request = captureFavoriteRequest()
    isFavoriteLoading.value = true
    const saved = await pending
    if (!request.isCurrent()) return
    isFavoriteLoading.value = false
    if (saved !== undefined) {
      isFavorited.value = saved
      return
    }
  }
  await fetchFavoriteStatus()
}

watch(
  [() => props.postId, () => authStore.user?.id, isAuthenticated, authSessionEpoch],
  () => {
    abortFavoriteStatusRequest()
    isFavorited.value = undefined
    isFavoriteLoading.value = false
    void initializeFavoriteStatus()
  },
  { immediate: true }
)

async function toggleFavorite() {
  if (!isAuthenticated.value) return
  if (isFavoriteLoading.value) return
  const postId = props.postId
  if (!isUuidV7String(postId)) return
  const actionType = isFavorited.value ? 'unfavorite' : 'favorite'
  abortFavoriteStatusRequest()
  const request = captureFavoriteRequest()
  const { ownerId } = request

  isFavoriteLoading.value = true

  try {
    if (isFavorited.value === undefined) {
      const saved = await fetchFavoriteStatus()
      if (!request.isCurrent()) return
      if (saved === undefined) toastStore.error(t('favorite.error.fetchFailed'))
      // The button offered Add. A recheck must never turn it into a removal.
      if (saved !== false) return
    }
    // The write still belongs to this account if the user has left the post.
    const saved = actionType === 'favorite'
    const confirmed = await favorites.setPostFavorite(postId, saved, request.isCurrentSession)
    if (!confirmed || !request.isCurrentSession()) return
    announceFavorite(postId, saved)
    if (!request.isCurrent()) return
    isFavorited.value = saved
    toastStore.success(t(saved ? 'post.favorite' : 'post.unfavorite'))
  } catch (err) {
    if (!request.isCurrent()) return
    if (!navigator.onLine && ownerId) {
      try {
        const { addOfflineAction } = await import('@/utils/cache/offlineQueue')
        if (!request.isCurrent()) return
        await addOfflineAction(actionType, postId, ownerId)
        if (request.isCurrent()) {
          toastStore.info(t('post.offlineQueued'))
        }
      } catch {
        if (request.isCurrent()) toastStore.error(t('common.error'))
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
    if (request.isCurrent()) isFavoriteLoading.value = false
  }
}

function favoriteChanged(event: Event) {
  const change = (event as CustomEvent<FavoriteChange>).detail
  if (
    !isAuthenticated.value ||
    !isUuidV7String(change?.id) ||
    !matchesPublicId(change.id, props.postId) ||
    typeof change.saved !== 'boolean'
  )
    return

  // A confirmation supersedes a status check, but must not unlock a pending write.
  if (favoriteStatusController) {
    abortFavoriteStatusRequest()
    isFavoriteLoading.value = false
  }
  isFavorited.value = change.saved
}

onMounted(() => document.addEventListener('journalfavoritechange', favoriteChanged))

onBeforeUnmount(() => {
  disposed = true
  document.removeEventListener('journalfavoritechange', favoriteChanged)
  stopSessionSubscription()
  abortFavoriteStatusRequest()
})

async function sharePost() {
  if (typeof window === 'undefined' || !props.postId) return

  const href = router.resolve({ path: `/post/${props.postId}` }).href
  const url = new URL(href, window.location.origin).toString()

  if (await copyToClipboard(url)) {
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
