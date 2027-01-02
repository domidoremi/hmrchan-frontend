import { enableAutoUnmount, flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive, ref } from 'vue'
import type { HistoryState, LocationQuery } from 'vue-router'
import type { MediaFile, PostDetailResponse } from '@/api/postService'
import { useCachedPost } from '@/composables/useCachedPosts'
import { explorePostNavigation } from '@/features/journal/exploreReturnState'
import { favoritePostNavigation } from '@/features/journal/favoriteReturnState'
import CommentForm from '@/components/comment/CommentForm.vue'
import VideoPlayer from '@/components/ui/VideoPlayer.vue'
import vClickOutside from '@/directives/clickOutside'
import * as modernAPIs from '@/utils/modernAPIs'
import { runWhenIdle, warmDecodedImage } from '@/utils/performance'
import { trackPostView } from '@/composables/useViewTracking'
import { postMediaLinkOpened, postMediaPath } from '@/utils/postMediaLink'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { cancelPendingCommentScroll, getCommentScrollPosition } from '@/router/commentAnchor'
import type { getPostNavigationContext, getPostNavigationSummary } from '@/utils/postNavigation'
import PostDetailPage from '../PostDetailPage.vue'

enableAutoUnmount(afterEach)

const i18nLocale = ref<'en' | 'ja'>('en')
let i18nMessages: Record<string, Record<string, string>> = {}

type MockPost = Partial<Omit<PostDetailResponse, 'media_files'>> & {
  id: string
  media_files?: Partial<MediaFile>[]
}
type MockPostLoadResult = { data: MockPost; fromCache: boolean }
type MockPostLoader = (
  id: string,
  options?: { signal?: AbortSignal },
  onCached?: (detail: MockPost) => void
) => Promise<MockPostLoadResult>

const mocks = vi.hoisted(() => {
  const DEFAULT_POST_ID = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
  class MockApiError extends Error {
    status: number

    constructor(message: string, status: number) {
      super(message)
      this.name = 'ApiError'
      this.status = status
    }
  }

  let lazyObserverCallback: (() => void) | null = null

  return {
    MockApiError,
    replaceSpy: vi.fn(),
    pushSpy: vi.fn(),
    backSpy: vi.fn(),
    history: { state: {} as HistoryState },
    toastErrorSpy: vi.fn(),
    addComment: vi.fn(),
    getPostMock: vi.fn(),
    getPostEntityMock: vi.fn(),
    loadCachedPostMock: vi.fn<MockPostLoader>(),
    applyPageMetaMock: vi.fn(),
    reportClientErrorMock: vi.fn(),
    getFallbackPostDetailMock: vi.fn(),
    isServiceUnavailableErrorMock: vi.fn(() => false),
    getPostNavigationContextMock: vi.fn<typeof getPostNavigationContext>(() => null),
    getPostNavigationSummaryMock: vi.fn<typeof getPostNavigationSummary>(() => null),
    updatePostNavigationIndexMock: vi.fn(),
    formatDateMock: vi.fn(() => 'Apr 14, 2026'),
    getMediaStreamUrlMock: vi.fn((id: string) => `/media/${id}/stream`),
    getMediaThumbnailUrlMock: vi.fn((id: string, size: string) => `/media/${id}/${size}.jpg`),
    getMediaThumbnailSrcsetMock: vi.fn((id: string) => `/media/${id}/small.jpg 1x`),
    resolveThumbnailSrcMock: vi.fn((url: string | null) => (url ? `${url}?resolved=1` : '')),
    resolveThumbnailSrcsetMock: vi.fn((url: string | null) => (url ? `${url}?resolved=1 1x` : '')),
    settingsRef: null as unknown as { value: { enableSwipeNavigation: boolean } },
    mockedRoute: {
      name: 'post-detail',
      meta: {},
      params: { id: DEFAULT_POST_ID },
      query: { from: 'profile' } as LocationQuery,
      hash: '#comments',
      path: `/post/${DEFAULT_POST_ID}`,
      fullPath: `/post/${DEFAULT_POST_ID}?from=profile#comments`,
    },
    createLazyObserver: vi.fn((callback: () => void) => {
      lazyObserverCallback = callback
      return {
        observe: vi.fn(),
        disconnect: vi.fn(),
      }
    }),
    triggerLazyObserver: () => {
      lazyObserverCallback?.()
    },
  }
})

mocks.settingsRef = ref({
  enableSwipeNavigation: false,
})

vi.mock('pinia', () => ({
  storeToRefs: (store: Record<string, unknown>) => store,
}))

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRouter: () => ({
      replace: mocks.replaceSpy,
      push: mocks.pushSpy,
      back: mocks.backSpy,
      options: { history: mocks.history },
    }),
    useRoute: () => mocks.mockedRoute,
  }
})

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({
    locale: i18nLocale,
    t: (key: string, params?: Record<string, unknown>) => {
      if (key === 'post.publishedAt' && params?.['date']) {
        return `${key}:${params['date']}`
      }
      if (key === 'media.imagePosition' || key === 'media.videoPosition') {
        return `${key}:${params?.['index']}/${params?.['total']}`
      }
      return i18nMessages[i18nLocale.value]?.[key] ?? key
    },
  }),
}))

const auth = {
  user: ref({ id: 'reader-1', username: 'reader' }),
  isAuthenticated: ref(true),
  isInitialized: ref(true),
}

vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useCommentsStore: () => ({ addComment: mocks.addComment }),
  useToastStore: () => ({ error: mocks.toastErrorSpy }),
  useSettingsStore: () => ({
    settings: mocks.settingsRef,
  }),
}))

vi.mock('@/api', () => ({
  postService: {
    getPost: mocks.getPostMock,
  },
  ApiError: mocks.MockApiError,
}))

vi.mock('@/api/client', () => ({ apiClient: {}, ApiError: mocks.MockApiError }))

vi.mock('@/composables/useCachedPosts', () => ({
  shouldUseStalePostDetailOnError: vi.fn(() => false),
  useCachedPost: vi.fn(() => ({
    data: ref(null),
    load: mocks.loadCachedPostMock,
    invalidate: vi.fn(),
  })),
}))

vi.mock('@/utils/performance', async (importOriginal) => {
  const { preconnect, preloadResource, prefersReducedMotion, getPreferredScrollBehavior } =
    await importOriginal<typeof import('@/utils/performance')>()
  return {
    createLazyObserver: mocks.createLazyObserver,
    getPreferredScrollBehavior,
    preconnect,
    preloadResource,
    prefersReducedMotion,
    runWhenIdle: vi.fn(() => () => {}),
    throttleRAF: (fn: (...args: unknown[]) => unknown) => fn,
    warmDecodedImage: vi.fn(),
  }
})

vi.mock('@/composables/useViewTracking', () => ({
  trackPostView: vi.fn(),
}))

vi.mock('@/api/commentService', () => ({ commentService: {} }))
vi.mock('@/utils/cache/smartPrefetch', () => ({
  recordAccess: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/utils/cache', () => ({
  postCache: {
    getPostEntity: mocks.getPostEntityMock,
    setPostEntity: vi.fn(),
    deletePostEntity: vi.fn(),
  },
}))
vi.mock('@/utils/clientReporter', () => ({
  reportClientError: mocks.reportClientErrorMock,
}))

vi.mock('@/utils/postNavigation', () => ({
  getPostNavigationContext: mocks.getPostNavigationContextMock,
  getPostNavigationSummary: mocks.getPostNavigationSummaryMock,
  updatePostNavigationIndex: (...args: unknown[]) => mocks.updatePostNavigationIndexMock(...args),
}))

vi.mock('@/features/journal/exploreReturnState', () => ({ explorePostNavigation: vi.fn() }))
vi.mock('@/features/journal/favoriteReturnState', () => ({ favoritePostNavigation: vi.fn() }))

vi.mock('@/fallbacks/postFallback', () => ({
  getFallbackPostDetailById: (...args: unknown[]) => mocks.getFallbackPostDetailMock(...args),
  buildFallbackPostDetail: (post: {
    id: string
    platform?: string
    title?: string | null
    content?: string | null
    description?: string
    thumbnail_url?: string | null
    media_count?: number
    view_count?: number
    like_count?: number
    comment_count?: number
    author_id?: string | null
    author_name?: string | null
    published_at?: string | null
    created_at?: string
    external_links?: Array<{
      platform: 'tiktok' | 'youtube'
      url: string
      target_post_id?: string
    }>
  }) => ({
    id: post.id,
    platform: post.platform ?? 'unknown',
    title: post.title ?? undefined,
    description: post.description ?? post.content ?? post.title ?? undefined,
    thumbnail_url: post.thumbnail_url ?? null,
    author_id: post.author_id ?? undefined,
    author_name: post.author_name ?? undefined,
    view_count: post.view_count ?? 0,
    like_count: post.like_count ?? 0,
    comment_count: post.comment_count ?? 0,
    media_count: post.media_count ?? 0,
    created_at: post.created_at ?? post.published_at ?? '2026-04-14T00:00:00Z',
    published_at: post.published_at ?? undefined,
    media_files: [],
    tags: [],
    media_type: null,
    language: null,
    author_other_posts: [],
    external_links: post.external_links ?? [],
  }),
}))

vi.mock('@/fallbacks/publicPageFallback', () => ({
  isServiceUnavailableError: mocks.isServiceUnavailableErrorMock,
}))

vi.mock('@/utils/mediaOptimizer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/mediaOptimizer')>()),
  getMediaStreamUrl: mocks.getMediaStreamUrlMock,
  getMediaThumbnailSrcset: mocks.getMediaThumbnailSrcsetMock,
  getMediaThumbnailUrl: mocks.getMediaThumbnailUrlMock,
}))

vi.mock('@/utils/thumbnailPresentation', () => ({
  resolveThumbnailSrc: mocks.resolveThumbnailSrcMock,
  resolveThumbnailSrcset: mocks.resolveThumbnailSrcsetMock,
}))

vi.mock('@/utils/pageMeta', () => ({
  applyPageMeta: mocks.applyPageMetaMock,
}))

vi.mock('@/utils/date', () => ({
  formatDate: mocks.formatDateMock,
}))

vi.mock('@/utils/bodyScrollLock', () => ({
  lockBodyScroll: vi.fn(),
  unlockBodyScroll: vi.fn(),
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    name: 'StateIndicator',
    props: ['variant', 'description'],
    emits: ['action'],
    template: `<button data-testid="state-indicator" @click="$emit('action')" />`,
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    name: 'Skeleton',
    template: '<div data-testid="skeleton" />',
  },
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: {
    name: 'AnimatedIcon',
    template: '<span data-testid="animated-icon" />',
  },
}))

const basePost = {
  id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a336',
  title: 'Sample post',
  description: 'Detail body',
  media_count: 0,
  media_files: [],
  thumbnail_url: null,
  author_id: 'author-1',
  author_name: 'alice',
  created_at: '2026-04-14T00:00:00Z',
  view_count: 10,
  like_count: 2,
  published_at: '2026-04-14T00:00:00Z',
  external_links: [],
}

const nextPostId = '01900000-0000-7000-8000-000000000042'
const searchState = { postList: 'first-search' }
const nextSearchPost = { path: '/post/' + nextPostId, state: searchState }

function dispatchTextModalPointer(
  element: Element,
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  pointerId = 1
) {
  const event = new MouseEvent(type, { bubbles: true, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  element.dispatchEvent(event)
}

function enablePostNavigation(ids = [basePost.id, nextPostId]) {
  mocks.settingsRef.value.enableSwipeNavigation = true
  mocks.history.state = searchState
  const context = { ids, index: 0, source: 'search', timestamp: Date.now() }
  mocks.getPostNavigationContextMock.mockReturnValue(context)
  mocks.updatePostNavigationIndexMock.mockImplementation((index: number) => {
    context.index = index
  })
}

function mountDetailPage(options?: {
  commentList?: object
  realLightbox?: boolean
  attachToBody?: boolean
  errorHandler?: (error: unknown) => void
}) {
  return mount(PostDetailPage, {
    ...(options?.attachToBody ? { attachTo: document.body } : {}),
    global: {
      ...(options?.errorHandler ? { config: { errorHandler: options.errorHandler } } : {}),
      directives: { 'click-outside': vClickOutside },
      stubs: {
        Transition: false,
        Suspense: false,
        CommentList: options?.commentList ?? {
          props: ['postId'],
          template: '<div class="comment-list-stub">comments for {{ postId }}</div>',
        },
        PostActionStrip: {
          props: ['postId', 'subtitlesAvailable', 'externalLinks', 'shareMedia'],
          template:
            '<div class="post-action-strip-stub" :data-media="shareMedia?.id" :data-links="JSON.stringify(externalLinks)" />',
        },
        ...(options?.realLightbox && { teleport: true }),
        MediaLightbox: options?.realLightbox
          ? false
          : {
              name: 'DetailLightboxStub',
              props: ['isOpen', 'mediaList', 'initialIndex'],
              emits: ['update:isOpen', 'close'],
              template: `<button class="media-lightbox-stub" :data-open="String(isOpen)" :data-count="mediaList.length" :data-active="mediaList[initialIndex]?.id" @click="$emit('update:isOpen', false)" />`,
            },
      },
      mocks: {
        $t: (key: string, params?: Record<string, unknown>) => {
          if (key === 'post.publishedAt' && params?.['date']) {
            return `${key}:${params['date']}`
          }
          return key
        },
      },
    },
  })
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function useRealPostLoaderOnNextMount() {
  const actual = await vi.importActual<typeof import('@/composables/useCachedPosts')>(
    '@/composables/useCachedPosts'
  )
  vi.mocked(useCachedPost).mockImplementationOnce(actual.useCachedPost)
}

function mockCachedPost(
  cached: MockPost,
  refresh: () => Promise<MockPostLoadResult> = async () => ({ data: cached, fromCache: false })
) {
  mocks.loadCachedPostMock.mockImplementationOnce((_id, _options, onCached) => {
    onCached?.(cached)
    return refresh()
  })
}

async function flushAnimationFrame() {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
  await flushPromises()
}

function dispatchStageTouch(
  target: Element,
  type: 'touchstart' | 'touchend' | 'touchcancel',
  touches: number[],
  changed: number[] = []
) {
  const points = (coordinates: number[]) =>
    coordinates.map((clientX, identifier) => ({ clientX, clientY: 100, identifier }))
  const event = new Event(type, { bubbles: true })
  Object.assign(event, { touches: points(touches), changedTouches: points(changed) })
  target.dispatchEvent(event)
}

const PostCommentListHarness = defineComponent({
  name: 'PostCommentListHarness',
  template: `
    <section class="comment-list">
      <form class="comment-form" @submit.prevent="submitRootSuccess">
        <button type="submit" class="comment-submit-success">submit success</button>
      </form>
      <button type="button" class="comment-submit-failure" @click="submitRootFailure">
        submit failure
      </button>
      <button type="button" class="reply-toggle" @click="startReply">reply</button>
      <form v-if="showReplyForm" class="comment-form comment-form--reply" @submit.prevent="submitReplySuccess">
        <button type="submit" class="reply-submit-success">reply success</button>
        <button type="button" class="reply-submit-cancel" @click="cancelReply">reply cancel</button>
      </form>
      <div class="comment-feedback comment-feedback--success" v-if="successCount > 0">
        success:{{ successCount }}
      </div>
      <div class="comment-feedback comment-feedback--error" v-if="errorCount > 0">
        error:{{ errorCount }}
      </div>
      <div class="reply-thread-state">{{ replyThreadState }}</div>
      <div class="comment-count">{{ commentsCount }}</div>
    </section>
  `,
  setup() {
    const commentsCount = ref(1)
    const successCount = ref(0)
    const errorCount = ref(0)
    const showReplyForm = ref(false)
    const replyThreadState = ref('idle')

    function submitRootSuccess() {
      commentsCount.value += 1
      successCount.value += 1
    }

    function submitRootFailure() {
      errorCount.value += 1
    }

    function startReply() {
      showReplyForm.value = true
      replyThreadState.value = 'replying'
    }

    function submitReplySuccess() {
      successCount.value += 1
      replyThreadState.value = 'updated'
      showReplyForm.value = false
    }

    function cancelReply() {
      showReplyForm.value = false
      replyThreadState.value = 'cancelled'
    }

    return {
      commentsCount,
      successCount,
      errorCount,
      showReplyForm,
      replyThreadState,
      submitRootSuccess,
      submitRootFailure,
      startReply,
      submitReplySuccess,
      cancelReply,
    }
  },
})

describe('PostDetailPage', () => {
  beforeEach(() => {
    document.body.dataset['motion'] = 'full'
    i18nLocale.value = 'en'
    i18nMessages = {}
    mocks.history.state = {}
    auth.isAuthenticated.value = true
    auth.isInitialized.value = true
    transitionAuthSessionScope('account-a')
    mocks.mockedRoute = {
      ...mocks.mockedRoute,
      name: 'post-detail',
      params: { ...mocks.mockedRoute.params },
    }
    mocks.mockedRoute.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    mocks.mockedRoute.path = '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    mocks.mockedRoute.fullPath = mocks.mockedRoute.path + '?from=profile#comments'
    mocks.mockedRoute.query = { from: 'profile' }
    mocks.mockedRoute.hash = '#comments'
    mocks.replaceSpy.mockReset()
    mocks.pushSpy.mockReset()
    mocks.backSpy.mockReset()
    mocks.loadCachedPostMock.mockReset()
    mocks.getPostMock.mockReset()
    mocks.getPostEntityMock.mockReset().mockResolvedValue(null)
    mocks.applyPageMetaMock.mockReset()
    mocks.getFallbackPostDetailMock.mockReset()
    mocks.isServiceUnavailableErrorMock.mockReset()
    mocks.getPostNavigationContextMock.mockReset()
    vi.mocked(explorePostNavigation).mockReset()
    vi.mocked(favoritePostNavigation).mockReset()
    mocks.getPostNavigationSummaryMock.mockReset()
    mocks.updatePostNavigationIndexMock.mockReset()
    mocks.formatDateMock.mockReset()
    mocks.getMediaStreamUrlMock.mockReset()
    mocks.getMediaThumbnailUrlMock.mockReset()
    mocks.getMediaThumbnailSrcsetMock.mockReset()
    mocks.resolveThumbnailSrcMock.mockReset()
    mocks.resolveThumbnailSrcsetMock.mockReset()
    mocks.loadCachedPostMock.mockResolvedValue({
      data: basePost,
      fromCache: false,
    })
    mocks.getFallbackPostDetailMock.mockReturnValue(null)
    mocks.isServiceUnavailableErrorMock.mockReturnValue(false)
    mocks.getPostNavigationContextMock.mockReturnValue(null)
    mocks.getPostNavigationSummaryMock.mockReturnValue(null)
    mocks.formatDateMock.mockReturnValue('Apr 14, 2026')
    mocks.getMediaStreamUrlMock.mockImplementation((id: string) => `/media/${id}/stream`)
    mocks.getMediaThumbnailUrlMock.mockImplementation(
      (id: string, size: string) => `/media/${id}/${size}.jpg`
    )
    mocks.getMediaThumbnailSrcsetMock.mockImplementation(
      (id: string) => `/media/${id}/small.jpg 1x`
    )
    mocks.resolveThumbnailSrcMock.mockImplementation((url: string | null) =>
      url ? `${url}?resolved=1` : ''
    )
    mocks.resolveThumbnailSrcsetMock.mockImplementation((url: string | null) =>
      url ? `${url}?resolved=1 1x` : ''
    )
    mocks.settingsRef.value.enableSwipeNavigation = false
    vi.stubGlobal('IntersectionObserver', vi.fn())
  })

  afterEach(() => {
    delete document.body.dataset['motion']
    transitionAuthSessionScope(null)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    sessionStorage.removeItem('post-detail-transition')
    vi.clearAllMocks()
  })

  describe('post view tracking', () => {
    const idleTasks = new Set<() => void>()

    function runIdleTasks() {
      for (const task of [...idleTasks]) {
        idleTasks.delete(task)
        task()
      }
    }

    function finishSession(account: string | null) {
      transitionAuthSessionScope(account)
      auth.isAuthenticated.value = account !== null
      auth.isInitialized.value = true
    }

    function setVisibility(state: DocumentVisibilityState) {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
      document.dispatchEvent(new Event('visibilitychange'))
    }

    beforeEach(() => {
      auth.isInitialized.value = false
      auth.isAuthenticated.value = false
      transitionAuthSessionScope(null)
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      vi.mocked(runWhenIdle).mockImplementation((task, timeout) => {
        if (timeout === 1500) idleTasks.add(task)
        return () => idleTasks.delete(task)
      })
    })

    afterEach(() => {
      vi.mocked(runWhenIdle).mockReset()
      idleTasks.clear()
    })

    it.each([false, true])(
      'records a visible post once after late session restoration (cached: %s)',
      async (cached) => {
        if (cached) mockCachedPost(basePost)
        const wrapper = mountDetailPage()
        await flushPromises()
        expect(wrapper.get('.post-title').text()).toContain('Sample post')
        runIdleTasks()
        expect(trackPostView).not.toHaveBeenCalled()

        finishSession('account-a')
        await flushPromises()
        runIdleTasks()
        expect(trackPostView).toHaveBeenCalledExactlyOnceWith(basePost.id, true)
      }
    )

    it('does not transfer a scheduled visit to another account before idle time', async () => {
      finishSession('account-a')
      mountDetailPage()
      await flushPromises()
      expect(idleTasks.size).toBe(1)
      finishSession('account-b')
      runIdleTasks()
      expect(trackPostView).not.toHaveBeenCalled()
    })

    it.each([false, true])(
      'waits for a background post to become visible before recording it (cached: %s)',
      async (cached) => {
        setVisibility('hidden')
        if (cached) mockCachedPost(basePost)
        mountDetailPage()
        await flushPromises()
        finishSession('account-a')
        await flushPromises()
        runIdleTasks()
        expect(trackPostView).not.toHaveBeenCalled()

        setVisibility('visible')
        await flushPromises()
        runIdleTasks()
        expect(trackPostView).toHaveBeenCalledExactlyOnceWith(basePost.id, true)

        setVisibility('hidden')
        setVisibility('visible')
        await flushPromises()
        runIdleTasks()
        expect(trackPostView).toHaveBeenCalledTimes(1)
      }
    )

    it('waits again if the page becomes hidden before idle time', async () => {
      finishSession('account-a')
      mountDetailPage()
      await flushPromises()
      expect(idleTasks.size).toBe(1)

      setVisibility('hidden')
      runIdleTasks()
      expect(trackPostView).not.toHaveBeenCalled()

      setVisibility('visible')
      await flushPromises()
      runIdleTasks()
      expect(trackPostView).toHaveBeenCalledExactlyOnceWith(basePost.id, true)
    })

    it.each(['unmount', 'account change'])('drops a background visit after %s', async (change) => {
      setVisibility('hidden')
      finishSession('account-a')
      const wrapper = mountDetailPage()
      await flushPromises()
      runIdleTasks()

      if (change === 'unmount') wrapper.unmount()
      else finishSession('account-b')
      setVisibility('visible')
      await flushPromises()
      runIdleTasks()
      expect(trackPostView).not.toHaveBeenCalled()
      expect(idleTasks.size).toBe(0)
    })

    it('records only the current post after background navigation', async () => {
      setVisibility('hidden')
      finishSession('account-a')
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mountDetailPage()
      await flushPromises()
      runIdleTasks()

      mocks.loadCachedPostMock.mockResolvedValue({
        data: { ...basePost, id: nextPostId },
        fromCache: false,
      })
      mocks.mockedRoute.params.id = nextPostId
      await flushPromises()
      runIdleTasks()
      expect(trackPostView).not.toHaveBeenCalled()

      setVisibility('visible')
      await flushPromises()
      runIdleTasks()
      expect(trackPostView).toHaveBeenCalledExactlyOnceWith(nextPostId, true)
    })

    it('does not attribute a confirmed guest visit to a later login', async () => {
      mountDetailPage()
      await flushPromises()
      finishSession(null)
      await flushPromises()
      finishSession('account-a')
      await flushPromises()
      runIdleTasks()
      expect(trackPostView).not.toHaveBeenCalled()
    })

    it('records only the current post if navigation finishes before the session is restored', async () => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mountDetailPage()
      await flushPromises()
      mocks.loadCachedPostMock.mockResolvedValue({
        data: { ...basePost, id: nextPostId },
        fromCache: false,
      })
      mocks.mockedRoute.params.id = nextPostId
      await flushPromises()
      finishSession('account-a')
      await flushPromises()
      runIdleTasks()
      expect(trackPostView).toHaveBeenCalledExactlyOnceWith(nextPostId, true)
    })

    it('drops the pending visit when leaving before session restoration', async () => {
      const wrapper = mountDetailPage()
      await flushPromises()
      wrapper.unmount()
      finishSession('account-a')
      await flushPromises()
      expect(idleTasks.size).toBe(0)
      runIdleTasks()
      expect(trackPostView).not.toHaveBeenCalled()
    })

    it('does not track a cached summary replaced with a fallback during session restoration', async () => {
      mockCachedPost(basePost, async () => {
        throw new mocks.MockApiError('Unavailable', 503)
      })
      mocks.isServiceUnavailableErrorMock.mockReturnValue(true)
      mocks.getFallbackPostDetailMock.mockReturnValue({ ...basePost, title: 'Fallback' })
      const wrapper = mountDetailPage()
      await flushPromises()
      expect(wrapper.get('.post-title').text()).toContain('Fallback')
      finishSession('account-a')
      await flushPromises()
      runIdleTasks()
      expect(trackPostView).not.toHaveBeenCalled()
    })
  })

  it('loads, switches, and leaves posts when session storage is denied', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const errorHandler = vi.fn()
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const wrapper = mountDetailPage({ errorHandler })
    await flushPromises()
    expect(wrapper.get('.post-title').text()).toContain('Sample post')

    const nextId = '01900000-0000-7000-8000-000000000042'
    mocks.loadCachedPostMock.mockResolvedValue({
      data: { ...basePost, id: nextId, title: 'Next post' },
      fromCache: false,
    })
    mocks.mockedRoute.params.id = nextId
    await flushPromises()
    expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.post-title').text()).toContain('Next post')

    wrapper.unmount()
    expect(errorHandler).not.toHaveBeenCalled()
  })

  it.each([false, true])('redirects on a 404 (cached summary: %s)', async (hasCache) => {
    const refresh = createDeferred<MockPostLoadResult>()
    if (hasCache) mockCachedPost(basePost, () => refresh.promise)
    else mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)

    const wrapper = mountDetailPage()
    await flushPromises()
    expect(wrapper.find('.post-title').exists()).toBe(hasCache)
    expect(mocks.replaceSpy).not.toHaveBeenCalled()

    refresh.reject(new mocks.MockApiError('Post not found', 404))
    await flushPromises()

    expect(wrapper.find('.post-title').exists()).toBe(false)
    expect(mocks.replaceSpy).toHaveBeenCalledWith({
      name: 'not-found',
      params: { pathMatch: ['post', mocks.mockedRoute.params.id] },
      query: mocks.mockedRoute.query,
      hash: mocks.mockedRoute.hash,
    })
  })

  it('does not load or redirect a cached post page when another detail route changes its id', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const wrapper = mountDetailPage()
    await flushPromises()
    mocks.loadCachedPostMock.mockClear()
    mocks.replaceSpy.mockClear()
    mocks.mockedRoute.name = 'discussion-detail'
    mocks.mockedRoute.params.id = '01900000-0000-7000-8000-000000000042'
    await flushPromises()
    expect(mocks.loadCachedPostMock).not.toHaveBeenCalled()
    expect(mocks.replaceSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each(['.media-viewer-expand', '.post-description-more'])(
    'closes the overlay opened by %s when navigating to another post',
    async (opener) => {
      vi.useFakeTimers()
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const gallery = {
        ...basePost,
        description: 'long description '.repeat(40),
        media_count: 1,
        media_files: [{ id: 'first-image', file_type: 'image' }],
      }
      mocks.loadCachedPostMock.mockResolvedValueOnce({ data: gallery, fromCache: false })
      const wrapper = mountDetailPage({ attachToBody: true })
      await flushPromises()
      await wrapper.get(opener).trigger('click')
      const overlay = '.media-lightbox-stub[data-open="true"], .post-text-overlay'
      expect(wrapper.find(overlay).exists()).toBe(true)

      const nextId = '01900000-0000-7000-8000-000000000042'
      mocks.loadCachedPostMock.mockResolvedValueOnce({
        data: {
          ...gallery,
          id: nextId,
          title: 'Next post',
          media_files: [{ id: 'second-image', file_type: 'image' }],
        },
        fromCache: false,
      })
      mocks.mockedRoute.params.id = nextId
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)

      expect(wrapper.get('.post-title').text()).toContain('Next post')
      expect(wrapper.find(overlay).exists()).toBe(false)
      expect(document.body.style.position).not.toBe('fixed')
    }
  )

  it.each(['generic', 'API'] as const)(
    'keeps the %s load error visible when the language changes without refetching',
    async (kind) => {
      i18nMessages = {
        en: { 'common.error': 'Unable to load post' },
        ja: { 'common.error': '投稿を読み込めませんでした' },
      }
      const apiMessage = 'Post is temporarily unavailable'
      mocks.loadCachedPostMock.mockRejectedValueOnce(
        kind === 'API' ? new mocks.MockApiError(apiMessage, 400) : new Error('Post request failed')
      )
      const wrapper = mountDetailPage()
      await flushPromises()

      expect(wrapper.getComponent({ name: 'StateIndicator' }).props()).toMatchObject({
        variant: 'error',
        description: kind === 'API' ? apiMessage : 'Unable to load post',
      })
      expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
      expect(mocks.replaceSpy).not.toHaveBeenCalled()

      i18nLocale.value = 'ja'
      await flushPromises()

      expect(wrapper.getComponent({ name: 'StateIndicator' }).props()).toMatchObject({
        variant: 'error',
        description: kind === 'API' ? apiMessage : '投稿を読み込めませんでした',
      })
      expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
      expect(mocks.replaceSpy).not.toHaveBeenCalled()
    }
  )

  it('shows a failed request after leaving a fallback post', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    mocks.getFallbackPostDetailMock.mockReturnValueOnce(basePost)
    mocks.isServiceUnavailableErrorMock.mockReturnValueOnce(true)
    mocks.loadCachedPostMock.mockRejectedValue(new mocks.MockApiError('Offline', 503))
    const wrapper = mountDetailPage()
    await flushPromises()
    expect(wrapper.get('.post-title').text()).toContain(basePost.title)

    mocks.mockedRoute.params.id = '01900000-0000-7000-8000-000000000042'
    await flushPromises()

    expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(true)
    expect(wrapper.find('.post-title').exists()).toBe(false)
  })

  it('ignores a late not-found response after leaving the post route', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const pending = createDeferred<never>()
    mocks.loadCachedPostMock.mockReturnValue(pending.promise)
    const wrapper = mountDetailPage()
    await flushPromises()
    mocks.mockedRoute.name = 'user-public-profile'
    mocks.mockedRoute.params.id = '01900000-0000-7000-8000-000000000042'
    await flushPromises()
    pending.reject(new mocks.MockApiError('Post not found', 404))
    await flushPromises()
    expect(mocks.replaceSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each(['initial load', 'cached refresh', 'manual retry'])(
    'cancels the pending %s when leaving the post route',
    async (mode) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const pending = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
      if (mode === 'cached refresh') {
        mockCachedPost(basePost, () => pending.promise)
      } else {
        if (mode === 'manual retry')
          mocks.loadCachedPostMock.mockRejectedValueOnce(new Error('Offline'))
        mocks.loadCachedPostMock.mockReturnValue(pending.promise)
      }
      const wrapper = mountDetailPage()
      await flushPromises()
      if (mode === 'manual retry') {
        await wrapper.get('[data-testid="state-indicator"]').trigger('click')
        await flushPromises()
      }
      const request = mocks.loadCachedPostMock.mock.lastCall?.[1]
      expect(request?.signal?.aborted).toBe(false)
      mocks.applyPageMetaMock.mockClear()

      mocks.mockedRoute.name = 'user-public-profile'
      await flushPromises()
      expect(request?.signal?.aborted).toBe(true)
      pending.resolve({ data: basePost, fromCache: false })
      await flushPromises()

      expect(mocks.applyPageMetaMock).not.toHaveBeenCalled()
      expect(wrapper.find('.post-title').exists()).toBe(false)
    }
  )

  it('redirects invalid placeholder route ids to not-found instead of explore', async () => {
    mocks.mockedRoute.params.id = 'undefined'
    mocks.mockedRoute.path = '/post/undefined'

    mountDetailPage()
    await flushPromises()

    expect(mocks.replaceSpy).toHaveBeenCalledWith({
      name: 'not-found',
      params: { pathMatch: ['post', 'undefined'] },
      query: mocks.mockedRoute.query,
      hash: mocks.mockedRoute.hash,
    })
    expect(mocks.loadCachedPostMock).not.toHaveBeenCalled()
  })

  it('renders a synthesized fallback when the detail request returns 404 but navigation summary exists', async () => {
    mocks.getPostNavigationSummaryMock.mockReturnValue({
      id: basePost.id,
      platform: 'twitter',
      title: 'List summary title',
      content: 'List summary content',
      thumbnail_url: 'https://cdn.example.com/list-thumb.jpg',
      media_count: 1,
      view_count: 99,
      like_count: 12,
      comment_count: 7,
      author_name: 'summary author',
      author_id: 'author-1',
      published_at: '2026-04-14T00:00:00Z',
      created_at: '2026-04-14T00:00:00Z',
    })
    mocks.loadCachedPostMock.mockRejectedValue(new mocks.MockApiError('Post not found', 404))

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(mocks.replaceSpy).not.toHaveBeenCalled()
    expect(wrapper.find('.post-title').text()).toContain('List summary title')
    expect(wrapper.find('.post-description').text()).toContain('List summary content')
    expect(wrapper.find('.post-image').attributes('src')).toContain('list-thumb.jpg?resolved=1')
  })

  it('forwards loaded detail external links to the shared action strip', async () => {
    const externalLinks = [
      {
        platform: 'youtube' as const,
        url: 'https://youtu.be/detail-video',
        target_post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a337',
      },
    ]
    mocks.loadCachedPostMock.mockResolvedValue({
      data: { ...basePost, external_links: externalLinks },
      fromCache: false,
    })

    const wrapper = mountDetailPage()
    await flushPromises()

    expect(wrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
      JSON.stringify(externalLinks)
    )
  })

  it('loads linked comments before scrolling on initial visit', async () => {
    mocks.mockedRoute.hash = '#comment-target'
    mocks.loadCachedPostMock.mockResolvedValue({ data: basePost, fromCache: false })
    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(wrapper.get('.comment-list-stub').text()).toContain(basePost.id)
  })

  it.each(['retry', 'slow retry', 'manual scroll', 'leave page'])(
    'handles the linked comment after an article load failure: %s',
    async (action) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const hasComment = ref(false)
      const scrollIntoView = vi.fn()
      const unrelatedComment = document.createElement('div')
      const retry = createDeferred<MockPostLoadResult>()
      try {
        mocks.mockedRoute.hash = '#comment-target'
        mocks.loadCachedPostMock
          .mockRejectedValueOnce(new Error('Offline'))
          .mockReturnValueOnce(retry.promise)
        const wrapper = mountDetailPage({
          attachToBody: true,
          commentList: {
            setup: () => ({
              hasComment,
              bindAnchor: (el: unknown) => {
                if (el instanceof HTMLElement) el.scrollIntoView = scrollIntoView
              },
            }),
            template: '<div v-if="hasComment" id="comment-target" :ref="bindAnchor" />',
          },
        })
        await flushPromises()
        const initialScroll = getCommentScrollPosition('target', 'smooth')
        await vi.advanceTimersByTimeAsync(10_000)
        expect(await initialScroll).toBe(false)

        await wrapper.get('[data-testid="state-indicator"]').trigger('click')
        if (action === 'manual scroll') window.dispatchEvent(new Event('wheel'))
        if (action === 'slow retry') await vi.advanceTimersByTimeAsync(9_000)
        retry.resolve({ data: basePost, fromCache: false })
        await flushPromises()
        expect(wrapper.find('.post-title').exists()).toBe(true)
        if (action === 'slow retry') await vi.advanceTimersByTimeAsync(2_000)
        if (action === 'leave page') {
          wrapper.unmount()
          unrelatedComment.id = 'comment-target'
          unrelatedComment.scrollIntoView = scrollIntoView
          document.body.append(unrelatedComment)
        } else {
          hasComment.value = true
        }
        await flushPromises()

        expect(scrollIntoView.mock.calls).toEqual(
          action === 'retry' || action === 'slow retry' ? [[{ behavior: 'smooth' }]] : []
        )
      } finally {
        cancelPendingCommentScroll()
        unrelatedComment.remove()
        vi.useRealTimers()
      }
    }
  )

  it('loads linked comments when an empty comment anchor gains a target', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    mocks.mockedRoute.hash = '#comment-'
    mocks.loadCachedPostMock.mockResolvedValue({ data: basePost, fromCache: false })
    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()
    expect(wrapper.find('.post-comments__placeholder').exists()).toBe(true)

    mocks.mockedRoute.hash = '#comment-target'
    await flushPromises()
    expect(wrapper.get('.comment-list-stub').text()).toContain(basePost.id)
  })

  it('loads the comment list branch once the comments section becomes visible', async () => {
    mocks.loadCachedPostMock.mockResolvedValue({
      data: basePost,
      fromCache: false,
    })

    const wrapper = mountDetailPage({ attachToBody: true })

    await flushPromises()

    expect(wrapper.find('.post-comments__placeholder').exists()).toBe(true)
    mocks.triggerLazyObserver()
    await flushPromises()

    expect(wrapper.find('.comment-list-stub').exists()).toBe(true)
    expect(wrapper.find('.comment-list-stub').text()).toContain(basePost.id)
  })

  it('loads the comment list branch after programmatic scroll brings the comments section into view', async () => {
    mocks.loadCachedPostMock.mockResolvedValue({
      data: basePost,
      fromCache: false,
    })

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    const commentsSection = wrapper.get('.post-comments').element as HTMLElement
    vi.spyOn(commentsSection, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 720,
      top: 720,
      bottom: 980,
      left: 0,
      right: 960,
      width: 960,
      height: 260,
      toJSON: () => ({}),
    } as DOMRect)

    expect(wrapper.find('.comment-list-stub').exists()).toBe(false)

    window.dispatchEvent(new Event('scroll'))
    await flushAnimationFrame()

    expect(wrapper.find('.comment-list-stub').exists()).toBe(true)
    expect(wrapper.find('.comment-list-stub').text()).toContain(basePost.id)
  })

  it('keeps post comment success, reply update, and cancel flows stable once the detail comments branch is loaded', async () => {
    const errorHandler = vi.fn()
    mocks.loadCachedPostMock.mockResolvedValue({
      data: basePost,
      fromCache: false,
    })

    const wrapper = mountDetailPage({
      attachToBody: true,
      errorHandler,
      commentList: PostCommentListHarness,
    })

    await flushPromises()
    mocks.triggerLazyObserver()
    await flushPromises()

    expect(wrapper.find('.comment-form').exists()).toBe(true)

    await wrapper.get('.comment-submit-success').trigger('click')
    await flushPromises()

    expect(wrapper.find('.comment-feedback--success').text()).toContain('1')
    expect(wrapper.find('.comment-feedback--error').exists()).toBe(false)
    expect(wrapper.find('.comment-count').text()).toContain('2')

    await wrapper.get('.reply-toggle').trigger('click')
    expect(wrapper.find('.comment-form--reply').exists()).toBe(true)

    await wrapper.get('.reply-submit-success').trigger('click')
    await flushPromises()

    expect(wrapper.find('.reply-thread-state').text()).toContain('updated')
    expect(wrapper.find('.comment-form--reply').exists()).toBe(false)
    expect(wrapper.find('.comment-feedback--success').text()).toContain('2')

    await wrapper.get('.reply-toggle').trigger('click')
    expect(wrapper.find('.comment-form--reply').exists()).toBe(true)

    await wrapper.get('.reply-submit-cancel').trigger('click')
    await flushPromises()

    expect(wrapper.find('.comment-form--reply').exists()).toBe(false)
    expect(wrapper.find('.reply-thread-state').text()).toContain('cancelled')
    expect(errorHandler).not.toHaveBeenCalled()
  })

  it('surfaces only the post comment error state when submission fails', async () => {
    const errorHandler = vi.fn()
    mocks.loadCachedPostMock.mockResolvedValue({
      data: basePost,
      fromCache: false,
    })

    const wrapper = mountDetailPage({
      attachToBody: true,
      errorHandler,
      commentList: PostCommentListHarness,
    })

    await flushPromises()
    mocks.triggerLazyObserver()
    await flushPromises()

    await wrapper.get('.comment-submit-failure').trigger('click')
    await flushPromises()

    expect(wrapper.find('.comment-feedback--error').text()).toContain('1')
    expect(wrapper.find('.comment-feedback--success').exists()).toBe(false)
    expect(errorHandler).not.toHaveBeenCalled()
  })

  it('renders fallback text detail, opens and closes the text modal, and keeps live errors hidden when fallback is active', async () => {
    const fallbackPost = {
      ...basePost,
      title: 'A very long fallback title',
      description: `${'Long fallback body '.repeat(30)}`.trim(),
      media_count: 0,
      media_files: [],
      thumbnail_url: null,
    }

    mocks.isServiceUnavailableErrorMock.mockReturnValue(true)
    mocks.getFallbackPostDetailMock.mockReturnValue(fallbackPost)
    mocks.loadCachedPostMock.mockRejectedValue(new Error('service unavailable'))

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
    expect(wrapper.find('.post-media-text-only').exists()).toBe(true)
    expect(wrapper.find('.post-title').text()).toContain('A very long fallback title')
    expect(wrapper.find('.post-date').text()).toContain('Apr 14, 2026')
    expect(mocks.applyPageMetaMock).toHaveBeenCalled()

    await wrapper.get('.post-description-more').trigger('click')
    await flushPromises()
    expect(wrapper.find('.post-text-overlay').exists()).toBe(true)
    expect(wrapper.find('.post-text-content').text()).toContain('Long fallback body')
  })

  it('uses cached pending media state first and then refreshes into thumbnail fallback content', async () => {
    const deferredRefresh = createDeferred<{
      data: Omit<typeof basePost, 'thumbnail_url'> & Pick<PostDetailResponse, 'thumbnail_url'>
      fromCache: boolean
    }>()
    const cached = {
      ...basePost,
      title: 'Cached post',
      media_count: 3,
      media_files: [],
      media_type: 'image',
      thumbnail_url: 'https://cdn.example.com/cached.jpg',
    }
    mockCachedPost(cached, () => deferredRefresh.promise)

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(wrapper.get('.post-title').text()).toBe('Cached post')
    expect(wrapper.find('.media-viewer .media-skeleton').exists()).toBe(true)
    expect(wrapper.findAll('.thumbnail-btn--placeholder')).toHaveLength(3)
    expect(document.head.querySelector('link[rel="preload"]')).toBeNull()

    deferredRefresh.resolve({
      data: {
        ...basePost,
        title: 'Refreshed post',
        media_count: 1,
        media_files: [],
        thumbnail_url: 'https://cdn.example.com/thumb.jpg',
      },
      fromCache: false,
    })
    await flushPromises()

    expect(wrapper.get('.post-title').text()).toContain('Refreshed post')
    expect(mocks.applyPageMetaMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Refreshed post' })
    )
    expect(wrapper.find('.post-image').attributes('src')).toContain('thumb.jpg?resolved=1')
    expect(wrapper.findAll('.thumbnail-btn--placeholder')).toHaveLength(0)
  })

  it('falls back to the post text when a thumbnail fails and recovers on navigation', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const post = { ...basePost, media_count: 1, thumbnail_url: '/first.jpg' }
    mocks.loadCachedPostMock.mockResolvedValueOnce({ data: post, fromCache: false })
    const wrapper = mountDetailPage()
    await flushPromises()
    const thumbnail = wrapper.get('img.post-image')
    expect(thumbnail.attributes()).toMatchObject({
      src: '/first.jpg?resolved=1',
      srcset: '/first.jpg?resolved=1 1x',
      sizes: expect.stringContaining('100vw'),
      loading: 'eager',
      fetchpriority: 'high',
    })
    const hint = document.head.querySelector('link[rel="preload"]')
    expect(hint?.getAttribute('imagesrcset')).toBe(thumbnail.attributes('srcset'))
    expect(hint?.getAttribute('imagesizes')).toBe(thumbnail.attributes('sizes'))
    await thumbnail.trigger('error')
    expect(wrapper.find('img.post-image').exists()).toBe(false)
    expect(wrapper.get('.post-media-text-only').text()).toContain(basePost.description)

    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: { ...post, id: nextPostId, thumbnail_url: '/next.jpg' },
      fromCache: false,
    })
    mocks.mockedRoute.params.id = nextPostId
    await flushPromises()
    await thumbnail.trigger('error')
    expect(wrapper.get('img.post-image').attributes('src')).toBe('/next.jpg?resolved=1')
    expect(wrapper.find('.post-media-text-only').exists()).toBe(false)
  })

  it('reports a failed fallback thumbnail when there is no post text', async () => {
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: { ...basePost, description: '', media_count: 1, thumbnail_url: '/missing.jpg' },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    await wrapper.get('img.post-image').trigger('error')
    expect(wrapper.get('.post-media-empty [role="status"]').text()).toBe('error.mediaLoadFailed')
    expect(wrapper.find('.post-media-empty .skeleton').exists()).toBe(false)
  })

  it('only shows a skeleton for an empty post while the details are pending', async () => {
    const emptyPost = { ...basePost, description: '' }
    const request = createDeferred<{ data: typeof emptyPost; fromCache: boolean }>()
    mockCachedPost(emptyPost, () => request.promise)
    const wrapper = mountDetailPage()
    await flushPromises()
    expect(wrapper.find('.post-media-empty .skeleton').exists()).toBe(true)
    request.resolve({ data: emptyPost, fromCache: false })
    await flushPromises()
    expect(wrapper.find('.post-media-empty .skeleton').exists()).toBe(false)
    expect(wrapper.get('.post-media-empty [role="status"]').text()).toBe('post.noMedia')
  })

  it('displays text when a refresh reports zero media but still includes a thumbnail URL', async () => {
    const cached = {
      ...basePost,
      media_type: 'image',
      media_count: 3,
      thumbnail_url: 'https://cdn.example.com/thumb.jpg',
    }
    mockCachedPost(cached, async () => ({
      data: { ...cached, media_count: 0 },
      fromCache: false,
    }))
    const wrapper = mountDetailPage()
    await flushPromises()

    expect(wrapper.find('img.post-image').exists()).toBe(false)
    expect(wrapper.get('.post-media-text-only').text()).toContain(basePost.description)
    expect(wrapper.findAll('.thumbnail-btn--placeholder')).toHaveLength(0)
  })

  it.each([
    { scenario: 'reordered image', id: 'second', type: 'image', expected: 'second' },
    { scenario: 'removed image', id: 'gone', type: 'image', expected: 'first' },
    { scenario: 'different type', id: 'second', type: 'video', expected: 'first' },
  ])(
    'returns to the viewed item after closing a lightbox with a $scenario',
    async ({ id, type, expected }) => {
      vi.useFakeTimers()
      const gallery = (ids: string[]) => ({
        ...basePost,
        media_count: ids.length,
        media_files: ids.map((id) => ({ id, file_type: 'image' })),
      })
      const refresh = createDeferred<{ data: ReturnType<typeof gallery>; fromCache: boolean }>()
      mockCachedPost(gallery(['first', 'second', 'gone']), () => refresh.promise)
      const wrapper = mountDetailPage({ attachToBody: true })
      await flushPromises()
      const opener = wrapper.get<HTMLButtonElement>('.media-viewer-expand')
      opener.element.focus()
      await opener.trigger('click')
      refresh.resolve({ data: gallery(['second', 'first', 'third']), fromCache: false })
      await flushPromises()
      const lightbox = wrapper.getComponent({ name: 'DetailLightboxStub' })
      lightbox.vm.$emit('update:isOpen', false)
      lightbox.vm.$emit('close', { id, file_type: type })
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe(
        '/media/' + expected + '/large.jpg'
      )
      expect(wrapper.get('.thumbnail-btn.active img').attributes('src')).toBe(
        '/media/' + expected + '/small.jpg?resolved=1'
      )
      expect(wrapper.get('.media-viewer-expand').element).toBe(opener.element)
      await opener.trigger('click')
      expect(wrapper.get('.media-lightbox-stub').attributes('data-active')).toBe(expected)
    }
  )

  it('uses the same visual files in the viewer, thumbnails and lightbox after refreshing', async () => {
    vi.useFakeTimers()
    const cover = { id: 'cover', file_type: 'thumbnail' }
    const captions = { id: 'captions', file_type: 'subtitle' }
    const image = { id: 'photo', file_type: 'image/jpeg' }
    const video = {
      id: 'clip',
      file_type: 'video/mp4',
      subtitles: [{ language: 'en', url: '/en.vtt' }],
    }
    const cached = {
      ...basePost,
      media_count: 5,
      media_files: [cover, image, captions, { id: ' ', file_type: 'image' }, video],
    }
    const refresh = createDeferred<{ data: typeof cached; fromCache: boolean }>()
    mockCachedPost(cached, () => refresh.promise)
    const wrapper = mountDetailPage()
    await flushPromises()

    expect(wrapper.findAll('.thumbnail-btn')).toHaveLength(2)
    expect(wrapper.get('.media-viewer-item').attributes('src')).toBe('/media/photo/large.jpg')
    await wrapper.get('.media-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    const player = wrapper.getComponent(VideoPlayer)
    expect(player.props('subtitles')).toEqual(video.subtitles)
    expect(player.props('src')).toBe('/media/clip/stream')
    await wrapper.get('.media-viewer-expand').trigger('click')
    expect(wrapper.get('.media-lightbox-stub').attributes('data-count')).toBe('2')
    expect(wrapper.get('.media-lightbox-stub').attributes('data-active')).toBe('clip')
    await wrapper.get('.media-lightbox-stub').trigger('click')
    wrapper
      .getComponent({ name: 'DetailLightboxStub' })
      .vm.$emit('close', { id: 'clip', file_type: 'video' })

    refresh.resolve({
      data: { ...cached, media_files: [captions, video, cover, image] },
      fromCache: false,
    })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.getComponent(VideoPlayer).element).toBe(player.element)
    expect(wrapper.get('.thumbnail-btn.active img').attributes('src')).toBe(
      '/media/clip/small.jpg?resolved=1'
    )
    await wrapper.get('.media-viewer-expand').trigger('click')
    expect(wrapper.get('.media-lightbox-stub').attributes('data-active')).toBe('clip')
    expect(cached.media_files).toHaveLength(5)
    expect(video.file_type).toBe('video/mp4')
  })

  it('links to the second visual item without counting a cover or captions as media', async () => {
    mocks.mockedRoute.query = { mediaId: 'clip' }
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 4,
        media_files: [
          { id: 'cover', file_type: 'thumbnail', media_type: 'image/jpeg' },
          { id: 'photo', file_type: 'image/png' },
          { id: 'captions', file_type: 'subtitle', media_type: 'video/mp4' },
          { id: 'clip', file_type: 'video/mp4' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()

    expect(wrapper.findAll('.thumbnail-btn')).toHaveLength(2)
    expect(wrapper.get('.thumbnail-btn.active').attributes('aria-label')).toBe(
      'media.videoPosition:2/2'
    )
    expect(wrapper.getComponent(VideoPlayer).props('src')).toBe('/media/clip/stream')
  })

  it('keeps numbered thumbnails selectable when their previews fail', async () => {
    vi.useFakeTimers()
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 3,
        media_files: [
          { id: 'photo', file_type: 'image' },
          { id: 'captions', file_type: 'subtitle' },
          { id: 'clip', file_type: 'video/mp4' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    const photo = wrapper.get('.thumbnail-btn[aria-pressed="true"]')
    const clip = wrapper.get('.thumbnail-btn[aria-pressed="false"]')
    await clip.get('img').trigger('error')

    expect(clip.find('img').exists()).toBe(false)
    expect(clip.text()).toBe('2')
    expect(clip.attributes('aria-label')).toBe('media.videoPosition:2/2')
    expect(photo.attributes('aria-label')).toBe('media.imagePosition:1/2')
    expect(photo.get('img').attributes()).toMatchObject({ alt: '', loading: 'lazy' })
    await clip.trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    expect(clip.attributes('aria-pressed')).toBe('true')
    expect(wrapper.getComponent(VideoPlayer).props('src')).toBe('/media/clip/stream')
  })

  it('shows post text when all attachments are non-visual or missing an id', async () => {
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 3,
        media_files: [
          { id: 'captions', file_type: 'subtitle' },
          { id: 'thumb', file_type: 'thumbnail' },
          { id: '', file_type: 'video' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()

    expect(wrapper.get('.post-media-text-only').text()).toContain(basePost.description)
    expect(wrapper.find('.media-skeleton').exists()).toBe(false)
    expect(wrapper.find('.media-thumbnails').exists()).toBe(false)
    expect(wrapper.find('.media-lightbox-stub').exists()).toBe(false)
  })

  it('reports failed author navigation', async () => {
    const pending = createDeferred<never>()
    void pending.promise.catch(() => {})
    mocks.pushSpy.mockReturnValueOnce(pending.promise)
    const wrapper = mountDetailPage({ errorHandler: vi.fn() })
    await flushPromises()
    await wrapper.get('.author-link').trigger('click')
    pending.reject(new Error('Route unavailable'))
    await flushPromises()
    expect(mocks.toastErrorSpy).toHaveBeenCalledExactlyOnceWith('toast.actionFailed', undefined, {
      title: 'alice',
    })
  })

  it.each(['post', 'route', 'unmount', 'newer navigation'])(
    'ignores failed author navigation after %s changes',
    async (change) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const pending = createDeferred<never>()
      void pending.promise.catch(() => {})
      mocks.pushSpy.mockReturnValueOnce(pending.promise)
      const wrapper = mountDetailPage({ errorHandler: vi.fn() })
      await flushPromises()
      await wrapper.get('.author-link').trigger('click')
      if (change === 'post') mocks.mockedRoute.params.id = nextPostId
      else if (change === 'route') mocks.mockedRoute.name = 'explore'
      else if (change === 'unmount') wrapper.unmount()
      else await wrapper.get('.author-link').trigger('click')
      await flushPromises()
      pending.reject(new Error('Old route unavailable'))
      await flushPromises()
      expect(mocks.toastErrorSpy).not.toHaveBeenCalled()
    }
  )

  it('returns a directly opened post to the home page when there is no router back entry', async () => {
    vi.spyOn(window.history, 'state', 'get').mockReturnValue(null)
    const wrapper = mountDetailPage()
    await flushPromises()

    await wrapper.get('.post-back-fab').trigger('click')

    expect(mocks.replaceSpy).toHaveBeenCalledWith('/')
    expect(mocks.backSpy).not.toHaveBeenCalled()
  })

  it('renders loaded image galleries and routes author/back actions', async () => {
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: '/search?q=gallery' })
    mocks.loadCachedPostMock.mockResolvedValue({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [
          { id: 'media-1', file_type: 'image', width: 1280, height: 720 },
          { id: 'media-2', file_type: 'image', width: 720, height: 1280 },
        ],
      },
      fromCache: false,
    })

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(wrapper.findAll('.thumbnail-btn')).toHaveLength(2)
    expect(wrapper.find('.media-nav.next').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.media-nav.prev').attributes('disabled')).toBeDefined()
    expect(
      wrapper
        .findAll('.media-viewer-item')
        .some((item) => item.attributes('src')?.includes('/media/media-1/large.jpg'))
    ).toBe(true)
    expect(wrapper.find('.media-viewer-expand').exists()).toBe(true)
    expect(wrapper.find('.media-nav.next').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.media-nav.prev').attributes('disabled')).toBeDefined()

    await wrapper.get('.author-link').trigger('click')
    expect(mocks.pushSpy).toHaveBeenCalledWith('/author/author-1')

    await wrapper.get('.post-back-fab').trigger('click')
    expect(mocks.backSpy).toHaveBeenCalledTimes(1)
  })

  it.each([
    { scenario: 'same post', isSamePost: true, selectsCachedMedia: false, selected: 'second' },
    { scenario: 'different post', isSamePost: false, selectsCachedMedia: false, selected: 'first' },
    {
      scenario: 'reader picks another image',
      isSamePost: true,
      selectsCachedMedia: true,
      selected: 'third',
    },
  ])(
    'restores gallery selection when appropriate ($scenario)',
    async ({ isSamePost, selectsCachedMedia, selected }) => {
      vi.useFakeTimers()
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const gallery: MockPost = {
        ...basePost,
        media_count: 3,
        media_files: [
          { id: 'first', file_type: 'image' },
          { id: 'second', file_type: 'image' },
          { id: 'third', file_type: 'image' },
        ],
      }
      mocks.loadCachedPostMock.mockResolvedValueOnce({ data: gallery, fromCache: false })
      const wrapper = mountDetailPage()
      await flushPromises()
      await wrapper.get('.media-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe('/media/second/large.jpg')

      await wrapper.get('.author-link').trigger('click')
      expect(mocks.pushSpy).toHaveBeenCalledWith('/author/author-1')
      mocks.mockedRoute.name = 'author-detail'
      await flushPromises()

      const returnId = isSamePost ? basePost.id : nextPostId
      const refresh = createDeferred<MockPostLoadResult>()
      mockCachedPost(
        {
          ...gallery,
          id: returnId,
          media_files: gallery.media_files?.filter(({ id }) => id !== 'second') ?? [],
        },
        () => refresh.promise
      )
      mocks.mockedRoute.params.id = returnId
      mocks.mockedRoute.name = 'post-detail'
      await flushPromises()
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe('/media/first/large.jpg')

      if (selectsCachedMedia) await wrapper.get('.media-nav.next').trigger('click')
      else if (isSamePost) await vi.advanceTimersByTimeAsync(5000)

      refresh.resolve({ data: { ...gallery, id: returnId }, fromCache: false })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe(
        `/media/${selected}/large.jpg`
      )
      expect(
        wrapper.findAll('.thumbnail-btn').map((button) => button.attributes('aria-pressed'))
      ).toEqual(['first', 'second', 'third'].map((id) => String(selected === id)))
    }
  )

  it.each([
    { change: 'reorder', ids: ['second', 'first'], expected: 'second', loaded: true },
    { change: 'remove', ids: ['first'], expected: 'first', loaded: false },
    { change: 'replace', ids: ['first', 'third'], expected: 'third', loaded: false },
  ])(
    'reconciles the selected image after a cached gallery $change',
    async ({ ids, expected, loaded }) => {
      vi.useFakeTimers()
      const gallery = (images: string[]) => ({
        ...basePost,
        media_count: images.length,
        media_files: images.map((id) => ({ id, file_type: 'image' })),
      })
      const refresh = createDeferred<{ data: ReturnType<typeof gallery>; fromCache: boolean }>()
      mockCachedPost(gallery(['first', 'second']), () => refresh.promise)
      const wrapper = mountDetailPage()
      await flushPromises()
      await wrapper.get('.media-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      await wrapper.get('.media-viewer-item').trigger('load')

      refresh.resolve({ data: gallery(ids), fromCache: false })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)

      const image = wrapper.get('.media-viewer-item')
      expect(image.attributes('src')).toBe(`/media/${expected}/large.jpg`)
      expect(image.classes().includes('is-loaded')).toBe(loaded)
      expect(wrapper.find('.media-placeholder').exists()).toBe(!loaded)
    }
  )

  it('retries a failed image without opening the lightbox or advancing the gallery', async () => {
    vi.useFakeTimers()
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [
          { id: 'first', file_type: 'image' },
          { id: 'second', file_type: 'image' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()
    const original = wrapper.get('.media-viewer-item')
    await original.trigger('error')
    expect(wrapper.find('.media-placeholder').exists()).toBe(false)
    expect(wrapper.get('.media-viewer [role="alert"]').text()).toContain('error.mediaLoadFailed')
    await vi.advanceTimersByTimeAsync(5000)
    const retry = wrapper.get<HTMLButtonElement>('.media-image-error button')
    expect(retry.text()).toContain('common.retry')
    retry.element.focus()
    await retry.trigger('click')
    expect(document.activeElement).toBe(wrapper.get('.media-viewer-expand').element)
    expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('false')
    expect(wrapper.find('.media-image-error').exists()).toBe(false)
    const image = wrapper.get('.media-viewer-item')
    expect(image.element).not.toBe(original.element)
    expect(image.attributes('src')).toBe('/media/first/large.jpg')
    await original.trigger('load')
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.get('.media-viewer-item').element).toBe(image.element)
    expect(image.classes()).not.toContain('is-loaded')
    await image.trigger('load')
    expect(image.classes()).toContain('is-loaded')
    await vi.advanceTimersByTimeAsync(4499)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
  })

  it('keeps the original available after an image failure and clears the error on navigation', async () => {
    vi.useFakeTimers()
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [
          { id: 'first', file_type: 'image' },
          { id: 'second', file_type: 'image' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    const first = wrapper.get('.media-viewer-item')
    await first.trigger('error')
    expect(wrapper.find('.media-image-error').exists()).toBe(true)
    await wrapper.get('.media-viewer-expand').trigger('click')
    expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.media-lightbox-stub').trigger('click')
    await wrapper.get('.media-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    await first.trigger('error')
    expect(wrapper.find('.media-image-error').exists()).toBe(false)
    expect(wrapper.get('.media-viewer-item').attributes('src')).toBe('/media/second/large.jpg')
  })

  const firstImagePost = {
    ...basePost,
    media_count: 1,
    media_files: [{ id: 'first', file_type: 'image' }],
  }

  it('lets the browser choose the same responsive image for preload and display', async () => {
    mocks.loadCachedPostMock.mockResolvedValueOnce({ data: firstImagePost, fromCache: false })
    const wrapper = mountDetailPage()
    await flushPromises()
    const image = wrapper.get<HTMLImageElement>('img.media-viewer-item')
    const hint = document.head.querySelector<HTMLLinkElement>('link[rel="preload"]')
    expect(document.head.querySelector('link[rel="preconnect"]')).toBeNull()
    expect(hint?.href).toBe(image.element.src)
    expect(hint?.getAttribute('imagesrcset')).toBe(image.attributes('srcset'))
    expect(hint?.getAttribute('imagesizes')).toBe(image.attributes('sizes'))
    expect(warmDecodedImage).not.toHaveBeenCalled()
  })

  it.each([
    { onLine: false },
    { onLine: true, connection: { saveData: true } },
    { onLine: true, connection: { effectiveType: '2g' } },
  ])('displays the main image without speculative requests for %j', async (network) => {
    vi.stubGlobal('navigator', network)
    sessionStorage.setItem(`post-thumbnail-${basePost.id}`, '/preview.jpg')
    mocks.loadCachedPostMock.mockResolvedValueOnce({ data: firstImagePost, fromCache: false })
    const wrapper = mountDetailPage()
    await flushPromises()
    expect(wrapper.get('.media-placeholder').attributes('src')).toBe('/preview.jpg')
    expect(wrapper.get('img.media-viewer-item').attributes('srcset')).toBe(
      '/media/first/small.jpg 1x'
    )
    expect(document.head.querySelector('link[rel="preload"], link[rel="preconnect"]')).toBeNull()
    expect(warmDecodedImage).not.toHaveBeenCalled()
  })

  it('preloads only the visible video poster when a photo comes later', async () => {
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [{ id: 'clip', file_type: 'video' }, ...firstImagePost.media_files],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    const hints = document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')
    expect(hints).toHaveLength(1)
    expect(hints[0]?.href).toBe(wrapper.get('video').element.poster)
    expect(hints[0]?.hasAttribute('imagesrcset')).toBe(false)
  })

  async function startAdjacentPreload(firstImageSrc?: string) {
    vi.useFakeTimers()
    const requests: HTMLImageElement[] = []
    vi.stubGlobal('Image', function () {
      const image = document.createElement('img')
      requests.push(image)
      return image
    })
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const gallery = {
      ...basePost,
      media_count: 2,
      media_files: [
        { id: 'first', file_type: 'image' },
        { id: 'second', file_type: 'image' },
      ],
    }
    mocks.loadCachedPostMock.mockResolvedValueOnce({ data: gallery, fromCache: false })
    const wrapper = mountDetailPage()
    await flushPromises()
    if (firstImageSrc) {
      const first = wrapper.get('.media-viewer-item')
      Object.defineProperty(first.element, 'currentSrc', { value: firstImageSrc })
      await first.trigger('load')
    }
    await wrapper.get('.media-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    const current = wrapper.get('.media-viewer-item')
    await current.trigger('load')
    return { wrapper, gallery, current, requests }
  }

  it('uses an already displayed image when navigating back without fetching it again', async () => {
    const chosen = new URL('/media/first/small.jpg', document.baseURI).href
    const { wrapper, requests } = await startAdjacentPreload(chosen)
    expect(requests).toHaveLength(0)
    await wrapper.get('.media-nav.prev').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.get<HTMLImageElement>('.media-placeholder').element.src).toBe(chosen)
  })

  it('skips adjacent images offline and resumes responsive loading when online', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { current, requests } = await startAdjacentPreload()
    expect(current.attributes('src')).toBe('/media/second/large.jpg')
    expect(requests).toHaveLength(0)

    await current.trigger('load')
    expect(requests).toHaveLength(0)
    expect(warmDecodedImage).not.toHaveBeenCalled()
    online.mockReturnValue(true)
    await current.trigger('load')
    expect(requests).toHaveLength(1)
    expect(requests[0]?.getAttribute('src')).toBe('/media/first/large.jpg')
    expect(requests[0]?.srcset).toBe('/media/first/small.jpg 1x')
    expect(requests[0]?.sizes).toBe(current.attributes('sizes'))
    expect(warmDecodedImage).not.toHaveBeenCalled()
  })

  it('shares pending adjacent requests, retries failures and reuses the chosen image', async () => {
    const { current, requests, wrapper } = await startAdjacentPreload()
    expect(requests).toHaveLength(1)
    await current.trigger('load')
    expect(requests).toHaveLength(1)
    requests[0]?.dispatchEvent(new Event('error'))
    await current.trigger('load')
    expect(requests).toHaveLength(2)
    const retry = requests[1]
    if (!retry) throw new Error('Expected a second adjacent image request')
    const chosen = new URL('/media/first/small.jpg', document.baseURI).href
    Object.defineProperty(retry, 'currentSrc', { value: chosen })
    retry.dispatchEvent(new Event('load'))
    await current.trigger('load')
    expect(requests).toHaveLength(2)
    expect(warmDecodedImage).not.toHaveBeenCalled()

    await wrapper.get('.media-nav.prev').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    const placeholder = wrapper.get<HTMLImageElement>('.media-placeholder')
    expect(placeholder.element.src).toBe(chosen)
    expect(wrapper.get('.media-viewer-item').attributes('srcset')).toBe(retry.srcset)
  })

  it('keeps the next post preview when an old thumbnail preload finishes late', async () => {
    const { wrapper, gallery, requests } = await startAdjacentPreload()
    sessionStorage.setItem(`post-thumbnail-${nextPostId}`, '/cached-preview.jpg')
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: { ...gallery, id: nextPostId },
      fromCache: false,
    })
    mocks.mockedRoute.params.id = nextPostId
    await flushPromises()
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.get('.media-placeholder').attributes('src')).toBe('/cached-preview.jpg')
    requests[0]?.dispatchEvent(new Event('load'))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.media-placeholder').attributes('src')).toBe('/cached-preview.jpg')
    expect(requests[0]?.hasAttribute('src')).toBe(false)
    expect(requests[0]?.hasAttribute('srcset')).toBe(false)
  })

  it('releases only its own image hints on post changes and unmount', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const shared = document.createElement('link')
    shared.rel = 'preconnect'
    shared.href = 'https://shared.example.com'
    document.head.append(shared)
    try {
      sessionStorage.setItem(
        `post-thumbnail-${basePost.id}`,
        'https://shared.example.com/cover.jpg'
      )
      mocks.loadCachedPostMock.mockImplementation(async (id) => ({
        data: {
          ...basePost,
          id,
          media_count: 1,
          thumbnail_url: `https://${id}.example.com/post.jpg`,
        },
        fromCache: false,
      }))
      const hints = () =>
        Array.from(
          document.head.querySelectorAll<HTMLLinkElement>(
            'link[rel="preload"], link[rel="preconnect"]'
          )
        )
          .filter((link) => new URL(link.href).hostname.endsWith('.example.com'))
          .map((link) => link.getAttribute('href'))
      const wrapper = mountDetailPage()
      await flushPromises()
      expect(hints()).toEqual([
        'https://shared.example.com',
        'https://shared.example.com/cover.jpg',
        `https://${basePost.id}.example.com`,
        `https://${basePost.id}.example.com/post.jpg?resolved=1`,
      ])

      mocks.mockedRoute.params.id = nextPostId
      await flushPromises()
      expect(hints()).toEqual([
        'https://shared.example.com',
        `https://${nextPostId}.example.com`,
        `https://${nextPostId}.example.com/post.jpg?resolved=1`,
      ])
      wrapper.unmount()
      expect(hints()).toEqual(['https://shared.example.com'])
      expect(shared.isConnected).toBe(true)
    } finally {
      shared.remove()
    }
  })

  it('releases unfinished responsive image requests on unmount', async () => {
    const { wrapper, requests } = await startAdjacentPreload()
    expect(requests[0]?.hasAttribute('srcset')).toBe(true)
    wrapper.unmount()
    expect(requests[0]?.hasAttribute('src')).toBe(false)
    expect(requests[0]?.hasAttribute('srcset')).toBe(false)
    expect(requests[0]?.onload).toBeNull()
    expect(requests[0]?.onerror).toBeNull()
  })

  it('keeps the new placeholder when the previous image loads after navigation', async () => {
    vi.useFakeTimers()
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [
          { id: 'first', file_type: 'image' },
          { id: 'second', file_type: 'image' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    const previous = wrapper.get('.media-viewer-item')
    Object.defineProperty(previous.element, 'currentSrc', { value: '/media/first/small.jpg' })
    await wrapper.get('.media-nav.next').trigger('click')
    await previous.trigger('load')
    await vi.advanceTimersByTimeAsync(100)

    expect(wrapper.get('.media-placeholder').attributes('src')).toBe('/media/second/medium.jpg')
    const current = wrapper.get('.media-viewer-item')
    await current.trigger('load')
    expect(current.classes()).toContain('is-loaded')
    expect(wrapper.find('.media-placeholder').exists()).toBe(false)
  })

  it('suspends the inline video only while the lightbox is open without replacing it', async () => {
    mocks.loadCachedPostMock.mockResolvedValue({
      data: {
        ...basePost,
        media_count: 1,
        media_files: [{ id: 'media-1', file_type: 'video' }],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    const player = wrapper.getComponent(VideoPlayer)
    const video = wrapper.get('.media-viewer video').element
    expect(player.props('suspended')).toBe(false)

    await wrapper.get('.media-viewer-expand--video').trigger('click')
    expect(player.props('suspended')).toBe(true)
    expect(wrapper.get('.media-viewer video').element).toBe(video)

    await wrapper.get('.media-lightbox-stub').trigger('click')
    expect(player.props('suspended')).toBe(false)
    expect(wrapper.get('.media-viewer video').element).toBe(video)
  })

  describe('video position within a post', () => {
    const clips = ['first', 'second'].map((id) => ({
      id,
      file_type: 'video',
      stream_url: '/media/clip.mp4',
    }))
    async function openClips() {
      vi.useFakeTimers()
      mocks.loadCachedPostMock.mockResolvedValue({
        data: { ...basePost, media_count: clips.length, media_files: clips },
        fromCache: false,
      })
      const wrapper = mountDetailPage({ realLightbox: true, attachToBody: true })
      await flushPromises()
      const inline = () => wrapper.get<HTMLVideoElement>('.media-viewer video')
      const expanded = () => wrapper.get<HTMLVideoElement>('.lightbox-content video')
      async function expand() {
        await wrapper.get('.media-viewer-expand--video').trigger('click')
        await vi.waitFor(() => expect(wrapper.find('.lightbox-content video').exists()).toBe(true))
      }
      async function close() {
        await wrapper.get('.lightbox-shell').trigger('keydown', { key: 'Escape' })
        await vi.advanceTimersByTimeAsync(100)
      }
      return { wrapper, inline, expanded, expand, close }
    }

    function ready(video: Pick<DOMWrapper<HTMLVideoElement>, 'element' | 'trigger'>, length = 120) {
      Object.defineProperty(video.element, 'duration', { configurable: true, value: length })
      return video.trigger('loadedmetadata')
    }

    it('hands off the latest seek in both directions without starting playback', async () => {
      const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
      const { wrapper, inline, expanded, expand, close } = await openClips()
      const original = inline().element
      await ready(inline())
      original.currentTime = 25
      await inline().trigger('timeupdate')
      original.currentTime = 37.5
      await expand()
      expect(expanded().element.currentTime).toBe(0)
      await ready(expanded())
      expect(expanded().element.currentTime).toBe(37.5)
      expanded().element.currentTime = 55
      await expanded().trigger('timeupdate')
      // Pausing the hidden player can dispatch a late timeupdate.
      await inline().trigger('timeupdate')
      await ready(expanded())
      expect(expanded().element.currentTime).toBe(55)
      expanded().element.currentTime = 60
      const outgoing = expanded().element
      const pause = vi.spyOn(outgoing, 'pause').mockImplementation(() => {})
      Object.defineProperty(outgoing, 'paused', { value: false })
      await close()
      expect(pause).toHaveBeenCalledOnce()
      expect(inline().element).toBe(original)
      expect(original.currentTime).toBe(60)
      expect(wrapper.get('.media-viewer [role="slider"]').attributes('aria-valuenow')).toBe('60')
      expect(play).not.toHaveBeenCalled()
    })

    it('keeps clips with the same URL separate, even after closing on another video', async () => {
      const { wrapper, inline, expanded, expand, close } = await openClips()
      await ready(inline())
      inline().element.currentTime = 17
      await expand()
      await ready(expanded())
      await wrapper.get('.lightbox-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      await ready(expanded())
      expect(expanded().element.currentTime).toBe(0)
      expanded().element.currentTime = 68
      await close()
      expect(inline().attributes('preload')).toBe('none')
      await ready(inline())
      expect(inline().element.currentTime).toBe(68)
      await wrapper.findAll('.thumbnail-btn')[0]!.trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      await ready(inline())
      expect(inline().element.currentTime).toBe(17)
    })

    it('waits for metadata in an unloaded inline player and does not seek beyond a shorter file', async () => {
      const { inline, expanded, expand, close } = await openClips()
      const load = vi.spyOn(inline().element, 'load')
      await expand()
      await ready(expanded())
      expanded().element.currentTime = 42
      await close()
      expect(load).not.toHaveBeenCalled()
      expect(inline().element.currentTime).toBe(0)
      await ready(inline())
      expect(inline().element.currentTime).toBe(42)
      await expand()
      // durationchange can precede loadedmetadata. The new view has no playback time yet.
      Object.defineProperty(expanded().element, 'duration', { value: 120 })
      await expanded().trigger('durationchange')
      await close()
      expect(inline().element.currentTime).toBe(42)
      await expand()
      await ready(expanded(), 36)
      expect(expanded().element.currentTime).toBe(0)
    })

    it.each([0, 7])(
      'waits for a finite duration without overriding a new seek to %s',
      async (seek) => {
        const { inline, expanded, expand, close } = await openClips()
        await ready(inline())
        inline().element.currentTime = 42
        await expand()
        await ready(expanded(), Infinity)
        expect(expanded().element.currentTime).toBe(0)
        if (seek) expanded().element.currentTime = seek
        Object.defineProperty(expanded().element, 'duration', { configurable: true, value: 120 })
        await expanded().trigger('durationchange')
        expect(expanded().element.currentTime).toBe(seek || 42)
        expanded().element.currentTime = 51
        await expanded().trigger('durationchange')
        expect(expanded().element.currentTime).toBe(51)
        await close()
        expect(inline().element.currentTime).toBe(51)
      }
    )

    it('can restart from the beginning after watching to the end in the lightbox', async () => {
      const { inline, expanded, expand, close } = await openClips()
      await ready(inline())
      inline().element.currentTime = 74
      await expand()
      await ready(expanded())
      expect(expanded().element.currentTime).toBe(74)
      expanded().element.currentTime = 120
      await expanded().trigger('ended')
      await close()
      expect(inline().element.currentTime).toBe(0)
    })

    it.each([
      { url: '/media/clip.mp4', expected: 22 },
      { url: '/media/replaced.mp4', expected: 0 },
    ])('matches a reordered clip by UUID and source ($url)', async ({ url, expected }) => {
      const id = '01900000-0000-7000-8000-00000000a001'
      const first = { ...clips[0]!, id }
      const gallery = { ...basePost, media_count: 2, media_files: [first, clips[1]!] }
      const refresh = createDeferred<MockPostLoadResult>()
      mockCachedPost(gallery, () => refresh.promise)
      const { wrapper, inline } = await openClips()
      await ready(inline())
      inline().element.currentTime = 22
      await wrapper.findAll('.thumbnail-btn')[1]!.trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      refresh.resolve({
        data: {
          ...gallery,
          media_files: [clips[1]!, { ...first, id: id.toUpperCase(), stream_url: url }],
        },
        fromCache: false,
      })
      await flushPromises()
      await wrapper.findAll('.thumbnail-btn')[1]!.trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      expect(inline().attributes('src')).toBe(url)
      await ready(inline())
      expect(inline().element.currentTime).toBe(expected)
    })

    it('does not carry the time into another post with the same media', async () => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const { inline, expanded, expand } = await openClips()
      await ready(inline())
      inline().element.currentTime = 34
      await expand()
      await ready(expanded())
      expanded().element.currentTime = 89
      mocks.loadCachedPostMock.mockResolvedValueOnce({
        data: { ...basePost, id: nextPostId, media_count: clips.length, media_files: clips },
        fromCache: false,
      })
      mocks.mockedRoute.params.id = nextPostId
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)
      await ready(inline())
      expect(inline().element.currentTime).toBe(0)
    })

    it('does not restore a position from a previous session after switching slides', async () => {
      const { wrapper, inline } = await openClips()
      await ready(inline())
      inline().element.currentTime = 38
      await wrapper.findAll('.thumbnail-btn')[1]!.trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      transitionAuthSessionScope('other')
      await wrapper.findAll('.thumbnail-btn')[0]!.trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      await ready(inline())
      expect(inline().element.currentTime).toBe(0)
    })

    it('starts both views afresh when switching accounts with the video expanded', async () => {
      const { inline, expanded, expand, close } = await openClips()
      await ready(inline())
      inline().element.currentTime = 39
      await expand()
      await ready(expanded())
      expanded().element.currentTime = 78
      transitionAuthSessionScope('other')
      await flushPromises()
      await ready(expanded())
      expect(expanded().element.currentTime).toBe(0)
      expanded().element.currentTime = 16
      await close()
      await ready(inline())
      expect(inline().element.currentTime).toBe(16)
    })

    it('does not let an interrupted inline retry roll back progress in the lightbox', async () => {
      const { wrapper, inline, expanded, expand, close } = await openClips()
      await ready(inline())
      inline().element.currentTime = 11
      await inline().trigger('timeupdate')
      await inline().trigger('error')
      vi.spyOn(inline().element, 'play').mockResolvedValue(undefined)
      vi.spyOn(inline().element, 'pause').mockImplementation(() => {})
      vi.spyOn(inline().element, 'load').mockImplementation(() => {
        inline().element.currentTime = 0
      })
      await wrapper.get('.media-viewer .vp__retry').trigger('click')
      await expand()
      await ready(expanded())
      expect(expanded().element.currentTime).toBe(11)
      expanded().element.currentTime = 62
      await close()
      await expand()
      await ready(expanded())
      expect(expanded().element.currentTime).toBe(62)
      await close()
      await wrapper.get('.media-viewer .vp__retry').trigger('click')
      await ready(inline())
      expect(inline().element.currentTime).toBe(62)
    })

    it('carries a settled position back when closing during a failed seek and retry', async () => {
      const { inline, expanded, expand, close, wrapper } = await openClips()
      await ready(inline())
      inline().element.currentTime = 11
      await expand()
      await ready(expanded())
      expanded().element.currentTime = 31
      await expanded().trigger('timeupdate')
      await expanded().trigger('error')
      vi.spyOn(expanded().element, 'play').mockResolvedValue(undefined)
      vi.spyOn(expanded().element, 'load').mockImplementation(() => {
        expanded().element.currentTime = 0
      })
      await wrapper.get('.lightbox-content .vp__retry').trigger('click')
      await close()
      expect(inline().element.currentTime).toBe(31)
    })
  })

  async function mountAutoPlayGallery() {
    vi.useFakeTimers()
    mocks.loadCachedPostMock.mockResolvedValue({
      data: {
        ...basePost,
        description: 'Long description '.repeat(30),
        media_count: 2,
        media_files: [
          { id: 'media-1', file_type: 'image' },
          { id: 'media-2', file_type: 'image' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    return wrapper
  }

  it('opens the requested picture, preloads that file and keeps it still until manual selection', async () => {
    mocks.mockedRoute.query = { mediaId: 'media-2' }
    const wrapper = await mountAutoPlayGallery()
    expect(wrapper.get('.media-viewer-item').attributes('src')).toBe('/media/media-2/large.jpg')
    const hint = document.head.querySelector('link[rel="preload"]')
    expect(hint?.getAttribute('href')).toContain('/media/media-2/large.jpg')
    expect(hint?.getAttribute('imagesrcset')).toContain('/media/media-2/small.jpg')
    await vi.advanceTimersByTimeAsync(13_500)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    await wrapper.get('.media-viewer-expand').trigger('click')
    expect(wrapper.get('.media-lightbox-stub').attributes('data-active')).toBe('media-2')
    await wrapper.get('.media-lightbox-stub').trigger('click')
    await wrapper.get('.media-nav.prev').trigger('click')
    await vi.advanceTimersByTimeAsync(7499)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    expect(mocks.replaceSpy).not.toHaveBeenCalled()
  })

  it.each([null, '', 'gone', ['media-2', 'media-1']].map((mediaId) => ({ mediaId })))(
    'ignores missing or ambiguous media targets ($mediaId)',
    async ({ mediaId }) => {
      mocks.mockedRoute.query = { mediaId }
      const wrapper = await mountAutoPlayGallery()
      expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
      await vi.advanceTimersByTimeAsync(4500)
      expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    }
  )

  it.each([true, false])(
    'reselects an explicitly reopened link after a manual choice (left detail: %s)',
    async (leave) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const path = postMediaPath(mocks.mockedRoute.params.id, 'media-2')
      Object.assign(mocks.mockedRoute, { query: { mediaId: 'media-2' }, hash: '', fullPath: path })
      const wrapper = await mountAutoPlayGallery()
      await wrapper.get('.media-nav.prev').trigger('click')
      if (leave) {
        mocks.mockedRoute.name = 'explore'
        mocks.mockedRoute.query = {}
        await flushPromises()
        mocks.mockedRoute.name = 'post-detail'
        mocks.mockedRoute.query = { mediaId: 'media-2' }
        await flushPromises()
      }
      const loads = mocks.loadCachedPostMock.mock.calls.length
      postMediaLinkOpened.emit('/post/other?mediaId=media-2')
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
      postMediaLinkOpened.emit(path)
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe('/media/media-2/large.jpg')
      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(loads)
    }
  )

  it('handles same-post link navigation without refetching the post or disturbing comments', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const wrapper = await mountAutoPlayGallery()
    await vi.advanceTimersByTimeAsync(4499)
    mocks.mockedRoute.query = { mediaId: 'media-2' }
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    mocks.mockedRoute.query = { mediaId: 'media-1' }
    await flushPromises()
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
    mocks.mockedRoute.query = { mediaId: 'media-2' }
    await flushPromises()
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    mocks.mockedRoute.query = {}
    await flushPromises()
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
    expect(mocks.mockedRoute.hash).toBe('#comments')
    expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(1)
    expect(mocks.replaceSpy).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'waits for a linked video missing from cached photos unless overridden (override: %s)',
    async (override) => {
      vi.useFakeTimers()
      const id = '019ab001-0000-7000-8000-000000000055'
      mocks.mockedRoute.query = { mediaId: id.toUpperCase() }
      const images = [
        { id: 'first', file_type: 'image' },
        { id: 'second', file_type: 'image' },
      ]
      const refresh = createDeferred<MockPostLoadResult>()
      mockCachedPost({ ...basePost, media_count: 2, media_files: images }, () => refresh.promise)
      const wrapper = mountDetailPage()
      await flushPromises()
      await vi.advanceTimersByTimeAsync(5000)
      expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
      if (override) await wrapper.get('.media-nav.next').trigger('click')
      refresh.resolve({
        data: {
          ...basePost,
          media_count: 4,
          media_files: [
            { id: 'sub', file_type: 'subtitle' },
            ...images,
            { id, file_type: 'video/mp4' },
          ],
        },
        fromCache: false,
      })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)
      expect(
        wrapper.findAll('.thumbnail-btn').map((button) => button.attributes('aria-pressed'))
      ).toEqual(override ? ['false', 'true', 'false'] : ['false', 'false', 'true'])
      expect(wrapper.findComponent(VideoPlayer).exists()).toBe(!override)
    }
  )

  it.each([
    { original: 'media-2', target: 'media-2', expected: 'media-1' },
    { original: '', target: 'media-1', expected: 'media-1' },
  ])(
    'respects manual choice on Back but applies a new link ($original → $target)',
    async ({ original, target, expected }) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mocks.mockedRoute.query = { mediaId: original }
      const wrapper = await mountAutoPlayGallery()
      await wrapper.get(original ? '.media-nav.prev' : '.media-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      mocks.mockedRoute.hash = '#more'
      await flushPromises()
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe(
        original ? '/media/media-1/large.jpg' : '/media/media-2/large.jpg'
      )
      mocks.mockedRoute.name = 'author-detail'
      mocks.mockedRoute.query = {}
      await flushPromises()
      mocks.mockedRoute.name = 'post-detail'
      mocks.mockedRoute.query = { mediaId: target }
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe(
        '/media/' + expected + '/large.jpg'
      )
    }
  )

  it.each([
    { ids: ['second', 'first'], expected: 'second', loaded: true },
    { ids: ['first', 'third'], expected: 'first', loaded: false },
  ])(
    'reconciles a linked photo when cached media become $ids',
    async ({ ids, expected, loaded }) => {
      vi.useFakeTimers()
      mocks.mockedRoute.query = { mediaId: 'second' }
      const gallery = (images: string[]) => ({
        ...basePost,
        media_count: images.length,
        media_files: images.map((id) => ({ id, file_type: 'image' })),
      })
      const refresh = createDeferred<MockPostLoadResult>()
      mockCachedPost(gallery(['first', 'second']), () => refresh.promise)
      const wrapper = mountDetailPage()
      await flushPromises()
      const image = wrapper.get('.media-viewer-item')
      expect(image.attributes('src')).toBe('/media/second/large.jpg')
      await image.trigger('load')
      refresh.resolve({ data: gallery(ids), fromCache: false })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe(
        '/media/' + expected + '/large.jpg'
      )
      expect(wrapper.get('.media-viewer-item').classes().includes('is-loaded')).toBe(loaded)
    }
  )

  it.each(['first', 'second'])(
    'does not mistake the initial lightbox image for a new choice when a link resolves (close on %s)',
    async (id) => {
      vi.useFakeTimers()
      mocks.mockedRoute.query = { mediaId: 'third' }
      const gallery = (ids: string[]) => ({
        ...basePost,
        media_count: ids.length,
        media_files: ids.map((id) => ({ id, file_type: 'image' })),
      })
      const refresh = createDeferred<MockPostLoadResult>()
      mockCachedPost(gallery(['first', 'second']), () => refresh.promise)
      const wrapper = mountDetailPage()
      await flushPromises()
      await wrapper.get('.media-viewer-expand').trigger('click')
      expect(wrapper.get('.media-lightbox-stub').attributes('data-active')).toBe('first')
      refresh.resolve({ data: gallery(['first', 'second', 'third']), fromCache: false })
      await flushPromises()
      const lightbox = wrapper.getComponent({ name: 'DetailLightboxStub' })
      lightbox.vm.$emit('update:isOpen', false)
      lightbox.vm.$emit('close', { id, file_type: 'image' })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(100)
      const selected = id === 'first' ? 'third' : 'second'
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe(
        '/media/' + selected + '/large.jpg'
      )
    }
  )

  it.each([false, true])(
    'ignores lightbox auto-replacement when the opening image disappears (manual navigation: %s)',
    async (manual) => {
      vi.useFakeTimers()
      mocks.mockedRoute.query = { mediaId: 'third' }
      const gallery = (ids: string[]) => ({
        ...basePost,
        media_count: ids.length,
        media_files: ids.map((id) => ({ id, file_type: 'image' })),
      })
      const refresh = createDeferred<MockPostLoadResult>()
      mockCachedPost(gallery(['first', 'second']), () => refresh.promise)
      const wrapper = mountDetailPage({ realLightbox: true, attachToBody: true })
      await flushPromises()
      await wrapper.get('.media-viewer-expand').trigger('click')
      await vi.waitFor(() => expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2'))
      refresh.resolve({ data: gallery(['second', 'third']), fromCache: false })
      await flushPromises()
      expect(wrapper.get('.post-action-strip-stub').attributes('data-media')).toBe('third')
      expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
      if (manual) {
        await wrapper.get('.lightbox-nav.next').trigger('click')
        await wrapper.get('.lightbox-nav.prev').trigger('click')
      }
      await wrapper.get('.lightbox-shell').trigger('keydown', { key: 'Escape' })
      await vi.advanceTimersByTimeAsync(100)
      const selected = manual ? 'second' : 'third'
      expect(wrapper.get('.media-viewer-item').attributes('src')).toBe(
        '/media/' + selected + '/large.jpg'
      )
      expect(wrapper.get('.post-action-strip-stub').attributes('data-media')).toBe(selected)
    }
  )

  it('forwards the visible photo rather than the original link target to the share button', async () => {
    mocks.mockedRoute.query = { mediaId: 'media-2' }
    const wrapper = await mountAutoPlayGallery()
    const selected = () => wrapper.get('.post-action-strip-stub').attributes('data-media')
    expect(selected()).toBe('media-2')
    await wrapper.get('.media-nav.prev').trigger('click')
    expect(selected()).toBe('media-1')
  })

  it('keeps reduced-motion galleries manual even after the interaction pause expires', async () => {
    document.body.dataset['motion'] = 'reduced'
    const wrapper = await mountAutoPlayGallery()
    await vi.advanceTimersByTimeAsync(4500)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()

    await wrapper.get('.media-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(8000)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
  })

  it('stops on reduced motion and waits a full interval after motion is restored', async () => {
    const wrapper = await mountAutoPlayGallery()
    await vi.advanceTimersByTimeAsync(4000)
    document.body.dataset['motion'] = 'reduced'
    document.dispatchEvent(new Event('journalmotionchange'))
    await vi.advanceTimersByTimeAsync(4500)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()

    document.body.dataset['motion'] = 'full'
    document.dispatchEvent(new Event('journalmotionchange'))
    await vi.advanceTimersByTimeAsync(4499)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
  })

  it('keeps the gallery paused until the lightbox closes and a full slide interval passes', async () => {
    const wrapper = await mountAutoPlayGallery()
    await wrapper.get('.media-viewer-expand').trigger('click')
    await vi.advanceTimersByTimeAsync(8000)
    expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('true')
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()

    await wrapper.get('.media-lightbox-stub').trigger('click')
    await vi.advanceTimersByTimeAsync(4499)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
  })

  it.each([
    { left: 80, expected: 100 },
    { left: 150, expected: 120 },
    { left: 290, expected: 182 },
  ])(
    'reveals the viewed thumbnail at $left without scrolling the page',
    async ({ left, expected }) => {
      const wrapper = await mountAutoPlayGallery()
      await wrapper.get('.media-viewer-expand').trigger('click')
      const rail = wrapper.get<HTMLElement>('.media-thumbnails').element
      const target = wrapper.findAll('.thumbnail-btn')[1]!.element
      rail.scrollLeft = 120
      vi.spyOn(rail, 'offsetWidth', 'get').mockReturnValue(200)
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 400, 200, 80))
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 410, 72, 72))
      const lightbox = wrapper.getComponent({ name: 'DetailLightboxStub' })
      lightbox.vm.$emit('update:isOpen', false)
      lightbox.vm.$emit('close', { id: 'media-2', file_type: 'image' })
      await flushPromises()
      expect(rail.scrollLeft).toBe(expected)
    }
  )

  it('keeps the linked thumbnail visible after the rail narrows during the entry animation', async () => {
    const observer = { observe: vi.fn(), disconnect: vi.fn(), unobserve: vi.fn() }
    const resize = vi.spyOn(modernAPIs, 'createResizeObserver').mockReturnValue(observer)
    mocks.mockedRoute.query = { mediaId: 'media-2' }
    const wrapper = await mountAutoPlayGallery()
    const rail = wrapper.get<HTMLElement>('.media-thumbnails').element
    const target = wrapper.get('.thumbnail-btn.active').element
    expect(observer.observe).toHaveBeenCalledWith(rail)
    // The entry transition scales both boxes to 90% of their layout size.
    vi.spyOn(rail, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 400, 180, 72))
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(199, 410, 63, 63))
    resize.mock.lastCall![0]([])
    expect(rail.scrollLeft).toBeCloseTo(80)
    expect(target.getAttribute('aria-pressed')).toBe('true')
    wrapper.unmount()
    expect(observer.disconnect).toHaveBeenCalled()
  })

  it('gives the image chosen in the lightbox the full manual pause before autoplay resumes', async () => {
    const wrapper = await mountAutoPlayGallery()
    await wrapper.get('.media-viewer-expand').trigger('click')
    await vi.advanceTimersByTimeAsync(8000)
    const lightbox = wrapper.getComponent({ name: 'DetailLightboxStub' })
    lightbox.vm.$emit('update:isOpen', false)
    lightbox.vm.$emit('close', { id: 'media-2', file_type: 'image' })
    await vi.advanceTimersByTimeAsync(7499)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
  })

  it('keeps the current slide while reading the full post and restarts the interval on close', async () => {
    const wrapper = await mountAutoPlayGallery()
    await vi.advanceTimersByTimeAsync(4000)
    await wrapper.get('.post-description-more').trigger('click')
    await vi.advanceTimersByTimeAsync(4500)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()

    await wrapper.get('.post-text-close').trigger('click')
    await vi.advanceTimersByTimeAsync(4499)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
  })

  it('cycles keyboard focus between the full post and its close button', async () => {
    vi.useFakeTimers()
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.parentElement
    })
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: { ...basePost, description: 'Full post '.repeat(60) },
      fromCache: false,
    })
    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()
    const trigger = wrapper.get<HTMLButtonElement>('.post-description-more')
    trigger.element.focus()
    await trigger.trigger('click')
    vi.advanceTimersToNextFrame()

    const panel = wrapper.get('.post-text-panel')
    const close = wrapper.get('.post-text-close')
    const body = wrapper.get('.post-text-body')
    expect(document.activeElement).toBe(panel.element)
    await panel.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(body.element)
    await body.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(close.element)
    await close.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(body.element)
    await body.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(trigger.element)
    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()
    await flushPromises()
    expect(wrapper.find('.post-text-overlay').exists()).toBe(false)
  })

  it.each([
    { start: '.post-text-body', end: '.post-text-overlay', closes: false },
    { start: '.post-text-panel', end: '.post-text-overlay', closes: false },
    { start: '.post-text-overlay', end: '.post-text-body', closes: false },
    { start: '.post-text-overlay', end: '.post-text-overlay', closes: true },
  ])(
    'dismisses full text only for a backdrop-to-backdrop gesture ($start → $end)',
    async ({ start, end, closes }) => {
      vi.useFakeTimers()
      mocks.loadCachedPostMock.mockResolvedValueOnce({
        data: { ...basePost, description: 'Full post '.repeat(60) },
        fromCache: false,
      })
      const wrapper = mountDetailPage()
      await flushPromises()
      await wrapper.get('.post-description-more').trigger('click')
      const overlay = wrapper.get('.post-text-overlay')

      dispatchTextModalPointer(wrapper.get(start).element, 'pointerdown')
      dispatchTextModalPointer(wrapper.get(end).element, 'pointerup')
      overlay.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await wrapper.vm.$nextTick()
      await vi.advanceTimersByTimeAsync(100)

      expect(wrapper.find('.post-text-overlay').exists()).toBe(!closes)
    }
  )

  it.each(['cancellation', 'different pointer'])(
    'ignores an interrupted full-text backdrop gesture after %s and accepts the next click',
    async (interruption) => {
      vi.useFakeTimers()
      mocks.loadCachedPostMock.mockResolvedValueOnce({
        data: { ...basePost, description: 'Full post '.repeat(60) },
        fromCache: false,
      })
      const wrapper = mountDetailPage()
      await flushPromises()
      await wrapper.get('.post-description-more').trigger('click')
      const overlay = wrapper.get('.post-text-overlay').element

      dispatchTextModalPointer(overlay, 'pointerdown')
      if (interruption === 'cancellation') dispatchTextModalPointer(overlay, 'pointercancel')
      else dispatchTextModalPointer(overlay, 'pointerup', 2)
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await wrapper.vm.$nextTick()
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.find('.post-text-overlay').exists()).toBe(true)

      dispatchTextModalPointer(overlay, 'pointerdown')
      dispatchTextModalPointer(overlay, 'pointerup')
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await wrapper.vm.$nextTick()
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.find('.post-text-overlay').exists()).toBe(false)
    }
  )

  it('keeps a manually selected slide when the resume timer expires in a hidden tab', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const wrapper = await mountAutoPlayGallery()
    await wrapper.get('.media-nav.next').trigger('click')
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(8000)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(4499)
    expect(wrapper.get('.media-nav.next').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.get('.media-nav.prev').attributes('disabled')).toBeDefined()
  })

  it('supports media selection, lightbox opening, and full-text modal dismissal flows', async () => {
    mocks.loadCachedPostMock.mockResolvedValue({
      data: {
        ...basePost,
        title: 'Gallery title',
        description: `Lead paragraph ${'detail body '.repeat(40)}`.trim(),
        media_count: 3,
        media_files: [
          { id: 'media-1', file_type: 'image', width: 1280, height: 720 },
          { id: 'media-2', file_type: 'image', width: 720, height: 1280 },
          { id: 'media-3', file_type: 'image', width: 1280, height: 720 },
        ],
      },
      fromCache: false,
    })

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(wrapper.findAll('.thumbnail-btn')).toHaveLength(3)

    await wrapper.findAll('.thumbnail-btn')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.thumbnail-btn')[1]!.classes()).toContain('active')

    await wrapper.get('.media-nav.next').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.thumbnail-btn')[2]!.classes()).toContain('active')

    await wrapper.get('.media-nav.prev').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.thumbnail-btn')[1]!.classes()).toContain('active')

    await wrapper.get('.media-viewer-expand').trigger('click')
    await flushPromises()
    expect(wrapper.find('.media-lightbox-stub').attributes('data-open')).toBe('true')

    await wrapper.get('.post-description-more').trigger('click')
    await flushPromises()
    expect(wrapper.find('.post-text-overlay').exists()).toBe(true)
    expect(wrapper.find('.post-text-close').exists()).toBe(true)
  })

  it.each(['cancel', 'pinch', 'remaining finger', 'post change'])(
    'discards an interrupted swipe after %s and accepts the next single touch',
    async (interruption) => {
      enablePostNavigation([basePost.id, nextPostId, 'post-3'])
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const wrapper = mountDetailPage()
      await flushPromises()
      window.dispatchEvent(new PointerEvent('pointerdown'))
      const stage = wrapper.get('.post-stage').element
      dispatchStageTouch(stage, 'touchstart', [200])
      if (interruption === 'cancel') dispatchStageTouch(stage, 'touchcancel', [], [200])
      if (interruption === 'pinch') dispatchStageTouch(stage, 'touchstart', [200, 300])
      if (interruption === 'remaining finger') dispatchStageTouch(stage, 'touchend', [300], [80])
      if (interruption === 'post change') {
        mocks.mockedRoute.params.id = nextPostId
        await flushPromises()
      }
      dispatchStageTouch(stage, 'touchend', [], [80])
      await flushPromises()
      expect(wrapper.find('.post-nav-hint').exists()).toBe(false)

      dispatchStageTouch(stage, 'touchstart', [200])
      dispatchStageTouch(stage, 'touchend', [], [80])
      await flushPromises()
      expect(wrapper.get('.post-nav-hint').attributes('data-direction')).toBe('left')
    }
  )

  it('leaves touch and wheel gestures inside the full text dialog to the reader', async () => {
    enablePostNavigation()
    mocks.loadCachedPostMock.mockResolvedValue({
      data: { ...basePost, description: 'long description '.repeat(40) },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    await wrapper.get('.post-description-more').trigger('click')
    const body = wrapper.get('.post-text-body').element
    dispatchStageTouch(body, 'touchstart', [200])
    dispatchStageTouch(body, 'touchend', [], [80])
    const wheel = new WheelEvent('wheel', { deltaX: 160, bubbles: true, cancelable: true })
    body.dispatchEvent(wheel)
    await flushPromises()
    expect(wheel.defaultPrevented).toBe(false)
    expect(wrapper.find('.post-nav-hint').exists()).toBe(false)
  })

  it('finishes the gallery before following Explore order and keeps the origin on retry', async () => {
    enablePostNavigation(['unrelated', basePost.id, 'old-search-hit'])
    const state = { exploreFrom: 0 }
    vi.mocked(explorePostNavigation).mockReturnValue({
      ids: [basePost.id.toUpperCase(), nextPostId],
      index: 0,
      state,
    })
    mocks.loadCachedPostMock.mockResolvedValue({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [
          { id: 'first', file_type: 'image' },
          { id: 'last', file_type: 'image' },
        ],
      },
      fromCache: false,
    })
    mocks.pushSpy.mockResolvedValueOnce(new Error('Navigation blocked'))
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    const swipe = () => {
      dispatchStageTouch(stage, 'touchstart', [200])
      dispatchStageTouch(stage, 'touchend', [], [80])
    }
    swipe()
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.thumbnail-btn')[1]!.classes()).toContain('active')
    expect(wrapper.find('.post-nav-hint').exists()).toBe(false)
    swipe()
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.post-nav-hint').attributes('data-direction')).toBe('left')
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    swipe()
    await flushPromises()
    const target = { path: '/post/' + nextPostId, state }
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(target)
    swipe()
    swipe()
    expect(mocks.pushSpy).toHaveBeenNthCalledWith(2, target)
    expect(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
  })

  it('requires a fresh gesture when favorites and Explore share a position and stops when the collection expires', async () => {
    enablePostNavigation()
    const order = { ids: [basePost.id, nextPostId], index: 0 }
    vi.mocked(explorePostNavigation).mockReturnValue({ ...order, state: { exploreFrom: 0 } })
    const wrapper = mountDetailPage()
    await flushPromises()
    const stage = wrapper.get('.post-stage').element
    const wheel = () => stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
    wheel()
    const state = { favoriteFrom: 0 }
    vi.mocked(favoritePostNavigation).mockReturnValue({ ...order, state })
    wheel()
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    wheel()
    await flushPromises()
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith({ path: '/post/' + nextPostId, state })
    wheel()
    vi.mocked(favoritePostNavigation).mockReturnValue(null)
    wheel()
    wheel()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.post-nav-hint').exists()).toBe(false)
    expect(mocks.pushSpy).toHaveBeenCalledOnce()
  })

  it('stops at a cleared Explore list even between gestures and never borrows a search order', async () => {
    enablePostNavigation(['unrelated', basePost.id, 'old-search-hit'])
    vi.mocked(explorePostNavigation).mockReturnValue({
      ids: [basePost.id, nextPostId],
      index: 0,
      state: { exploreFrom: 1 },
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    const wheel = () => {
      const event = new WheelEvent('wheel', { deltaX: 160, cancelable: true })
      stage.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(wheel()).toBe(true)
    vi.mocked(explorePostNavigation).mockReturnValue(null)
    expect(wheel()).toBe(false)
    expect(wheel()).toBe(false)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.post-nav-hint').exists()).toBe(false)
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    expect(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
  })

  it.each(['direct', 'same post without a list', 'expired list'])(
    'does not switch to a stale search result on %s',
    async (visit) => {
      enablePostNavigation()
      if (visit === 'direct') mocks.history.state = {}
      const wrapper = mountDetailPage()
      await flushPromises()
      window.dispatchEvent(new PointerEvent('pointerdown'))
      const stage = wrapper.get('.post-stage').element
      const wheel = () => {
        const event = new WheelEvent('wheel', { deltaX: 160, cancelable: true })
        stage.dispatchEvent(event)
        return event.defaultPrevented
      }
      if (visit !== 'direct') {
        wheel()
        if (visit === 'expired list') mocks.getPostNavigationContextMock.mockReturnValue(null)
        else mocks.history.state = {}
      }
      expect(wheel()).toBe(false)
      expect(wheel()).toBe(false)
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.post-nav-hint').exists()).toBe(false)
      expect(mocks.pushSpy).not.toHaveBeenCalled()
    }
  )

  it('reads the current history entry and requires a fresh gesture for the same post in another list', async () => {
    enablePostNavigation()
    const authorPostId = '01900000-0000-7000-8000-000000000043'
    mocks.getPostNavigationContextMock.mockImplementation((key) => ({
      ids: [basePost.id, key === searchState.postList ? nextPostId : authorPostId],
      timestamp: Date.now(),
      index: 0,
    }))
    mocks.history.state = { postList: 'author' }
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    const wheel = () => stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
    wheel()
    mocks.history.state = searchState
    wheel()
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    wheel()
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(nextSearchPost)
  })

  it('finds the current UUID in another list regardless of letter case', async () => {
    enablePostNavigation([basePost.id.toUpperCase(), nextPostId])
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
    stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(nextSearchPost)
  })

  it('requires a fresh confirmation after disabling and re-enabling swipe navigation', async () => {
    enablePostNavigation()
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    const swipe = () => {
      dispatchStageTouch(stage, 'touchstart', [200])
      dispatchStageTouch(stage, 'touchend', [], [80])
    }
    swipe()
    await wrapper.vm.$nextTick()
    mocks.settingsRef.value.enableSwipeNavigation = false
    await wrapper.vm.$nextTick()
    mocks.settingsRef.value.enableSwipeNavigation = true
    await wrapper.vm.$nextTick()
    swipe()
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    swipe()
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(nextSearchPost)
  })

  it.each(['blocked', 'rejected'])(
    'keeps the current index and allows retry after a %s post switch',
    async (outcome) => {
      enablePostNavigation()
      const pending = createDeferred<Error>()
      mocks.pushSpy.mockReturnValueOnce(pending.promise)
      const wrapper = mountDetailPage()
      await flushPromises()
      window.dispatchEvent(new PointerEvent('pointerdown'))
      const stage = wrapper.get('.post-stage').element
      const confirm = () => {
        stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
        stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
      }
      confirm()
      confirm()
      expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(nextSearchPost)
      expect.soft(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
      expect.soft(sessionStorage.getItem('post-detail-transition')).toBeNull()

      const failure = new Error('Navigation failed')
      if (outcome === 'rejected') pending.reject(failure)
      else pending.resolve(failure)
      await flushPromises()
      expect.soft(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
      expect(mocks.reportClientErrorMock).toHaveBeenCalledTimes(outcome === 'rejected' ? 1 : 0)
      confirm()
      expect(mocks.pushSpy).toHaveBeenCalledTimes(2)
    }
  )

  it.each([
    ['an unrelated list', ['unrelated-1', 'unrelated-2']],
    ['the last post', [basePost.id]],
  ] as const)('leaves wheel gestures alone for %s', async (_, ids) => {
    enablePostNavigation([...ids])
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    const wheel = new WheelEvent('wheel', { deltaX: 160, cancelable: true })
    stage.dispatchEvent(wheel)
    await wrapper.vm.$nextTick()
    expect(wheel.defaultPrevented).toBe(false)
    expect(wrapper.find('.post-nav-hint').exists()).toBe(false)
    stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    expect(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
  })

  it.each([
    ['pixel', { deltaX: 48, deltaMode: 0 }, 3],
    ['line', { deltaX: 3, deltaMode: 1 }, 3],
    ['shift line', { deltaY: 3, deltaMode: 1, shiftKey: true }, 3],
    ['page', { deltaX: 0.25, deltaMode: 2 }, 1],
    ['shift page', { deltaY: 0.25, deltaMode: 2, shiftKey: true }, 1],
  ] as const)('normalizes %s wheel gestures before post confirmation', async (_, init, count) => {
    vi.stubGlobal('innerWidth', 640)
    vi.stubGlobal('innerHeight', 320)
    enablePostNavigation()
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    vi.spyOn(performance, 'now').mockReturnValue(100)
    const stage = wrapper.get('.post-stage').element
    const gesture = () => {
      for (let index = 0; index < count; index++) {
        const wheel = new WheelEvent('wheel', { ...init, cancelable: true })
        stage.dispatchEvent(wheel)
        expect(wheel.defaultPrevented).toBe(index === count - 1)
      }
    }

    gesture()
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.post-nav-hint').attributes('data-direction')).toBe('left')
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    gesture()
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(nextSearchPost)
  })

  it.each([
    ['vertical line', { deltaX: 3, deltaY: 12, deltaMode: 1 }],
    ['vertical page', { deltaY: 1, deltaMode: 2 }],
    ['control line', { deltaX: 12, deltaMode: 1, ctrlKey: true }],
    ['meta page', { deltaX: 1, deltaMode: 2, metaKey: true }],
  ] as const)('preserves native %s wheel gestures', async (_, init) => {
    enablePostNavigation()
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    for (let index = 0; index < 2; index++) {
      const wheel = new WheelEvent('wheel', { ...init, cancelable: true })
      stage.dispatchEvent(wheel)
      expect(wheel.defaultPrevented).toBe(false)
    }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.post-nav-hint').exists()).toBe(false)
    expect(mocks.pushSpy).not.toHaveBeenCalled()
  })

  it('requires consecutive gestures at the same edge of the gallery', async () => {
    enablePostNavigation()
    mocks.loadCachedPostMock.mockResolvedValue({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [
          { id: 'first', file_type: 'image' },
          { id: 'last', file_type: 'image' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    await flushPromises()
    window.dispatchEvent(new PointerEvent('pointerdown'))
    const stage = wrapper.get('.post-stage').element
    const wheel = (deltaX: number) => {
      const event = new WheelEvent('wheel', { deltaX, cancelable: true })
      stage.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    wheel(160)
    wheel(160)
    wheel(-160)
    wheel(160)
    wheel(160)
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    wheel(160)
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(nextSearchPost)
  })

  it('handles the first wheel gesture before idle or pointer activation', async () => {
    enablePostNavigation()
    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()
    const stage = wrapper.get('.post-stage').element
    const wheel = () => {
      const event = new WheelEvent('wheel', { deltaX: 160, bubbles: true, cancelable: true })
      stage.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }

    wheel()
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.post-nav-hint').attributes('data-direction')).toBe('left')
    expect(mocks.pushSpy).not.toHaveBeenCalled()

    wheel()
    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(nextSearchPost)
  })

  it('requires a second wheel gesture before navigating to the next post when swipe navigation is enabled', async () => {
    enablePostNavigation()
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    mocks.pushSpy.mockImplementation(async () => {
      mocks.mockedRoute.params.id = nextPostId
    })
    mocks.loadCachedPostMock.mockResolvedValue({
      data: {
        ...basePost,
        media_count: 0,
        media_files: [],
      },
      fromCache: false,
    })

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    window.dispatchEvent(new PointerEvent('pointerdown'))
    await flushPromises()

    const stage = wrapper.get('.post-stage').element
    const firstWheel = new WheelEvent('wheel', {
      deltaX: 160,
      deltaY: 0,
      cancelable: true,
    })
    stage.dispatchEvent(firstWheel)
    await flushPromises()

    expect(mocks.pushSpy).not.toHaveBeenCalled()
    expect(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
    expect(wrapper.find('.post-nav-hint').exists()).toBe(true)

    const secondWheel = new WheelEvent('wheel', {
      deltaX: 160,
      deltaY: 0,
      cancelable: true,
    })
    stage.dispatchEvent(secondWheel)
    await flushPromises()

    expect(mocks.pushSpy).toHaveBeenCalledWith(nextSearchPost)
    expect(mocks.updatePostNavigationIndexMock).toHaveBeenCalledExactlyOnceWith(
      1,
      searchState.postList
    )
    expect(sessionStorage.getItem('post-detail-transition')).toBe('left')
  })

  it.each(['getter', 'operations'] as const)(
    'loads, changes posts, and unmounts when session storage %s fail',
    async (failure) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const getter = vi.spyOn(window, 'sessionStorage', 'get')
      if (failure === 'getter') {
        getter.mockImplementation(() => {
          throw new DOMException('Storage denied', 'SecurityError')
        })
      } else {
        const unavailable = () => {
          throw new DOMException('Storage denied', 'SecurityError')
        }
        getter.mockReturnValue({
          getItem: unavailable,
          setItem: unavailable,
          removeItem: unavailable,
        } as unknown as Storage)
      }
      const errorHandler = vi.fn()
      let wrapper: ReturnType<typeof mountDetailPage> | undefined

      try {
        wrapper = mountDetailPage({ errorHandler })
        await flushPromises()

        expect(mocks.loadCachedPostMock).toHaveBeenCalledWith(
          basePost.id,
          { signal: expect.any(AbortSignal) },
          expect.any(Function)
        )
        expect(wrapper.find('.post-title').text()).toContain(basePost.title)
        expect(wrapper.find('.post-shell--skeleton').exists()).toBe(false)

        const nextPostId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
        mocks.loadCachedPostMock.mockResolvedValueOnce({
          data: { ...basePost, id: nextPostId, title: 'Next post' },
          fromCache: false,
        })
        mocks.mockedRoute.params.id = nextPostId
        await flushPromises()

        expect(mocks.loadCachedPostMock).toHaveBeenLastCalledWith(
          nextPostId,
          {
            signal: expect.any(AbortSignal),
          },
          expect.any(Function)
        )
        expect(wrapper.find('.post-title').text()).toContain('Next post')
        expect(wrapper.find('.post-shell--skeleton').exists()).toBe(false)

        wrapper.unmount()
        wrapper = undefined
        expect(errorHandler).not.toHaveBeenCalled()
      } finally {
        wrapper?.unmount()
        getter.mockRestore()
      }
    }
  )

  it('ignores the first detail response while the next post cache read is pending', async () => {
    await useRealPostLoaderOnNextMount()
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const firstDetail = createDeferred<typeof basePost>()
    const nextCache = createDeferred<null>()
    const nextPost = {
      ...basePost,
      id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a337',
      title: 'Next post',
    }
    mocks.getPostMock.mockReturnValueOnce(firstDetail.promise).mockResolvedValueOnce(nextPost)
    const wrapper = mountDetailPage()
    await flushPromises()
    expect(mocks.getPostMock).toHaveBeenCalledExactlyOnceWith(basePost.id, {
      signal: expect.any(AbortSignal),
    })

    mocks.getPostEntityMock.mockReturnValueOnce(nextCache.promise)
    mocks.mockedRoute.params.id = nextPost.id
    mocks.mockedRoute.path = `/post/${nextPost.id}`
    await flushPromises()
    expect(mocks.getPostEntityMock).toHaveBeenLastCalledWith(nextPost.id)

    firstDetail.resolve(basePost)
    await flushPromises()
    expect(mocks.applyPageMetaMock).not.toHaveBeenCalled()
    expect(wrapper.find('.post-shell--skeleton').exists()).toBe(true)

    nextCache.resolve(null)
    await flushPromises()
    expect(wrapper.get('.post-title').text()).toContain(nextPost.title)
    expect(mocks.applyPageMetaMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: nextPost.title, canonicalPath: mocks.mockedRoute.path })
    )
    wrapper.unmount()
  })

  it('refreshes cached detail and metadata without resetting the selected image', async () => {
    await useRealPostLoaderOnNextMount()
    const gallery = {
      ...basePost,
      media_count: 2,
      media_files: [
        { id: 'media-1', file_type: 'image', width: 1280, height: 720 },
        { id: 'media-2', file_type: 'image', width: 720, height: 1280 },
      ],
    }
    const refresh = createDeferred<typeof gallery>()
    mocks.getPostEntityMock.mockResolvedValue(gallery)
    mocks.getPostMock.mockReturnValue(refresh.promise)
    const wrapper = mountDetailPage()
    await flushPromises()
    expect(wrapper.get('.post-title').text()).toContain(gallery.title)
    await wrapper.findAll('.thumbnail-btn')[1]!.trigger('click')

    refresh.resolve({ ...gallery, title: 'Updated gallery' })
    await flushPromises()
    expect(wrapper.get('.post-title').text()).toContain('Updated gallery')
    expect(wrapper.findAll('.thumbnail-btn')[1]!.classes()).toContain('active')
    expect(mocks.applyPageMetaMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Updated gallery' })
    )
    wrapper.unmount()
  })

  it.each([false, true])('redirects to not-found on detail 404 (cached: %s)', async (cached) => {
    const refresh = createDeferred<never>()
    if (cached) {
      mockCachedPost(
        {
          ...basePost,
          media_count: 3,
          media_type: 'image',
          thumbnail_url: 'https://cdn.example.com/thumb.jpg',
        },
        () => refresh.promise
      )
    } else mocks.loadCachedPostMock.mockReturnValue(refresh.promise)

    const wrapper = mountDetailPage()
    await flushPromises()
    expect(wrapper.find('.post-title').exists()).toBe(cached)
    expect(wrapper.find('.post-shell--skeleton').exists()).toBe(!cached)
    expect(mocks.replaceSpy).not.toHaveBeenCalled()

    refresh.reject(new mocks.MockApiError('Post not found', 404))
    await flushPromises()
    expect(wrapper.find('.post-title').exists()).toBe(false)
    expect(wrapper.find('.media-skeleton').exists()).toBe(false)

    expect(mocks.replaceSpy).toHaveBeenCalledWith({
      name: 'not-found',
      params: { pathMatch: ['post', mocks.mockedRoute.params.id] },
      query: mocks.mockedRoute.query,
      hash: mocks.mockedRoute.hash,
    })
  })

  it.each([false, true])(
    'ignores a late 404 after leaving the post route (cached: %s)',
    async (cached) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      if (cached) mocks.getPostEntityMock.mockResolvedValue(basePost)
      const pending = createDeferred<never>()
      mocks.loadCachedPostMock.mockReturnValue(pending.promise)
      const wrapper = mountDetailPage()
      await flushPromises()
      mocks.mockedRoute.name = 'user-public-profile'
      mocks.mockedRoute.params.id = '01900000-0000-7000-8000-000000000042'
      await flushPromises()
      pending.reject(new mocks.MockApiError('Post not found', 404))
      await flushPromises()
      expect(mocks.replaceSpy).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  )

  it.each([false, true])(
    'uses the navigation summary when detail returns 404 (cached: %s)',
    async (cached) => {
      if (cached) mocks.getPostEntityMock.mockResolvedValue(basePost)
      mocks.getPostNavigationSummaryMock.mockReturnValue({
        id: basePost.id,
        platform: 'twitter',
        title: 'List summary title',
        content: 'List summary content',
        thumbnail_url: 'https://cdn.example.com/list-thumb.jpg',
        media_count: 1,
        view_count: 99,
        like_count: 12,
        comment_count: 7,
        author_name: 'summary author',
        author_id: 'author-1',
        published_at: '2026-04-14T00:00:00Z',
        created_at: '2026-04-14T00:00:00Z',
      })
      mocks.loadCachedPostMock.mockRejectedValue(new mocks.MockApiError('Post not found', 404))

      const wrapper = mountDetailPage({ attachToBody: true })
      await flushPromises()

      expect(mocks.replaceSpy).not.toHaveBeenCalled()
      expect(wrapper.find('.post-title').text()).toContain('List summary title')
      expect(wrapper.find('.post-description').text()).toContain('List summary content')
      expect(wrapper.find('.post-image').attributes('src')).toContain('list-thumb.jpg?resolved=1')
    }
  )

  it('restores the unsent comment after visiting the author without copying it to another post', async () => {
    transitionAuthSessionScope('reader-1')
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const wrapper = mountDetailPage({ commentList: CommentForm })
    const showComposer = async () => {
      await flushPromises()
      mocks.triggerLazyObserver()
      await flushPromises()
      return wrapper.get<HTMLTextAreaElement>('.comment-form textarea')
    }

    try {
      const draft = '还没写完的评论'
      const composer = await showComposer()
      await composer.setValue(draft)
      await wrapper.get('.author-link').trigger('click')
      expect(mocks.pushSpy).toHaveBeenCalledWith('/author/author-1')
      mocks.mockedRoute.name = 'author-detail'
      mocks.mockedRoute.params.id = basePost.author_id
      await flushPromises()
      expect(wrapper.find('.comment-form').exists()).toBe(false)

      mocks.mockedRoute.name = 'post-detail'
      mocks.mockedRoute.params.id = basePost.id
      expect((await showComposer()).element.value).toBe(draft)

      const nextId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
      mocks.loadCachedPostMock.mockResolvedValueOnce({
        data: { ...basePost, id: nextId },
        fromCache: false,
      })
      mocks.mockedRoute.params.id = nextId
      expect((await showComposer()).element.value).toBe('')
      expect(mocks.addComment).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      transitionAuthSessionScope(null)
    }
  })

  it('replaces a directly opened post with home when there is no previous route', async () => {
    const wrapper = mountDetailPage()
    await flushPromises()

    await wrapper.get('.post-back-fab').trigger('click')

    expect(mocks.replaceSpy).toHaveBeenCalledWith('/')
    expect(mocks.backSpy).not.toHaveBeenCalled()
    expect(mocks.pushSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
