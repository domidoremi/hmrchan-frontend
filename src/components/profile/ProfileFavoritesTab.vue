<template>
  <div class="favorites-tab" data-testid="profile-favorites-tab">
    <ProfileTabHeader v-if="showHeader" :title="$t('profile.tabs.favorites')" :count="total" />

    <div v-if="favorites.length" class="collection-tools">
      <label
        ><span>{{ t('spatial.find') }}</span
        ><input
          v-model="favoriteSearch"
          type="search"
          maxlength="160"
          :placeholder="t('spatial.findLoaded')"
      /></label>
      <span class="collection-tools__count" aria-live="polite">{{
        t('spatial.matches', { count: visibleFavoriteCards.length })
      }}</span>
      <div class="collection-tools__layouts" :aria-label="t('spatial.arrangement')">
        <button
          v-for="layout in ['grid', 'list'] as const"
          :key="layout"
          type="button"
          :aria-pressed="favoriteLayout === layout"
          @click="favoriteLayout = layout"
        >
          {{ t(`spatial.${layout}`) }}
        </button>
      </div>
    </div>
    <StateIndicator
      v-if="error && favorites.length === 0"
      variant="error"
      :description="error"
      @action="() => fetchFavorites(true)"
    />

    <div v-else-if="isLoading && favorites.length === 0" class="posts-grid">
      <div v-for="i in 6" :key="i" class="post-card glass-surface--base">
        <Skeleton variant="image" width="100%" />
        <div class="post-content">
          <Skeleton width="80%" height="1.125rem" />
        </div>
      </div>
    </div>

    <template v-else>
      <div v-if="isLoading" class="loading-indicator">
        <span class="spinner spinner-sm" />
      </div>

      <StateIndicator
        v-if="favorites.length === 0 && !hasMore"
        variant="empty"
        :description="$t('favorites.empty')"
      />

      <StateIndicator
        v-else-if="favorites.length > 0 && visibleFavoriteCards.length === 0"
        variant="empty"
      />
      <div
        v-else-if="visibleFavoriteCards.length > 0"
        class="posts-masonry"
        :class="{ 'favorites-list': favoriteLayout === 'list' }"
      >
        <ProfilePostPreviewCard
          v-for="{ favorite, preview } in visibleFavoriteCards"
          :key="favorite.id"
          class="favorite-card glass-surface--base content-auto-lg"
          :preview="preview"
          :sizes="thumbnailSizes"
          :empty-label="$t('favorites.unknownPost')"
          :empty-hint="$t('favorites.organizeHint')"
          @select="goToPreview"
        >
          <template #meta>
            <div class="favorite-meta">
              <span class="favorite-date">{{ formatDate(favorite.created_at) }}</span>
            </div>
          </template>
          <template #actions>
            <button
              type="button"
              class="remove-btn"
              :title="$t('favorites.remove')"
              :aria-label="$t('favorites.remove')"
              :disabled="pendingFavoriteRemovals.has(favoriteRemovalKey(favorite.id))"
              :aria-busy="pendingFavoriteRemovals.has(favoriteRemovalKey(favorite.id))"
              @click.stop="removeFavorite(favorite.id)"
              @keydown.enter.stop
              @keydown.space.stop
            >
              <AnimatedIcon name="sparkle" :fallback-icon="X" size="sm" />
            </button>
          </template>
        </ProfilePostPreviewCard>
      </div>

      <StateIndicator
        v-if="error && !hasMoreForUi"
        variant="error"
        :description="error"
        @action="() => fetchFavorites(true)"
      />

      <LoadMoreSection
        v-if="hasMoreForUi"
        :count="visibleFavorites.length"
        :total="total"
        :has-more="hasMoreForUi"
        :loading="isLoadingMore"
        :error-message="paginationFailed ? t('journal.browse.moreRetryHint') : null"
        v-bind="canAutoLoadMore ? { sentinelRef: setSentinelRef } : {}"
        @load-more="loadMore"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { isUuidV7String } from '@/types/publicId'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import { useAuthStore, useToastStore, useFavoritesStore } from '@/stores'
import { storeToRefs } from 'pinia'
import { formatDate } from '@/utils/date'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'
import { useProgressiveRender } from '@/composables/useProgressiveRender'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { useForwardedElementRef } from '@/composables/useForwardedElementRef'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { ensureProtectedPageReady } from '@/composables/useProtectedPageBootstrap'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import ProfileTabHeader from '@/components/profile/ProfileTabHeader.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import ProfilePostPreviewCard from '@/components/profile/ProfilePostPreviewCard.vue'
import {
  buildFavoritePostPreview,
  getLinkedFavoritePost,
  type PostPreviewModel,
} from '@/components/profile/postPreview'

withDefaults(
  defineProps<{
    showHeader?: boolean
  }>(),
  {
    showHeader: true,
  }
)

const router = useRouter()
const { t } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const favStore = useFavoritesStore()
const { isAuthenticated } = storeToRefs(authStore)
const navigate = useNavigationFeedback(
  () => t('profile.tabs.favorites'),
  [isAuthenticated, () => authStore.user?.id]
)
const currentUserId = computed(() => authStore.user?.id ?? '')
const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const unsubscribeSession = subscribeAuthSessionScope((session) => {
  sessionEpoch.value = session.epoch
})

const favoriteSearch = ref('')
const favoriteQuery = computed(() => favoriteSearch.value.trim().toLocaleLowerCase())
const favoriteLayout = ref<'grid' | 'list'>('grid')
const favorites = computed(() => favStore.items)
const filteredFavorites = computed(() => {
  const query = favoriteQuery.value
  if (!query) return favorites.value
  return favorites.value.filter((favorite) => {
    const post = getLinkedFavoritePost(favorite)
    return `${post?.title ?? ''} ${post?.author_name ?? ''} ${favorite.folder_name ?? ''} ${(favorite.tags ?? []).join(' ')}`
      .toLocaleLowerCase()
      .includes(query)
  })
})
const isLoading = computed(() => favStore.isLoading)
const total = computed(() => favStore.total ?? (favStore.items.length || undefined))
const hasMore = computed(() => favStore.hasMore)
const error = computed(() => (!hasMore.value && favStore.error ? t(favStore.error) : null))
const isLoadingMore = computed(() => favStore.isLoading && favStore.items.length > 0)
const preferredPageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })

const { elementRef: sentinelRef, setElementRef: setSentinelRef } =
  useForwardedElementRef<HTMLElement>()
let bootstrapPromise: Promise<boolean> | null = null
let bootstrapScope: (() => boolean) | null = null
let disposed = false
let scopeVersion = 0
let activeFavoritesScope: (() => boolean) | null = null
let hasObservedScope = false
const pendingFavoriteRemovals = ref(new Set<string>())
onScopeDispose(() => {
  disposed = true
  activeFavoritesScope = null
  bootstrapPromise = null
  bootstrapScope = null
  unsubscribeSession()
})

function captureFavoritesScope() {
  const ownerId = currentUserId.value
  const version = scopeVersion
  const session = captureAuthSessionSnapshot()
  return () =>
    !disposed &&
    scopeVersion === version &&
    currentUserId.value === ownerId &&
    isAuthSessionSnapshotCurrent(session)
}

const {
  visibleItems: visibleFavorites,
  hasMoreToRender,
  revealNextBatch,
} = useProgressiveRender(filteredFavorites, {
  initialCount: preferredPageSize,
  batchSize: preferredPageSize,
})

const hasMoreForUi = computed(() => hasMore.value || hasMoreToRender.value)
const canAutoLoadMore = computed(
  () => hasMoreToRender.value || (!favoriteQuery.value && hasMore.value)
)
watch(canAutoLoadMore, (enabled) => {
  if (!enabled) setSentinelRef(null)
})
const paginationFailed = computed(
  () => hasMore.value && !hasMoreToRender.value && Boolean(favStore.error)
)
const visibleFavoriteCards = computed(() =>
  visibleFavorites.value.map((favorite) => ({
    favorite,
    preview: buildFavoritePostPreview(favorite, t('favorites.unknownPost')),
  }))
)

const thumbnailSizes =
  '(max-width: 500px) 100vw, (max-width: 900px) 50vw, (max-width: 1200px) 33vw, 25vw'

async function fetchFavorites(reset = true): Promise<boolean> {
  const isCurrent = activeFavoritesScope
  if (!isCurrent?.() || !isAuthenticated.value) return false
  if (bootstrapPromise && bootstrapScope === isCurrent) {
    return bootstrapPromise
  }
  return favStore.fetchFavorites(reset)
}

async function bootstrapFavorites(
  reset = true,
  requestedScope: (() => boolean) | null = activeFavoritesScope
): Promise<boolean> {
  const isCurrent = requestedScope
  if (!isCurrent?.()) return false
  if (bootstrapPromise && bootstrapScope === isCurrent) {
    return bootstrapPromise
  }

  const pending = (async () => {
    const ready = await ensureProtectedPageReady(authStore, 'authenticated')
    if (!isCurrent() || !ready) {
      if (isCurrent() && !ready) {
        favoriteSearch.value = ''
        favStore.$reset()
      }
      return false
    }

    return favStore.fetchFavorites(reset)
  })()
  const tracked = pending.finally(() => {
    if (bootstrapPromise === tracked) {
      bootstrapPromise = null
      bootstrapScope = null
    }
  })
  bootstrapPromise = tracked
  bootstrapScope = isCurrent

  return tracked
}

async function loadMore(): Promise<boolean> {
  const isCurrent = activeFavoritesScope
  if (!isCurrent?.()) return false
  if (hasMoreToRender.value) {
    revealNextBatch()
    return true
  }
  if (!hasMore.value || isLoading.value) return false

  const requestRoute = router.currentRoute.value
  const requestSearch = favoriteSearch.value
  const owner = authStore.user?.id
  const ok = await favStore.loadMore()
  if (
    ok &&
    isCurrent() &&
    !disposed &&
    isAuthenticated.value &&
    owner === authStore.user?.id &&
    requestRoute === router.currentRoute.value &&
    requestSearch === favoriteSearch.value &&
    hasMoreToRender.value
  ) {
    revealNextBatch()
  }
  return ok
}

useInfiniteScroll(sentinelRef, loadMore, {
  rootMargin: '800px',
  enabled: () => canAutoLoadMore.value && !isLoading.value && !paginationFailed.value,
})

function favoriteRemovalKey(favoriteId: string): string {
  return isUuidV7String(favoriteId) ? favoriteId.toLowerCase() : favoriteId
}

async function removeFavorite(favoriteId: string) {
  const isCurrent = activeFavoritesScope
  const pending = pendingFavoriteRemovals.value
  const key = favoriteRemovalKey(favoriteId)
  if (!isCurrent?.() || pending.has(key)) return
  const original = favorites.value.find((item) => item.id === favoriteId)
  const position = favorites.value.findIndex((item) => item.id === favoriteId)
  const owner = authStore.user?.id
  const session = captureAuthSessionSnapshot()
  const isUndoCurrent = () =>
    isAuthenticated.value && owner === authStore.user?.id && isAuthSessionSnapshotCurrent(session)
  pending.add(key)
  const result = await favStore.removeFavorite(favoriteId).finally(() => pending.delete(key))
  if (!isCurrent() || owner !== authStore.user?.id) return
  if (result.success && original && owner === authStore.user?.id) {
    let restoring = false
    let restored = false
    toastStore.info(t('favorites.removed'), 8000, {
      action: {
        label: t('spatial.undo'),
        sessionScoped: true,
        onClick: async () => {
          if (restoring || restored || !isUndoCurrent()) return
          restoring = true
          try {
            const result = await favStore.restoreFavorite(original, position, {
              skipErrorToast: true,
            })
            if (!isUndoCurrent()) return
            restored = result.success
            if (!result.success) throw new Error(t('common.error'))
            toastStore.success(t('spatial.favoriteRestored'))
          } finally {
            restoring = false
          }
        },
      },
    })
  } else {
    toastStore.error(t('common.error'))
  }
}

function goToPreview(preview: PostPreviewModel) {
  cachePostThumbnailPreview(preview.postId, preview.thumbnailUrl)
  return navigate(preview.target)
}

watch(
  [isAuthenticated, currentUserId, sessionEpoch],
  ([authenticated]) => {
    const wasObserved = hasObservedScope
    hasObservedScope = true
    scopeVersion += 1
    activeFavoritesScope = null
    pendingFavoriteRemovals.value = new Set()
    bootstrapPromise = null
    bootstrapScope = null
    if (!authenticated || wasObserved) {
      favoriteSearch.value = ''
      favStore.$reset()
    }
    if (!authenticated) return
    activeFavoritesScope = captureFavoritesScope()
    void bootstrapFavorites(favStore.items.length === 0, activeFavoritesScope)
  },
  { immediate: true, flush: 'sync' }
)
</script>

<style scoped>
.favorites-tab {
  min-height: 20rem;
}

.loading-indicator {
  display: flex;
  justify-content: center;
  padding: var(--spacing-4);
}

/* Skeleton Grid */
.posts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 12.5rem), 1fr));
  gap: var(--spacing-4);
}

.post-content {
  padding: var(--spacing-3);
}

/* Masonry */
.posts-masonry {
  --masonry-columns: 4;
  --masonry-gap: clamp(0.5rem, 1.5vw, 1rem);
  column-count: var(--masonry-columns);
  column-gap: var(--masonry-gap);
}

.posts-masonry > * {
  break-inside: avoid;
  margin-bottom: var(--masonry-gap);
}

@media (min-width: 1600px) {
  .posts-masonry {
    --masonry-columns: 5;
  }
}

@media (min-width: 1200px) and (max-width: 1599px) {
  .posts-masonry {
    --masonry-columns: 4;
  }
}

@media (min-width: 900px) and (max-width: 1199px) {
  .posts-masonry {
    --masonry-columns: 3;
  }
}

@media (min-width: 600px) and (max-width: 899px) {
  .posts-masonry {
    --masonry-columns: 3;
  }
}

@media (min-width: 400px) and (max-width: 599px) {
  .posts-masonry {
    --masonry-columns: 2;
  }
}

@media (max-width: 399px) {
  .posts-masonry {
    --masonry-columns: 1;
  }
}

/* Favorite Card */
.favorite-meta {
  display: flex;
  gap: var(--spacing-2);
  font-size: var(--text-xs);
  color: rgba(255, 255, 255, 0.6);
  margin-top: 0.125rem;
}

/* Remove Button */
.remove-btn {
  position: absolute;
  top: var(--spacing-2);
  right: var(--spacing-2);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  background: var(--profile-action-bg);
  color: var(--color-text-primary);
  border: 1px solid var(--profile-action-border);
  border-radius: var(--radius-full);
  cursor: pointer;
  opacity: 0;
  backdrop-filter: blur(0.25rem);
  transition:
    opacity var(--duration-fast) var(--ease-smooth),
    background var(--duration-fast) var(--ease-smooth),
    transform var(--duration-fast) var(--ease-bounce-soft);
}

.favorite-card:hover .remove-btn {
  opacity: 1;
}

.favorite-card:focus-within .remove-btn {
  opacity: 1;
}

.remove-btn:disabled {
  cursor: wait;
  opacity: 1;
}

.remove-btn:hover:not(:disabled) {
  background: var(--color-error);
  border-color: var(--color-error);
  color: var(--color-white);
  transform: scale(1.01);
}

/* ===== Responsive ===== */
@media (max-width: 768px) {
  .remove-btn {
    opacity: 1;
    width: 1.5rem;
    height: 1.5rem;
  }
}
</style>
