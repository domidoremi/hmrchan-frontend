<template>
  <div class="author-detail-page">
    <div class="container">
      <RouterLink class="author-back-link" to="/authors">← {{ $t('nav.authors') }}</RouterLink>
      <StateIndicator v-if="notFound" variant="not-found" />

      <StateIndicator
        v-else-if="pageFailure"
        ref="pageError"
        variant="error"
        :description="pageErrorMessage"
        @action="retryPage"
      />
      <template v-else>
        <div v-if="showingOffline" class="author-offline-retry">
          <p role="status">{{ $t('error.serviceUnavailable') }}</p>
          <Button
            :aria-disabled="isLoadingAuthor || isLoadingPosts || undefined"
            :aria-busy="isLoadingAuthor || isLoadingPosts || undefined"
            @click="retryAuthor"
          >
            {{ $t(isLoadingAuthor || isLoadingPosts ? 'common.loading' : 'common.retry') }}
          </Button>
        </div>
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
        <div ref="postsGrid" class="posts-grid" :aria-busy="isLoadingPosts">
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
          </template>
        </div>
        <div
          ref="postsStatus"
          class="author-pagination-status"
          :class="{
            'sr-only':
              !postsFinished && (isLoadingPosts || posts.length || postsError || postsCursor),
          }"
          role="status"
          aria-atomic="true"
          tabindex="-1"
        >
          <StateIndicator
            v-if="!isLoadingPosts && !posts.length && !postsError && !postsCursor"
            variant="empty"
            tabindex="-1"
          />
          <template v-else-if="postsFinished">{{ $t('common.noMoreItems') }}</template>
        </div>
        <div v-if="postsCursor || postsError" class="author-load-more">
          <p v-if="postsError" role="alert">{{ postsError }}</p>
          <Button
            :aria-label="postsError ? $t('common.retry') + ' · ' + $t('author.posts') : undefined"
            :aria-busy="isLoadingPosts || undefined"
            :aria-disabled="isLoadingPosts || undefined"
            @click="fetchPosts"
            >{{
              $t(
                isLoadingPosts
                  ? 'common.loadingMore'
                  : postsError
                    ? 'common.retry'
                    : 'common.loadMore'
              )
            }}</Button
          >
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AuthorDetailPage' })

import {
  ref,
  computed,
  watch,
  nextTick,
  useTemplateRef,
  onWatcherCleanup,
  onScopeDispose,
} from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { authorService, type AuthorResponse, type PostListItem, ApiError } from '@/api'
import { captureAuthSessionSnapshot, subscribeAuthSessionScope } from '@/services/authSessionScope'
import {
  authorCache,
  deletePublicSnapshot,
  getPublicSnapshot,
  setPublicSnapshot,
} from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
import { publicIdKey } from '@/types/publicId'
import { readFeedCursor } from '@/utils/feedPagination'
import { mergeById } from '@/utils/mergeById'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { applyPageMeta } from '@/utils/pageMeta'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'
import { getFallbackAuthorById, getFallbackAuthorPosts } from '@/fallbacks/authorsFallback'
import { isNetworkTransportError, isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
import PublicAuthorAvatar from '@/components/business/PublicAuthorAvatar.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Button from '@/components/ui/Button.vue'
import PostCard from '@/components/business/PostCard.vue'

const route = useRoute()

const { t } = useI18n()

const authorId = computed(() =>
  route.name === 'author-detail' ? (route.params['id'] as string) : ''
)

const author = ref<AuthorResponse | null>(null)
const posts = ref<PostListItem[]>([])
const postsCursor = ref<string | null>(null)
const isLoadingAuthor = ref(false)
const isLoadingPosts = ref(false)
type LoadFailure = { message: string | null; messageKey?: string } | null
const authorFailure = ref<LoadFailure>(null)
const postsFailure = ref<LoadFailure>(null)
const failureMessage = (failure: LoadFailure) =>
  failure ? (failure.messageKey ? t(failure.messageKey) : failure.message || t('common.error')) : ''
const toLoadFailure = (error: unknown): LoadFailure =>
  error instanceof ApiError
    ? { message: error.message, ...(error.messageKey ? { messageKey: error.messageKey } : {}) }
    : { message: null }
const authorError = computed(() => failureMessage(authorFailure.value))
const postsError = computed(() => failureMessage(postsFailure.value))
const pageFailure = ref<LoadFailure>(null)
const pageErrorMessage = computed(() => failureMessage(pageFailure.value))
const pageError = useTemplateRef<InstanceType<typeof StateIndicator>>('pageError')
let cacheInvalidation: Promise<unknown> | undefined
const navigate = useNavigationFeedback(() => t('author.posts'), [authorId, () => route.fullPath])
const notFound = ref(false)
const seenPostCursors = new Set<string>()
const postsFinished = ref(false)
const authorOffline = ref(false)
const postsOffline = ref(false)
const showingOffline = computed(() => authorOffline.value || postsOffline.value)
const authorHeading = useTemplateRef<HTMLHeadingElement>('authorHeading')
const postsGrid = useTemplateRef<HTMLDivElement>('postsGrid')
const postsStatus = useTemplateRef<HTMLDivElement>('postsStatus')
const AUTHOR_DETAIL_SNAPSHOT_SCOPE = 'author/detail'

type AuthorSnapshot = { author: AuthorResponse; posts: PostListItem[]; next_cursor?: string | null }
interface AuthorRequest {
  id: string
  controller: AbortController
  liveAuthor?: AuthorResponse
  firstPosts?: PostListItem[]
  firstCursor?: string | null
  cursorFailed?: boolean
  revalidating?: boolean
  fallback?: Promise<AuthorSnapshot | undefined>
}
let activeRequest: AuthorRequest | undefined
let retainedRequest: AuthorRequest | undefined

function isCurrent(request: AuthorRequest) {
  return (
    activeRequest === request && !request.controller.signal.aborted && request.id === authorId.value
  )
}

function readableAuthor(value: unknown, id: string): value is AuthorResponse {
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    value.id !== id ||
    !('username' in value) ||
    typeof value.username !== 'string' ||
    !value.username.trim()
  )
    return false
  const fields = ['display_name', 'name', 'avatar_url', 'description', 'bio'] as const
  return fields.every(
    (field) =>
      !(field in value) ||
      Reflect.get(value, field) == null ||
      typeof Reflect.get(value, field) === 'string'
  )
}

async function revokePage(
  request: AuthorRequest,
  error: unknown,
  trigger: EventTarget | null | undefined
) {
  const ownedFocus = trigger instanceof HTMLButtonElement && document.activeElement === trigger
  request.controller.abort()
  author.value = null
  posts.value = []
  postsCursor.value = null
  seenPostCursors.clear()
  isLoadingAuthor.value = false
  isLoadingPosts.value = false
  authorOffline.value = false
  postsOffline.value = false
  retainedRequest = undefined
  pageFailure.value = toLoadFailure(error)
  cacheInvalidation = Promise.all([
    useCache(() => authorCache.deleteAuthor(request.id)),
    useCache(() => deletePublicSnapshot(AUTHOR_DETAIL_SNAPSHOT_SCOPE, { id: request.id })),
  ])
  await nextTick()
  if (ownedFocus && activeRequest === request && document.activeElement === document.body)
    pageError.value?.$el.querySelector('button')?.focus()
}

async function retryPage(event?: MouseEvent): Promise<void> {
  if (isLoadingAuthor.value || isLoadingPosts.value) return
  if (cacheInvalidation) await cacheInvalidation
  if (!authorId.value) return
  if (!activeRequest || activeRequest.controller.signal.aborted) {
    activeRequest = { id: authorId.value, controller: new AbortController() }
    retainedRequest = activeRequest
  }
  activeRequest.revalidating = Boolean(pageFailure.value)
  await Promise.all([fetchAuthor(event, true), fetchPosts(event, true)])
}
async function useCache<T>(operation: () => Promise<T>): Promise<T | undefined> {
  try {
    return await operation()
  } catch (error) {
    reportClientError('author_detail_cache', error)
    return undefined
  }
}

function saveSnapshot({ id, liveAuthor, firstPosts, firstCursor }: AuthorRequest) {
  if (!liveAuthor || !firstPosts) return
  void useCache(() =>
    setPublicSnapshot(
      AUTHOR_DETAIL_SNAPSHOT_SCOPE,
      { id },
      { author: liveAuthor, posts: firstPosts, next_cursor: firstCursor ?? null }
    )
  )
}

async function readFallback(id: string): Promise<AuthorSnapshot | undefined> {
  const snapshot = await useCache(() =>
    getPublicSnapshot<AuthorSnapshot>(AUTHOR_DETAIL_SNAPSHOT_SCOPE, { id })
  )
  if (snapshot && readableAuthor(snapshot.author, id) && Array.isArray(snapshot.posts))
    return snapshot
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
    authorOffline.value = true
    authorFailure.value = null
    syncAuthorMeta(snapshot.author)
  }
  if (part === 'posts' && !request.firstPosts) {
    posts.value = mergeById([], snapshot.posts, publicIdKey)
    postsOffline.value = true
    const next = snapshot.next_cursor
    postsCursor.value = typeof next === 'string' && next.trim() ? next : null
    seenPostCursors.clear()
    if (postsCursor.value) seenPostCursors.add(postsCursor.value)
  }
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

async function fetchAuthor(event?: MouseEvent, refresh = false) {
  const request = activeRequest
  if (!request || !isCurrent(request) || isLoadingAuthor.value || (request.liveAuthor && !refresh))
    return
  const trigger = event?.currentTarget
  isLoadingAuthor.value = true
  try {
    const profile = await authorService.getAuthor(request.id, {
      signal: request.controller.signal,
      skipErrorToast: true,
    })
    if (!isCurrent(request)) return
    if (!readableAuthor(profile, request.id)) throw new Error('Invalid author profile')
    request.liveAuthor = profile
    request.revalidating = false
    pageFailure.value = null
    author.value = profile
    authorOffline.value = false
    authorFailure.value = null
    syncAuthorMeta(profile)
    void useCache(() => authorCache.setAuthor(request.id, profile))
    saveSnapshot(request)
    if (trigger instanceof HTMLButtonElement) {
      await nextTick()
      if (isCurrent(request) && trigger.ownerDocument.activeElement === trigger.ownerDocument.body)
        authorHeading.value?.focus()
    }
  } catch (error) {
    if (!isCurrent(request)) return
    if (
      error instanceof ApiError &&
      [401, 403, 404, 410].includes(error.status) &&
      (error.status !== 404 || refresh)
    ) {
      await revokePage(request, error, trigger)
      return
    }
    if (error instanceof ApiError && error.status === 404) {
      request.controller.abort()
      notFound.value = true
      author.value = null
      posts.value = []
      isLoadingAuthor.value = false
      isLoadingPosts.value = false
      applyPageMeta({ title: t('common.notFound'), canonicalPath: route.path })
      return
    }
    authorFailure.value = toLoadFailure(error)
    if (request.revalidating) pageFailure.value = toLoadFailure(error)
    else if (isNetworkTransportError(error) || isServiceUnavailableError(error))
      void restoreFallback(request, 'author')
  } finally {
    if (isCurrent(request)) isLoadingAuthor.value = false
  }
}

async function fetchPosts(event?: MouseEvent, reset = false): Promise<void> {
  const request = activeRequest
  if (!reset && request?.cursorFailed) return retryPage(event)
  const cursor = reset ? null : postsCursor.value
  if (
    !request ||
    !isCurrent(request) ||
    isLoadingPosts.value ||
    (!reset && request.firstPosts && !cursor)
  )
    return
  const trigger = event?.currentTarget
  const known = new Set(posts.value.map(({ id }) => publicIdKey(id)))
  isLoadingPosts.value = true
  try {
    const response = await authorService.listAuthorPosts(
      request.id,
      { cursor, limit: 24 },
      { signal: request.controller.signal, skipErrorToast: true }
    )
    if (!isCurrent(request)) return
    let next: string | null = null
    let invalidCursor = false
    try {
      next = readFeedCursor(response, cursor ? seenPostCursors : undefined)
    } catch (error) {
      if (cursor) throw error
      invalidCursor = true
    }
    const ownedFocus =
      trigger instanceof HTMLButtonElement && trigger.ownerDocument.activeElement === trigger
    posts.value = mergeById(cursor ? posts.value : [], response.items, publicIdKey)
    if (!cursor) {
      request.cursorFailed = invalidCursor
      request.firstPosts = posts.value
      request.firstCursor = next
      saveSnapshot(request)
    }
    postsCursor.value = next
    if (next) seenPostCursors.add(next)
    else seenPostCursors.clear()
    postsFinished.value = Boolean(cursor && !next)
    if (!cursor) postsOffline.value = false
    postsFailure.value = invalidCursor ? { message: null } : null
    isLoadingPosts.value = false
    await nextTick()
    if (!isCurrent(request) || !ownedFocus || !(trigger instanceof HTMLButtonElement)) return
    const focused = trigger.ownerDocument.activeElement
    if (focused !== trigger && (trigger.isConnected || focused !== trigger.ownerDocument.body))
      return
    const firstNew = posts.value.find(({ id }) => !known.has(publicIdKey(id)))
    if (firstNew) {
      const card = Array.from(
        postsGrid.value?.querySelectorAll<HTMLButtonElement>('button[data-post-id]') ?? []
      ).find((candidate) => candidate.dataset['postId'] === firstNew.id)
      card?.focus()
    }
    if (!next && !firstNew) {
      const empty = postsStatus.value?.querySelector<HTMLElement>('.state-indicator--empty')
      if (!posts.value.length && empty) empty.focus()
      else postsStatus.value?.focus()
    }
  } catch (error) {
    if (!isCurrent(request)) return
    if (
      error instanceof ApiError &&
      [401, 403, 404, 410].includes(error.status) &&
      (cursor || reset || error.status !== 404)
    ) {
      await revokePage(request, error, trigger)
      return
    }
    postsFailure.value = toLoadFailure(error)
    if (!cursor && (isNetworkTransportError(error) || isServiceUnavailableError(error)))
      void restoreFallback(request, 'posts')
  } finally {
    if (isCurrent(request)) isLoadingPosts.value = false
  }
}

async function retryAuthor(event: MouseEvent) {
  if (isLoadingAuthor.value || isLoadingPosts.value) return
  const trigger = event.currentTarget
  const ownedFocus =
    trigger instanceof HTMLButtonElement && trigger.ownerDocument.activeElement === trigger
  await Promise.all([
    fetchAuthor(),
    !activeRequest?.firstPosts || postsOffline.value
      ? fetchPosts(undefined, true)
      : Promise.resolve(),
  ])
  await nextTick()
  if (
    ownedFocus &&
    trigger instanceof HTMLButtonElement &&
    !trigger.isConnected &&
    trigger.ownerDocument.activeElement === trigger.ownerDocument.body
  )
    authorHeading.value?.focus()
}

function goToPost(postId: string, thumbnailSrc: string | null) {
  const state = storePostNavigationContext(posts.value, postId, 'author')
  cachePostThumbnailPreview(postId, thumbnailSrc)
  const path = `/post/${postId}`
  return navigate(state ? { path, state } : path)
}

function clearAuthorPage() {
  author.value = null
  posts.value = []
  postsCursor.value = null
  seenPostCursors.clear()
  postsFinished.value = false
  authorOffline.value = false
  postsOffline.value = false
  authorFailure.value = null
  postsFailure.value = null
}

const authSessionEpoch = ref(captureAuthSessionSnapshot().epoch)
onScopeDispose(
  subscribeAuthSessionScope((session) => {
    activeRequest?.controller.abort()
    activeRequest = undefined
    retainedRequest = undefined
    clearAuthorPage()
    isLoadingAuthor.value = false
    isLoadingPosts.value = false
    notFound.value = false
    pageFailure.value = null
    authSessionEpoch.value = session.epoch
  })
)

watch(
  [authorId, authSessionEpoch],
  ([id]) => {
    isLoadingAuthor.value = false
    isLoadingPosts.value = false
    if (!id) return
    const previous = retainedRequest?.id === id ? retainedRequest : undefined
    if (!previous) clearAuthorPage()
    notFound.value = false
    pageFailure.value = null
    if (previous) syncAuthorMeta(author.value)
    const request: AuthorRequest = {
      id,
      controller: new AbortController(),
      ...(previous?.liveAuthor ? { liveAuthor: previous.liveAuthor } : {}),
      ...(previous?.firstPosts
        ? { firstPosts: previous.firstPosts, firstCursor: previous.firstCursor }
        : {}),
    }
    activeRequest = request
    retainedRequest = request
    onWatcherCleanup(() => {
      activeRequest?.controller.abort()
      activeRequest = undefined
    })
    void useCache(() => authorCache.getAuthor(id)).then((cached) => {
      const profile = cached?.data as AuthorResponse | undefined
      if (isCurrent(request) && !author.value && readableAuthor(profile, id)) {
        author.value = profile
        syncAuthorMeta(profile)
      }
    })
    void fetchAuthor()
    if (!request.firstPosts) void fetchPosts()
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
