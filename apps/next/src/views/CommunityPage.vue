<template>
  <div class="community-page">
    <div class="container">
      <!-- Header -->
      <PageHeroShell class="community-hero" bare>
        <template #heading>
          <div>
            <h1 class="page-hero-shell__title">{{ $t('community.title') }}</h1>
            <p class="page-hero-shell__subtitle">{{ $t('community.subtitle') }}</p>
          </div>
        </template>

        <template #actions>
          <div class="community-hero__actions">
            <div class="discussion-search page-input-shell page-input-shell--comfortable">
              <AnimatedIcon name="search" :fallback-icon="Search" size="sm" />
              <input
                v-model="searchQuery"
                type="search"
                class="discussion-search-input"
                :placeholder="$t('community.searchPlaceholder')"
                :aria-label="$t('community.searchPlaceholder')"
                @keydown.escape="clearSearch"
              />
              <button
                v-if="searchQuery"
                type="button"
                class="search-clear-btn page-input-shell__action"
                :aria-label="$t('common.clear')"
                @click="clearSearch"
              >
                <AnimatedIcon name="explore" :fallback-icon="X" size="sm" />
              </button>
            </div>
          </div>
        </template>

        <PageToolbar
          v-if="!normalizedSearchQuery"
          class="community-tabs page-toolbar-shell--comfortable"
        >
          <ControlButton
            v-for="tab in tabs"
            :key="tab.id"
            class="tab-btn"
            :pressed="activeTab === tab.id"
            @click="switchTab(tab.id)"
          >
            <template #start>
              <AnimatedIcon name="explore" :fallback-icon="tab.icon" size="sm" />
            </template>
            <span>{{ tab.label }}</span>
          </ControlButton>
        </PageToolbar>
      </PageHeroShell>

      <section v-if="!normalizedSearchQuery" class="community-priority-grid content-auto-lg">
        <article class="community-priority-card surface-editorial">
          <div class="community-priority-card__copy">
            <span class="community-priority-card__eyebrow">
              {{ isAuthenticated ? $t('community.newDiscussion') : $t('nav.login') }}
            </span>
            <h2 class="community-priority-card__title">
              {{ isAuthenticated ? $t('community.newDiscussion') : $t('community.loginToPost') }}
            </h2>
            <p class="community-priority-card__text">
              {{ isAuthenticated ? $t('community.guideDescription') : $t('community.guidePoint1') }}
            </p>
          </div>

          <div class="community-priority-card__actions">
            <Button v-if="isAuthenticated" @click="scrollToComposer">
              {{ $t('community.newDiscussion') }}
            </Button>
            <template v-else>
              <Button @click="goToLogin">{{ $t('nav.login') }}</Button>
              <ControlButton size="compact" @click="goToExplore">
                {{ $t('nav.explore') }}
              </ControlButton>
            </template>
          </div>
        </article>

        <article class="community-priority-card page-list-card">
          <div class="community-priority-card__copy">
            <span class="community-priority-card__eyebrow">{{
              $t('community.recentDiscussions')
            }}</span>
            <h2 class="community-priority-card__title">{{ recentLeadTitle }}</h2>
            <p class="community-priority-card__text">{{ recentLeadBody }}</p>
          </div>
          <p class="community-priority-card__meta">{{ recentLeadMeta }}</p>
          <div class="community-priority-card__actions">
            <ControlButton size="compact" active @click="focusRecentDiscussions">
              {{ $t('community.recentDiscussions') }}
            </ControlButton>
          </div>
        </article>

        <article class="community-priority-card page-list-card">
          <div class="community-priority-card__copy">
            <span class="community-priority-card__eyebrow">{{ $t('community.hotTopics') }}</span>
            <h2 class="community-priority-card__title">{{ hotLeadTitle }}</h2>
            <p class="community-priority-card__text">{{ hotLeadBody }}</p>
          </div>
          <p class="community-priority-card__meta">{{ hotLeadMeta }}</p>
          <div class="community-priority-card__actions">
            <ControlButton size="compact" @click="focusHotTopics">
              {{ $t('community.hotTopics') }}
            </ControlButton>
          </div>
        </article>
      </section>

      <!-- Search Results -->
      <section v-if="normalizedSearchQuery" class="community-section">
        <h2 class="sr-only">{{ $t('community.searchPlaceholder') }}</h2>

        <div v-if="isSearching" class="loading-state">
          <div class="spinner" />
        </div>
        <StateIndicator
          v-else-if="searchError"
          variant="error"
          title-tag="h2"
          :description="searchError.message ?? t('common.error')"
          @action="() => searchDiscussions(normalizedSearchQuery)"
        />
        <StateIndicator
          v-else-if="searchResults.length === 0"
          variant="empty"
          title-tag="h2"
          :description="$t('common.noResults')"
        />
        <div v-else class="discussions-list">
          <article
            v-for="discussion in searchResults"
            :key="discussion.id"
            class="discussion-card page-list-card content-auto-sm"
            role="button"
            tabindex="0"
            @click="goToDiscussion(discussion.id)"
            @keydown.enter.prevent="goToDiscussion(discussion.id)"
            @keydown.space.prevent="goToDiscussion(discussion.id)"
          >
            <div class="discussion-content">
              <h3 class="discussion-title">{{ discussion.title }}</h3>
              <p class="discussion-excerpt">{{ discussion.content }}</p>
              <div class="discussion-meta">
                <span class="comment-count">
                  <AnimatedIcon name="sparkle" :fallback-icon="MessageSquare" size="sm" />
                  {{ discussion.comments_count }}
                </span>
                <span class="discussion-time">{{
                  formatTime(discussion.updated_at || discussion.created_at)
                }}</span>
              </div>
            </div>
          </article>

          <LoadMoreSection
            v-if="searchResults.length > 0"
            :count="searchResults.length"
            :total="undefined"
            :has-more="searchHasMore"
            :loading="isSearchingMore"
            :error-message="searchLoadMoreError"
            :sentinel-ref="setSentinelRef"
            @load-more="loadMore"
          />
        </div>
      </section>

      <template v-if="!normalizedSearchQuery">
        <!-- Discussion Composer -->
        <div v-if="isAuthenticated" ref="composerSectionRef" class="composer-section">
          <DiscussionComposer @created="handleDiscussionCreated" />
        </div>
        <div v-else class="login-prompt surface-editorial">
          <div class="login-prompt__content">
            <p class="login-prompt__title">{{ $t('community.composerTitle') }}</p>
            <p class="login-prompt__description">{{ $t('community.composerDescription') }}</p>
            <button type="button" class="login-prompt__preview" @click="goToLogin">
              {{ $t('community.discussionPlaceholder') }}
            </button>
          </div>
          <div class="login-prompt__actions">
            <Button full-width @click="goToLogin">{{ $t('community.loginToPost') }}</Button>
          </div>
        </div>

        <!-- Recent Discussions -->
        <section
          v-if="activeTab === 'recent'"
          ref="recentSectionRef"
          class="community-section content-auto-xl"
        >
          <div class="page-section-head">
            <div class="page-section-copy">
              <p class="page-section-kicker">{{ $t('nav.community') }}</p>
              <h2 class="page-section-title">{{ $t('community.recentDiscussions') }}</h2>
              <p class="page-section-subtitle">{{ $t('community.guidePoint1') }}</p>
            </div>
          </div>

          <div v-if="isLoading && discussions.length === 0 && !hasMore" class="loading-state">
            <div class="spinner" />
          </div>
          <StateIndicator
            v-else-if="error"
            variant="error"
            title-tag="h2"
            :description="error"
            @action="fetchDiscussions"
          />
          <StateIndicator
            v-else-if="discussions.length === 0 && !hasMore"
            variant="empty"
            title-tag="h2"
            :description="$t('common.noResults')"
          />
          <div v-else class="discussions-list">
            <article
              v-for="discussion in discussions"
              :key="discussion.id"
              class="discussion-card page-list-card content-auto-sm"
              role="button"
              tabindex="0"
              @click="goToDiscussion(discussion.id)"
              @keydown.enter.prevent="goToDiscussion(discussion.id)"
              @keydown.space.prevent="goToDiscussion(discussion.id)"
              @mouseenter="prefetchDiscussionDetailPage"
            >
              <Avatar
                :src="resolveAvatarSrc(discussion.author.avatar_url)"
                :alt="discussion.author.username"
                class="discussion-leading-avatar"
                size="custom"
                loading="lazy"
                decoding="async"
                :fallback="getAvatarFallbackLabel(discussion.author.username)"
              />
              <div
                class="discussion-thumbnail"
                v-if="discussion.referenced_post && discussion.referenced_post.thumbnail_url"
              >
                <ThumbnailImage
                  :src="discussion.referenced_post.thumbnail_url"
                  :sizes="thumbnailSizes"
                  :alt="discussion.referenced_post.title"
                  width="80"
                  height="80"
                  responsive
                  loading="lazy"
                  decoding="async"
                />
              </div>
              <div class="discussion-content">
                <div class="discussion-title-row">
                  <h3 class="discussion-title">{{ discussion.title }}</h3>
                  <span v-if="discussion.is_pinned" class="discussion-pin">{{
                    $t('community.pinned')
                  }}</span>
                </div>
                <p class="discussion-excerpt">{{ discussion.content }}</p>
                <div class="discussion-meta">
                  <span class="comment-count">
                    <AnimatedIcon name="sparkle" :fallback-icon="MessageSquare" size="sm" />
                    {{ discussion.comments_count }}
                  </span>
                  <span class="discussion-time">{{
                    formatTime(discussion.updated_at || discussion.created_at)
                  }}</span>
                </div>
                <div v-if="discussion.tags.length > 0" class="discussion-tags">
                  <span v-for="tag in discussion.tags" :key="tag" class="discussion-tag glass-tag">
                    #{{ tag }}
                  </span>
                </div>
                <ReferencedPostPreview
                  v-if="discussion.referenced_post"
                  :post="discussion.referenced_post"
                  compact
                />
                <div class="discussion-author">
                  <Avatar
                    :src="resolveAvatarSrc(discussion.author.avatar_url)"
                    :alt="discussion.author.username"
                    class="author-avatar"
                    size="custom"
                    loading="lazy"
                    decoding="async"
                    :fallback="getAvatarFallbackLabel(discussion.author.username)"
                  />
                  <span class="author-name">{{ discussion.author.username }}</span>
                </div>
              </div>
            </article>

            <LoadMoreSection
              :count="discussions.length"
              :total="total ?? undefined"
              :has-more="hasMore"
              :loading="isLoading"
              :sentinel-ref="setSentinelRef"
              @load-more="loadMore"
            />
          </div>
        </section>

        <!-- Hot Topics -->
        <section
          v-if="activeTab === 'hot'"
          ref="hotSectionRef"
          class="community-section content-auto-xl"
        >
          <div class="page-section-head">
            <div class="page-section-copy">
              <p class="page-section-kicker">{{ $t('community.guideTitle') }}</p>
              <h2 class="page-section-title">{{ $t('community.hotTopics') }}</h2>
              <p class="page-section-subtitle">{{ $t('community.guidePoint2') }}</p>
            </div>
          </div>

          <div v-if="isLoadingHot && hotTopics.length === 0" class="hot-topics-grid">
            <article v-for="i in 6" :key="i" class="topic-card page-list-card">
              <div class="topic-rank">#{{ i }}</div>
              <div class="topic-content">
                <Skeleton width="80%" height="20px" />
                <Skeleton width="50%" height="14px" />
              </div>
            </article>
          </div>
          <StateIndicator
            v-else-if="hotTopicsError && !isUsingHotFallback && hotTopics.length === 0"
            variant="error"
            title-tag="h2"
            :description="hotTopicsError.message ?? t('common.error')"
            @action="fetchHotTopics"
          />
          <StateIndicator
            v-else-if="hotTopics.length === 0"
            variant="empty"
            title-tag="h2"
            :description="$t('community.noHotTopics')"
          />
          <div v-else class="hot-topics-grid">
            <article
              v-for="(topic, index) in hotTopics"
              :key="topic.id"
              class="topic-card page-list-card"
              role="button"
              tabindex="0"
              @click="goToHotTopic(topic.route)"
              @keydown.enter.prevent="goToHotTopic(topic.route)"
              @keydown.space.prevent="goToHotTopic(topic.route)"
            >
              <div class="topic-rank">#{{ index + 1 }}</div>
              <div class="topic-content">
                <h3 class="topic-title">{{ topic.title }}</h3>
                <div class="topic-meta">
                  <span class="topic-count">
                    <AnimatedIcon name="sparkle" :fallback-icon="MessageSquare" size="sm" />
                    {{ topic.commentsCount }}
                  </span>
                  <span class="topic-platform">{{ topic.platformLabel }}</span>
                </div>
              </div>
            </article>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'CommunityPage' })

import {
  ref,
  computed,
  onMounted,
  onUnmounted,
  onActivated,
  onDeactivated,
  watch,
  onWatcherCleanup,
  nextTick,
} from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { MessageSquare, Flame, Search, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore, useDiscussionsStore } from '@/stores'
import { discussionService, communityService, type Discussion, ApiError } from '@/api'
import { getAvatarFallbackLabel, resolveAvatarSrc } from '@/utils/avatarPresentation'
import { formatRelativeTime } from '@/utils/date'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'
import { getPreferredScrollBehavior } from '@/utils/performance'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { useForwardedElementRef } from '@/composables/useForwardedElementRef'
import {
  getFallbackHotTopics,
  searchFallbackDiscussionsCursor,
} from '@/fallbacks/communityFallback'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import Button from '@/components/ui/Button.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ThumbnailImage from '@/components/ui/ThumbnailImage.vue'
import Avatar from '@/components/ui/Avatar.vue'
import DiscussionComposer from '@/components/community/DiscussionComposer.vue'
import ReferencedPostPreview from '@/components/community/ReferencedPostPreview.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { ControlButton, PageHeroShell, PageToolbar } from '@/components/appearance'

const router = useRouter()
const { t } = useI18n()
const authStore = useAuthStore()
const discStore = useDiscussionsStore()
const { isAuthenticated } = storeToRefs(authStore)

const activeTab = ref('recent')
const isPageActive = ref(true)

const discussions = computed(() => discStore.items)
const isLoading = computed(() => discStore.isLoading)
const error = computed(() => (discStore.error ? t(discStore.error) : null))
const total = computed(() => discStore.total)
const hasMore = computed(() => discStore.hasMore)

// Discussion search (local state - not in store)
const searchQuery = ref('')
const normalizedSearchQuery = computed(() => searchQuery.value.trim())
const searchResults = ref<Discussion[]>([])
const isSearching = ref(false)
const isSearchingMore = ref(false)
const searchError = ref<{ message: string | null } | null>(null)
const searchLoadMoreError = ref<string | null>(null)
const searchSource = ref<PublicPageDataSource>('live')
const searchNextCursor = ref<string | null>(null)
const searchHasMore = ref(false)
const seenSearchCursors = new Set<string>()
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null
let searchRequestToken = 0
let searchController: AbortController | null = null
let resumeSearchOnActivation = false

type HotTopicCard = {
  id: string
  title: string
  commentsCount: number
  platformLabel: string
  route: string
}

// Hot topics (local state)
const isLoadingHot = ref(false)
const hotTopicsError = ref<{ message: string | null } | null>(null)
const hotTopics = ref<HotTopicCard[]>([])
const hotTopicsSource = ref<PublicPageDataSource>('live')
let hotTopicsController: AbortController | null = null
let hotTopicsRequestToken = 0
const composerSectionRef = ref<HTMLElement | null>(null)
const recentSectionRef = ref<HTMLElement | null>(null)
const hotSectionRef = ref<HTMLElement | null>(null)

const { elementRef: sentinelRef, setElementRef: setSentinelRef } =
  useForwardedElementRef<HTMLElement>()

const thumbnailSizes = '(max-width: 640px) 60px, 80px'

let hasPrefetchedDiscussionDetailPage = false

const tabs = computed(() => [
  { id: 'recent' as const, label: t('community.recentDiscussions'), icon: MessageSquare },
  { id: 'hot' as const, label: t('community.hotTopics'), icon: Flame },
])
const isUsingHotFallback = computed(() => hotTopicsSource.value === 'fallback')
const COMMUNITY_HOT_TOPICS_SNAPSHOT_SCOPE = 'community/hot-topics'
const COMMUNITY_SEARCH_SNAPSHOT_SCOPE = 'community/search'
const recentLeadDiscussion = computed(() => discussions.value[0] ?? null)
const hotLeadTopic = computed(() => hotTopics.value[0] ?? null)
const recentLeadTitle = computed(
  () => recentLeadDiscussion.value?.title || t('community.recentDiscussions')
)
const recentLeadBody = computed(
  () => recentLeadDiscussion.value?.content || t('community.guidePoint1')
)
const recentLeadMeta = computed(() => {
  const discussion = recentLeadDiscussion.value
  if (!discussion) {
    return total.value ? `${total.value}` : t('community.guidePoint1')
  }

  return [discussion.author.username, formatTime(discussion.updated_at || discussion.created_at)]
    .filter(Boolean)
    .join(' · ')
})
const hotLeadTitle = computed(() => hotLeadTopic.value?.title || t('community.hotTopics'))
const hotLeadBody = computed(() => {
  if (hotLeadTopic.value) {
    return hotLeadTopic.value.platformLabel || t('community.guidePoint2')
  }
  if (isLoadingHot.value) {
    return t('community.guidePoint2')
  }
  return hotTopics.value.length === 0 ? t('community.noHotTopics') : t('community.guidePoint2')
})
const hotLeadMeta = computed(() => {
  if (hotLeadTopic.value) {
    return `${hotLeadTopic.value.commentsCount}`
  }
  return hotTopics.value.length > 0 ? `${hotTopics.value.length}` : t('community.guidePoint3')
})

function switchTab(tabId: string) {
  activeTab.value = tabId
  if (tabId === 'hot' && hotTopics.value.length === 0) {
    void fetchHotTopics()
  }
}

function handleDiscussionCreated() {
  void discStore.fetchDiscussions(true)
}

function prefetchDiscussionDetailPage() {
  if (hasPrefetchedDiscussionDetailPage) return
  hasPrefetchedDiscussionDetailPage = true
  import('@/views/DiscussionDetailPage.vue').catch(() => {})
}

function formatTime(dateStr: string): string {
  return formatRelativeTime(dateStr, t)
}

function goToDiscussion(discussionId: string) {
  router.push(`/community/discussions/${discussionId}`)
}

function goToHotTopic(routePath: string) {
  router.push(routePath)
}

function goToLogin() {
  router.push('/login')
}

function goToExplore() {
  router.push('/explore')
}

function scrollToElement(target: HTMLElement | null) {
  target?.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'start' })
}

async function scrollToComposer() {
  await nextTick()
  scrollToElement(composerSectionRef.value)
}

async function focusRecentDiscussions() {
  activeTab.value = 'recent'
  await nextTick()
  scrollToElement(recentSectionRef.value)
}

async function focusHotTopics() {
  activeTab.value = 'hot'
  if (hotTopics.value.length === 0) {
    void fetchHotTopics()
  }
  await nextTick()
  scrollToElement(hotSectionRef.value)
}

async function fetchDiscussions(): Promise<boolean> {
  return discStore.fetchDiscussions(true)
}

async function loadMore(): Promise<boolean> {
  if (normalizedSearchQuery.value) {
    if (!searchHasMore.value || isSearching.value || isSearchingMore.value) return false
    return searchDiscussions(normalizedSearchQuery.value, false)
  }
  if (!hasMore.value || isLoading.value) return false
  return discStore.loadMore()
}

async function fetchHotTopics() {
  hotTopicsController?.abort()
  const controller = new AbortController()
  hotTopicsController = controller
  const requestToken = ++hotTopicsRequestToken
  isLoadingHot.value = true
  hotTopicsError.value = null

  try {
    const res = await communityService.getTrending(
      '7d',
      { limit: 6 },
      {
        signal: controller.signal,
        skipErrorToast: true,
      }
    )
    if (controller.signal.aborted || requestToken !== hotTopicsRequestToken) return
    hotTopics.value = res.items.slice(0, 6).map((topic) => ({
      id: topic.post_id,
      title: topic.title || t('community.hotTopics'),
      commentsCount: topic.comment_count,
      platformLabel: topic.platform,
      route: topic.post_id ? `/post/${topic.post_id}` : '/community',
    }))
    hotTopicsSource.value = 'live'
    try {
      await setPublicSnapshot(COMMUNITY_HOT_TOPICS_SNAPSHOT_SCOPE, { limit: 6 }, hotTopics.value)
    } catch {
      // Optional offline persistence must not replace a successful live response.
    }
  } catch (err) {
    if (
      controller.signal.aborted ||
      (err instanceof DOMException && err.name === 'AbortError') ||
      requestToken !== hotTopicsRequestToken
    ) {
      return
    }
    const cachedTopics = await getPublicSnapshot<HotTopicCard[]>(
      COMMUNITY_HOT_TOPICS_SNAPSHOT_SCOPE,
      {
        limit: 6,
      }
    )
    if (controller.signal.aborted || requestToken !== hotTopicsRequestToken) return
    hotTopics.value =
      cachedTopics ??
      getFallbackHotTopics(6).map((topic) => ({
        id: topic.id,
        title: topic.title,
        commentsCount: topic.comments_count,
        platformLabel: topic.category,
        route: topic.referenced_post?.id
          ? `/post/${topic.referenced_post.id}`
          : `/community/discussions/${topic.id}`,
      }))
    hotTopicsSource.value = cachedTopics ? 'cached' : 'fallback'
    hotTopicsError.value = null
    if (hotTopics.value.length > 0 || isServiceUnavailableError(err)) {
      return
    }
    hotTopicsError.value = { message: err instanceof ApiError ? err.message : null }
  } finally {
    if (requestToken === hotTopicsRequestToken) {
      isLoadingHot.value = false
      if (hotTopicsController === controller) {
        hotTopicsController = null
      }
    }
  }
}

function clearSearch() {
  searchController?.abort()
  searchController = null
  resumeSearchOnActivation = false
  searchQuery.value = ''
  searchResults.value = []
  isSearching.value = false
  isSearchingMore.value = false
  searchError.value = null
  searchLoadMoreError.value = null
  searchSource.value = 'live'
  searchNextCursor.value = null
  searchHasMore.value = false
  seenSearchCursors.clear()
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  searchDebounceTimer = null
}

function cleanupCommunityTransientState() {
  resumeSearchOnActivation ||= Boolean(searchDebounceTimer) || isSearching.value
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  searchController?.abort()
  searchController = null
  searchRequestToken += 1
  isSearching.value = false
  isSearchingMore.value = false
  hotTopicsRequestToken += 1
  hotTopicsController?.abort()
  hotTopicsController = null
  isLoadingHot.value = false
}

async function searchDiscussions(q: string, reset = true): Promise<boolean> {
  if (!isPageActive.value) return false
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  searchController?.abort()
  const controller = new AbortController()
  searchController = controller
  const { signal } = controller
  const token = ++searchRequestToken
  const requestCursor = reset ? null : searchNextCursor.value
  searchLoadMoreError.value = null
  if (reset) {
    resumeSearchOnActivation = false
    isSearching.value = true
    searchError.value = null
  } else {
    isSearchingMore.value = true
  }
  try {
    let res: { items: Discussion[]; next_cursor?: string | null; has_more: boolean }
    let responseSource: PublicPageDataSource = 'live'
    try {
      res = await discussionService.search(q, { limit: 20, cursor: requestCursor }, { signal })
    } catch (err) {
      if (signal.aborted || token !== searchRequestToken) return false
      if (!isServiceUnavailableError(err)) throw err
      const cachedResults = await getPublicSnapshot<typeof res>(COMMUNITY_SEARCH_SNAPSHOT_SCOPE, {
        q,
        cursor: requestCursor,
        limit: 20,
      })
      if (signal.aborted || token !== searchRequestToken) return false
      res =
        cachedResults ?? searchFallbackDiscussionsCursor(q, { limit: 20, cursor: requestCursor })
      responseSource = cachedResults ? 'cached' : 'fallback'
    }
    if (signal.aborted || token !== searchRequestToken) return false
    const next = readFeedCursor(res, reset ? undefined : seenSearchCursors)
    searchResults.value = mergeById(reset ? [] : searchResults.value, res.items)
    if (reset || !next) seenSearchCursors.clear()
    if (next) seenSearchCursors.add(next)
    searchNextCursor.value = next
    searchHasMore.value = next !== null
    searchSource.value = responseSource
    searchError.value = null
    if (responseSource === 'live') {
      try {
        await setPublicSnapshot(
          COMMUNITY_SEARCH_SNAPSHOT_SCOPE,
          { q, cursor: requestCursor, limit: 20 },
          res
        )
      } catch {
        // Keep the confirmed result and cursor if offline persistence is unavailable.
      }
    }
    return !signal.aborted && token === searchRequestToken
  } catch (err: unknown) {
    if (
      signal.aborted ||
      (err instanceof DOMException && err.name === 'AbortError') ||
      token !== searchRequestToken
    ) {
      return false
    }
    if (reset) searchError.value = { message: err instanceof ApiError ? err.message : null }
    else searchLoadMoreError.value = err instanceof ApiError ? err.message : t('common.error')
    return false
  } finally {
    if (token === searchRequestToken) {
      isSearching.value = false
      isSearchingMore.value = false
    }
    if (searchController === controller) {
      searchController = null
    }
  }
}

watch(
  () => normalizedSearchQuery.value,
  (query) => {
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer)
      searchDebounceTimer = null
    }
    searchController?.abort()
    searchController = null
    searchRequestToken += 1
    isSearching.value = Boolean(query) && isPageActive.value
    isSearchingMore.value = false
    searchResults.value = []
    searchError.value = null
    searchSource.value = 'live'
    searchNextCursor.value = null
    searchHasMore.value = false
    searchLoadMoreError.value = null
    seenSearchCursors.clear()
    resumeSearchOnActivation = Boolean(query)

    if (!query) {
      searchResults.value = []
      searchError.value = null
      return
    }

    if (isPageActive.value) {
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null
        void searchDiscussions(query)
      }, 350)
    }

    onWatcherCleanup(() => {
      if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer)
        searchDebounceTimer = null
      }
      searchController?.abort()
      searchController = null
    })
  },
  { flush: 'sync' }
)

useInfiniteScroll(sentinelRef, loadMore, {
  rootMargin: '800px',
  enabled: () =>
    isPageActive.value &&
    ((normalizedSearchQuery.value &&
      searchHasMore.value &&
      !searchLoadMoreError.value &&
      !isSearching.value &&
      !isSearchingMore.value) ||
      (!normalizedSearchQuery.value &&
        activeTab.value === 'recent' &&
        hasMore.value &&
        !isLoading.value)),
})

onMounted(() => {
  if (discussions.value.length === 0 && !hasMore.value) {
    void discStore.fetchDiscussions(true)
  }
  if (hotTopics.value.length === 0) {
    void fetchHotTopics()
  }
})

onActivated(() => {
  isPageActive.value = true
  if (resumeSearchOnActivation && normalizedSearchQuery.value) {
    void searchDiscussions(normalizedSearchQuery.value)
  }
  if (activeTab.value === 'recent' && discussions.value.length === 0 && !hasMore.value) {
    void discStore.fetchDiscussions(true)
  }
  if (hotTopics.value.length === 0) {
    void fetchHotTopics()
  }
})

onDeactivated(() => {
  isPageActive.value = false
  cleanupCommunityTransientState()
})

onUnmounted(() => {
  cleanupCommunityTransientState()
})
</script>
