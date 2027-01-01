import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, KeepAlive, reactive, ref, type Ref } from 'vue'
import { ApiError } from '@/api'
import type { PostDetailResponse } from '@/api/postService'
import { useCachedPost } from '@/composables/useCachedPosts'
import CommentForm from '@/components/comment/CommentForm.vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import type { getPostNavigationContext, getPostNavigationSummary } from '@/utils/postNavigation'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { runWhenIdle } from '@/utils/performance'
import { trackPostView } from '@/composables/useViewTracking'
import { recordAccess } from '@/utils/cache/smartPrefetch'
import PostDetailPage from '../PostDetailPage.vue'

const mocks = vi.hoisted(() => {
  const DEFAULT_POST_ID = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'

  let lazyObserverCallback: (() => void) | null = null

  return {
    replaceSpy: vi.fn(),
    pushSpy: vi.fn(),
    reportClientError: vi.fn(),
    backSpy: vi.fn(),
    addComment: vi.fn(),
    loadCachedPostMock:
      vi.fn<(id: string, config?: { signal?: AbortSignal }) => Promise<unknown>>(),
    getPostMock: vi.fn(),
    getPostEntityMock: vi.fn(),
    applyPageMetaMock: vi.fn(),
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
    authUserRef: null as unknown as Ref<{ id: string } | null>,
    localeRef: null as unknown as Ref<'en' | 'zh-CN'>,
    mockedRoute: {
      name: 'post-detail',
      params: { id: DEFAULT_POST_ID },
      query: { from: 'profile' } as { from: string; mediaId?: string | string[] },
      hash: '#comments',
      path: `/post/${DEFAULT_POST_ID}`,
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
mocks.authUserRef = ref({ id: 'viewer-a' })
mocks.localeRef = ref<'en' | 'zh-CN'>('en')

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
    }),
    useRoute: () => mocks.mockedRoute,
  }
})

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (key === 'common.error') {
        return mocks.localeRef.value === 'en' ? 'Something went wrong' : '发生错误'
      }
      if (key === 'post.publishedAt' && params?.['date']) {
        return `${key}:${params['date']}`
      }
      return key
    },
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    user: mocks.authUserRef,
    isAuthenticated: computed(() => Boolean(mocks.authUserRef.value)),
  }),
  useCommentsStore: () => ({ addComment: mocks.addComment }),
  useToastStore: () => ({ success: vi.fn(), error: vi.fn() }),
  useSettingsStore: () => ({
    settings: mocks.settingsRef,
  }),
}))

vi.mock('@/api/commentService', () => ({ commentService: {} }))

vi.mock('@/api', async () => ({
  postService: {
    getPost: mocks.getPostMock,
  },
  ApiError: (await import('@/api/client/error-mapping')).ApiError,
}))

vi.mock('@/api/client', async () => ({
  ApiError: (await import('@/api/client/error-mapping')).ApiError,
}))

vi.mock('@/composables/useCachedPosts', () => ({
  shouldUseStalePostDetailOnError: vi.fn(() => false),
  useCachedPost: vi.fn((_fetchPost: unknown, options: { onUpdate?: () => void } = {}) => {
    const data = ref<PostDetailResponse | null>(null)
    return {
      data,
      load: async (id: string, config?: { signal?: AbortSignal }) => {
        const result = (await mocks.loadCachedPostMock(id, config)) as {
          data: PostDetailResponse
          fromCache: boolean
        }
        data.value = result.data
        if (!result.fromCache) options.onUpdate?.()
        return result
      },
      invalidate: vi.fn(),
    }
  }),
}))

vi.mock('@/utils/performance', () => ({
  createLazyObserver: mocks.createLazyObserver,
  prefersReducedMotion: () => false,
  preconnect: vi.fn(),
  preloadResource: vi.fn(),
  runWhenIdle: vi.fn(() => () => {}),
  throttleRAF: (fn: (...args: unknown[]) => unknown) => fn,
  warmDecodedImage: vi.fn(),
}))

vi.mock('@/composables/useViewTracking', () => ({
  trackPostView: vi.fn(),
}))

vi.mock('@/utils/cache/smartPrefetch', () => ({
  recordAccess: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/utils/clientReporter', () => ({ reportClientError: mocks.reportClientError }))

vi.mock('@/utils/postNavigation', () => ({
  getPostNavigationContext: mocks.getPostNavigationContextMock,
  getPostNavigationSummary: mocks.getPostNavigationSummaryMock,
  updatePostNavigationIndex: (...args: unknown[]) => mocks.updatePostNavigationIndexMock(...args),
}))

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

vi.mock('@/utils/thumbnailPresentation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/thumbnailPresentation')>()),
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

vi.mock('@/utils/cache', () => ({
  postCache: {
    getPostEntity: mocks.getPostEntityMock,
    setPostEntity: vi.fn(),
  },
}))

vi.mock('@/utils/cache/smartPrefetch', () => ({
  recordAccess: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    name: 'StateIndicator',
    template: '<div data-testid="state-indicator" />',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    name: 'Skeleton',
    template: '<div data-testid="skeleton" />',
  },
}))

vi.mock('@/components/ui/VideoPlayer.vue', () => ({
  default: {
    name: 'VideoPlayer',
    props: ['subtitles', 'suspended'],
    template: '<div data-testid="video-player" />',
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

const galleryPost = {
  ...basePost,
  media_count: 3,
  media_files: [
    { id: 'media-1', file_type: 'image', width: 1280, height: 720 },
    { id: 'media-2', file_type: 'image', width: 720, height: 1280 },
    { id: 'media-3', file_type: 'image', width: 1280, height: 720 },
  ],
}

function mountDetailPage(options?: {
  commentList?: object
  attachToBody?: boolean
  errorHandler?: (error: unknown) => void
  active?: Ref<boolean>
  stubTransition?: boolean
  realLightbox?: boolean
}) {
  const active = options?.active
  const component = active
    ? defineComponent({
        setup: () => () =>
          h(KeepAlive, () => (active.value ? h(PostDetailPage) : h('div', 'Explore'))),
      })
    : PostDetailPage

  return mount(component, {
    ...(options?.attachToBody ? { attachTo: document.body } : {}),
    global: {
      ...(options?.errorHandler ? { config: { errorHandler: options.errorHandler } } : {}),
      stubs: {
        Transition: options?.stubTransition ?? false,
        Suspense: false,
        CommentList: options?.commentList ?? {
          props: ['postId'],
          template: '<div class="comment-list-stub">comments for {{ postId }}</div>',
        },
        PostActionStrip: {
          props: ['postId', 'subtitlesAvailable', 'externalLinks'],
          template:
            '<div class="post-action-strip-stub" :data-links="JSON.stringify(externalLinks)" />',
        },
        MediaLightbox: options?.realLightbox
          ? false
          : {
              name: 'MediaLightbox',
              props: ['isOpen', 'mediaList', 'initialIndex'],
              emits: ['update:isOpen', 'close'],
              template: '<div class="media-lightbox-stub" :data-open="String(isOpen)" />',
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

async function flushAnimationFrame() {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
  await flushPromises()
}

function capturePostViewTracking() {
  const tasks: { run: () => void; cancelled: boolean; done: boolean }[] = []
  const views: { postId: string; userId: string | null }[] = []
  vi.mocked(runWhenIdle).mockImplementation((run, timeout) => {
    if (timeout !== 1500) return () => {}
    const task = { run, cancelled: false, done: false }
    tasks.push(task)
    return () => {
      task.cancelled = true
    }
  })
  vi.mocked(trackPostView).mockImplementation(async (postId, authenticated) => {
    if (authenticated) views.push({ postId, userId: mocks.authUserRef.value?.id ?? null })
  })
  return {
    views,
    flush() {
      for (const task of [...tasks]) {
        if (task.cancelled || task.done) continue
        task.done = true
        task.run()
      }
    },
  }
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
    mocks.localeRef.value = 'en'
    mocks.authUserRef.value = { id: 'viewer-a' }
    vi.mocked(runWhenIdle).mockImplementation(() => () => {})
    vi.mocked(trackPostView).mockReset()
    vi.mocked(recordAccess).mockReset().mockResolvedValue(undefined)
    mocks.mockedRoute = {
      ...mocks.mockedRoute,
      name: 'post-detail',
      params: { ...mocks.mockedRoute.params },
    }
    mocks.mockedRoute.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    mocks.mockedRoute.path = '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    mocks.mockedRoute.query = { from: 'profile' }
    mocks.mockedRoute.hash = '#comments'
    mocks.replaceSpy.mockReset()
    mocks.pushSpy.mockReset()
    mocks.backSpy.mockReset()
    mocks.loadCachedPostMock.mockReset()
    mocks.getPostMock.mockReset()
    mocks.getPostEntityMock.mockReset()
    mocks.applyPageMetaMock.mockReset()
    mocks.getFallbackPostDetailMock.mockReset()
    mocks.isServiceUnavailableErrorMock.mockReset()
    mocks.getPostNavigationContextMock.mockReset()
    mocks.getPostNavigationSummaryMock.mockReset()
    mocks.updatePostNavigationIndexMock.mockReset()
    mocks.formatDateMock.mockReset()
    mocks.getMediaStreamUrlMock.mockReset()
    mocks.getMediaThumbnailUrlMock.mockReset()
    mocks.getMediaThumbnailSrcsetMock.mockReset()
    mocks.resolveThumbnailSrcMock.mockReset()
    mocks.resolveThumbnailSrcsetMock.mockReset()
    mocks.getPostEntityMock.mockResolvedValue(null)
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
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  describe('gallery links', () => {
    const linkedId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a360'
    function selectedIndex(wrapper: ReturnType<typeof mountDetailPage>) {
      return wrapper
        .findAll('.thumbnail-btn')
        .findIndex((button) => button.attributes('aria-pressed') === 'true')
    }

    function gallery(ids: string[]) {
      return {
        ...basePost,
        media_count: ids.length,
        media_files: ids.map((id) => ({ id, file_type: 'image' as const })),
      }
    }

    it('matches a legacy stream ID without interpreting a raw URL as a link target', async () => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mocks.mockedRoute.query.mediaId = linkedId
      const stream = '/api/v1/media/' + linkedId + '/stream'
      mocks.loadCachedPostMock.mockResolvedValueOnce({
        data: {
          ...basePost,
          media_count: 2,
          media_files: [
            { id: 'first', file_type: 'image' },
            { id: '', file_type: 'image', stream_url: stream },
          ],
        },
        fromCache: false,
      })
      const wrapper = mountDetailPage({ stubTransition: true })
      try {
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(1)
        expect(wrapper.get('img.media-viewer-item').attributes('src')).toBe(stream)
        mocks.mockedRoute.query.mediaId = stream
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(0)
      } finally {
        wrapper.unmount()
      }
    })

    it('opens and holds a linked slide and follows query-only navigation without refetching', async () => {
      vi.useFakeTimers()
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mocks.mockedRoute.query.mediaId = ' ' + linkedId.toUpperCase() + ' '
      mocks.loadCachedPostMock.mockResolvedValueOnce({
        data: gallery(['first', linkedId, 'last']),
        fromCache: false,
      })
      const wrapper = mountDetailPage({ stubTransition: true })
      try {
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(1)
        const image = wrapper.get('img.media-viewer-item')
        expect(image.attributes('src')).toContain('/media/' + linkedId + '/')
        expect(image.attributes('fetchpriority')).toBe('high')
        await vi.advanceTimersByTimeAsync(5100)
        expect(selectedIndex(wrapper)).toBe(1)
        await wrapper.findAll('.thumbnail-btn')[2]!.trigger('click')
        mocks.mockedRoute.query.from = 'history'
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(2)
        await wrapper.get('.media-viewer-expand').trigger('click')
        expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('true')
        mocks.mockedRoute.query.mediaId = 'first'
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(0)
        expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('false')
        mocks.mockedRoute.query.mediaId = 'last'
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(2)
        delete mocks.mockedRoute.query.mediaId
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(0)
        mocks.mockedRoute.query.mediaId = ['last', 'first']
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(0)
        expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    })

    it.each([
      { click: null, selected: linkedId },
      { click: 1, selected: 'first' },
      { click: 2, selected: 'second' },
    ])(
      'waits for a missing linked slide unless the reader chooses a thumbnail ($click)',
      async ({ click, selected }) => {
        mocks.mockedRoute.query.mediaId = linkedId
        const cached = gallery(['first', 'second'])
        const refresh = createDeferred<{ data: typeof cached; fromCache: boolean }>()
        mocks.getPostEntityMock.mockResolvedValue(cached)
        mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)
        const wrapper = mountDetailPage({ stubTransition: true })
        try {
          await flushPromises()
          if (click) await wrapper.findAll('.thumbnail-btn')[click - 1]!.trigger('click')
          refresh.resolve({ data: gallery(['second', linkedId, 'first']), fromCache: false })
          await flushPromises()
          expect(selectedIndex(wrapper)).toBe(['second', linkedId, 'first'].indexOf(selected))
        } finally {
          wrapper.unmount()
        }
      }
    )

    it('keeps the loaded image when the linked file moves in the final cached response', async () => {
      mocks.mockedRoute.query.mediaId = linkedId
      const cached = gallery(['first', linkedId, 'last'])
      const refresh = createDeferred<{ data: typeof cached; fromCache: boolean }>()
      mocks.getPostEntityMock.mockResolvedValue(cached)
      mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)
      const wrapper = mountDetailPage({ stubTransition: true })
      try {
        await flushPromises()
        const image = wrapper.get('img.media-viewer-item')
        await image.trigger('load')
        expect(selectedIndex(wrapper)).toBe(1)
        refresh.resolve({ data: gallery(['last', 'first', linkedId]), fromCache: true })
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(2)
        expect(wrapper.get('img.media-viewer-item').element).toBe(image.element)
        expect(image.classes()).toContain('is-loaded')
      } finally {
        wrapper.unmount()
      }
    })

    it('keeps a manual selection on Back but respects a different link or a fresh visit', async () => {
      const navigation = { currentEntry: { key: 'opened' } }
      vi.stubGlobal('navigation', navigation)
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mocks.mockedRoute.query.mediaId = linkedId
      mocks.loadCachedPostMock.mockResolvedValue({
        data: gallery(['first', linkedId, 'last']),
        fromCache: false,
      })
      const wrapper = mountDetailPage({ stubTransition: true })
      try {
        await flushPromises()
        await wrapper.findAll('.thumbnail-btn')[2]!.trigger('click')
        for (const [target, key, expected] of [
          [linkedId, 'opened', 2],
          [linkedId, 'reopened', 1],
          ['first', 'reopened', 0],
        ] as const) {
          mocks.mockedRoute.name = 'author-detail'
          delete mocks.mockedRoute.query.mediaId
          await flushPromises()
          navigation.currentEntry.key = key
          mocks.mockedRoute.name = 'post-detail'
          mocks.mockedRoute.query.mediaId = target
          await flushPromises()
          expect(selectedIndex(wrapper)).toBe(expected)
        }
      } finally {
        wrapper.unmount()
        vi.unstubAllGlobals()
      }
    })

    it('keeps the slide selected in the lightbox, even on a later gallery reorder', async () => {
      const cached = gallery(['first', 'second', 'last'])
      const refresh = createDeferred<{ data: typeof cached; fromCache: boolean }>()
      mocks.getPostEntityMock.mockResolvedValue(cached)
      mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)
      const wrapper = mountDetailPage({ stubTransition: true })
      try {
        await flushPromises()
        const trigger = wrapper.get('.media-viewer-expand')
        await trigger.trigger('click')
        const viewer = wrapper.getComponent({ name: 'MediaLightbox' })
        viewer.vm.$emit('update:isOpen', false)
        viewer.vm.$emit('close', 2)
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(2)
        expect(wrapper.get('.media-viewer-expand').element).toBe(trigger.element)
        refresh.resolve({ data: gallery(['last', 'first', 'second']), fromCache: false })
        await flushPromises()
        expect(selectedIndex(wrapper)).toBe(0)
      } finally {
        wrapper.unmount()
      }
    })
  })

  it('records cache access for each post when the detail route is reused', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const secondId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    mocks.loadCachedPostMock.mockImplementation(async (id) => ({
      data: { ...basePost, id },
      fromCache: false,
    }))
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const wrapper = mountDetailPage()
    try {
      await flushPromises()
      expect(recordAccess).not.toHaveBeenCalled()

      clock.mockReturnValue(1300)
      mocks.mockedRoute.params.id = secondId
      mocks.mockedRoute.path = '/post/' + secondId
      await flushPromises()
      expect(recordAccess).toHaveBeenCalledExactlyOnceWith('post', basePost.id, 300)

      clock.mockReturnValue(2000)
      wrapper.unmount()
      await flushPromises()
      expect(vi.mocked(recordAccess).mock.calls).toEqual([
        ['post', basePost.id, 300],
        ['post', secondId, 700],
      ])
    } finally {
      wrapper.unmount()
      await flushPromises()
      clock.mockRestore()
    }
  })

  it.each([false, true])(
    'records cache access without time spent in KeepAlive (post changed: %s)',
    async (changePost) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const nextId = changePost ? '0195fe30-6f9d-7f31-9e6f-c9a5c478a337' : basePost.id
      mocks.loadCachedPostMock.mockImplementation(async (id) => ({
        data: { ...basePost, id },
        fromCache: false,
      }))
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
      const active = ref(true)
      const wrapper = mountDetailPage({ active })
      try {
        await flushPromises()
        expect(recordAccess).not.toHaveBeenCalled()

        clock.mockReturnValue(1400)
        mocks.mockedRoute.name = 'explore'
        active.value = false
        await flushPromises()
        expect(recordAccess).toHaveBeenCalledExactlyOnceWith('post', basePost.id, 400)

        clock.mockReturnValue(10000)
        mocks.mockedRoute.params.id = nextId
        await flushPromises()
        expect(recordAccess).toHaveBeenCalledOnce()
        mocks.mockedRoute.name = 'post-detail'
        active.value = true
        await flushPromises()
        expect(recordAccess).toHaveBeenCalledOnce()

        clock.mockReturnValue(10600)
        mocks.mockedRoute.name = 'explore'
        active.value = false
        await flushPromises()
        expect(vi.mocked(recordAccess).mock.calls).toEqual([
          ['post', basePost.id, 400],
          ['post', nextId, 600],
        ])

        clock.mockReturnValue(20000)
        wrapper.unmount()
        await flushPromises()
        expect(recordAccess).toHaveBeenCalledTimes(2)
      } finally {
        wrapper.unmount()
        await flushPromises()
        clock.mockRestore()
      }
    }
  )

  it('records cache access with the captured post when the route changes after unmount', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const wrapper = mountDetailPage()
    try {
      await flushPromises()
      clock.mockReturnValue(1500)
      wrapper.unmount()
      mocks.mockedRoute.name = 'explore'
      await flushPromises()
      expect(recordAccess).toHaveBeenCalledExactlyOnceWith('post', basePost.id, 500)
    } finally {
      wrapper.unmount()
      await flushPromises()
      clock.mockRestore()
    }
  })

  it.each([true, false])(
    'plays and records a cached gallery with a differently cased UUID (stays cached: %s)',
    async (fromCache) => {
      vi.useFakeTimers()
      const routeId = galleryPost.id.toUpperCase()
      mocks.mockedRoute.params.id = routeId
      mocks.mockedRoute.path = '/post/' + routeId
      mocks.getPostEntityMock.mockResolvedValue(galleryPost)
      mocks.loadCachedPostMock.mockResolvedValue({
        data: fromCache ? galleryPost : { ...galleryPost, id: routeId },
        fromCache,
      })
      const tracking = capturePostViewTracking()
      const wrapper = mountDetailPage({ stubTransition: true })
      try {
        await flushPromises()
        tracking.flush()
        expect.soft(tracking.views).toEqual([{ postId: routeId, userId: 'viewer-a' }])
        expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')
        vi.advanceTimersByTime(4500)
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it('records the loaded post when login is restored and when the authenticated user changes', async () => {
    mocks.authUserRef.value = null
    const tracking = capturePostViewTracking()
    const wrapper = mountDetailPage()
    try {
      await flushPromises()
      tracking.flush()
      expect(tracking.views).toEqual([])

      mocks.authUserRef.value = { id: 'viewer-a' }
      await flushPromises()
      tracking.flush()
      expect(tracking.views).toEqual([{ postId: basePost.id, userId: 'viewer-a' }])

      mocks.authUserRef.value = { id: 'viewer-b' }
      await flushPromises()
      tracking.flush()
      expect(tracking.views).toEqual([
        { postId: basePost.id, userId: 'viewer-a' },
        { postId: basePost.id, userId: 'viewer-b' },
      ])
      expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it.each([false, true])(
    'resumes cancelled view tracking on reactivation without reloading (user changed: %s)',
    async (changeUser) => {
      const tracking = capturePostViewTracking()
      const active = ref(true)
      const wrapper = mountDetailPage({ active })
      try {
        await flushPromises()
        active.value = false
        await flushPromises()
        tracking.flush()
        expect(tracking.views).toEqual([])

        if (changeUser) mocks.authUserRef.value = { id: 'viewer-b' }
        await flushPromises()
        tracking.flush()
        expect(tracking.views).toEqual([])

        active.value = true
        await flushPromises()
        tracking.flush()
        expect(tracking.views).toEqual([
          { postId: basePost.id, userId: changeUser ? 'viewer-b' : 'viewer-a' },
        ])
        expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('records a recovered cached post after returning to the same fallback route', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    mocks.getPostEntityMock.mockResolvedValue(basePost)
    mocks.getPostNavigationSummaryMock.mockReturnValue({
      ...basePost,
      platform: 'twitter',
      comment_count: 0,
    })
    const refresh = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
    mocks.loadCachedPostMock
      .mockRejectedValueOnce(new ApiError('Post not found', 404))
      .mockReturnValueOnce(refresh.promise)
    const tracking = capturePostViewTracking()
    const active = ref(true)
    const wrapper = mountDetailPage({ active })
    try {
      await flushPromises()
      expect(wrapper.get('.post-title').text()).toContain(basePost.title)
      tracking.flush()
      expect(tracking.views).toEqual([])

      mocks.mockedRoute.name = 'explore'
      active.value = false
      await flushPromises()
      mocks.mockedRoute.name = 'post-detail'
      active.value = true
      await flushPromises()
      tracking.flush()
      expect(tracking.views).toEqual([])

      refresh.resolve({ data: basePost, fromCache: false })
      await flushPromises()
      tracking.flush()
      expect(tracking.views).toEqual([{ postId: basePost.id, userId: 'viewer-a' }])
      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(2)
    } finally {
      refresh.resolve({ data: basePost, fromCache: false })
      wrapper.unmount()
      await flushPromises()
    }
  })

  it.each(['fallback', 'failed-cache'] as const)(
    'does not record a %s post when login is restored',
    async (state) => {
      mocks.authUserRef.value = null
      if (state === 'fallback') {
        mocks.isServiceUnavailableErrorMock.mockReturnValue(true)
        mocks.getFallbackPostDetailMock.mockReturnValue(basePost)
      } else {
        mocks.getPostEntityMock.mockResolvedValue(basePost)
      }
      mocks.loadCachedPostMock.mockRejectedValue(new Error('Unavailable'))
      const tracking = capturePostViewTracking()
      const wrapper = mountDetailPage()
      try {
        await flushPromises()
        expect(wrapper.get('.post-title').text()).toContain(basePost.title)
        tracking.flush()
        mocks.authUserRef.value = { id: 'viewer-a' }
        await flushPromises()
        tracking.flush()
        expect(tracking.views).toEqual([])
      } finally {
        wrapper.unmount()
      }
    }
  )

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

        expect(mocks.loadCachedPostMock).toHaveBeenCalledWith(basePost.id, {
          signal: expect.any(AbortSignal),
        })
        expect(wrapper.find('.post-title').text()).toContain(basePost.title)
        expect(wrapper.find('.post-shell--skeleton').exists()).toBe(false)

        const nextPostId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
        mocks.loadCachedPostMock.mockResolvedValueOnce({
          data: { ...basePost, id: nextPostId, title: 'Next post' },
          fromCache: false,
        })
        mocks.mockedRoute.params.id = nextPostId
        await flushPromises()

        expect(mocks.loadCachedPostMock).toHaveBeenLastCalledWith(nextPostId, {
          signal: expect.any(AbortSignal),
        })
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

  it('keeps the selected video across a mixed gallery refresh and opens it in the lightbox', async () => {
    const cover = { id: 'cover', file_type: 'thumbnail', media_type: 'image/jpeg' }
    const captions = { id: 'captions', file_type: 'subtitle' }
    const image = {
      id: 'photo',
      file_type: 'media',
      media_type: 'unknown',
      mime_type: 'image/jpeg',
    }
    const video = {
      id: ' clip ',
      file_type: 'video/mp4',
      media_type: ' ',
      stream_url: '/api/v1/media/cover/thumbnail?size=small',
      subtitles: [{ language: 'en', url: '/en.vtt' }],
    }
    const cached = {
      ...basePost,
      media_count: 5,
      media_files: [captions, image, { id: ' ', file_type: 'image' }, video, cover],
    }
    const refresh = createDeferred<{ data: typeof cached; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValueOnce(cached)
    mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)
    const wrapper = mountDetailPage({ stubTransition: true })
    try {
      await flushPromises()
      expect(wrapper.findAll('.thumbnail-btn')).toHaveLength(2)
      expect(wrapper.get('img.media-viewer-item').attributes('src')).toContain('/media/photo/')
      await wrapper.get('.media-nav.next').trigger('click')
      const player = wrapper.getComponent({ name: 'VideoPlayer' })
      expect(player.props('subtitles')).toEqual(video.subtitles)
      expect(player.attributes('src')).toContain('/media/clip/stream')

      refresh.resolve({
        data: { ...cached, media_files: [cover, { ...video, id: 'clip' }, captions, image] },
        fromCache: false,
      })
      await flushPromises()
      expect(wrapper.getComponent({ name: 'VideoPlayer' }).element).toBe(player.element)
      expect(wrapper.get('.thumbnail-btn.active img').attributes('src')).toContain('/media/clip/')
      expect(player.props('suspended')).toBe(false)
      await wrapper.get('.media-viewer-expand').trigger('click')
      expect(player.props('suspended')).toBe(true)
      const lightbox = wrapper.getComponent({ name: 'MediaLightbox' })
      expect(lightbox.props('initialIndex')).toBe(0)
      expect(lightbox.props('mediaList')).toMatchObject([
        { id: 'clip', file_type: 'video' },
        { id: 'photo', file_type: 'image' },
      ])
      expect(cached.media_files).toHaveLength(5)
      expect(video).toMatchObject({ id: ' clip ', file_type: 'video/mp4' })
      lightbox.vm.$emit('update:isOpen', false)
      await flushPromises()
      expect(player.props('suspended')).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('retains a direct image on refresh without requesting thumbnails for an empty id', async () => {
    const direct = { id: '', file_type: 'image', stream_url: '/uploads/photo.jpg' }
    const image = { id: 'second', file_type: 'image' }
    const cached = { ...basePost, media_count: 2, media_files: [direct, image] }
    const refresh = createDeferred<{ data: typeof cached; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValueOnce(cached)
    mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)
    const wrapper = mountDetailPage({ stubTransition: true })
    try {
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn.active img').attributes('src')).toBe(direct.stream_url)
      refresh.resolve({ data: { ...cached, media_files: [image, direct] }, fromCache: false })
      await flushPromises()
      expect(wrapper.get('img.media-viewer-item').attributes('src')).toBe(direct.stream_url)
      expect(wrapper.findAll('.thumbnail-btn')[1]!.attributes('aria-pressed')).toBe('true')
      expect(mocks.getMediaThumbnailUrlMock).not.toHaveBeenCalledWith('', 'small')
    } finally {
      wrapper.unmount()
    }
  })

  it.each([401, 403])(
    'withdraws cached content and allows retry after access loss (%i)',
    async (status) => {
      const pending = createDeferred<never>()
      const cached = { ...basePost, description: 'Cached body '.repeat(45) }
      mocks.getPostEntityMock.mockResolvedValueOnce(cached)
      mocks.loadCachedPostMock.mockReturnValueOnce(pending.promise)
      mocks.isServiceUnavailableErrorMock.mockReturnValue(status === 403)
      mocks.getFallbackPostDetailMock.mockReturnValue(cached)
      const wrapper = mountDetailPage({ attachToBody: true })
      try {
        await flushPromises()
        await wrapper.get('.post-description-more').trigger('click')
        await flushPromises()
        expect(wrapper.get('.post-text-content').text()).toContain('Cached body')
        pending.reject(new ApiError('Access denied', status))
        await vi.waitFor(() => expect(wrapper.find('.post-text-overlay').exists()).toBe(false))
        expect(wrapper.find('.post-comments').exists()).toBe(false)
        expect(wrapper.find('.post-title').exists()).toBe(false)
        expect(mocks.applyPageMetaMock).toHaveBeenLastCalledWith({
          canonicalPath: mocks.mockedRoute.path,
        })
        expect(mocks.replaceSpy).not.toHaveBeenCalled()
        expect(mocks.getFallbackPostDetailMock).not.toHaveBeenCalled()
        const indicator = wrapper.getComponent({ name: 'StateIndicator' })
        expect(indicator.attributes('description')).toBe('Access denied')
        indicator.vm.$emit('action')
        await flushPromises()
        expect(wrapper.get('.post-title').text()).toContain(basePost.title)
        expect(wrapper.text()).not.toContain('Cached body')
      } finally {
        wrapper.unmount()
        await flushAnimationFrame()
      }
    }
  )

  const missingPostCases = [
    [404, false],
    [404, true],
    [410, false],
    [410, true],
  ] as const

  it.each(missingPostCases)(
    'redirects to not-found when the detail request returns %i (cached: %s)',
    async (status, cached) => {
      mocks.getPostEntityMock.mockResolvedValue(cached ? basePost : null)
      mocks.loadCachedPostMock.mockRejectedValue(new ApiError('Post not found', status))

      const wrapper = mountDetailPage()

      await flushPromises()

      expect(mocks.replaceSpy).toHaveBeenCalledWith({
        name: 'not-found',
        params: { pathMatch: ['post', mocks.mockedRoute.params.id] },
        query: mocks.mockedRoute.query,
        hash: mocks.mockedRoute.hash,
      })
      expect(wrapper.find('.post-title').exists()).toBe(false)
      wrapper.unmount()
    }
  )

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

  it.each([false, true])(
    'ignores a late not-found response after leaving the post route (cached: %s)',
    async (cached) => {
      mocks.getPostEntityMock.mockResolvedValue(cached ? basePost : null)
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      const pending = createDeferred<never>()
      mocks.loadCachedPostMock.mockReturnValue(pending.promise)
      const wrapper = mountDetailPage()
      await flushPromises()
      mocks.mockedRoute.name = 'user-public-profile'
      mocks.mockedRoute.params.id = '01900000-0000-7000-8000-000000000042'
      await flushPromises()
      pending.reject(new ApiError('Post not found', 404))
      await flushPromises()
      expect(mocks.replaceSpy).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  )

  it.each([false, true])(
    'ignores a late initial success after KeepAlive deactivation (cached: %s)',
    async (cached) => {
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mocks.getPostEntityMock.mockResolvedValue(cached ? basePost : null)
      const pending = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
      mocks.loadCachedPostMock.mockReturnValue(pending.promise)
      const active = ref(true)
      const wrapper = mountDetailPage({ active })

      try {
        await flushPromises()
        expect(mocks.loadCachedPostMock).toHaveBeenCalledExactlyOnceWith(basePost.id, {
          signal: expect.any(AbortSignal),
        })
        const signal = mocks.loadCachedPostMock.mock.calls[0]?.[1]?.signal
        expect(signal?.aborted).toBe(false)
        const detail = wrapper.findComponent(PostDetailPage).vm as unknown as {
          post: PostDetailResponse | null
          $: { isDeactivated: boolean; scope: { active: boolean } }
        }
        const previousPost = detail.post

        mocks.mockedRoute.name = 'explore'
        mocks.mockedRoute.path = '/explore'
        active.value = false
        await flushPromises()

        expect(detail.$.isDeactivated).toBe(true)
        expect(detail.$.scope.active).toBe(true)
        expect(signal?.aborted).toBe(true)
        mocks.applyPageMetaMock.mockClear()
        pending.resolve({
          data: { ...basePost, title: 'Late initial title' },
          fromCache: false,
        })
        await flushPromises()

        expect.soft(detail.post).toEqual(previousPost)
        expect.soft(mocks.applyPageMetaMock).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('reloads a pending initial request after KeepAlive reactivation and ignores its late result', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const initialRequest = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
    const restoredPost = { ...basePost, title: 'Restored post' }
    mocks.loadCachedPostMock
      .mockReturnValueOnce(initialRequest.promise)
      .mockResolvedValueOnce({ data: restoredPost, fromCache: false })
    const active = ref(true)
    const wrapper = mountDetailPage({ active })

    try {
      await flushPromises()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledExactlyOnceWith(basePost.id, {
        signal: expect.any(AbortSignal),
      })

      mocks.mockedRoute.name = 'explore'
      mocks.mockedRoute.path = '/explore'
      active.value = false
      await flushPromises()

      mocks.mockedRoute.name = 'post-detail'
      mocks.mockedRoute.path = `/post/${basePost.id}`
      active.value = true
      await flushPromises()

      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.post-title').text()).toContain(restoredPost.title)

      initialRequest.resolve({
        data: { ...basePost, title: 'Late initial post' },
        fromCache: false,
      })
      await flushPromises()

      expect(wrapper.get('.post-title').text()).toContain(restoredPost.title)
      expect(wrapper.get('.post-title').text()).not.toContain('Late initial post')
    } finally {
      initialRequest.resolve({ data: basePost, fromCache: false })
      wrapper.unmount()
      await flushPromises()
    }
  })

  it('resumes a cancelled load when KeepAlive restores the same route', async () => {
    const pending = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
    mocks.loadCachedPostMock.mockReturnValueOnce(pending.promise)
    const active = ref(true)
    const wrapper = mountDetailPage({ active })

    try {
      await flushPromises()
      const initial = mocks.loadCachedPostMock.mock.calls[0]?.[1]?.signal
      active.value = false
      await flushPromises()
      expect(initial?.aborted).toBe(true)

      active.value = true
      await flushPromises()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(2)
      expect(mocks.loadCachedPostMock.mock.calls[1]?.[1]?.signal?.aborted).toBe(false)
      expect(wrapper.get('.post-title').text()).toContain(basePost.title)
    } finally {
      pending.resolve({ data: basePost, fromCache: false })
      wrapper.unmount()
      await flushPromises()
    }
  })

  it('retranslates a generic error on locale changes without reloading or navigating', async () => {
    mocks.loadCachedPostMock.mockRejectedValue(new Error('Load failed'))
    const wrapper = mountDetailPage()

    try {
      await flushPromises()
      expect(wrapper.get('[data-testid="state-indicator"]').attributes('description')).toBe(
        'Something went wrong'
      )

      mocks.localeRef.value = 'zh-CN'
      await flushPromises()

      expect(wrapper.get('[data-testid="state-indicator"]').attributes('description')).toBe(
        '发生错误'
      )
      expect(mocks.getPostEntityMock).toHaveBeenCalledOnce()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
      expect(mocks.replaceSpy).not.toHaveBeenCalled()
      expect(mocks.pushSpy).not.toHaveBeenCalled()
      expect(mocks.backSpy).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    { label: 'ordinary', message: 'The post is temporarily unavailable' },
    { label: 'key-like', message: 'common.error' },
    { label: 'padded', message: '  common.error  ' },
    { label: 'explicit-message-key', message: 'Request timed out', messageKey: 'error.timeout' },
  ])('preserves $label API error messages on locale changes', async ({ message, messageKey }) => {
    const apiError = new ApiError(message, 500, undefined, undefined, messageKey)
    mocks.loadCachedPostMock.mockRejectedValue(apiError)
    const wrapper = mountDetailPage()

    try {
      await flushPromises()
      expect(wrapper.get('[data-testid="state-indicator"]').attributes('description')).toBe(message)

      mocks.localeRef.value = 'zh-CN'
      await flushPromises()

      expect(wrapper.get('[data-testid="state-indicator"]').attributes('description')).toBe(message)
      expect(mocks.getPostEntityMock).toHaveBeenCalledOnce()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
      expect(mocks.replaceSpy).not.toHaveBeenCalled()
      expect(mocks.pushSpy).not.toHaveBeenCalled()
      expect(mocks.backSpy).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps an empty API error message hidden on locale changes', async () => {
    mocks.loadCachedPostMock.mockRejectedValue(new ApiError('', 500))
    const wrapper = mountDetailPage()

    try {
      await flushPromises()
      expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
      expect(wrapper.find('.post-shell--skeleton').exists()).toBe(false)

      mocks.localeRef.value = 'zh-CN'
      await flushPromises()

      expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
      expect(wrapper.find('.post-shell--skeleton').exists()).toBe(false)
      expect(mocks.getPostEntityMock).toHaveBeenCalledOnce()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
      expect(mocks.replaceSpy).not.toHaveBeenCalled()
      expect(mocks.pushSpy).not.toHaveBeenCalled()
      expect(mocks.backSpy).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['generic', 'api'] as const)(
    'clears a %s error when retry starts and keeps it cleared after recovery',
    async (source) => {
      const pending = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
      const failure =
        source === 'api' ? new ApiError('The post is unavailable', 500) : new Error('Load failed')
      mocks.loadCachedPostMock.mockRejectedValueOnce(failure).mockReturnValueOnce(pending.promise)
      const wrapper = mountDetailPage()

      try {
        await flushPromises()
        const indicator = wrapper.getComponent({ name: 'StateIndicator' })
        expect(indicator.attributes('description')).toBe(
          source === 'api' ? 'The post is unavailable' : 'Something went wrong'
        )

        indicator.vm.$emit('action')
        await flushPromises()
        expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
        expect(wrapper.find('.post-shell--skeleton').exists()).toBe(true)
        expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(2)

        mocks.localeRef.value = 'zh-CN'
        await flushPromises()
        expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)

        pending.resolve({ data: basePost, fromCache: false })
        await flushPromises()
        expect(wrapper.find('.post-shell--skeleton').exists()).toBe(false)
        expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
        expect(wrapper.get('.post-title').text()).toContain(basePost.title)
        expect(mocks.getPostEntityMock).toHaveBeenCalledTimes(2)
        expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(2)
        expect(mocks.replaceSpy).not.toHaveBeenCalled()
        expect(mocks.pushSpy).not.toHaveBeenCalled()
      } finally {
        pending.resolve({ data: basePost, fromCache: false })
        wrapper.unmount()
        await flushPromises()
      }
    }
  )

  it('cancels a pending retry on unmount', async () => {
    const pending = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
    mocks.loadCachedPostMock
      .mockRejectedValueOnce(new Error('Load failed'))
      .mockReturnValueOnce(pending.promise)
    const wrapper = mountDetailPage()

    try {
      await flushPromises()
      wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
      await flushPromises()
      const retry = mocks.loadCachedPostMock.mock.calls[1]?.[1]?.signal
      expect(retry?.aborted).toBe(false)
      wrapper.unmount()
      expect(retry?.aborted).toBe(true)
    } finally {
      pending.resolve({ data: basePost, fromCache: false })
      if (wrapper.exists()) wrapper.unmount()
      await flushPromises()
    }
  })

  it('ignores a late previous post while the next route cache lookup is pending', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const previousRequest = createDeferred<{ data: typeof basePost; fromCache: boolean }>()
    const nextCacheLookup = createDeferred<null>()
    const nextPost = {
      ...basePost,
      id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a337',
      title: 'Next post',
      description: 'Body for the next route',
    }
    mocks.getPostEntityMock.mockResolvedValueOnce(null).mockReturnValueOnce(nextCacheLookup.promise)
    mocks.loadCachedPostMock
      .mockReturnValueOnce(previousRequest.promise)
      .mockResolvedValueOnce({ data: nextPost, fromCache: false })
    const wrapper = mountDetailPage()

    try {
      await flushPromises()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(1)

      mocks.mockedRoute.params.id = nextPost.id
      mocks.mockedRoute.path = `/post/${nextPost.id}`
      await flushPromises()
      expect(mocks.getPostEntityMock).toHaveBeenLastCalledWith(nextPost.id)
      expect(mocks.loadCachedPostMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(1)
      mocks.applyPageMetaMock.mockClear()

      previousRequest.resolve({ data: basePost, fromCache: false })
      await flushPromises()

      const detail = wrapper.vm as unknown as { post: PostDetailResponse | null }
      expect.soft(detail.post).toBeNull()
      expect.soft(mocks.applyPageMetaMock).not.toHaveBeenCalled()

      nextCacheLookup.resolve(null)
      await flushPromises()

      expect(wrapper.get('.post-title').text()).toContain(nextPost.title)
      expect(wrapper.get('.post-description').text()).toContain(nextPost.description)
      expect(mocks.applyPageMetaMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: nextPost.title,
          canonicalPath: `/post/${nextPost.id}`,
        })
      )
    } finally {
      nextCacheLookup.resolve(null)
      wrapper.unmount()
      await flushPromises()
    }
  })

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

  it.each(missingPostCases)(
    'renders a synthesized fallback when the detail request returns %i but navigation summary exists (cached: %s)',
    async (status, cached) => {
      mocks.getPostEntityMock.mockResolvedValue(cached ? basePost : null)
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
      mocks.loadCachedPostMock.mockRejectedValue(new ApiError('Post not found', status))

      const wrapper = mountDetailPage({ attachToBody: true })
      await flushPromises()

      expect(mocks.replaceSpy).not.toHaveBeenCalled()
      expect(wrapper.find('.post-title').text()).toContain('List summary title')
      expect(wrapper.find('.post-description').text()).toContain('List summary content')
      expect(wrapper.find('.post-image').attributes('src')).toContain('list-thumb.jpg')
      wrapper.unmount()
    }
  )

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

  it('loads offscreen comments immediately when opening a shared link', async () => {
    mocks.mockedRoute.hash = '#comment-123'
    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(wrapper.get('.comment-list-stub').text()).toContain(basePost.id)
    expect(mocks.createLazyObserver).not.toHaveBeenCalled()
  })

  it('loads offscreen comments when a shared hash is added to the current post', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()
    expect(wrapper.find('.post-comments__placeholder').exists()).toBe(true)

    mocks.mockedRoute.hash = '#comment-123'
    await flushPromises()

    expect(wrapper.get('.comment-list-stub').text()).toContain(basePost.id)
    expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(1)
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

    try {
      expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
      expect(wrapper.find('.post-media-text-only').exists()).toBe(true)
      expect(wrapper.find('.post-title').text()).toContain('A very long fallback title')
      expect(wrapper.find('.post-date').text()).toContain('Apr 14, 2026')
      expect(mocks.applyPageMetaMock).toHaveBeenCalled()

      await wrapper.get('.post-description-more').trigger('click')
      await flushPromises()
      expect(wrapper.find('.post-text-overlay').exists()).toBe(true)
      expect(wrapper.find('.post-text-content').text()).toContain('Long fallback body')
    } finally {
      wrapper.unmount()
      await flushAnimationFrame()
    }
  })

  it('clears fallback content and allows retry when the next post fails to load', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const nextPost = { ...basePost, id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a337', title: 'New post' }
    mocks.isServiceUnavailableErrorMock.mockReturnValueOnce(true)
    mocks.getFallbackPostDetailMock.mockReturnValueOnce({
      ...basePost,
      description: 'Previous post body '.repeat(30),
    })
    mocks.loadCachedPostMock
      .mockRejectedValueOnce(new Error('service unavailable'))
      .mockRejectedValueOnce(new Error('load failed'))
      .mockResolvedValueOnce({ data: nextPost, fromCache: false })
    const wrapper = mountDetailPage({ stubTransition: true })

    try {
      await flushPromises()
      await wrapper.get('.post-description-more').trigger('click')
      expect(wrapper.get('.post-text-content').text()).toContain('Previous post body')

      mocks.mockedRoute.params.id = nextPost.id
      mocks.mockedRoute.path = `/post/${nextPost.id}`
      await flushPromises()
      expect.soft(wrapper.find('.post-text-overlay').exists()).toBe(false)
      expect.soft(unlockBodyScroll).toHaveBeenCalledOnce()
      expect.soft(wrapper.find('.post-title').exists()).toBe(false)
      expect.soft(wrapper.find('.post-comments').exists()).toBe(false)
      expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(true)

      wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
      await flushPromises()
      expect(mocks.loadCachedPostMock).toHaveBeenLastCalledWith(nextPost.id, expect.anything())
      expect(wrapper.get('.post-title').text()).toContain(nextPost.title)
      expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('uses cached pending media state first and then refreshes into thumbnail fallback content', async () => {
    const deferredRefresh = createDeferred<{
      data: Omit<typeof basePost, 'thumbnail_url'> & Pick<PostDetailResponse, 'thumbnail_url'>
      fromCache: boolean
    }>()
    mocks.getPostEntityMock.mockResolvedValue({
      ...basePost,
      media_count: 3,
      media_files: [],
      media_type: 'image',
      thumbnail_url: 'https://cdn.example.com/cached.jpg',
    })
    mocks.loadCachedPostMock.mockReturnValue(deferredRefresh.promise)

    const wrapper = mountDetailPage({ attachToBody: true })
    await flushPromises()

    expect(wrapper.find('.media-viewer .media-skeleton').exists()).toBe(true)
    expect(wrapper.findAll('.thumbnail-btn--placeholder')).toHaveLength(3)

    deferredRefresh.resolve({
      data: {
        ...basePost,
        media_count: 1,
        media_files: [],
        thumbnail_url: 'https://cdn.example.com/thumb.jpg',
      },
      fromCache: false,
    })
    await flushPromises()

    expect(wrapper.find('.post-image').attributes('src')).toContain('thumb.jpg')
    expect(wrapper.findAll('.thumbnail-btn--placeholder')).toHaveLength(0)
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

  it('shows the post text rather than a permanent skeleton for auxiliary files only', async () => {
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...basePost,
        media_count: 2,
        media_files: [
          { id: 'captions', file_type: 'subtitle' },
          { id: 'cover', file_type: 'thumbnail', media_type: 'image/jpeg' },
        ],
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    try {
      await flushPromises()
      expect(wrapper.get('.post-media-text-only').text()).toContain(basePost.description)
      expect(wrapper.find('.media-skeleton').exists()).toBe(false)
      expect(wrapper.find('.media-thumbnails').exists()).toBe(false)
      expect(wrapper.find('.media-lightbox-stub').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    [{ stream_url: '/uploads/clip.mp4' }, '/uploads/clip.mp4'],
    [
      {
        stream_url: '/uploads/clip.mp4',
        media_count: undefined,
        media_files: [{ id: 'cover', file_type: 'thumbnail', media_type: 'image/jpeg' }],
      },
      '/uploads/clip.mp4',
    ],
    [
      { stream_url: '/uploads/clip.mp4', media_files: [{ id: 'captions', file_type: 'subtitle' }] },
      '/uploads/clip.mp4',
    ],
    [{ media_id: 'clip' }, '/media/clip/stream'],
    [{ media_id: 'clip', stream_url: '/uploads/selected.mp4' }, '/uploads/selected.mp4'],
  ] as const)(
    'plays the top-level video when there are no visual file rows: %o',
    async (source, expected) => {
      const subtitles = [{ language: 'en', url: '/en.vtt' }]
      mocks.loadCachedPostMock.mockResolvedValue({
        data: { ...basePost, media_type: ' VIDEO/MP4 ', media_count: 1, subtitles, ...source },
        fromCache: false,
      })
      const wrapper = mountDetailPage()
      try {
        await flushPromises()
        const player = wrapper.get('[data-testid="video-player"]')
        expect(player.attributes('src')).toEqual(expect.stringContaining(expected))
        expect(wrapper.getComponent({ name: 'VideoPlayer' }).props('subtitles')).toEqual(subtitles)
        expect(wrapper.find('.post-image.skeleton').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([
    { media_type: 'text', stream_url: '/uploads/clip.mp4' },
    { media_type: 'video', media_count: 0, media_id: 'clip' },
  ])('does not start a fallback player for %o', async (source) => {
    mocks.loadCachedPostMock.mockResolvedValue({
      data: { ...basePost, media_count: 1, ...source },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    try {
      await flushPromises()
      expect(wrapper.find('[data-testid="video-player"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['thumbnail_url', 'stream_url'])(
    'shows a video poster in %s without treating it as a stream',
    async (field) => {
      const poster = '/api/v1/media/clip/thumbnail'
      mocks.loadCachedPostMock.mockResolvedValue({
        data: { ...basePost, media_type: 'video', media_count: 1, [field]: poster },
        fromCache: false,
      })
      const wrapper = mountDetailPage()
      try {
        await flushPromises()
        expect(wrapper.find('[data-testid="video-player"]').exists()).toBe(false)
        expect(wrapper.get('.post-image').attributes('src')).toContain(poster)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('renders a top-level image stream when both file rows and thumbnail are absent', async () => {
    mocks.loadCachedPostMock.mockResolvedValue({
      data: { ...basePost, media_count: 1, media_type: 'image', stream_url: '/uploads/photo.jpg' },
      fromCache: false,
    })
    const wrapper = mountDetailPage()
    try {
      await flushPromises()
      expect(wrapper.get('.post-image').attributes('src')).toBe('/uploads/photo.jpg')
    } finally {
      wrapper.unmount()
    }
  })

  it('refreshes cached content and metadata while preserving media selected during the request', async () => {
    const cachedPost = {
      ...basePost,
      title: 'Cached gallery',
      description: 'Previously cached body',
      media_count: 3,
      media_files: [
        { id: 'media-1', file_type: 'image', width: 1280, height: 720 },
        { id: 'media-2', file_type: 'image', width: 720, height: 1280 },
        { id: 'media-3', file_type: 'image', width: 1280, height: 720 },
      ],
    }
    const refreshedPost = {
      ...cachedPost,
      title: 'Fresh gallery',
      description: 'Updated gallery body',
    }
    const pending = createDeferred<{ data: typeof cachedPost; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValue(cachedPost)
    mocks.loadCachedPostMock.mockReturnValue(pending.promise)
    const wrapper = mountDetailPage({ stubTransition: true })

    try {
      await flushPromises()
      expect(wrapper.get('.post-title').text()).toContain(cachedPost.title)
      await wrapper.get('.thumbnail-btn[aria-label="2"]').trigger('click')
      await flushPromises()
      await wrapper.get('.media-viewer-item').trigger('load')
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').attributes('aria-pressed')).toBe('true')
      mocks.applyPageMetaMock.mockClear()

      pending.resolve({ data: refreshedPost, fromCache: false })
      await flushPromises()

      expect(wrapper.get('.post-title').text()).toContain(refreshedPost.title)
      expect(wrapper.get('.post-description').text()).toContain(refreshedPost.description)
      expect(mocks.applyPageMetaMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: refreshedPost.title,
          description: refreshedPost.description,
          canonicalPath: mocks.mockedRoute.path,
        })
      )
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').attributes('aria-pressed')).toBe('true')
      expect(wrapper.get('.media-viewer-item').attributes('src')).toContain('/media/media-2/')
      expect(wrapper.get('.media-viewer-item').classes()).toContain('is-loaded')
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the selected media by id when a refresh reorders the gallery', async () => {
    const refresh = createDeferred<{ data: typeof galleryPost; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValue(galleryPost)
    mocks.loadCachedPostMock.mockReturnValue(refresh.promise)
    const wrapper = mountDetailPage({ stubTransition: true })

    try {
      await flushPromises()
      await wrapper.get('.thumbnail-btn[aria-label="2"]').trigger('click')
      await wrapper.get('.media-viewer-item').trigger('load')
      const mediaFiles = ['media-2', 'media-1', 'media-3'].map((id) => ({
        id,
        file_type: 'image',
        width: 720,
        height: 1280,
      }))
      refresh.resolve({ data: { ...galleryPost, media_files: mediaFiles }, fromCache: false })
      await flushPromises()

      expect(
        wrapper
          .findAll('.thumbnail-btn[aria-pressed="true"]')
          .map((btn) => btn.attributes('aria-label'))
      ).toEqual(['1'])
      expect(wrapper.get('.media-viewer-item').attributes('src')).toContain('/media/media-2/')
      expect(wrapper.get('.media-viewer-item').classes()).toContain('is-loaded')
    } finally {
      wrapper.unmount()
    }
  })

  it('clamps the selected media index when a cached refresh returns fewer media', async () => {
    const cachedPost = {
      ...basePost,
      media_count: 3,
      media_files: [
        { id: 'media-1', file_type: 'image', width: 1280, height: 720 },
        { id: 'media-2', file_type: 'image', width: 720, height: 1280 },
        { id: 'media-3', file_type: 'image', width: 1280, height: 720 },
      ],
    }
    const refreshedPost = {
      ...cachedPost,
      title: 'Updated gallery',
      media_count: 2,
      media_files: cachedPost.media_files.slice(0, 2),
    }
    const pendingRefresh = createDeferred<{ data: typeof refreshedPost; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValue(cachedPost)
    mocks.loadCachedPostMock.mockReturnValue(pendingRefresh.promise)
    const wrapper = mountDetailPage({ stubTransition: true })
    const detail = wrapper.vm as unknown as { activeMediaIndex: number }

    try {
      await flushPromises()
      await wrapper.get('.thumbnail-btn[aria-label="3"]').trigger('click')
      expect(detail.activeMediaIndex).toBe(2)
      await wrapper.get('.media-viewer-item').trigger('load')

      pendingRefresh.resolve({ data: refreshedPost, fromCache: false })
      await flushPromises()

      expect(detail.activeMediaIndex).toBe(1)
      expect(wrapper.get('.post-title').text()).toContain(refreshedPost.title)
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
      expect(wrapper.get('.media-viewer-item').attributes('src')).toContain('/media/media-2/')
      expect(wrapper.find('.post-shell--skeleton').exists()).toBe(false)
    } finally {
      pendingRefresh.resolve({ data: refreshedPost, fromCache: false })
      wrapper.unmount()
      await flushPromises()
    }
  })

  it('resets the selected media index when a cached refresh returns no media', async () => {
    const cachedPost = {
      ...basePost,
      media_count: 3,
      media_files: [
        { id: 'media-1', file_type: 'image', width: 1280, height: 720 },
        { id: 'media-2', file_type: 'image', width: 720, height: 1280 },
        { id: 'media-3', file_type: 'image', width: 1280, height: 720 },
      ],
    }
    const refreshedPost = { ...cachedPost, media_count: 0, media_files: [] }
    const pendingRefresh = createDeferred<{ data: typeof refreshedPost; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValue(cachedPost)
    mocks.loadCachedPostMock.mockReturnValue(pendingRefresh.promise)
    const wrapper = mountDetailPage({ stubTransition: true })
    const detail = wrapper.vm as unknown as { activeMediaIndex: number }

    try {
      await flushPromises()
      await wrapper.get('.thumbnail-btn[aria-label="3"]').trigger('click')
      expect(detail.activeMediaIndex).toBe(2)

      pendingRefresh.resolve({ data: refreshedPost, fromCache: false })
      await flushPromises()

      expect(detail.activeMediaIndex).toBe(0)
      expect(wrapper.find('.thumbnail-btn').exists()).toBe(false)
    } finally {
      pendingRefresh.resolve({ data: refreshedPost, fromCache: false })
      wrapper.unmount()
      await flushPromises()
    }
  })

  it('renders loaded image galleries and routes author/back actions', async () => {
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
        .some((item) => item.attributes('src')?.includes('/media/media-1/stream'))
    ).toBe(true)
    expect(wrapper.find('.media-viewer-expand').exists()).toBe(true)
    expect(wrapper.find('.media-nav.next').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.media-nav.prev').attributes('disabled')).toBeDefined()

    await wrapper.get('.author-link').trigger('click')
    expect(mocks.pushSpy).toHaveBeenCalledWith('/author/author-1')

    vi.stubGlobal('history', { state: { back: '/search?q=gallery' } })
    await wrapper.get('.post-back-fab').trigger('click')
    expect(mocks.backSpy).toHaveBeenCalledTimes(1)
    expect(mocks.replaceSpy).not.toHaveBeenCalled()
  })

  it('falls back to a generated preview if an ID-only original cannot load', async () => {
    mocks.loadCachedPostMock.mockResolvedValueOnce({ data: galleryPost, fromCache: false })
    const wrapper = mountDetailPage({ stubTransition: true })
    try {
      await flushPromises()
      const image = wrapper.get('img.media-viewer-item')
      expect(image.attributes('src')).toBe('/api/v1/media/media-1/stream')
      await image.trigger('error')
      expect(image.attributes('src')).toBe('/media/media-1/large.jpg')
      await image.trigger('load')
      expect(image.classes()).toContain('is-loaded')
      expect(wrapper.find('.media-image-error').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('retries exhausted image sources in place and pauses the slideshow until recovery', async () => {
    vi.useFakeTimers()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    mocks.loadCachedPostMock.mockResolvedValueOnce({
      data: {
        ...galleryPost,
        media_files: galleryPost.media_files.map((media) => ({
          ...media,
          thumbnail_url: '/images/poster.jpg',
        })),
      },
      fromCache: false,
    })
    const wrapper = mountDetailPage({ attachToBody: true, stubTransition: true })
    try {
      await flushPromises()
      const original = wrapper.get('img.media-viewer-item')
      const source = original.attributes('src')
      await original.trigger('error')
      expect(original.attributes('src')).toBe('/images/poster.jpg')
      expect(wrapper.find('.media-image-error').exists()).toBe(false)
      await original.trigger('error')
      expect(wrapper.get('.media-viewer [role="alert"]').text()).toBe('error.mediaLoadFailed')
      expect(wrapper.find('.media-placeholder').exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(5000)
      const retry = wrapper.get<HTMLButtonElement>('.media-image-error button')
      retry.element.focus()
      await retry.trigger('click')
      expect(document.activeElement).toBe(wrapper.get('.media-viewer-expand').element)
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('false')
      const image = wrapper.get('img.media-viewer-item')
      expect(image.element).not.toBe(original.element)
      expect(image.attributes('src')).toBe(source)
      await original.trigger('load')
      await vi.advanceTimersByTimeAsync(5000)
      expect(wrapper.get('.media-viewer [role="status"]').text()).toBe('common.loading')
      await image.trigger('load')
      expect(image.classes()).toContain('is-loaded')
      expect(wrapper.find('.media-viewer [role="status"]').exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(4499)
      expect(wrapper.get('.thumbnail-btn.active').attributes('aria-label')).toBe('1')
      await vi.advanceTimersByTimeAsync(1)
      expect(wrapper.get('.thumbnail-btn.active').attributes('aria-label')).toBe('2')
      expect(mocks.loadCachedPostMock).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
      // Let jsdom finish the frame scheduled when the focused button was removed.
      vi.runOnlyPendingTimers()
      hidden.mockRestore()
      vi.useRealTimers()
    }
  })

  it('keeps the displayed image visible if a refresh only adds a fallback', async () => {
    const refresh = createDeferred<{ data: typeof galleryPost; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValueOnce(galleryPost)
    mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)
    const wrapper = mountDetailPage({ stubTransition: true })
    try {
      await flushPromises()
      const image = wrapper.get('img.media-viewer-item')
      await image.trigger('load')
      expect(image.classes()).toContain('is-loaded')
      const media_files = galleryPost.media_files.map((media) => ({
        ...media,
        thumbnail_url: '/images/new-poster.jpg',
      }))
      refresh.resolve({ data: { ...galleryPost, media_files }, fromCache: false })
      await flushPromises()
      expect(wrapper.get('img.media-viewer-item').element).toBe(image.element)
      expect(image.classes()).toContain('is-loaded')
      await image.trigger('error')
      expect(image.attributes('src')).toBe('/images/new-poster.jpg')
    } finally {
      wrapper.unmount()
    }
  })

  it('loads a replacement image when a refresh changes the failed source', async () => {
    const refresh = createDeferred<{ data: typeof galleryPost; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValueOnce(galleryPost)
    mocks.loadCachedPostMock.mockReturnValueOnce(refresh.promise)
    const wrapper = mountDetailPage({ stubTransition: true })
    try {
      await flushPromises()
      await wrapper.get('img.media-viewer-item').trigger('error')
      expect(wrapper.get('img.media-viewer-item').attributes('src')).toBe(
        '/media/media-1/large.jpg'
      )
      await wrapper.get('img.media-viewer-item').trigger('error')
      expect(wrapper.find('.media-image-error').exists()).toBe(true)
      const media_files = galleryPost.media_files.map((media) => ({
        ...media,
        stream_url: '/uploads/updated.jpg',
      }))
      refresh.resolve({ data: { ...galleryPost, media_files }, fromCache: false })
      await flushPromises()
      expect(wrapper.find('.media-image-error').exists()).toBe(false)
      expect(wrapper.get('img.media-viewer-item').attributes('src')).toBe('/uploads/updated.jpg')
      await wrapper.get('img.media-viewer-item').trigger('error')
      expect(wrapper.get('img.media-viewer-item').attributes('src')).toBe(
        '/media/media-1/large.jpg'
      )
      await wrapper.get('img.media-viewer-item').trigger('error')
      expect(wrapper.find('.media-image-error').exists()).toBe(true)
      await wrapper.get('.media-nav.next').trigger('click')
      expect(wrapper.find('.media-image-error').exists()).toBe(false)
      expect(wrapper.get('.thumbnail-btn.active').attributes('aria-label')).toBe('2')
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['load', 'error'] as const)(
    'ignores %s events from an image leaving the media viewer',
    async (eventType) => {
      mocks.loadCachedPostMock.mockResolvedValue({
        data: {
          ...galleryPost,
          media_files: galleryPost.media_files.map((media) => ({
            ...media,
            thumbnail_url: `/images/${media.id}/poster.jpg`,
          })),
        },
        fromCache: false,
      })
      const wrapper = mountDetailPage({ attachToBody: true })

      try {
        await flushPromises()
        const leavingImage = wrapper.get('img.media-viewer-item')
        expect(leavingImage.attributes('src')).toBe('/api/v1/media/media-1/stream')

        await wrapper.get('.thumbnail-btn[aria-label="2"]').trigger('click')
        expect(leavingImage.element.isConnected).toBe(true)
        expect(leavingImage.element.parentElement?.classList).toContain(
          'media-slide-left-leave-active'
        )
        await leavingImage.trigger(eventType)

        await vi.waitFor(() =>
          expect(wrapper.get('img.media-viewer-item').element).not.toBe(leavingImage.element)
        )
        const currentImage = wrapper.get('img.media-viewer-item')
        expect(currentImage.attributes('src')).toBe('/api/v1/media/media-2/stream')
        expect(currentImage.classes()).not.toContain('is-loaded')

        await currentImage.trigger('error')
        expect(currentImage.attributes('src')).toBe('/images/media-2/poster.jpg')
        await currentImage.trigger('load')
        expect(currentImage.classes()).toContain('is-loaded')
      } finally {
        wrapper.unmount()
        await flushAnimationFrame()
      }
    }
  )

  it('keeps the lightbox closed when media returns after an empty detail refresh', async () => {
    const refreshedPost = reactive({
      ...galleryPost,
      media_count: 0,
      media_files: [] as typeof galleryPost.media_files,
    })
    const pending = createDeferred<{ data: typeof galleryPost; fromCache: boolean }>()
    mocks.getPostEntityMock.mockResolvedValue(galleryPost)
    mocks.loadCachedPostMock.mockReturnValue(pending.promise)
    const wrapper = mountDetailPage({ stubTransition: true })

    try {
      await flushPromises()
      await wrapper.get('.media-viewer-expand').trigger('click')
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('true')

      pending.resolve({ data: refreshedPost, fromCache: false })
      await flushPromises()
      expect(wrapper.find('.media-lightbox-stub').exists()).toBe(false)

      refreshedPost.media_count = galleryPost.media_count
      refreshedPost.media_files = [...galleryPost.media_files]
      await flushPromises()
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('false')

      await wrapper.get('.media-viewer-expand').trigger('click')
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('true')
    } finally {
      pending.resolve({ data: refreshedPost, fromCache: false })
      wrapper.unmount()
    }
  })

  it('closes the lightbox before loading another post', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const nextPost = { ...galleryPost, id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a337' }
    const pending = createDeferred<{ data: typeof galleryPost; fromCache: boolean }>()
    mocks.loadCachedPostMock
      .mockResolvedValueOnce({ data: galleryPost, fromCache: false })
      .mockReturnValueOnce(pending.promise)
    const wrapper = mountDetailPage()

    try {
      await flushPromises()
      await wrapper.get('.media-viewer-expand').trigger('click')
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('true')

      mocks.mockedRoute.params.id = nextPost.id
      mocks.mockedRoute.path = `/post/${nextPost.id}`
      await flushPromises()
      expect(wrapper.find('.media-lightbox-stub').exists()).toBe(false)
      expect(wrapper.find('.post-comments').exists()).toBe(false)
      expect(wrapper.find('.post-shell--skeleton').exists()).toBe(true)

      pending.resolve({ data: nextPost, fromCache: false })
      await flushPromises()
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('false')
    } finally {
      pending.resolve({ data: nextPost, fromCache: false })
      wrapper.unmount()
    }
  })

  it('closes the real lightbox and releases its bindings when deactivated', async () => {
    const actualLocks =
      await vi.importActual<typeof import('@/utils/bodyScrollLock')>('@/utils/bodyScrollLock')
    vi.mocked(lockBodyScroll).mockImplementation(actualLocks.lockBodyScroll)
    vi.mocked(unlockBodyScroll).mockImplementation(actualLocks.unlockBodyScroll)
    const originalBodyPosition = document.body.style.position
    const originalHtmlOverflow = document.documentElement.style.overflow
    actualLocks.lockBodyScroll()
    let ownsExternalLock = true
    mocks.loadCachedPostMock.mockResolvedValue({ data: galleryPost, fromCache: false })
    const active = ref(true)
    const wrapper = mountDetailPage({
      active,
      attachToBody: true,
      stubTransition: true,
      realLightbox: true,
    })
    const added = vi.spyOn(document, 'addEventListener')
    const removed = vi.spyOn(document, 'removeEventListener')
    const capture = (options?: boolean | EventListenerOptions) =>
      typeof options === 'boolean' ? options : (options?.capture ?? false)

    try {
      await flushPromises()
      expect(document.body.style.position).toBe('fixed')
      await wrapper.get('.media-viewer-expand').trigger('click')
      await vi.dynamicImportSettled()
      await vi.waitFor(() =>
        expect(document.body.querySelector('.lightbox-overlay')).not.toBeNull()
      )
      await flushAnimationFrame()

      const overlay = document.body.querySelector<HTMLElement>('.lightbox-overlay')
      if (!overlay) throw new Error('The lightbox overlay did not open')
      expect(overlay.contains(document.activeElement)).toBe(true)
      const stage = overlay.querySelector<HTMLElement>('.media-stage')
      if (!stage) throw new Error('The lightbox media stage did not render')
      stage.dispatchEvent(new MouseEvent('dblclick', { clientX: 120, clientY: 100, bubbles: true }))
      stage.dispatchEvent(
        new MouseEvent('mousedown', { buttons: 1, clientX: 120, clientY: 100, bubbles: true })
      )
      const moving = new MouseEvent('mousemove', {
        buttons: 1,
        clientX: 140,
        clientY: 120,
        cancelable: true,
      })
      document.dispatchEvent(moving)
      expect(moving.defaultPrevented).toBe(true)
      const tabWhileOpen = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
      document.dispatchEvent(tabWhileOpen)
      expect(tabWhileOpen.defaultPrevented).toBe(true)

      const listenerTypes = ['keydown', 'mousemove', 'mouseup', 'touchmove', 'touchend']
      const listeners = added.mock.calls.filter(([type]) => listenerTypes.includes(type))
      expect(listeners.map(([type]) => type)).toEqual(expect.arrayContaining(listenerTypes))
      expect(listeners.some(([type, , options]) => type === 'keydown' && capture(options))).toBe(
        true
      )
      expect(listeners.some(([type, , options]) => type === 'keydown' && !capture(options))).toBe(
        true
      )

      active.value = false
      await flushPromises()
      await flushAnimationFrame()

      expect(document.body.querySelector('.lightbox-overlay')).toBeNull()
      expect(document.body.style.position).toBe('fixed')
      expect(document.documentElement.style.overflow).toBe('hidden')
      for (const [type, listener, options] of listeners) {
        expect(
          removed.mock.calls.some(
            ([removedType, removedListener, removedOptions]) =>
              removedType === type &&
              removedListener === listener &&
              capture(removedOptions) === capture(options)
          )
        ).toBe(true)
      }
      const movingAfterClose = new MouseEvent('mousemove', { buttons: 1, cancelable: true })
      document.dispatchEvent(movingAfterClose)
      expect(movingAfterClose.defaultPrevented).toBe(false)
      const tabAfterClose = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
      document.dispatchEvent(tabAfterClose)
      expect(tabAfterClose.defaultPrevented).toBe(false)

      actualLocks.unlockBodyScroll()
      ownsExternalLock = false
      expect(document.body.style.position).toBe(originalBodyPosition)
      expect(document.documentElement.style.overflow).toBe(originalHtmlOverflow)

      active.value = true
      await flushPromises()
      expect(document.body.querySelector('.lightbox-overlay')).toBeNull()
    } finally {
      wrapper.unmount()
      if (ownsExternalLock) actualLocks.unlockBodyScroll()
      vi.mocked(lockBodyScroll).mockReset()
      vi.mocked(unlockBodyScroll).mockReset()
      added.mockRestore()
      removed.mockRestore()
      await flushAnimationFrame()
    }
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

    try {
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
    } finally {
      wrapper.unmount()
      await flushAnimationFrame()
    }
  })

  it('traps full-text keyboard focus across KeepAlive visits and releases it on deactivation', async () => {
    mocks.loadCachedPostMock.mockResolvedValue({
      data: { ...basePost, description: 'Long post body '.repeat(30) },
      fromCache: false,
    })
    const offsetParent = vi
      .spyOn(HTMLElement.prototype, 'offsetParent', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.isConnected ? this.parentElement : null
      })
    const active = ref(true)
    const wrapper = mountDetailPage({ active, attachToBody: true, stubTransition: true })

    try {
      for (let visit = 0; visit < 2; visit += 1) {
        active.value = true
        await flushPromises()
        const trigger = wrapper.get<HTMLButtonElement>('.post-description-more')
        trigger.element.focus()
        await trigger.trigger('click')
        await flushAnimationFrame()
        expect(document.activeElement).toBe(wrapper.get('.post-text-panel').element)

        const closeButton = wrapper.get<HTMLButtonElement>('.post-text-close').element
        closeButton.focus()
        for (const shiftKey of [false, true]) {
          const tab = new KeyboardEvent('keydown', {
            key: 'Tab',
            shiftKey,
            bubbles: true,
            cancelable: true,
          })
          closeButton.dispatchEvent(tab)
          expect(tab.defaultPrevented).toBe(true)
          expect(document.activeElement).toBe(closeButton)
        }

        active.value = false
        await flushPromises()
        await flushAnimationFrame()
        expect(wrapper.find('.post-text-overlay').exists()).toBe(false)
        const tabAfterLeave = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
        document.dispatchEvent(tabAfterLeave)
        expect(tabAfterLeave.defaultPrevented).toBe(false)
      }
    } finally {
      wrapper.unmount()
      await flushAnimationFrame()
      offsetParent.mockRestore()
    }
  })

  it.each([
    { paused: false, returnToFirstPost: false },
    { paused: true, returnToFirstPost: false },
    { paused: false, returnToFirstPost: true },
    { paused: true, returnToFirstPost: true },
  ])(
    'resets autoplay on a post switch (resume pending: $paused, return: $returnToFirstPost)',
    async ({ paused, returnToFirstPost }) => {
      vi.useFakeTimers()
      const nextPostId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
      const firstPost = galleryPost
      const nextPost = { ...firstPost, id: nextPostId, title: 'Next gallery' }
      const pendingNextPost = createDeferred<{ data: typeof nextPost; fromCache: boolean }>()
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mocks.mockedRoute.params.id = firstPost.id
      mocks.mockedRoute.path = `/post/${firstPost.id}`
      mocks.loadCachedPostMock
        .mockResolvedValueOnce({ data: firstPost, fromCache: false })
        .mockReturnValueOnce(pendingNextPost.promise)

      const wrapper = mountDetailPage()
      const detail = wrapper.vm as unknown as { activeMediaIndex: number }

      try {
        await flushPromises()
        vi.advanceTimersByTime(4500)
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')

        if (paused) {
          await wrapper.get('.thumbnail-btn[aria-label="3"]').trigger('click')
        }
        const previousMediaIndex = paused ? 2 : 1
        expect(detail.activeMediaIndex).toBe(previousMediaIndex)

        mocks.mockedRoute.params.id = nextPostId
        mocks.mockedRoute.path = `/post/${nextPostId}`
        await flushPromises()

        expect(wrapper.find('.post-shell--skeleton').exists()).toBe(true)
        vi.advanceTimersByTime(7500)
        await flushPromises()
        expect(detail.activeMediaIndex).toBe(previousMediaIndex)

        if (returnToFirstPost) {
          mocks.loadCachedPostMock.mockResolvedValueOnce({ data: firstPost, fromCache: false })
          mocks.mockedRoute.params.id = firstPost.id
          mocks.mockedRoute.path = `/post/${firstPost.id}`
        } else {
          pendingNextPost.resolve({ data: nextPost, fromCache: false })
        }
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')

        vi.advanceTimersByTime(3000)
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')

        vi.advanceTimersByTime(1500)
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
      } finally {
        pendingNextPost.resolve({ data: nextPost, fromCache: false })
        wrapper.unmount()
        vi.useRealTimers()
        await flushPromises()
      }
    }
  )

  it.each([false, true])(
    'pauses autoplay in a hidden tab and waits a full interval on return (initially hidden: %s)',
    async (initiallyHidden) => {
      vi.useFakeTimers()
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(initiallyHidden)
      mocks.loadCachedPostMock.mockResolvedValue({ data: galleryPost, fromCache: false })
      const wrapper = mountDetailPage({ stubTransition: true })

      try {
        await flushPromises()
        if (!initiallyHidden) {
          vi.advanceTimersByTime(4000)
          hidden.mockReturnValue(true)
          document.dispatchEvent(new Event('visibilitychange'))
        }
        vi.advanceTimersByTime(9000)
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')

        hidden.mockReturnValue(false)
        document.dispatchEvent(new Event('visibilitychange'))
        vi.advanceTimersByTime(4499)
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')
        vi.advanceTimersByTime(1)
        await flushPromises()
        expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
      } finally {
        wrapper.unmount()
        hidden.mockRestore()
        vi.useRealTimers()
        await flushPromises()
      }
    }
  )

  it('does not resume a manually paused slideshow in a hidden tab or open lightbox', async () => {
    vi.useFakeTimers()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    mocks.loadCachedPostMock.mockResolvedValue({ data: galleryPost, fromCache: false })
    const wrapper = mountDetailPage({ stubTransition: true })

    try {
      await flushPromises()
      await wrapper.get('.thumbnail-btn[aria-label="2"]').trigger('click')
      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(7500)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')

      await wrapper.get('.media-viewer-expand').trigger('click')
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(9000)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')

      wrapper.getComponent({ name: 'MediaLightbox' }).vm.$emit('update:isOpen', false)
      await flushPromises()
      vi.advanceTimersByTime(4499)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="3"]').classes()).toContain('active')
    } finally {
      wrapper.unmount()
      hidden.mockRestore()
      vi.useRealTimers()
      await flushPromises()
    }
  })

  it('preserves a manual pause on early tab return and releases visibility listeners across visits', async () => {
    vi.useFakeTimers()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const added = vi.spyOn(document, 'addEventListener')
    const removed = vi.spyOn(document, 'removeEventListener')
    mocks.loadCachedPostMock.mockResolvedValue({ data: galleryPost, fromCache: false })
    const active = ref(true)
    const wrapper = mountDetailPage({ active, stubTransition: true })

    try {
      await flushPromises()
      await wrapper.get('.thumbnail-btn[aria-label="2"]').trigger('click')
      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(1000)
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(6499)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="3"]').classes()).toContain('active')

      const visibilityListeners = added.mock.calls.filter(([type]) => type === 'visibilitychange')
      expect(visibilityListeners.length).toBeGreaterThan(0)
      active.value = false
      await flushPromises()
      for (const [type, listener] of visibilityListeners) {
        expect(removed.mock.calls.some(([t, fn]) => t === type && fn === listener)).toBe(true)
      }
      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(9000)
      await flushPromises()

      active.value = true
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="3"]').classes()).toContain('active')
      vi.advanceTimersByTime(4499)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="3"]').classes()).toContain('active')
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')
    } finally {
      wrapper.unmount()
      const timerCount = vi.getTimerCount()
      document.dispatchEvent(new Event('visibilitychange'))
      expect(vi.getTimerCount()).toBe(timerCount)
      hidden.mockRestore()
      added.mockRestore()
      removed.mockRestore()
      vi.useRealTimers()
      await flushPromises()
    }
  })

  it('keeps autoplay stopped while deactivated or reactivated with a pending post request', async () => {
    vi.useFakeTimers()
    const nextPost = { ...galleryPost, id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a337' }
    const pendingNextPost = createDeferred<{ data: typeof nextPost; fromCache: boolean }>()
    const pendingReturnPost = createDeferred<{ data: typeof galleryPost; fromCache: boolean }>()
    const pendingReloadPost = createDeferred<{ data: typeof galleryPost; fromCache: boolean }>()
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    mocks.loadCachedPostMock
      .mockResolvedValueOnce({ data: galleryPost, fromCache: false })
      .mockReturnValueOnce(pendingNextPost.promise)
      .mockReturnValueOnce(pendingReturnPost.promise)
      .mockReturnValueOnce(pendingReloadPost.promise)
    const active = ref(true)
    const wrapper = mountDetailPage({ active })
    const detail = wrapper.findComponent(PostDetailPage).vm as unknown as {
      activeMediaIndex: number
    }

    try {
      await flushPromises()
      vi.advanceTimersByTime(4500)
      await flushPromises()
      expect(detail.activeMediaIndex).toBe(1)

      mocks.mockedRoute.params.id = nextPost.id
      mocks.mockedRoute.path = `/post/${nextPost.id}`
      await flushPromises()
      mocks.mockedRoute.params.id = galleryPost.id
      mocks.mockedRoute.path = `/post/${galleryPost.id}`
      await flushPromises()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(3)

      active.value = false
      await flushPromises()
      vi.advanceTimersByTime(7500)
      await flushPromises()
      expect(detail.activeMediaIndex).toBe(1)

      mocks.mockedRoute.name = 'explore'
      mocks.mockedRoute.path = '/explore'
      await flushPromises()
      mocks.mockedRoute.name = 'post-detail'
      mocks.mockedRoute.path = `/post/${galleryPost.id}`
      active.value = true
      await flushPromises()
      expect(mocks.loadCachedPostMock).toHaveBeenCalledTimes(4)
      expect(wrapper.find('.post-shell--skeleton').exists()).toBe(true)
      vi.advanceTimersByTime(7500)
      await flushPromises()
      expect(detail.activeMediaIndex).toBe(1)

      pendingReloadPost.resolve({ data: galleryPost, fromCache: false })
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')
      vi.advanceTimersByTime(4499)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="1"]').classes()).toContain('active')
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
    } finally {
      pendingNextPost.resolve({ data: nextPost, fromCache: false })
      pendingReturnPost.resolve({ data: galleryPost, fromCache: false })
      pendingReloadPost.resolve({ data: galleryPost, fromCache: false })
      wrapper.unmount()
      vi.useRealTimers()
      await flushPromises()
    }
  })

  it('keeps autoplay stopped in the lightbox after a manual selection resume timer expires', async () => {
    vi.useFakeTimers()
    mocks.loadCachedPostMock.mockResolvedValue({ data: galleryPost, fromCache: false })
    const wrapper = mountDetailPage()

    try {
      await flushPromises()
      await wrapper.get('.thumbnail-btn[aria-label="2"]').trigger('click')
      await wrapper.get('.media-viewer-expand').trigger('click')
      await flushPromises()
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('true')

      vi.advanceTimersByTime(7500)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')

      wrapper.getComponent({ name: 'MediaLightbox' }).vm.$emit('update:isOpen', false)
      await flushPromises()
      expect(wrapper.get('.media-lightbox-stub').attributes('data-open')).toBe('false')
      vi.advanceTimersByTime(4499)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="2"]').classes()).toContain('active')
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(wrapper.get('.thumbnail-btn[aria-label="3"]').classes()).toContain('active')
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it.each([
    { reason: 'an unrelated list', ids: ['post-1', 'post-2'], index: 0 },
    { reason: 'the last post', ids: ['post-1', basePost.id], index: 1 },
  ])('skips the next-post hint and navigation for $reason', async ({ ids, index }) => {
    mocks.settingsRef.value.enableSwipeNavigation = true
    mocks.getPostNavigationContextMock.mockReturnValue({ ids, index, timestamp: Date.now() })
    const wrapper = mountDetailPage({ stubTransition: true })
    try {
      await flushPromises()
      window.dispatchEvent(new PointerEvent('pointerdown'))
      const stage = wrapper.get('.post-stage').element
      stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160, cancelable: true }))
      await flushPromises()
      expect.soft(wrapper.find('.post-nav-hint').exists()).toBe(false)
      expect.soft(wrapper.find('.is-peeking-left').exists()).toBe(false)
      stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160, cancelable: true }))
      await flushPromises()
      expect(mocks.pushSpy).not.toHaveBeenCalled()
      expect(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['changing posts', 'restoring the cached page'])(
    'requires fresh swipe confirmation after %s',
    async (scenario) => {
      vi.useFakeTimers()
      mocks.mockedRoute = reactive(mocks.mockedRoute)
      mocks.settingsRef.value.enableSwipeNavigation = true
      const secondId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
      const context = {
        ids: [basePost.id, secondId, 'post-3'],
        index: 0,
        source: 'search',
        timestamp: Date.now(),
      }
      mocks.getPostNavigationContextMock.mockReturnValue(context)
      const active = ref(true)
      const wrapper = mountDetailPage({ active, attachToBody: true, stubTransition: true })
      const swipe = async () => {
        const stage = wrapper.get('.post-stage').element
        stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160, cancelable: true }))
        await flushPromises()
      }

      try {
        await flushPromises()
        window.dispatchEvent(new PointerEvent('pointerdown'))
        await swipe()
        expect(wrapper.find('.post-nav-hint').exists()).toBe(true)

        if (scenario === 'changing posts') {
          context.index = 1
          mocks.loadCachedPostMock.mockResolvedValueOnce({
            data: { ...basePost, id: secondId },
            fromCache: false,
          })
          mocks.mockedRoute.params.id = secondId
        } else {
          active.value = false
          await flushPromises()
          active.value = true
        }
        await flushPromises()
        window.dispatchEvent(new PointerEvent('pointerdown'))
        expect.soft(wrapper.find('.post-nav-hint').exists()).toBe(false)
        expect.soft(wrapper.find('.is-peeking-left').exists()).toBe(false)
        await swipe()
        expect(mocks.pushSpy).not.toHaveBeenCalled()
        expect(wrapper.find('.post-nav-hint').exists()).toBe(true)
        await swipe()
        const target = scenario === 'changing posts' ? 'post-3' : secondId
        expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(`/post/${target}`)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it.each(['cancelled', 'rejected'])(
    'allows a fresh swipe after a %s navigation',
    async (outcome) => {
      mocks.settingsRef.value.enableSwipeNavigation = true
      mocks.getPostNavigationContextMock.mockReturnValue({
        ids: [basePost.id, 'post-2'],
        index: 0,
        timestamp: Date.now(),
      })
      const navigation = createDeferred<Error>()
      mocks.pushSpy.mockReturnValueOnce(navigation.promise)
      const wrapper = mountDetailPage({ stubTransition: true })
      try {
        await flushPromises()
        window.dispatchEvent(new PointerEvent('pointerdown'))
        const stage = wrapper.get('.post-stage').element
        const swipe = () => stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
        const confirmSwipe = () => {
          swipe()
          swipe()
        }
        confirmSwipe()
        await flushPromises()
        confirmSwipe()
        expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith('/post/post-2')
        expect.soft(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()

        const failure = new Error('Navigation failed')
        if (outcome === 'cancelled') navigation.resolve(failure)
        else navigation.reject(failure)
        await flushPromises()
        expect(mocks.reportClientError.mock.calls).toEqual(
          outcome === 'cancelled' ? [] : [['post.navigation_failed', failure]]
        )
        expect.soft(wrapper.find('.post-nav-hint').exists()).toBe(false)
        swipe()
        await flushPromises()
        expect(mocks.pushSpy).toHaveBeenCalledTimes(1)
        expect(wrapper.find('.post-nav-hint').exists()).toBe(true)
        swipe()
        expect(mocks.pushSpy).toHaveBeenCalledTimes(2)
        expect(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['mixed-case UUID', 'read-only navigation storage'])(
    'continues swiping from a linked post in search results with %s',
    async (scenario) => {
      const current = scenario === 'mixed-case UUID' ? basePost.id.toUpperCase() : basePost.id
      const next = '0195FE30-6F9D-7F31-9E6F-C9A5C478A337'
      mocks.settingsRef.value.enableSwipeNavigation = true
      mocks.mockedRoute.params.id = current
      mocks.loadCachedPostMock.mockResolvedValue({
        data: { ...basePost, id: current },
        fromCache: false,
      })
      const context = {
        ids: ['0195fe30-6f9d-7f31-9e6f-c9a5c478a335', basePost.id, next],
        index: 0,
        source: 'search',
        timestamp: Date.now(),
      }
      mocks.getPostNavigationContextMock.mockImplementation(() => ({ ...context }))
      if (scenario === 'mixed-case UUID') {
        mocks.updatePostNavigationIndexMock.mockImplementation((index: number) => {
          context.index = index
        })
      }

      const wrapper = mountDetailPage({ attachToBody: true, stubTransition: true })
      try {
        await flushPromises()
        window.dispatchEvent(new PointerEvent('pointerdown'))
        const stage = wrapper.get('.post-stage').element
        stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
        await flushPromises()
        expect(wrapper.find('.post-nav-hint').exists()).toBe(true)
        expect(mocks.pushSpy).not.toHaveBeenCalled()
        stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 160 }))
        await flushPromises()
        expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(`/post/${next}`)
        expect(mocks.updatePostNavigationIndexMock).toHaveBeenCalledWith(1)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('requires a second wheel gesture before navigating to the next post when swipe navigation is enabled', async () => {
    mocks.mockedRoute = reactive(mocks.mockedRoute)
    const nextId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    mocks.settingsRef.value.enableSwipeNavigation = true
    const context = {
      ids: [basePost.id, nextId],
      index: 0,
      source: 'search',
      timestamp: Date.now(),
    }
    mocks.getPostNavigationContextMock.mockReturnValue(context)
    mocks.updatePostNavigationIndexMock.mockImplementation((index: number) => {
      context.index = index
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

    expect(mocks.pushSpy).toHaveBeenCalledExactlyOnceWith(`/post/${nextId}`)
    expect(mocks.updatePostNavigationIndexMock).not.toHaveBeenCalled()
    mocks.loadCachedPostMock.mockResolvedValueOnce({ data: { ...basePost, id: nextId } })
    mocks.mockedRoute.params.id = nextId
    await flushPromises()
    expect(mocks.updatePostNavigationIndexMock).toHaveBeenCalledExactlyOnceWith(1)
    wrapper.unmount()
  })
})
