<template>
  <div class="author-detail-page">
    <div class="container">
      <RouterLink class="author-back-link" to="/authors">← {{ $t('nav.authors') }}</RouterLink>
      <StateIndicator v-if="notFound" variant="not-found" />

      <template v-else>
        <div class="author-header empty-surface" :aria-busy="isLoadingAuthor">
          <PublicAuthorAvatar
            v-if="author"
            class="author-avatar"
            :size="88"
            :src="author.avatar_url"
            :author-id="author.id"
            :alt="author.display_name || author.name || author.username"
            loading="eager"
          />
          <Skeleton v-else-if="isLoadingAuthor" variant="avatar" width="80px" height="80px" />
          <div class="author-info">
            <template v-if="isLoadingAuthor && !author">
              <Skeleton width="12.5rem" height="1.75rem" />
              <Skeleton width="7.5rem" height="1rem" />
            </template>
            <template v-else-if="author">
              <h1 class="author-name">
                {{ author.display_name || author.name || author.username }}
              </h1>
              <p class="author-username">@{{ author.username }}</p>
              <p v-if="author.bio || author.description" class="author-biography">
                {{ author.bio || author.description }}
              </p>
              <p v-if="author.post_count != null" class="author-post-count">
                {{ $t('author.postCount', { count: author.post_count }) }}
              </p>
            </template>
            <h1 v-else class="author-name">{{ $t('nav.authorDetail') }}</h1>
            <template v-if="authorError">
              <p role="alert">{{ authorError }}</p>
              <Button
                :aria-label="$t('common.retry') + ' · ' + $t('nav.authorDetail')"
                :disabled="isLoadingAuthor"
                :loading="isLoadingAuthor"
                @click="fetchAuthor"
                >{{ $t('common.retry') }}</Button
              >
            </template>
          </div>
        </div>

        <h2 class="author-section-title">{{ $t('author.posts') }}</h2>
        <div class="posts-grid" :aria-busy="isLoadingPosts">
          <template v-if="isLoadingPosts && !posts.length">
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

            <StateIndicator v-if="!posts.length && !postsError && !postsCursor" variant="empty" />
          </template>
        </div>
        <div v-if="postsCursor || postsError" class="author-load-more">
          <p v-if="postsError" role="alert">{{ postsError }}</p>
          <Button
            :aria-label="postsError ? $t('common.retry') + ' · ' + $t('author.posts') : undefined"
            :loading="isLoadingPosts"
            :disabled="isLoadingPosts"
            @click="fetchPosts"
            >{{ postsError ? $t('common.retry') : $t('common.loadMore') }}</Button
          >
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AuthorDetailPage' })

import { ref, computed, watch, onWatcherCleanup } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { authorService, type AuthorResponse, type PostListItem, ApiError } from '@/api'
import { authorCache, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { applyPageMeta } from '@/utils/pageMeta'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'
import { getFallbackAuthorById, getFallbackAuthorPosts } from '@/fallbacks/authorsFallback'
import { isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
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

const author = ref<AuthorResponse | null>(null)
const posts = ref<PostListItem[]>([])
const postsCursor = ref<string | null>(null)
const isLoadingAuthor = ref(false)
const isLoadingPosts = ref(false)
const authorError = ref('')
const postsError = ref('')
const notFound = ref(false)
const AUTHOR_DETAIL_SNAPSHOT_SCOPE = 'author/detail'

type AuthorSnapshot = { author: AuthorResponse; posts: PostListItem[] }
interface AuthorRequest {
  id: string
  controller: AbortController
  liveAuthor?: AuthorResponse
  firstPosts?: PostListItem[]
  fallback?: Promise<AuthorSnapshot | undefined>
}
let activeRequest: AuthorRequest | undefined

function isCurrent(request: AuthorRequest) {
  return !request.controller.signal.aborted && request.id === authorId.value
}

async function useCache<T>(operation: () => Promise<T>): Promise<T | undefined> {
  try {
    return await operation()
  } catch (error) {
    reportClientError('author_detail_cache', error)
    return undefined
  }
}

function saveSnapshot({ id, liveAuthor, firstPosts }: AuthorRequest) {
  if (!liveAuthor || !firstPosts) return
  void useCache(() =>
    setPublicSnapshot(
      AUTHOR_DETAIL_SNAPSHOT_SCOPE,
      { id },
      { author: liveAuthor, posts: firstPosts }
    )
  )
}

async function readFallback(id: string): Promise<AuthorSnapshot | undefined> {
  const snapshot = await useCache(() =>
    getPublicSnapshot<AuthorSnapshot>(AUTHOR_DETAIL_SNAPSHOT_SCOPE, { id })
  )
  if (snapshot?.author?.id === id) return snapshot
  const fallback = getFallbackAuthorById(id)
  if (!fallback) return
  return { author: fallback, posts: getFallbackAuthorPosts(id, { limit: 24 }).items }
}

async function restoreFallback(request: AuthorRequest, part: 'author' | 'posts') {
  request.fallback ??= readFallback(request.id)
  const snapshot = await request.fallback
  if (!snapshot || !isCurrent(request)) return
  if (part === 'author' && !author.value) {
    author.value = snapshot.author
    syncAuthorMeta(snapshot.author)
  }
  if (part === 'posts' && !request.firstPosts) posts.value = snapshot.posts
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

async function fetchAuthor() {
  const request = activeRequest
  if (!request || !isCurrent(request) || isLoadingAuthor.value || request.liveAuthor) return
  isLoadingAuthor.value = true
  try {
    const profile = await authorService.getAuthor(request.id, {
      signal: request.controller.signal,
      skipErrorToast: true,
    })
    if (!isCurrent(request)) return
    request.liveAuthor = profile
    author.value = profile
    authorError.value = ''
    syncAuthorMeta(profile)
    void useCache(() => authorCache.setAuthor(request.id, profile))
    saveSnapshot(request)
  } catch (error) {
    if (!isCurrent(request)) return
    if (error instanceof ApiError && error.status === 404) {
      request.controller.abort()
      notFound.value = true
      author.value = null
      posts.value = []
      applyPageMeta({ title: t('common.notFound'), canonicalPath: route.path })
      return
    }
    authorError.value =
      error instanceof ApiError && error.message ? error.message : t('common.error')
    if (isServiceUnavailableError(error)) void restoreFallback(request, 'author')
  } finally {
    if (isCurrent(request)) isLoadingAuthor.value = false
  }
}

async function fetchPosts() {
  const request = activeRequest
  const cursor = postsCursor.value
  if (!request || !isCurrent(request) || isLoadingPosts.value || (request.firstPosts && !cursor))
    return
  isLoadingPosts.value = true
  try {
    const response = await authorService.listAuthorPosts(
      request.id,
      { cursor, limit: 24 },
      { signal: request.controller.signal, skipErrorToast: true }
    )
    if (!isCurrent(request)) return
    if (cursor) {
      const seen = new Set(posts.value.map((post) => post.id))
      posts.value = [...posts.value, ...response.items.filter((post) => !seen.has(post.id))]
    } else {
      request.firstPosts = response.items
      posts.value = response.items
      saveSnapshot(request)
    }
    postsCursor.value = response.has_more ? (response.next_cursor ?? null) : null
    postsError.value = ''
  } catch (error) {
    if (!isCurrent(request)) return
    postsError.value =
      error instanceof ApiError && error.message ? error.message : t('common.error')
    if (!cursor && isServiceUnavailableError(error)) void restoreFallback(request, 'posts')
  } finally {
    if (isCurrent(request)) isLoadingPosts.value = false
  }
}

function goToPost(postId: string, thumbnailSrc: string | null) {
  storePostNavigationContext(posts.value, postId, 'author')
  cachePostThumbnailPreview(postId, thumbnailSrc)
  router.push(`/post/${postId}`)
}

watch(
  authorId,
  (id) => {
    author.value = null
    posts.value = []
    postsCursor.value = null
    authorError.value = ''
    postsError.value = ''
    isLoadingAuthor.value = false
    isLoadingPosts.value = false
    notFound.value = false
    if (!id) return

    const request = { id, controller: new AbortController() }
    activeRequest = request
    onWatcherCleanup(() => {
      request.controller.abort()
      activeRequest = undefined
    })
    void useCache(() => authorCache.getAuthor(id)).then((cached) => {
      const profile = cached?.data as AuthorResponse | undefined
      if (isCurrent(request) && !author.value && profile?.id === id) {
        author.value = profile
        syncAuthorMeta(profile)
      }
    })
    void fetchAuthor()
    void fetchPosts()
  },
  { immediate: true }
)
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
