<template>
  <div class="author-detail-page">
    <div class="container">
      <RouterLink class="author-back-link" to="/authors">← {{ $t('nav.authors') }}</RouterLink>
      <StateIndicator v-if="error" variant="error" :description="error" @action="fetchAuthor" />

      <template v-else>
        <div class="author-header empty-surface">
          <template v-if="isLoading && !author">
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
            </div>
          </template>
        </div>

        <h2 class="author-section-title">{{ $t('author.posts') }}</h2>
        <div class="posts-grid">
          <template v-if="isLoading">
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

            <StateIndicator v-if="posts.length === 0 && !showPostsAction" variant="empty" />
          </template>
        </div>
        <div v-if="showPostsAction" class="author-load-more">
          <p v-if="postsError" role="alert">{{ postsError }}</p>
          <Button :loading="isLoadingMore" :disabled="isLoadingMore" @click="loadMorePosts">{{
            postsError ? $t('common.retry') : $t('common.loadMore')
          }}</Button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AuthorDetailPage' })

import { ref, shallowRef, computed, watch, onBeforeUnmount } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  authorService,
  type AuthorResponse,
  type CursorCollectionResponse,
  type PostListItem,
  ApiError,
} from '@/api'
import { publicIdKey } from '@/types/publicId'
import { authorCache, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { readAuthorCache, tryAuthorCache } from '@/views/authors/authorPageCache'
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

const author = shallowRef<AuthorResponse | null>(null)
let profileWrite: Promise<void> | undefined
const posts = ref<PostListItem[]>([])
const postsCursor = ref<string | null>(null)
const seenCursors = new Set<string>()
const hasMorePosts = ref(false)
const isLoadingMore = ref(false)
const postsError = ref('')
const showPostsAction = computed(
  () => hasMorePosts.value || !!postsError.value || isLoadingMore.value
)
let paginationController: AbortController | null = null
const isLoading = ref(false)
const error = ref<string | null>(null)
let authorController: AbortController | null = null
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
  profileWrite = undefined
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

function applyPostsPage(page: CursorCollectionResponse<PostListItem>) {
  const next = page.has_more ? page.next_cursor : null
  const validNext = typeof next === 'string' && next.trim().length > 0 && !seenCursors.has(next)
  if (page.has_more && !validNext) {
    postsError.value = t('journal.browse.moreRetryHint')
    // Keep the first page readable, but never advance past an invalid continuation.
    if (hasMorePosts.value) return
  }

  const merged = postsCursor.value ? posts.value.slice() : []
  const seen = new Set(merged.map((post) => post.id))
  for (const post of page.items) {
    if (seen.has(post.id)) continue
    seen.add(post.id)
    merged.push(post)
  }
  posts.value = merged
  postsCursor.value = validNext ? next : null
  if (postsCursor.value) seenCursors.add(postsCursor.value)
  hasMorePosts.value = page.has_more
}

function matchesAuthor(id: string | undefined, targetId: string) {
  return typeof id === 'string' && publicIdKey(id) === publicIdKey(targetId)
}

async function readOfflineDetail(id: string, signal: AbortSignal) {
  const cached = await readAuthorCache(signal, () =>
    getPublicSnapshot<{ author: AuthorResponse; posts: PostListItem[] }>(
      AUTHOR_DETAIL_SNAPSHOT_SCOPE,
      { id }
    )
  )
  if (signal.aborted) return
  if (cached && matchesAuthor(cached.author?.id, id) && Array.isArray(cached.posts)) return cached

  const fallback = getFallbackAuthorById(id)
  if (!fallback) return
  const { items } = getFallbackAuthorPosts(id, { cursor: null, limit: 24 })
  return { author: fallback, posts: items }
}

function requestPosts(id: string, cursor: string | null, signal: AbortSignal) {
  return authorService.listAuthorPosts(id, { cursor, limit: 24 }, { signal, skipErrorToast: true })
}

function applyLivePosts(page: CursorCollectionResponse<PostListItem>) {
  const firstPage = !postsCursor.value
  applyPostsPage(page)
  if (!firstPage || postsError.value) return

  const id = authorId.value
  const profile = author.value
  const signal = authorController?.signal
  if (!profile || !signal) return
  void tryAuthorCache(async () => {
    await profileWrite
    if (signal.aborted || id !== authorId.value) return
    await setPublicSnapshot(
      AUTHOR_DETAIL_SNAPSHOT_SCOPE,
      { id },
      { author: profile, posts: page.items }
    )
  })
}

async function loadMorePosts() {
  const targetId = authorId.value
  if (!targetId || isLoading.value || isLoadingMore.value || !showPostsAction.value) return
  const controller = new AbortController()
  paginationController = controller
  isLoadingMore.value = true
  postsError.value = ''
  try {
    const response = await requestPosts(targetId, postsCursor.value, controller.signal)
    if (controller.signal.aborted || targetId !== authorId.value) return
    applyLivePosts(response)
  } catch (err) {
    if (!controller.signal.aborted && targetId === authorId.value)
      postsError.value = err instanceof ApiError ? err.message : t('common.error')
  } finally {
    if (paginationController === controller) {
      isLoadingMore.value = false
      paginationController = null
    }
  }
}

async function fetchAuthor() {
  abortAuthorRequest()
  const targetAuthorId = authorId.value
  if (!targetAuthorId) return
  const controller = new AbortController()
  authorController = controller
  const { signal } = controller
  const isCurrent = () => !signal.aborted && targetAuthorId === authorId.value

  isLoading.value = true
  author.value = null
  posts.value = []
  error.value = null
  postsError.value = ''
  hasMorePosts.value = false
  postsCursor.value = null
  seenCursors.clear()

  void readAuthorCache(signal, () => authorCache.getAuthor(targetAuthorId)).then((cached) => {
    if (
      !isCurrent() ||
      !isLoading.value ||
      author.value ||
      !matchesAuthor(cached?.id, targetAuthorId)
    )
      return
    const preview = cached?.data as AuthorResponse | null
    if (preview && matchesAuthor(preview.id, targetAuthorId)) author.value = preview
  })

  // Observe an early rejection without displaying posts before the profile is confirmed.
  const postsController = new AbortController()
  paginationController = postsController
  const pendingPosts = Promise.allSettled([
    requestPosts(targetAuthorId, null, postsController.signal),
  ])
  try {
    const profile = await authorService.getAuthor(targetAuthorId, { signal, skipErrorToast: true })
    if (!isCurrent()) return
    if (!matchesAuthor(profile.id, targetAuthorId)) {
      postsController.abort()
      error.value = t('common.error')
      return
    }

    author.value = profile
    syncAuthorMeta(profile)
    profileWrite = tryAuthorCache(() => authorCache.setAuthor(targetAuthorId, profile))

    const [result] = await pendingPosts
    if (!isCurrent()) return
    if (result.status === 'fulfilled') {
      applyLivePosts(result.value)
      return
    }
    if (isServiceUnavailableError(result.reason)) {
      const offline = await readOfflineDetail(targetAuthorId, signal)
      if (!isCurrent()) return
      if (offline) applyPostsPage({ items: offline.posts, has_more: false })
    }
    postsError.value = result.reason instanceof ApiError ? result.reason.message : t('common.error')
  } catch (err) {
    postsController.abort()
    if (!isCurrent() || isAbortError(err)) return
    if (isServiceUnavailableError(err)) {
      const offline = await readOfflineDetail(targetAuthorId, signal)
      if (!isCurrent()) return
      if (offline) {
        author.value = offline.author
        applyPostsPage({ items: offline.posts, has_more: false })
        syncAuthorMeta(offline.author)
        return
      }
    }
    error.value = err instanceof ApiError ? err.message : t('common.error')
  } finally {
    if (paginationController === postsController) paginationController = null
    if (authorController === controller) isLoading.value = false
  }
}

function goToPost(postId: string, thumbnailSrc: string | null) {
  storePostNavigationContext(posts.value, postId, 'author')
  cachePostThumbnailPreview(postId, thumbnailSrc)
  router.push(`/post/${postId}`)
}

watch(authorId, fetchAuthor, { immediate: true })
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
