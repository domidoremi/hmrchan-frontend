<template>
  <div class="author-detail-page">
    <div class="container">
      <RouterLink class="author-back-link" to="/authors">← {{ $t('nav.authors') }}</RouterLink>
      <StateIndicator
        v-if="error"
        variant="error"
        :description="error.message ?? $t('common.error')"
        @action="fetchAuthor()"
      />

      <template v-else>
        <div v-if="showingOffline" class="author-offline-retry">
          <p role="status">{{ $t('error.serviceUnavailable') }}</p>
          <Button
            :aria-disabled="isLoading || isLoadingMore || undefined"
            :aria-busy="isLoading || undefined"
            @click="retryAuthor"
          >
            {{ $t(isLoading ? 'common.loading' : 'common.retry') }}
          </Button>
        </div>
        <div class="author-header empty-surface">
          <template v-if="showSkeleton">
            <Skeleton variant="avatar" width="80px" height="80px" />
            <div class="author-info">
              <Skeleton width="12.5rem" height="1.75rem" />
              <Skeleton width="7.5rem" height="1rem" />
            </div>
          </template>

          <template v-else-if="author">
            <PublicAuthorAvatar
              class="author-avatar"
              :size="88"
              :src="author.avatar_url"
              :author-id="author.id"
              :alt="author.display_name || author.name || author.username"
              loading="eager"
            />

            <div class="author-info">
              <h1 ref="authorHeading" class="author-name" tabindex="-1">
                {{ author.display_name || author.name || author.username }}
              </h1>
              <p class="author-username">@{{ author.username }}</p>
              <p v-if="author.bio || author.description" class="author-biography">
                {{ author.bio || author.description }}
              </p>
              <p v-if="author.post_count != null" class="author-post-count">
                {{ $t('author.postCount', { count: author.post_count }) }}
              </p>
            </div>
          </template>
        </div>

        <h2 class="author-section-title">{{ $t('author.posts') }}</h2>
        <div v-if="showSkeleton || posts.length" ref="postsGrid" class="posts-grid">
          <template v-if="showSkeleton">
            <div v-for="i in 6" :key="i" class="post-card page-list-card">
              <Skeleton variant="image" width="100%" />
            </div>
          </template>

          <template v-else>
            <PostCard
              v-for="post in posts"
              :key="post.id"
              v-memo="getPostMemo(post)"
              :post="post"
              aspect-ratio="1"
              thumbnail-size="small"
              :show-content="false"
              :prefetch-on-hover="false"
              :preload-large-image-on-hover="false"
              @click="goToPost"
            />
          </template>
        </div>
        <div
          ref="postsStatus"
          class="author-pagination-status"
          :class="{ 'sr-only': !postsFinished && !showEmptyPosts }"
          role="status"
          aria-atomic="true"
          tabindex="-1"
        >
          <StateIndicator v-if="showEmptyPosts" variant="empty" />
          <template v-else-if="postsFinished">{{ $t('common.noMoreItems') }}</template>
        </div>
        <div v-if="postsCursor || isLoadingMore" class="author-load-more">
          <p v-if="postsError" role="alert">{{ postsError.message ?? $t('common.error') }}</p>
          <Button
            :aria-disabled="isLoading || isLoadingMore || undefined"
            :aria-busy="isLoadingMore || undefined"
            @click="loadMorePosts"
          >
            <span v-if="isLoadingMore" class="spinner spinner-sm" aria-hidden="true" />
            {{
              $t(
                isLoadingMore
                  ? 'common.loadingMore'
                  : postsError
                    ? 'common.retry'
                    : 'common.loadMore'
              )
            }}
          </Button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AuthorDetailPage' })

import { ref, computed, watch, nextTick, onBeforeUnmount, useTemplateRef } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { authorService, type AuthorResponse, type PostListItem, ApiError } from '@/api'
import { authorCache, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { applyPageMeta } from '@/utils/pageMeta'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'
import { getFallbackAuthorById, getFallbackAuthorPosts } from '@/fallbacks/authorsFallback'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import PublicAuthorAvatar from '@/components/business/PublicAuthorAvatar.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Button from '@/components/ui/Button.vue'
import PostCard from '@/components/business/PostCard.vue'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'

const route = useRoute()

const { t } = useI18n()

const authorId = computed(() =>
  route.name === 'author-detail' ? (route.params['id'] as string) : ''
)

const navigate = useNavigationFeedback(() => t('author.posts'), [authorId, () => route.fullPath])

const author = ref<AuthorResponse | null>(null)
const authorHeading = useTemplateRef<HTMLHeadingElement>('authorHeading')
const posts = ref<PostListItem[]>([])
const postsGrid = useTemplateRef<HTMLDivElement>('postsGrid')
const postsStatus = useTemplateRef<HTMLDivElement>('postsStatus')
const postsFinished = ref(false)
const postsCursor = ref<string | null>(null)
const seenPostCursors = new Set<string>()
const isLoadingMore = ref(false)
const postsError = ref<{ message: string | null } | null>(null)
let paginationController: AbortController | null = null
const isLoading = ref(false)
const error = ref<{ message: string | null } | null>(null)
const dataSource = ref<PublicPageDataSource>('live')
const showingOffline = computed(() => dataSource.value !== 'live')
const showSkeleton = computed(() => isLoading.value && !showingOffline.value)
const showEmptyPosts = computed(
  () => !showSkeleton.value && !postsCursor.value && !posts.value.length
)
let authorController: AbortController | null = null
let loadedAuthorId: string | null = null
const AUTHOR_DETAIL_SNAPSHOT_SCOPE = 'author/detail'

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

function abortAuthorRequest() {
  paginationController?.abort()
  paginationController = null
  isLoadingMore.value = false
  authorController?.abort()
  authorController = null
  isLoading.value = false
}

function getPostMemo(post: PostListItem) {
  return [
    post.id,
    post.platform,
    post.thumbnail_url ?? '',
    post.title ?? '',
    post.author_name ?? '',
    post.like_count,
    post.comment_count,
    post.view_count,
    post.published_at ?? '',
  ] as const
}

function syncAuthorMeta(currentAuthor: AuthorResponse | null | undefined) {
  const title =
    currentAuthor?.display_name?.trim() ||
    currentAuthor?.name?.trim() ||
    currentAuthor?.username?.trim()

  if (!title) return

  applyPageMeta({
    title,
    description: currentAuthor?.bio ?? currentAuthor?.description,
    canonicalPath: route.path,
    ogType: 'article',
    ogImage: currentAuthor?.avatar_url ?? null,
  })
}

function setPostsCursor(next: string | null) {
  postsCursor.value = next
  if (next) seenPostCursors.add(next)
  else seenPostCursors.clear()
}

async function loadMorePosts(event: MouseEvent) {
  const targetId = authorId.value
  if (!targetId || isLoading.value || isLoadingMore.value || !postsCursor.value) return
  const trigger = event.currentTarget
  const known = new Set(posts.value.map(({ id }) => id))
  const controller = new AbortController()
  paginationController = controller
  const current = () =>
    paginationController === controller && !controller.signal.aborted && targetId === authorId.value
  isLoadingMore.value = true
  postsError.value = null
  try {
    const response = await authorService.listAuthorPosts(
      targetId,
      { cursor: postsCursor.value, limit: 24 },
      { signal: controller.signal, skipErrorToast: true }
    )
    if (!current()) return
    const next = readFeedCursor(response, seenPostCursors)
    posts.value = mergeById(posts.value, response.items)
    setPostsCursor(next)
    postsFinished.value = !next
    await nextTick()
    if (
      !current() ||
      !(trigger instanceof HTMLButtonElement) ||
      !trigger.isConnected ||
      trigger.ownerDocument.activeElement !== trigger
    )
      return
    const firstNew = posts.value.find(({ id }) => !known.has(id))
    if (firstNew) {
      const card = Array.from(
        postsGrid.value?.querySelectorAll<HTMLButtonElement>('button[data-post-id]') ?? []
      ).find((candidate) => candidate.dataset['postId'] === firstNew.id)
      card?.focus()
    }
    if (!next && trigger.ownerDocument.activeElement === trigger) postsStatus.value?.focus()
  } catch (err) {
    if (current()) postsError.value = { message: err instanceof ApiError ? err.message : null }
  } finally {
    if (paginationController === controller) {
      isLoadingMore.value = false
      paginationController = null
    }
  }
}

async function retryAuthor(event: MouseEvent) {
  if (isLoading.value || isLoadingMore.value) return
  if (event.currentTarget instanceof HTMLButtonElement) await fetchAuthor(event.currentTarget)
}

async function fetchAuthor(retryTrigger?: HTMLButtonElement) {
  const targetAuthorId = authorId.value
  const keepOffline = Boolean(retryTrigger && showingOffline.value)
  abortAuthorRequest()
  if (!targetAuthorId) return
  if (loadedAuthorId === targetAuthorId) {
    syncAuthorMeta(author.value)
    return
  }
  loadedAuthorId = null
  const controller = new AbortController()
  authorController = controller

  isLoading.value = true
  error.value = null
  if (!keepOffline) {
    postsError.value = null
    postsFinished.value = false
    dataSource.value = 'live'
    if (author.value?.id !== targetAuthorId) {
      author.value = null
      posts.value = []
    }
    setPostsCursor(null)
  }

  try {
    const config = { signal: controller.signal, skipErrorToast: true }
    const live = Promise.all([
      authorService.getAuthor(targetAuthorId, config),
      authorService.listAuthorPosts(targetAuthorId, { cursor: null, limit: 24 }, config),
    ])
    if (!keepOffline) {
      const cached = await Promise.race([
        authorCache.getAuthor(targetAuthorId),
        live.then(() => undefined),
      ])
      if (authorController !== controller) return

      if (cached) {
        author.value = cached.data as AuthorResponse
        syncAuthorMeta(author.value)
      }
    }

    const [authorRes, postsRes] = await live
    if (authorController !== controller) return

    const next = readFeedCursor(postsRes)
    const firstPosts = mergeById([], postsRes.items)
    author.value = authorRes
    posts.value = firstPosts
    syncAuthorMeta(authorRes)

    await authorCache.setAuthor(targetAuthorId, authorRes)
    if (authorController !== controller) return
    await setPublicSnapshot(
      AUTHOR_DETAIL_SNAPSHOT_SCOPE,
      { id: targetAuthorId },
      {
        author: authorRes,
        posts: firstPosts,
        next_cursor: next,
      }
    )
    if (authorController !== controller) return
    postsError.value = null
    postsFinished.value = false
    seenPostCursors.clear()
    setPostsCursor(next)
    loadedAuthorId = targetAuthorId

    dataSource.value = 'live'
    if (retryTrigger && retryTrigger.ownerDocument.activeElement === retryTrigger) {
      isLoading.value = false
      await nextTick()
      if (
        authorController === controller &&
        retryTrigger.ownerDocument.activeElement === retryTrigger.ownerDocument.body
      ) {
        authorHeading.value?.focus()
      }
    }
  } catch (err) {
    if (authorController !== controller) return
    controller.abort()
    if (isAbortError(err)) return

    if (isServiceUnavailableError(err)) {
      if (keepOffline) return
      const cachedSnapshot = await getPublicSnapshot<{
        author: AuthorResponse
        posts: PostListItem[]
        next_cursor?: string | null
      }>(AUTHOR_DETAIL_SNAPSHOT_SCOPE, { id: targetAuthorId })
      if (authorController !== controller) return

      if (cachedSnapshot) {
        author.value = cachedSnapshot.author
        posts.value = cachedSnapshot.posts
        const next = cachedSnapshot.next_cursor
        setPostsCursor(typeof next === 'string' && next.trim() ? next : null)
        dataSource.value = 'cached'
        error.value = null
        syncAuthorMeta(cachedSnapshot.author)
        return
      }

      const fallbackAuthor = getFallbackAuthorById(targetAuthorId)
      if (fallbackAuthor) {
        const fallbackPosts = getFallbackAuthorPosts(targetAuthorId, {
          cursor: null,
          limit: 24,
        })
        author.value = fallbackAuthor
        posts.value = fallbackPosts.items
        dataSource.value = 'fallback'
        error.value = null
        syncAuthorMeta(fallbackAuthor)
        return
      }
    }

    error.value = { message: err instanceof ApiError ? err.message : null }
  } finally {
    if (authorController === controller) {
      isLoading.value = false
      authorController = null
    }
  }
}

function goToPost(postId: string, thumbnailSrc: string | null) {
  storePostNavigationContext(posts.value, postId, 'author')
  cachePostThumbnailPreview(postId, thumbnailSrc)
  return navigate(`/post/${postId}`)
}

watch(authorId, () => fetchAuthor(), { immediate: true })
onBeforeUnmount(abortAuthorRequest)
</script>

<style scoped>
.author-detail-page {
  padding: var(--spacing-4) 0;
}

.container {
  display: grid;
  gap: var(--spacing-4);
}

.author-offline-retry {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-3);
}

.author-offline-retry p {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.author-header {
  display: flex;
  align-items: center;
  gap: var(--spacing-4);
}

.author-avatar {
  --avatar-size: 4.5rem;
}

@media (min-width: 768px) {
  .author-header {
    gap: var(--spacing-5);
  }

  .author-avatar {
    --avatar-size: 5.5rem;
  }
}

.author-section-title {
  font-size: var(--text-lg);
  margin: 0;
}

.posts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr));
  gap: var(--spacing-3);
}

.author-pagination-status {
  margin: 0;
  color: var(--color-text-secondary);
  text-align: center;
}

.author-pagination-status:focus-visible {
  outline: 0.125rem solid var(--color-ring);
  outline-offset: 0.25rem;
}

.author-load-more button[aria-disabled='true'],
.author-offline-retry button[aria-disabled='true'] {
  cursor: wait;
}

.post-card {
  overflow: hidden;
}

.post-card-btn {
  display: block;
  width: 100%;
  text-align: left;
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
}
</style>
