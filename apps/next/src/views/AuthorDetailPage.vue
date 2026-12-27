<template>
  <div class="author-detail-page">
    <div ref="detail" class="container">
      <RouterLink class="author-back-link" to="/authors">← {{ $t('nav.authors') }}</RouterLink>
      <StateIndicator
        v-if="error && !isUsingFallback"
        variant="error"
        :description="error"
        @action="fetchAuthor()"
      />

      <template v-else>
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
              :alt="authorTitle(author)"
              loading="eager"
            />

            <div class="author-info">
              <h1 class="author-name">
                {{ authorTitle(author) }}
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
        <div class="posts-grid">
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
              :data-pagination-id="post.id"
              :post="post"
              aspect-ratio="1"
              thumbnail-size="small"
              :show-content="false"
              :prefetch-on-hover="false"
              :preload-large-image-on-hover="false"
              @click="goToPost"
            />

            <StateIndicator
              v-if="posts.length === 0 && !showPostAction"
              variant="empty"
              tabindex="-1"
            />
          </template>
        </div>
        <div v-if="showPostAction" class="author-load-more">
          <p v-if="postsError" role="alert">{{ postsError }}</p>
          <Button
            class="load-more-btn"
            :aria-disabled="postsBusy ? 'true' : undefined"
            :aria-busy="postsBusy ? 'true' : undefined"
            @click="loadMorePosts"
          >
            {{
              t(
                postsBusy
                  ? 'common.loadingMore'
                  : needsPostsRefresh || postsError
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

import { ref, shallowRef, computed, watch, onBeforeUnmount, useTemplateRef } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { authorService, type AuthorResponse, type PostListItem, ApiError } from '@/api'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { usePaginationFocus } from '@/composables/usePaginationFocus'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import {
  authorCache,
  deletePublicSnapshot,
  getPublicSnapshot,
  setPublicSnapshot,
} from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
import { readFeedCursor } from '@/utils/feedCursor'
import { mergeById } from '@/utils/mergeById'
import { isCachedPostList } from '@/utils/postList'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { applyPageMeta } from '@/utils/pageMeta'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'
import { getFallbackAuthorById, getFallbackAuthorPosts } from '@/fallbacks/authorsFallback'
import {
  isNetworkTransportError,
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import PublicAuthorAvatar from '@/components/business/PublicAuthorAvatar.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Button from '@/components/ui/Button.vue'
import PostCard from '@/components/business/PostCard.vue'

const route = useRoute()
const router = useRouter()

const { t } = useI18n()

const authorId = computed(() =>
  route.name === 'author-detail' ? (route.params['id'] as string) : ''
)

type AuthorRequestError = ApiError | 'common.error' | null

const author = ref<AuthorResponse | null>(null)
const posts = ref<PostListItem[]>([])
const postsCursor = ref<string | null>(null)
const hasMorePosts = computed(() => postsCursor.value !== null)
const needsPostsRefresh = ref(false)
const isLoadingMore = ref(false)
const postsRequestError = shallowRef<AuthorRequestError>(null)
const postsError = computed(() => resolveRequestError(postsRequestError.value) ?? '')
let paginationController: AbortController | null = null
const seenPostCursors = new Set<string>()
const isLoading = ref(false)
const showSkeleton = computed(() => isLoading.value && !needsPostsRefresh.value)
const postsBusy = computed(() => isLoading.value || isLoadingMore.value)
const showPostAction = computed(
  () => hasMorePosts.value || needsPostsRefresh.value || !!postsError.value
)
const detail = useTemplateRef<HTMLElement>('detail')
const paginationFocus = usePaginationFocus(
  detail,
  '.posts-grid > button, .state-indicator--error button'
)
const requestError = shallowRef<AuthorRequestError>(null)
const error = computed(() => resolveRequestError(requestError.value))
const dataSource = ref<PublicPageDataSource>('live')
const isUsingFallback = computed(() => dataSource.value === 'fallback')
let liveAuthorId = ''
let authorController: AbortController | null = null
const AUTHOR_DETAIL_SNAPSHOT_SCOPE = 'author/detail'

function resolveRequestError(failure: AuthorRequestError): string | null {
  if (failure instanceof ApiError) {
    return failure.messageKey ? t(failure.messageKey) : failure.message
  }
  return failure ? t(failure) : null
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

function isAuthorAccessLost(err: unknown): err is ApiError {
  return err instanceof ApiError && [401, 403, 404, 410].includes(err.status)
}

function abortAuthorRequests() {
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

type AuthorMeta = Partial<
  Record<'display_name' | 'name' | 'username' | 'bio' | 'description' | 'avatar_url', string | null>
>

function isAuthorMeta(value: unknown): value is AuthorMeta {
  if (!value || typeof value !== 'object') return false
  const meta: Partial<Record<keyof AuthorMeta, unknown>> = value
  const names = [meta.display_name, meta.name, meta.username]
  return (
    names.some((name) => typeof name === 'string' && name.trim()) &&
    [...names, meta.bio, meta.description, meta.avatar_url].every(
      (field) => field == null || typeof field === 'string'
    )
  )
}

function authorTitle(meta: AuthorMeta) {
  return meta.display_name?.trim() || meta.name?.trim() || meta.username?.trim() || ''
}

function syncAuthorMeta(targetAuthorId: string, currentAuthor: AuthorMeta | null) {
  if (targetAuthorId !== authorId.value || !currentAuthor) return
  const title = authorTitle(currentAuthor)
  if (!title) return

  applyPageMeta({
    title,
    description: currentAuthor.bio ?? currentAuthor.description,
    canonicalPath: route.path,
    ogType: 'article',
    ogImage: currentAuthor.avatar_url ?? null,
  })
}

watch(showPostAction, (visible) => {
  const targetId = authorId.value
  if (visible || !targetId || postsBusy.value) return
  const restoreFocus = paginationFocus.prepareCompletion()
  void restoreFocus?.(() => authorId.value === targetId && !postsBusy.value)
})

async function loadMorePosts() {
  const targetId = authorId.value
  if (!targetId || postsBusy.value) return
  if (needsPostsRefresh.value) return fetchAuthor(true)
  const requestCursor = postsCursor.value
  if (!requestCursor) return

  const controller = new AbortController()
  paginationController = controller
  isLoadingMore.value = true
  postsRequestError.value = null
  try {
    const response = await authorService.listAuthorPosts(
      targetId,
      { cursor: requestCursor, limit: 24 },
      { signal: controller.signal, skipErrorToast: true }
    )
    if (controller.signal.aborted) return
    const nextCursor = readFeedCursor(response, seenPostCursors)
    posts.value = mergeById(posts.value, response.items, publicIdKey)
    postsCursor.value = nextCursor
    if (nextCursor) seenPostCursors.add(nextCursor)
  } catch (err) {
    if (controller.signal.aborted || isAbortError(err)) return
    if (isAuthorAccessLost(err)) {
      discardAuthorPage(targetId, err)
      return
    }
    postsRequestError.value = err instanceof ApiError ? err : 'common.error'
  } finally {
    if (paginationController === controller) {
      isLoadingMore.value = false
      paginationController = null
    }
  }
}

function resolveFirstPageCursor(cursor: unknown, hasMore: unknown) {
  return hasMore === true && typeof cursor === 'string' && cursor.trim() ? cursor : null
}

function applyFirstPageCursor(cursor: unknown, hasMore: unknown) {
  const next = resolveFirstPageCursor(cursor, hasMore)
  postsCursor.value = next
  needsPostsRefresh.value = hasMore !== false && !next
  if (next) seenPostCursors.add(next)
  return next
}

async function loadCachedAuthorMeta(targetAuthorId: string, signal: AbortSignal) {
  try {
    const cached = await authorCache.getAuthor(publicIdKey(targetAuthorId))
    if (!signal.aborted && !liveAuthorId && isAuthorMeta(cached?.data)) {
      syncAuthorMeta(targetAuthorId, cached.data)
    }
  } catch (readError) {
    reportClientError('author.cache_read_failed', readError)
  }
}

async function readAuthorSnapshot(targetAuthorId: string) {
  try {
    const saved = await getPublicSnapshot<{
      author: AuthorResponse
      posts: PostListItem[]
      next_cursor?: string | null
      has_more?: boolean
    }>(AUTHOR_DETAIL_SNAPSHOT_SCOPE, { id: publicIdKey(targetAuthorId) })
    if (
      saved &&
      matchesPublicId(saved.author?.id, targetAuthorId) &&
      isAuthorMeta(saved.author) &&
      isCachedPostList(saved.posts)
    )
      return saved
    return undefined
  } catch (readError) {
    reportClientError('author.cache_read_failed', readError, { source: 'snapshot' })
    // A failed read, unlike a cache miss, cannot rule out a usable offline page.
    return null
  }
}

function discardAuthorPage(targetAuthorId: string, error: ApiError) {
  // Pagination can fail while the first page is still persisting its profile.
  abortAuthorRequests()
  liveAuthorId = ''
  author.value = null
  posts.value = []
  postsCursor.value = null
  needsPostsRefresh.value = false
  dataSource.value = 'live'
  requestError.value = error.messageKey || error.message.trim() ? error : 'common.error'
  if (targetAuthorId === authorId.value) applyPageMeta({ canonicalPath: route.path })

  const id = publicIdKey(targetAuthorId)
  void authorCache.deleteAuthor(id).catch((failure: unknown) => {
    reportClientError('author.cache_delete_failed', failure, { source: 'author' })
  })
  void deletePublicSnapshot(AUTHOR_DETAIL_SNAPSHOT_SCOPE, { id }).catch((failure: unknown) => {
    reportClientError('author.cache_delete_failed', failure, { source: 'snapshot' })
  })
}

async function fetchAuthor(retryPosts = false) {
  const targetAuthorId = authorId.value
  if (!targetAuthorId) return
  abortAuthorRequests()
  const controller = new AbortController()
  const { signal } = controller
  authorController = controller

  const keepPage = retryPosts && matchesPublicId(author.value?.id, targetAuthorId)
  isLoading.value = true
  requestError.value = null
  postsRequestError.value = null
  needsPostsRefresh.value = keepPage
  postsCursor.value = null
  seenPostCursors.clear()

  if (!keepPage) {
    liveAuthorId = ''
    dataSource.value = 'live'
    void loadCachedAuthorMeta(targetAuthorId, signal)
  }
  try {
    const [authorRes, postsRes] = await Promise.all([
      authorService.getAuthor(targetAuthorId, { signal, skipErrorToast: true }),
      authorService.listAuthorPosts(
        targetAuthorId,
        { cursor: null, limit: 24 },
        { signal, skipErrorToast: true }
      ),
    ])

    if (signal.aborted) return

    if (!isAuthorMeta(authorRes)) throw new Error('Invalid author metadata')
    const firstPagePosts = mergeById([], postsRes.items, publicIdKey)
    // An empty retry with no way to continue cannot replace a readable page.
    if (keepPage && !firstPagePosts.length) readFeedCursor(postsRes, seenPostCursors)
    author.value = authorRes
    posts.value = firstPagePosts
    const firstPageCursor = applyFirstPageCursor(postsRes.next_cursor, postsRes.has_more)
    dataSource.value = 'live'
    liveAuthorId = targetAuthorId
    syncAuthorMeta(targetAuthorId, authorRes)
    isLoading.value = false

    try {
      await authorCache.setAuthor(publicIdKey(targetAuthorId), authorRes)
    } catch (writeError) {
      reportClientError('author.cache_write_failed', writeError)
    }
    if (signal.aborted) return
    if (needsPostsRefresh.value) {
      if (!firstPagePosts.length) return
      const saved = await readAuthorSnapshot(targetAuthorId)
      if (signal.aborted || saved === null) return
      if (saved && resolveFirstPageCursor(saved.next_cursor, saved.has_more)) return
      if (saved?.has_more === false && saved.posts.length) return
    }
    try {
      await setPublicSnapshot(
        AUTHOR_DETAIL_SNAPSHOT_SCOPE,
        { id: publicIdKey(targetAuthorId) },
        {
          author: authorRes,
          posts: firstPagePosts,
          next_cursor: firstPageCursor,
          has_more: Boolean(postsRes.has_more),
        }
      )
    } catch (writeError) {
      reportClientError('author.cache_write_failed', writeError)
    }
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    if (isAuthorAccessLost(err)) {
      discardAuthorPage(targetAuthorId, err)
      return
    }
    if (keepPage) {
      postsRequestError.value = err instanceof ApiError ? err : 'common.error'
      return
    }
    liveAuthorId = ''

    const serviceUnavailable = isServiceUnavailableError(err)
    if (serviceUnavailable || isNetworkTransportError(err)) {
      controller.abort()
      const cachedSnapshot = await readAuthorSnapshot(targetAuthorId)
      if (authorController !== controller) return

      if (cachedSnapshot) {
        author.value = cachedSnapshot.author
        posts.value = mergeById([], cachedSnapshot.posts, publicIdKey)
        applyFirstPageCursor(cachedSnapshot.next_cursor, cachedSnapshot.has_more)
        dataSource.value = 'cached'
        requestError.value = null
        syncAuthorMeta(targetAuthorId, cachedSnapshot.author)
        return
      }
    }

    needsPostsRefresh.value = false
    if (serviceUnavailable) {
      const fallbackAuthor = getFallbackAuthorById(targetAuthorId)
      if (fallbackAuthor) {
        const fallbackPosts = getFallbackAuthorPosts(targetAuthorId, {
          cursor: null,
          limit: 24,
        })
        author.value = fallbackAuthor
        posts.value = mergeById([], fallbackPosts.items, publicIdKey)
        dataSource.value = 'fallback'
        requestError.value = null
        syncAuthorMeta(targetAuthorId, fallbackAuthor)
        return
      }
    }

    requestError.value = err instanceof ApiError ? err : 'common.error'
  } finally {
    controller.abort()
    if (authorController === controller) {
      isLoading.value = false
      authorController = null
    }
  }
}

function goToPost(postId: string, thumbnailSrc: string | null) {
  storePostNavigationContext(posts.value, postId, 'author')
  cachePostThumbnailPreview(postId, thumbnailSrc)
  router.push(`/post/${postId}`)
}

watch(
  authorId,
  (nextAuthorId) => {
    if (!nextAuthorId) {
      if (authorController && (isLoading.value || !liveAuthorId)) abortAuthorRequests()
      return
    }
    if (nextAuthorId === liveAuthorId) {
      syncAuthorMeta(nextAuthorId, author.value)
      return
    }
    void fetchAuthor()
  },
  { immediate: true }
)

const stopSessionObservation = subscribeAuthSessionScope(() => {
  liveAuthorId = ''
  author.value = null
  posts.value = []
  if (authorId.value) void fetchAuthor()
  else abortAuthorRequests()
})

onBeforeUnmount(() => {
  stopSessionObservation()
  abortAuthorRequests()
})
</script>

<style scoped>
.author-detail-page {
  padding: var(--spacing-4) 0;
}

.container {
  display: grid;
  gap: var(--spacing-4);
}

.fallback-preview {
  display: grid;
  gap: var(--spacing-2);
}

.fallback-preview__label {
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-text-tertiary);
}

.fallback-preview p {
  margin: 0;
  max-width: 52ch;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.fallback-preview__detail {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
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

.load-more-btn[aria-disabled='true'] {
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
