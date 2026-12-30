import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  HomeAggregateResponse,
  HomeAuthorBrief,
  HomeCommunityHighlight,
  HomeScheduleHighlight,
} from '@/api/homeService'
import { resolvePreviewablePostLink } from '@/views/homepage/homeModel'

function createRect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    width,
    height,
    top: y,
    right: x + width,
    bottom: y + height,
    left: x,
    toJSON: () => ({}),
  } as DOMRect
}

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  })
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  })
}

function mockHomeMediaQueries() {
  const mediaQuery = Object.assign(new EventTarget(), {
    matches: window.innerWidth <= 1200,
    media: '(max-width: 1200px)',
  })
  const reducedMotionQuery = Object.assign(new EventTarget(), {
    matches: false,
    media: '(prefers-reduced-motion: reduce)',
  })
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => (query === reducedMotionQuery.media ? reducedMotionQuery : mediaQuery))
  )

  return {
    mediaQuery,
    resize(width: number) {
      setViewport(width, window.innerHeight)
      mediaQuery.matches = width <= 1200
      mediaQuery.dispatchEvent(Object.assign(new Event('change'), { matches: mediaQuery.matches }))
    },
    setReducedMotion(matches: boolean) {
      reducedMotionQuery.matches = matches
      reducedMotionQuery.dispatchEvent(Object.assign(new Event('change'), { matches }))
    },
  }
}

function resolveBubbleRect(element: HTMLElement): DOMRect {
  const stageLeft = 120
  const stageTop = 220
  const slot = element.getAttribute('data-bubble-slot')
  const slotRects: Record<string, DOMRect> = {
    'north-west': createRect(stageLeft + 24, stageTop + 18, 232, 126),
    'north-center': createRect(stageLeft + 296, stageTop + 24, 220, 120),
    'north-east': createRect(stageLeft + 680, stageTop + 18, 232, 126),
    'mid-left': createRect(stageLeft + 40, stageTop + 162, 224, 126),
    'mid-right': createRect(stageLeft + 684, stageTop + 162, 224, 126),
    'south-left': createRect(stageLeft + 84, stageTop + 292, 214, 124),
    'south-center': createRect(stageLeft + 370, stageTop + 304, 198, 116),
    'south-right': createRect(stageLeft + 634, stageTop + 296, 214, 124),
  }

  return slotRects[slot ?? ''] ?? createRect(stageLeft + 320, stageTop + 180, 220, 120)
}

let nextRafTimestamp = 0

function dispatchPointerEvent(
  element: Element,
  type: string,
  options: Partial<PointerEventInit> = {}
) {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    ...options,
  })

  element.dispatchEvent(event)
}

const mocks = vi.hoisted(() => ({
  loadHomepageBootstrap: vi.fn(),
  getScheduleHighlights: vi.fn(),
  getCommunityHighlights: vi.fn(),
  scheduleTask: vi.fn(),
  createResizeObserver: vi.fn(),
  createVisibilityObserver: vi.fn(),
  storePostNavigationContext: vi.fn(),
  prewarmPublicHomeContent: vi.fn(),
  buildHomepageBootstrapFallback: vi.fn(),
  createScrollTrigger: vi.fn(),
  registerGsapPlugin: vi.fn(),
  ensureSmoothScrollTriggerBridge: vi.fn(),
  throttleRAF: vi.fn((fn: (...args: unknown[]) => void) => {
    const wrapped = (...args: unknown[]) => fn(...args)
    ;(wrapped as typeof wrapped & { cancel?: () => void }).cancel = vi.fn()
    return wrapped
  }),
}))

vi.mock('@/stores', async () => {
  const { reactive } = await import('vue')

  return {
    useSettingsStore: () =>
      reactive({
        settings: reactive({
          showHeroSection: true,
          enableAnimations: true,
          homeQuickNavSide: 'right',
        }),
        setHomeQuickNavSide: vi.fn(),
      }),
  }
})

vi.mock('@/api/homeService', () => ({
  homeService: {
    loadHomepageBootstrap: mocks.loadHomepageBootstrap,
    getScheduleHighlights: mocks.getScheduleHighlights,
    getCommunityHighlights: mocks.getCommunityHighlights,
  },
}))

vi.mock('@/utils/performance', () => ({
  throttleRAF: mocks.throttleRAF,
}))

vi.mock('gsap', () => ({
  default: { registerPlugin: mocks.registerGsapPlugin },
}))

vi.mock('gsap/ScrollTrigger', () => ({
  ScrollTrigger: { create: mocks.createScrollTrigger },
}))

vi.mock('@/composables/useSmoothScroll', () => ({
  ensureSmoothScrollTriggerBridge: mocks.ensureSmoothScrollTriggerBridge,
}))

vi.mock('@/utils/modernAPIs', () => ({
  scheduleTask: mocks.scheduleTask,
  createResizeObserver: mocks.createResizeObserver,
  createVisibilityObserver: mocks.createVisibilityObserver,
  deepClone: <T>(value: T) => structuredClone(value),
}))

vi.mock('@/utils/postNavigation', () => ({
  storePostNavigationContext: mocks.storePostNavigationContext,
}))

vi.mock('@/utils/cache', () => ({
  prewarmPublicHomeContent: (...args: Parameters<typeof mocks.prewarmPublicHomeContent>) =>
    mocks.prewarmPublicHomeContent(...args),
}))

vi.mock('@/fallbacks/homepageBootstrapFallback', () => ({
  buildHomepageBootstrapFallback: mocks.buildHomepageBootstrapFallback,
}))

vi.mock('@/components/home/HomepagePreviewController.vue', async () => {
  const { defineComponent } = await import('vue')

  return {
    default: defineComponent({
      name: 'HomepagePreviewController',
      props: {
        postId: {
          type: String,
          default: null,
        },
        initialPost: {
          type: Object,
          default: null,
        },
        initialThumbnailSrc: {
          type: String,
          default: null,
        },
        isOpen: {
          type: Boolean,
          default: false,
        },
      },
      emits: ['update:isOpen', 'open-detail'],
      template: '<div data-testid="home-preview-controller">{{ postId }}</div>',
    }),
  }
})

function createSectionModuleStub(name: string) {
  return async () => {
    const { computed, defineComponent, ref } = await import('vue')

    const sectionTemplate =
      name === 'StoryDeckSection'
        ? '<section ref="element" class="media-slices home-screen" :class="sectionClasses"><div class="container story-stage"><slot /></div></section>'
        : '<section ref="element" :class="sectionClasses"><slot /></section>'

    return {
      __esModule: true,
      default: defineComponent({
        name,
        props: {
          revealPhase: {
            type: String,
            default: 'idle',
          },
        },
        setup(_, { expose }) {
          const element = ref<HTMLElement | null>(null)
          const props = _ as { revealPhase?: string }
          const sectionClasses = computed(() =>
            props.revealPhase && props.revealPhase !== 'idle' ? [`posts--${props.revealPhase}`] : []
          )
          expose({ element })
          return { element, sectionClasses }
        },
        template: sectionTemplate,
      }),
    }
  }
}

vi.mock('@/components/home/FeaturedRailSection.vue', createSectionModuleStub('FeaturedRailSection'))
vi.mock('@/components/home/LatestPostsSection.vue', createSectionModuleStub('LatestPostsSection'))
vi.mock('@/components/home/StoryDeckSection.vue', createSectionModuleStub('StoryDeckSection'))

vi.mock('@/components/home/HeroSection.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'HeroSection',
      template: '<section><slot /></section>',
    }),
  }
})

vi.mock('@/components/ui/Button.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'AppButtonStub',
      emits: ['click'],
      template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
    }),
  }
})

vi.mock('@/components/animation/AnimatedIcon.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'AnimatedIcon',
      template: '<div data-stub="AnimatedIcon"><slot /></div>',
    }),
  }
})

vi.mock('@/components/ui/StateIndicator.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'StateIndicator',
      template: '<div data-stub="StateIndicator"><slot /></div>',
    }),
  }
})

vi.mock('@/components/ui/Avatar.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'AvatarStub',
      template: '<div data-stub="Avatar"><slot name="fallback" /></div>',
    }),
  }
})

vi.mock('@/components/business/PostCard.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'PostCard',
      template: '<div data-stub="PostCard"><slot /></div>',
    }),
  }
})

vi.mock('@/components/business/PostCardSkeleton.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'PostCardSkeleton',
      template: '<div data-stub="PostCardSkeleton"><slot /></div>',
    }),
  }
})

const i18n = createI18n({
  legacy: false,
  locale: 'en-US',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    'en-US': {
      home: {
        portal: {
          title: 'Portal',
        },
        hero: {
          spotlightLabel: 'Spotlight',
          fallbackTitle: 'Fallback hero title',
        },
        featured: {
          title: 'Featured',
        },
        trends: {
          authorsTitle: 'Hot Creators',
          authorsAction: 'View creators',
          authorCount: '{n} posts',
        },
      },
      common: {
        minutesAgo: '{count} minutes ago',
        hoursAgo: '{count} hours ago',
      },
      post: {
        views: 'views',
        likes: 'likes',
      },
    },
  },
})

const TEST_AUTHOR: HomeAuthorBrief = {
  id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
  display_name: 'Fixture Author',
  username: 'fixture-author',
  avatar_url: null,
  profile_url: null,
  deep_link: '/authors/fixture-author',
}

const TEST_SCHEDULE_HIGHLIGHTS: HomeScheduleHighlight[] = [
  {
    id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a101',
    title: 'Fixture stream',
    category: 'live',
    start_date: '2026-03-20T12:00:00.000Z',
    end_date: null,
    is_all_day: false,
    author: TEST_AUTHOR,
    badge: 'Live',
    deep_link: '/schedule',
  },
]

const TEST_COMMUNITY_HIGHLIGHTS: HomeCommunityHighlight[] = [
  {
    discussion_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a201',
    title: 'Fixture discussion',
    excerpt: 'Fixture discussion excerpt',
    comment_count: 3,
    participant_count: 2,
    updated_at: '2026-03-20T12:30:00.000Z',
    deep_link: '/discussion/0195fe30-6f9d-7f31-9e6f-c9a5c478a201',
    author: TEST_AUTHOR,
  },
]

function buildHomepageFixtureAggregate(): HomeAggregateResponse {
  return {
    version: 'home-test-uuidv7',
    generated_at: '2026-03-20T00:00:00.000Z',
    ttl_seconds: 60,
    hero: {
      editorial_card: null,
      spotlight: {
        post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a301',
        title: 'Fixture spotlight',
        summary: 'Fixture spotlight summary',
        author: TEST_AUTHOR,
        primary_tag: {
          name: 'spotlight',
          display_text: '#spotlight',
          deep_link: '/search?q=spotlight',
        },
        image: null,
        deep_link: '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a301',
      },
      stats: [
        {
          key: 'updates',
          label: 'Updates',
          value: 4,
          display_value: '4',
          hint: 'Fixture updates',
        },
        {
          key: 'authors',
          label: 'Authors',
          value: 1,
          display_value: '1',
          hint: 'Fixture authors',
        },
        {
          key: 'tags',
          label: 'Tags',
          value: 2,
          display_value: '2',
          hint: 'Fixture tags',
        },
      ],
      trending_tags: [
        {
          name: 'fixture',
          display_text: '#fixture',
          post_count: 2,
          growth_rate: null,
          deep_link: '/search?q=fixture',
        },
      ],
    },
    portal: {
      items: [
        {
          key: 'schedule',
          title: 'Schedule',
          description: 'Fixture schedule portal',
          count: TEST_SCHEDULE_HIGHLIGHTS.length,
          display_count: String(TEST_SCHEDULE_HIGHLIGHTS.length),
          icon: 'calendar',
          accent: 'blue',
          deep_link: '/schedule',
        },
        {
          key: 'community',
          title: 'Community',
          description: 'Fixture community portal',
          count: TEST_COMMUNITY_HIGHLIGHTS.length,
          display_count: String(TEST_COMMUNITY_HIGHLIGHTS.length),
          icon: 'message-square',
          accent: 'violet',
          deep_link: '/community',
        },
      ],
    },
    featured: {
      items: [
        {
          id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a401',
          kind: 'story',
          kicker: 'story',
          title: 'Fixture featured',
          subtitle: 'Fixture subtitle',
          summary: 'Fixture featured summary',
          cover: null,
          accent: null,
          primary_cta: {
            label: 'Open',
            type: 'link',
            target: '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a401',
          },
          secondary_cta: null,
          related_posts: [
            {
              post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a401',
              title: 'Fixture related',
              summary: 'Fixture related summary',
              author: TEST_AUTHOR,
              published_at: '2026-03-20T08:00:00.000Z',
              deep_link: '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a401',
            },
          ],
          related_authors: [TEST_AUTHOR],
        },
      ],
    },
    trends: {
      authors: [
        {
          id: TEST_AUTHOR.id,
          display_name: TEST_AUTHOR.display_name,
          avatar_url: TEST_AUTHOR.avatar_url,
          post_count: 4,
          engagement_score: 10,
          deep_link: TEST_AUTHOR.deep_link,
        },
      ],
      tags: [
        {
          name: 'fixture',
          display_text: '#fixture',
          post_count: 2,
          growth_rate: null,
          deep_link: '/search?q=fixture',
        },
      ],
      schedules: structuredClone(TEST_SCHEDULE_HIGHLIGHTS),
      community: structuredClone(TEST_COMMUNITY_HIGHLIGHTS),
    },
    latest_text_posts: Array.from({ length: 5 }, (_, index) => {
      const id = `0195fe30-6f9d-7f31-9e6f-c9a5c478a5${String(index).padStart(2, '0')}`
      return {
        rank: index + 1,
        post_id: id,
        excerpt: `Fixture bubble text ${index + 1}`,
        author: TEST_AUTHOR,
        published_at: `2026-03-20T0${index}:00:00.000Z`,
        time_hint: `${index + 1}h ago`,
        tags: [
          {
            name: 'fixture',
            display_text: '#fixture',
            deep_link: '/search?q=fixture',
          },
        ],
        deep_link: `/post/${id}`,
      }
    }),
    story_deck: {
      items: [
        {
          rank: 1,
          post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a601',
          eyebrow: '#story',
          title: 'Fixture story',
          summary: 'Fixture story summary',
          image: null,
          author: TEST_AUTHOR,
          published_at: '2026-03-20T07:00:00.000Z',
          meta: 'Story meta',
          deep_link: '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a601',
        },
      ],
      total: 1,
    },
  }
}

function buildInteractiveAggregate() {
  const aggregate = buildHomepageFixtureAggregate()
  aggregate.latest_text_posts = aggregate.latest_text_posts.map((item, index) => ({
    ...item,
    post_id: `0195fe30-6f9d-7f31-9e6f-c9a5c478a6${String(index + 1).padStart(2, '0')}`,
    deep_link: `/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a6${String(index + 1).padStart(2, '0')}`,
  }))
  const leadBubble = aggregate.latest_text_posts[0]
  if (leadBubble) {
    const nextId = `0195fe30-6f9d-7f31-9e6f-c9a5c478a6${String(
      aggregate.latest_text_posts.length + 1
    ).padStart(2, '0')}`
    aggregate.latest_text_posts.push({
      ...leadBubble,
      post_id: nextId,
      deep_link: `/post/${nextId}`,
      excerpt: `${leadBubble.excerpt} · encore`,
    })
  }
  return aggregate
}

function buildAggregateNeedingSupportRefresh() {
  const aggregate = buildInteractiveAggregate()
  aggregate.trends = {
    ...aggregate.trends,
    schedules: [],
    community: [],
  }
  aggregate.portal.items = aggregate.portal.items.map((item) =>
    item.key === 'schedule' || item.key === 'community'
      ? {
          ...item,
          count: Math.max(item.count, 1),
          display_count: item.display_count || '1',
        }
      : item
  )
  return aggregate
}

function buildAggregateWithStoryDeck() {
  const aggregate = buildInteractiveAggregate()
  aggregate.story_deck.items = Array.from({ length: 3 }, (_, index) => {
    const id = `0195fe30-6f9d-7f31-9e6f-c9a5c478a7${String(index + 1).padStart(2, '0')}`
    return {
      ...aggregate.story_deck.items[0]!,
      rank: index + 1,
      post_id: id,
      title: `Fixture story ${index + 1}`,
      deep_link: `/post/${id}`,
    }
  })
  aggregate.story_deck.total = aggregate.story_deck.items.length
  return aggregate
}

function buildAggregateNeedingCommunityRefreshOnly() {
  const aggregate = buildInteractiveAggregate()
  aggregate.trends = {
    ...aggregate.trends,
    community: [],
  }
  aggregate.portal.items = aggregate.portal.items.map((item) =>
    item.key === 'community'
      ? {
          ...item,
          count: Math.max(item.count, 1),
          display_count: item.display_count || '1',
        }
      : item
  )
  return aggregate
}

function buildAggregateWithTrendingAuthors() {
  const aggregate = buildInteractiveAggregate()
  const baselineAuthor = aggregate.trends.authors[0] ?? {
    id: TEST_AUTHOR.id,
    display_name: TEST_AUTHOR.display_name,
    avatar_url: TEST_AUTHOR.avatar_url,
    post_count: 4,
    engagement_score: 10,
    deep_link: TEST_AUTHOR.deep_link,
  }

  aggregate.trends.authors = Array.from({ length: 5 }, (_, index) => ({
    ...baselineAuthor,
    id: `0195fe30-6f9d-7f31-9e6f-c9a5c478b${String(index).padStart(2, '0')}`,
    display_name: `Fixture creator ${index + 1}`,
    post_count: index + 1,
    engagement_score: 10 - index,
    deep_link: `/authors/fixture-creator-${index + 1}`,
  }))

  return aggregate
}

async function createHomeRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/post/:id', component: { template: '<div />' } },
      { path: '/schedule/:id', component: { template: '<div />' } },
      { path: '/explore', component: { template: '<div />' } },
    ],
  })

  await router.push('/')
  await router.isReady()
  return router
}

async function mountHomePage(options: { renderStoryDeck?: boolean } = {}) {
  const { default: HomePage } = await import('../HomePage.vue')
  const router = await createHomeRouter()
  return shallowMount(HomePage, {
    global: {
      plugins: [router, i18n],
      renderStubDefaultSlot: true,
      stubs: {
        StoryDeckSection: !options.renderStoryDeck,
        RouterLink: {
          template: '<a><slot /></a>',
        },
      },
    },
  })
}

async function mountKeptAliveHomePage() {
  const { default: HomePage } = await import('../HomePage.vue')
  const router = await createHomeRouter()
  const active = ref(true)
  const wrapper = mount(
    defineComponent({
      setup: () => () => h(KeepAlive, null, { default: () => (active.value ? h(HomePage) : null) }),
    }),
    {
      global: {
        plugins: [router, i18n],
        stubs: {
          AppFooter: true,
          HomeQuickNav: true,
          PhotoBook: true,
          SpatialGallery: true,
          StoryDeckSection: true,
          RouterLink: { template: '<a><slot /></a>' },
        },
      },
    }
  )
  const setActive = async (value: boolean) => {
    active.value = value
    await nextTick()
    await flushPromises()
  }
  await flushPromises()
  return { wrapper, setActive }
}

function mockHomeAggregate(payload: HomeAggregateResponse) {
  mocks.loadHomepageBootstrap.mockResolvedValueOnce({
    payload,
    visibility: 'public',
    etag: null,
    source: 'aggregate',
    reason: null,
  })
}

function communitySupportResponse(items: HomeCommunityHighlight[]) {
  return {
    payload: { items, generated_at: '2026-03-20T00:00:00.000Z' },
    visibility: 'public',
    etag: null,
  }
}

async function settleHomeMotion(ms = 96) {
  await vi.advanceTimersByTimeAsync(ms)
  await flushPromises()
}

async function runHomeEnhancementTask(delay: number) {
  const task = mocks.scheduleTask.mock.calls.findLast(
    ([, options]) => (options as { delay?: number } | undefined)?.delay === delay
  )
  if (!task) throw new Error(`Missing home enhancement task with delay ${delay}`)
  await (task[0] as () => void | Promise<void>)()
  await flushPromises()
}

function mockBubbleCanvasContext() {
  const clearRect = vi.fn()
  const gradient = { addColorStop: vi.fn() }
  const context = {
    clearRect,
    setTransform: vi.fn(),
    createRadialGradient: vi.fn(() => gradient),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  return { clearRect }
}

enableAutoUnmount(afterEach)

beforeAll(async () => {
  await import('../HomePage.vue')
}, 30000)

describe('HomePage', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    setViewport(760, 900)
    nextRafTimestamp = 0

    mocks.loadHomepageBootstrap.mockReset()
    mocks.getScheduleHighlights.mockReset()
    mocks.getCommunityHighlights.mockReset()
    mocks.scheduleTask.mockReset()
    mocks.createResizeObserver.mockReset()
    mocks.createVisibilityObserver.mockReset()
    mocks.storePostNavigationContext.mockReset()
    mocks.prewarmPublicHomeContent.mockReset()
    mocks.buildHomepageBootstrapFallback.mockReset()
    mocks.createScrollTrigger.mockReset().mockImplementation(() => ({
      animation: { kill: vi.fn() },
      kill: vi.fn(),
    }))
    mocks.registerGsapPlugin.mockReset()
    mocks.ensureSmoothScrollTriggerBridge.mockReset().mockResolvedValue(undefined)
    mocks.throttleRAF.mockClear()

    mocks.scheduleTask.mockImplementation(() => Promise.resolve(undefined))
    mocks.buildHomepageBootstrapFallback.mockResolvedValue(buildInteractiveAggregate())
    mocks.createResizeObserver.mockImplementation(() => ({
      observe: vi.fn(),
      disconnect: vi.fn(),
    }))
    mocks.createVisibilityObserver.mockImplementation(() => ({
      observe: vi.fn(),
      disconnect: vi.fn(),
    }))
    mocks.loadHomepageBootstrap.mockResolvedValue({
      payload: buildInteractiveAggregate(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })
    mocks.getScheduleHighlights.mockResolvedValue({
      payload: {
        items: structuredClone(TEST_SCHEDULE_HIGHLIGHTS),
        generated_at: '2026-03-20T00:00:00.000Z',
      },
      visibility: 'public',
      etag: null,
    })
    mocks.getCommunityHighlights.mockResolvedValue({
      payload: {
        items: structuredClone(TEST_COMMUNITY_HIGHLIGHTS),
        generated_at: '2026-03-20T00:00:00.000Z',
      },
      visibility: 'public',
      etag: null,
    })

    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        return window.setTimeout(() => {
          nextRafTimestamp += 16
          callback(nextRafTimestamp)
        }, 16) as unknown as number
      })
    )
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
      window.clearTimeout(handle)
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.id === 'home-posts') {
        return createRect(0, 180, 1280, 760)
      }

      if (this.id === 'home-rail') {
        return createRect(0, -120, 1280, 760)
      }

      if (this.id === 'home-media') {
        return createRect(0, 980, 1280, 760)
      }

      if (this.id === 'home-footer') {
        return createRect(0, 1540, 1280, 320)
      }

      if (this.classList.contains('bubble-stage')) {
        return createRect(120, 220, 960, 420)
      }

      if (this.classList.contains('latest-bubble')) {
        return resolveBubbleRect(this)
      }

      return createRect(0, 0, 320, 120)
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('renders all five homepage shells immediately and refreshes missing support blocks right away', async () => {
    mocks.loadHomepageBootstrap.mockResolvedValueOnce({
      payload: buildAggregateNeedingSupportRefresh(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })

    const wrapper = await mountHomePage()
    await flushPromises()

    expect(wrapper.findComponent({ name: 'FeaturedRailSection' }).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'LatestPostsSection' }).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'StoryDeckSection' }).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'HeroSection' }).exists()).toBe(true)
    const quickNav = wrapper.findComponent({ name: 'HomeQuickNav' })
    expect(quickNav.exists()).toBe(true)
    expect(wrapper.find('#home-fold').exists()).toBe(true)
    expect(wrapper.find('#home-rail').exists()).toBe(true)
    expect(wrapper.find('#home-posts').exists()).toBe(true)
    expect(wrapper.find('#home-media').exists()).toBe(true)
    expect(wrapper.find('#home-footer').exists()).toBe(true)
    expect(quickNav.props('anchors')).toHaveLength(5)
    expect(quickNav.props('side')).toBe('right')
    expect(mocks.getScheduleHighlights).toHaveBeenCalledTimes(1)
    expect(mocks.getCommunityHighlights).toHaveBeenCalledTimes(1)
  })

  it('invalidates queued public prewarm work during teardown', async () => {
    const wrapper = await mountHomePage()
    await flushPromises()

    const scheduledPrewarm = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 1200
    )
    expect(scheduledPrewarm).toBeTruthy()

    const [runPrewarm] = scheduledPrewarm!
    expect(() => wrapper.unmount()).not.toThrow()
    ;(runPrewarm as () => void)()
    await flushPromises()

    expect(mocks.prewarmPublicHomeContent).not.toHaveBeenCalled()
  })

  it('does not schedule fallback prewarm work after teardown', async () => {
    let resolveFallback!: (payload: HomeAggregateResponse) => void
    const deferredFallback = new Promise<HomeAggregateResponse>((resolve) => {
      resolveFallback = resolve
    })
    mocks.loadHomepageBootstrap.mockRejectedValueOnce(new Error('offline'))
    mocks.buildHomepageBootstrapFallback.mockReturnValueOnce(deferredFallback)

    const wrapper = await mountHomePage()
    await flushPromises()
    expect(mocks.buildHomepageBootstrapFallback).toHaveBeenCalledTimes(1)

    wrapper.unmount()
    resolveFallback(buildInteractiveAggregate())
    await flushPromises()

    const scheduledPrewarm = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 1200
    )
    expect(scheduledPrewarm).toBeUndefined()
    expect(mocks.prewarmPublicHomeContent).not.toHaveBeenCalled()
  })

  it('does not mount the preview controller during initial load or idle secondary reveal', async () => {
    const wrapper = await mountHomePage()
    await flushPromises()

    expect(wrapper.find('[data-testid="home-preview-controller"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-preview-controller"]').exists()).toBe(false)
  })

  it('binds trending author slots to the homepage view model', async () => {
    mocks.loadHomepageBootstrap.mockResolvedValueOnce({
      payload: buildAggregateWithTrendingAuthors(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })

    const wrapper = await mountHomePage()
    await flushPromises()

    expect(wrapper.find('.trends-authors-highlight__title').text()).toBe('Fixture creator 1')
    expect(wrapper.findAll('.trend-author__name').map((author) => author.text())).toEqual([
      'Fixture creator 2',
      'Fixture creator 3',
      'Fixture creator 4',
    ])
    expect(wrapper.find('.trends-link--footer').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Fixture creator 5')
  })

  it('limits the stacked story deck to its active card and restores the full list at 1200px', async () => {
    setViewport(1201, 900)
    const { mediaQuery, resize } = mockHomeMediaQueries()
    const addMediaListener = vi.spyOn(mediaQuery, 'addEventListener')
    const removeMediaListener = vi.spyOn(mediaQuery, 'removeEventListener')
    mocks.loadHomepageBootstrap.mockResolvedValueOnce({
      payload: buildAggregateWithStoryDeck(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })

    const wrapper = await mountHomePage()
    await flushPromises()
    const cards = wrapper.findAll('.media-slice')
    expect(cards).toHaveLength(3)
    expect(cards.map((card) => card.element.hasAttribute('inert'))).toEqual([false, true, true])
    expect(window.matchMedia).toHaveBeenCalledWith('(max-width: 1200px)')

    for (const width of [1200, 760]) {
      resize(width)
      await flushPromises()
      expect(cards.map((card) => card.element.hasAttribute('inert'))).toEqual([false, false, false])
    }

    resize(1201)
    await flushPromises()
    expect(cards.map((card) => card.element.hasAttribute('inert'))).toEqual([false, true, true])

    const changeListener = addMediaListener.mock.calls.find(([event]) => event === 'change')?.[1]
    expect(changeListener).toEqual(expect.any(Function))
    wrapper.unmount()
    expect(removeMediaListener).toHaveBeenCalledWith('change', changeListener, { passive: true })
  })

  it('restores story card interaction as scrolling changes the active desktop card', async () => {
    setViewport(1280, 900)
    const { setReducedMotion } = mockHomeMediaQueries()
    setReducedMotion(true)
    mocks.loadHomepageBootstrap.mockResolvedValueOnce({
      payload: buildAggregateWithStoryDeck(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })

    const wrapper = await mountHomePage({ renderStoryDeck: true })
    await flushPromises()
    const cards = wrapper.findAll('.media-slice')
    const storySection = wrapper.find('#home-media').element
    Object.defineProperties(storySection, {
      offsetTop: { value: 1000 },
      offsetHeight: { value: 2700 },
    })
    Object.defineProperty(wrapper.find('.story-stage').element, 'offsetHeight', { value: 900 })
    vi.stubGlobal('scrollY', 1000)

    const startupTask = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
    )
    expect(startupTask).toBeTruthy()
    ;(startupTask![0] as () => void)()
    await flushPromises()
    window.dispatchEvent(new Event('keydown'))
    const sceneTask = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 0
    )
    expect(sceneTask).toBeTruthy()
    await (sceneTask![0] as () => Promise<void>)()
    await settleHomeMotion()

    for (const [scrollY, activeIndex] of [
      [1900, 1],
      [2800, 2],
      [1000, 0],
    ] as const) {
      vi.stubGlobal('scrollY', scrollY)
      window.dispatchEvent(new Event('scroll'))
      await settleHomeMotion()
      expect(cards.map((card) => card.classes().includes('is-active'))).toEqual(
        cards.map((_, index) => index === activeIndex)
      )
      expect(cards.map((card) => card.element.hasAttribute('inert'))).toEqual(
        cards.map((_, index) => index !== activeIndex)
      )
    }
  })

  it('reveals the editorial card after leaving before its entrance delay finishes', async () => {
    const { wrapper, setActive } = await mountKeptAliveHomePage()
    const title = wrapper.get('.hero-editorial__title').text()
    expect(wrapper.get('.hero-editorial').classes()).not.toContain('hero-editorial--loaded')

    await setActive(false)
    await settleHomeMotion(300)
    await setActive(true)

    expect(wrapper.get('.hero-editorial').classes()).toContain('hero-editorial--loaded')
    expect(wrapper.get('.hero-editorial__title').text()).toBe(title)
  })

  it.each([
    { lifecycle: 'active', elapsed: 0 },
    { lifecycle: 'deactivate', elapsed: 0 },
    { lifecycle: 'unmount', elapsed: 0 },
    { lifecycle: 'deactivate', elapsed: 16 },
    { lifecycle: 'unmount', elapsed: 16 },
  ])(
    'keeps delayed scene listeners within the active page ($lifecycle after $elapsed ms)',
    async ({ lifecycle, elapsed }) => {
      setViewport(1280, 900)
      mockHomeMediaQueries()
      const { wrapper, setActive } = await mountKeptAliveHomePage()
      const startupTask = mocks.scheduleTask.mock.calls.find(
        ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
      )
      if (!startupTask) throw new Error('Missing home startup task')
      ;(startupTask[0] as () => void)()
      await flushPromises()
      window.dispatchEvent(new Event('keydown'))
      const sceneTask = mocks.scheduleTask.mock.calls.find(
        ([, options]) => (options as { delay?: number } | undefined)?.delay === 0
      )
      if (!sceneTask) throw new Error('Missing home scene task')
      await (sceneTask[0] as () => Promise<void>)()
      await settleHomeMotion(elapsed)

      if (lifecycle === 'deactivate') await setActive(false)
      if (lifecycle === 'unmount') wrapper.unmount()
      const addListener = vi.spyOn(window, 'addEventListener')
      await settleHomeMotion(64)
      const sceneEvents = addListener.mock.calls
        .map(([event]) => event)
        .filter((event) => String(event) === 'scroll' || String(event) === 'resize')

      expect([...new Set(sceneEvents)].sort()).toEqual(
        lifecycle === 'active' ? ['resize', 'scroll'] : []
      )
    }
  )

  it('adds hover-active and persistent-selected states to latest-text bubbles', async () => {
    const wrapper = await mountHomePage()
    await flushPromises()
    await settleHomeMotion(128)

    const bubbles = wrapper.findAll('.latest-bubble')
    expect(bubbles.length).toBeGreaterThan(0)

    const firstBubble = bubbles[0]!
    const secondBubble = bubbles[1]!

    dispatchPointerEvent(firstBubble.element, 'pointerenter', {
      clientX: 220,
      clientY: 280,
    })
    await settleHomeMotion(48)

    expect(firstBubble.classes()).toContain('is-hover-active')
    expect(wrapper.find('.bubble-stage').classes()).toContain('has-active-bubble')

    dispatchPointerEvent(firstBubble.element, 'pointerleave')
    await flushPromises()
    expect(firstBubble.classes()).not.toContain('is-hover-active')

    await secondBubble.trigger('click')
    await flushPromises()

    expect(wrapper.findComponent({ name: 'HomepagePreviewController' }).exists()).toBe(true)
    expect(secondBubble.classes()).toContain('is-persistent-selected')

    await firstBubble.trigger('focus')
    await settleHomeMotion(48)

    expect(firstBubble.classes()).toContain('is-hover-active')
    expect(secondBubble.classes()).toContain('is-persistent-selected')

    wrapper.findComponent({ name: 'HomepagePreviewController' }).vm.$emit('update:isOpen', false)
    await flushPromises()

    expect(secondBubble.classes()).not.toContain('is-persistent-selected')
  })

  it('applies pointer pressure to nearby bubbles when the cursor moves inside the bubble stage', async () => {
    setViewport(1280, 900)
    const wrapper = await mountHomePage()
    await flushPromises()
    await settleHomeMotion(128)

    const stage = wrapper.find('.bubble-stage')
    const firstBubble = wrapper.findAll<HTMLElement>('.latest-bubble')[0]!

    dispatchPointerEvent(stage.element, 'pointerenter', {
      clientX: 420,
      clientY: 330,
    })
    dispatchPointerEvent(stage.element, 'pointermove', {
      clientX: 420,
      clientY: 330,
    })
    await settleHomeMotion(96)

    expect(firstBubble.element.style.getPropertyValue('--bubble-live-x')).not.toBe('0rem')
    expect(
      firstBubble.classes().includes('is-under-pressure') ||
        firstBubble.element.style.getPropertyValue('--bubble-live-y') !== '0rem'
    ).toBe(true)
  })

  it('kills active scroll triggers when reduced motion is enabled and recreates them when restored', async () => {
    setViewport(1280, 900)
    const { setReducedMotion } = mockHomeMediaQueries()
    mockHomeAggregate(buildAggregateWithStoryDeck())
    const wrapper = await mountHomePage({ renderStoryDeck: true })
    await flushPromises()
    await runHomeEnhancementTask(140)
    window.dispatchEvent(new Event('keydown'))
    await runHomeEnhancementTask(0)
    await settleHomeMotion()

    expect(mocks.registerGsapPlugin).toHaveBeenCalledOnce()
    expect(mocks.createScrollTrigger).toHaveBeenCalled()
    const activeTriggers = mocks.createScrollTrigger.mock.results.map(({ value }) => value)
    expect(activeTriggers.every((trigger) => trigger.kill.mock.calls.length === 0)).toBe(true)

    setReducedMotion(true)
    await flushPromises()
    await settleHomeMotion()

    for (const trigger of activeTriggers) {
      expect(trigger.animation.kill).toHaveBeenCalledOnce()
      expect(trigger.kill).toHaveBeenCalledOnce()
    }
    expect(mocks.createScrollTrigger).toHaveBeenCalledTimes(activeTriggers.length)

    setReducedMotion(false)
    await flushPromises()
    await runHomeEnhancementTask(0)
    await settleHomeMotion()

    expect(mocks.createScrollTrigger.mock.calls.length).toBeGreaterThan(activeTriggers.length)
    wrapper.unmount()
    for (const { value: trigger } of mocks.createScrollTrigger.mock.results) {
      expect(trigger.kill).toHaveBeenCalledOnce()
    }
  })

  it('discards older pending scroll setup after reduced-motion round trips', async () => {
    setViewport(1280, 900)
    const { setReducedMotion } = mockHomeMediaQueries()
    let resolveBridge!: () => void
    const bridgeReady = new Promise<void>((resolve) => {
      resolveBridge = resolve
    })
    mocks.ensureSmoothScrollTriggerBridge.mockReturnValueOnce(bridgeReady)
    mockHomeAggregate(buildAggregateWithStoryDeck())
    const wrapper = await mountHomePage({ renderStoryDeck: true })
    await flushPromises()
    await runHomeEnhancementTask(140)
    window.dispatchEvent(new Event('keydown'))

    setReducedMotion(true)
    await flushPromises()
    setReducedMotion(false)
    await flushPromises()
    vi.advanceTimersByTime(16)
    await flushPromises()

    expect(mocks.ensureSmoothScrollTriggerBridge).toHaveBeenCalledOnce()
    expect(mocks.createScrollTrigger).not.toHaveBeenCalled()

    setReducedMotion(true)
    await flushPromises()
    setReducedMotion(false)
    await flushPromises()
    await settleHomeMotion(16)

    expect(mocks.createScrollTrigger).toHaveBeenCalled()
    const latestTriggers = mocks.createScrollTrigger.mock.results.map(({ value }) => value)
    expect(latestTriggers.every((trigger) => trigger.kill.mock.calls.length === 0)).toBe(true)

    resolveBridge()
    await flushPromises()
    await settleHomeMotion()

    expect(mocks.createScrollTrigger).toHaveBeenCalledTimes(latestTriggers.length)
    wrapper.unmount()
    for (const { value: trigger } of mocks.createScrollTrigger.mock.results) {
      expect(trigger.animation.kill).toHaveBeenCalledOnce()
      expect(trigger.kill).toHaveBeenCalledOnce()
    }
  })

  it('stops drawing and scheduling canvas frames during reduced motion and resumes afterward', async () => {
    setViewport(1280, 900)
    const { setReducedMotion } = mockHomeMediaQueries()
    const { clearRect } = mockBubbleCanvasContext()
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame')
    const requestFrame = vi.mocked(window.requestAnimationFrame)
    const wrapper = await mountHomePage()
    await flushPromises()
    await runHomeEnhancementTask(140)
    window.dispatchEvent(new Event('keydown'))
    await runHomeEnhancementTask(0)
    await settleHomeMotion(256)

    dispatchPointerEvent(wrapper.get('.bubble-stage').element, 'pointerenter', {
      clientX: 420,
      clientY: 330,
    })
    await settleHomeMotion()

    const canvasFrame = requestFrame.mock.calls.find(
      ([callback]) => callback.name === 'renderBubbleCanvasFrame'
    )?.[0]
    expect(canvasFrame).toBeDefined()
    expect(clearRect).toHaveBeenCalled()
    const canvasFrameCalls = () =>
      requestFrame.mock.calls.flatMap(([callback], index) =>
        callback === canvasFrame ? [requestFrame.mock.results[index]?.value as number] : []
      )
    const framesBeforeReducedMotion = canvasFrameCalls()
    const drawsBeforeReducedMotion = clearRect.mock.calls.length

    setReducedMotion(true)
    await flushPromises()
    await settleHomeMotion()

    expect(cancelFrame).toHaveBeenCalledWith(framesBeforeReducedMotion.at(-1))
    expect(clearRect).toHaveBeenCalledTimes(drawsBeforeReducedMotion)
    expect(canvasFrameCalls()).toHaveLength(framesBeforeReducedMotion.length)

    setReducedMotion(false)
    await flushPromises()
    await runHomeEnhancementTask(0)
    await settleHomeMotion(256)

    expect(clearRect.mock.calls.length).toBeGreaterThan(drawsBeforeReducedMotion)
    expect(canvasFrameCalls().length).toBeGreaterThan(framesBeforeReducedMotion.length)
    wrapper.unmount()
    const drawsBeforeUnmount = clearRect.mock.calls.length
    const framesBeforeUnmount = canvasFrameCalls().length
    await settleHomeMotion()
    expect(clearRect).toHaveBeenCalledTimes(drawsBeforeUnmount)
    expect(canvasFrameCalls()).toHaveLength(framesBeforeUnmount)
  })

  it('pauses canvas drawing until 120ms after the final scroll', async () => {
    setViewport(1280, 900)
    mockHomeMediaQueries()
    const { clearRect } = mockBubbleCanvasContext()
    const wrapper = await mountHomePage()
    await flushPromises()
    await runHomeEnhancementTask(140)
    window.dispatchEvent(new Event('keydown'))
    await runHomeEnhancementTask(0)
    await settleHomeMotion(256)
    dispatchPointerEvent(wrapper.get('.bubble-stage').element, 'pointerenter', {
      clientX: 420,
      clientY: 330,
    })
    await settleHomeMotion()
    expect(clearRect).toHaveBeenCalled()
    expect(wrapper.get('.home-page').classes()).not.toContain('home-page--scrolling')

    window.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('.home-page').classes()).toContain('home-page--scrolling')
    const drawsBeforeIdle = clearRect.mock.calls.length
    await settleHomeMotion(80)
    expect(clearRect).toHaveBeenCalledTimes(drawsBeforeIdle)

    window.dispatchEvent(new Event('scroll'))
    await settleHomeMotion(119)
    expect(wrapper.get('.home-page').classes()).toContain('home-page--scrolling')
    expect(clearRect).toHaveBeenCalledTimes(drawsBeforeIdle)

    await settleHomeMotion(1)
    expect(wrapper.get('.home-page').classes()).not.toContain('home-page--scrolling')
    await settleHomeMotion(16)
    expect(clearRect.mock.calls.length).toBeGreaterThan(drawsBeforeIdle)
  })

  it.each(['unmount', 'deactivate'] as const)(
    'does not restart canvas from a pending scroll idle timeout after %s',
    async (lifecycle) => {
      setViewport(1280, 900)
      mockHomeMediaQueries()
      const { clearRect } = mockBubbleCanvasContext()
      const requestFrame = vi.mocked(window.requestAnimationFrame)
      const { wrapper, setActive } = await mountKeptAliveHomePage()
      await runHomeEnhancementTask(140)
      window.dispatchEvent(new Event('keydown'))
      await runHomeEnhancementTask(0)
      await settleHomeMotion(256)
      expect(clearRect).toHaveBeenCalled()

      window.dispatchEvent(new Event('scroll'))
      await settleHomeMotion(60)
      expect(wrapper.get('.home-page').classes()).toContain('home-page--scrolling')
      if (lifecycle === 'deactivate') await setActive(false)
      else wrapper.unmount()
      const drawsAfterExit = clearRect.mock.calls.length
      const canvasFrames = () =>
        requestFrame.mock.calls.filter(([callback]) => callback.name === 'renderBubbleCanvasFrame')
          .length
      const framesAfterExit = canvasFrames()

      await settleHomeMotion(256)
      expect(clearRect).toHaveBeenCalledTimes(drawsAfterExit)
      expect(canvasFrames()).toBe(framesAfterExit)
    }
  )

  it('keeps primed bubble resources stopped during reduced-motion changes in inactive KeepAlive', async () => {
    setViewport(1280, 900)
    const { setReducedMotion } = mockHomeMediaQueries()
    const { clearRect } = mockBubbleCanvasContext()
    const requestFrame = vi.mocked(window.requestAnimationFrame)
    const { wrapper, setActive } = await mountKeptAliveHomePage()
    await runHomeEnhancementTask(140)
    window.dispatchEvent(new Event('keydown'))
    await runHomeEnhancementTask(0)
    await settleHomeMotion(256)

    const stage = wrapper.get('.bubble-stage')
    const firstBubble = wrapper.findAll<HTMLElement>('.latest-bubble')[0]!
    const bubbleOffsetX = () =>
      Number.parseFloat(firstBubble.element.style.getPropertyValue('--bubble-live-x'))
    const movePointer = () => {
      dispatchPointerEvent(stage.element, 'pointerenter', { clientX: 420, clientY: 330 })
      dispatchPointerEvent(stage.element, 'pointermove', { clientX: 420, clientY: 330 })
    }
    movePointer()
    await settleHomeMotion()
    expect(clearRect).toHaveBeenCalled()
    expect(Math.abs(bubbleOffsetX())).toBeGreaterThan(0)

    await setActive(false)
    const drawsAfterDeactivation = clearRect.mock.calls.length
    const framesAfterDeactivation = requestFrame.mock.calls.length
    const offsetAfterDeactivation = bubbleOffsetX()

    setReducedMotion(true)
    await flushPromises()
    await settleHomeMotion()
    setReducedMotion(false)
    await flushPromises()
    await settleHomeMotion(256)

    expect(clearRect).toHaveBeenCalledTimes(drawsAfterDeactivation)
    expect(requestFrame).toHaveBeenCalledTimes(framesAfterDeactivation)
    expect(bubbleOffsetX()).toBe(offsetAfterDeactivation)

    await setActive(true)
    await runHomeEnhancementTask(0)
    await settleHomeMotion(256)
    movePointer()
    await settleHomeMotion()

    expect(clearRect.mock.calls.length).toBeGreaterThan(drawsAfterDeactivation)
    expect(Math.abs(bubbleOffsetX())).toBeGreaterThan(0)
  })

  it('stops and resumes home motion when the system preference changes while mounted', async () => {
    setViewport(1280, 900)
    const { setReducedMotion } = mockHomeMediaQueries()
    const wrapper = await mountHomePage()
    await flushPromises()
    await settleHomeMotion(128)

    const hero = wrapper.getComponent({ name: 'HeroSection' })
    const stage = wrapper.get('.bubble-stage')
    const firstBubble = wrapper.findAll<HTMLElement>('.latest-bubble')[0]!
    const bubbleOffsetX = () =>
      Number.parseFloat(firstBubble.element.style.getPropertyValue('--bubble-live-x'))
    const movePointer = () => {
      dispatchPointerEvent(stage.element, 'pointerenter', { clientX: 420, clientY: 330 })
      dispatchPointerEvent(stage.element, 'pointermove', { clientX: 420, clientY: 330 })
    }
    movePointer()
    await settleHomeMotion()

    expect(hero.attributes('animated')).toBe('true')
    expect(Math.abs(bubbleOffsetX())).toBeGreaterThan(0)

    setReducedMotion(true)
    await flushPromises()
    await settleHomeMotion()

    expect(hero.attributes('animated')).toBe('false')
    expect(bubbleOffsetX()).toBe(0)
    movePointer()
    await settleHomeMotion()
    expect(bubbleOffsetX()).toBe(0)

    setReducedMotion(false)
    await flushPromises()
    movePointer()
    await settleHomeMotion()

    expect(hero.attributes('animated')).toBe('true')
    expect(Math.abs(bubbleOffsetX())).toBeGreaterThan(0)
  })

  it('settles pressure motion instead of snapping immediately when the pointer leaves the stage', async () => {
    setViewport(1280, 900)
    const wrapper = await mountHomePage()
    await flushPromises()
    await settleHomeMotion(128)

    const stage = wrapper.find('.bubble-stage')
    const firstBubble = wrapper.findAll<HTMLElement>('.latest-bubble')[0]!

    dispatchPointerEvent(stage.element, 'pointerenter', {
      clientX: 420,
      clientY: 330,
    })
    dispatchPointerEvent(stage.element, 'pointermove', {
      clientX: 420,
      clientY: 330,
    })
    await settleHomeMotion(64)

    const activeOffset = firstBubble.element.style.getPropertyValue('--bubble-live-x')
    expect(activeOffset).not.toBe('0rem')

    dispatchPointerEvent(stage.element, 'pointerleave')
    await flushPromises()
    expect(firstBubble.element.style.getPropertyValue('--bubble-live-x')).toBe(activeOffset)

    await settleHomeMotion(640)
    expect(firstBubble.classes()).not.toContain('is-under-pressure')
  })

  it('keeps tablet viewports on the lightweight path', async () => {
    setViewport(820, 1180)
    const visibilityObserver = {
      observe: vi.fn(),
      disconnect: vi.fn(),
    }
    const deferredCallback: {
      current?: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void
    } = {}
    mocks.createVisibilityObserver.mockImplementation(
      (callback: NonNullable<typeof deferredCallback.current>) => {
        deferredCallback.current = callback
        return visibilityObserver
      }
    )

    const wrapper = await mountHomePage()
    await flushPromises()

    const scheduledEnhancement = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
    )
    expect(scheduledEnhancement).toBeTruthy()
    const [runEnhancement] = scheduledEnhancement!
    ;(runEnhancement as () => void)()
    await flushPromises()

    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
    expect(window.document.documentElement.dataset['homeRailNavLock']).toBeUndefined()

    const postsElement = wrapper.find('#home-posts').element
    deferredCallback.current?.([{ isIntersecting: true, target: postsElement }])
    await flushPromises()

    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
    expect(window.document.documentElement.dataset['homeRailNavLock']).toBeUndefined()
  })

  it('allows mobile viewports to prime home scene motion once posts enter view', async () => {
    setViewport(760, 900)
    const visibilityObserver = {
      observe: vi.fn(),
      disconnect: vi.fn(),
    }
    const deferredCallback: {
      current?: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void
    } = {}
    mocks.createVisibilityObserver.mockImplementation(
      (callback: NonNullable<typeof deferredCallback.current>) => {
        deferredCallback.current = callback
        return visibilityObserver
      }
    )

    const wrapper = await mountHomePage()
    await flushPromises()

    const scheduledEnhancement = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
    )
    expect(scheduledEnhancement).toBeTruthy()

    const [runEnhancement] = scheduledEnhancement!
    ;(runEnhancement as () => void)()
    await flushPromises()

    const postsElement = wrapper.find('#home-posts').element
    deferredCallback.current?.([{ isIntersecting: true, target: postsElement }])
    await flushPromises()

    expect(window.document.documentElement.dataset['homeRailNavLock']).toBeUndefined()
    expect(
      mocks.scheduleTask.mock.calls.some(
        ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
      )
    ).toBe(true)
  })

  it('sanitizes upstream non-post deep links back into the post detail flow', () => {
    expect(
      resolvePreviewablePostLink(
        '/schedule/177885f6-814d-4661-9b08-1bde93b0568a',
        '0196a7b2-c4d0-7a3e-b9f1-5e2d4a6c8b0e'
      )
    ).toBe('/post/0196a7b2-c4d0-7a3e-b9f1-5e2d4a6c8b0e')
  })

  it('drops legacy v4 post links from detail fallback flows after hard cutover', () => {
    expect(
      resolvePreviewablePostLink(
        '/post/4df78e2b-4a70-4df1-8956-2e249376a336',
        '4df78e2b-4a70-4df1-8956-2e249376a336'
      )
    ).toBe('/explore')
  })

  it('refreshes only the missing support block when aggregate data leaves one block empty', async () => {
    mocks.loadHomepageBootstrap.mockResolvedValueOnce({
      payload: buildAggregateNeedingCommunityRefreshOnly(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })

    const wrapper = await mountHomePage()
    await flushPromises()

    expect(wrapper.findComponent({ name: 'FeaturedRailSection' }).exists()).toBe(true)
    expect(mocks.getScheduleHighlights).not.toHaveBeenCalled()
    expect(mocks.getCommunityHighlights).toHaveBeenCalledTimes(1)
  })

  it.each(['before', 'after'] as const)(
    'resumes interrupted support in KeepAlive and ignores an old response arriving %s the replacement',
    async (order) => {
      const old = Promise.withResolvers<ReturnType<typeof communitySupportResponse>>()
      const fresh = Promise.withResolvers<ReturnType<typeof communitySupportResponse>>()
      mockHomeAggregate(buildAggregateNeedingCommunityRefreshOnly())
      mocks.getCommunityHighlights
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(fresh.promise)
      const { wrapper, setActive } = await mountKeptAliveHomePage()
      expect(mocks.getCommunityHighlights).toHaveBeenCalledOnce()
      const signal = mocks.getCommunityHighlights.mock.calls[0]![1].signal as AbortSignal
      await setActive(false)
      expect(signal.aborted).toBe(true)
      await setActive(true)
      expect(mocks.loadHomepageBootstrap).toHaveBeenCalledOnce()
      expect(mocks.getCommunityHighlights).toHaveBeenCalledTimes(2)
      expect(mocks.getScheduleHighlights).not.toHaveBeenCalled()

      const staleItems = TEST_COMMUNITY_HIGHLIGHTS.map((item) => ({
        ...item,
        title: 'Stale discussion',
      }))
      if (order === 'before') {
        old.resolve(communitySupportResponse(staleItems))
        await flushPromises()
      }
      expect(wrapper.text()).not.toContain('Stale discussion')
      fresh.resolve(
        communitySupportResponse(
          TEST_COMMUNITY_HIGHLIGHTS.map((item) => ({ ...item, title: 'Fresh discussion' }))
        )
      )
      await flushPromises()
      if (order === 'after') {
        old.resolve(communitySupportResponse(staleItems))
        await flushPromises()
      }
      expect(wrapper.text()).toContain('Fresh discussion')
      expect(wrapper.text()).not.toContain('Stale discussion')
      await setActive(false)
      await setActive(true)
      expect(mocks.getCommunityHighlights).toHaveBeenCalledTimes(2)
      expect(mocks.loadHomepageBootstrap).toHaveBeenCalledOnce()
    }
  )

  it.each([false, true])(
    'does not repeat completed support in KeepAlive when empty=%s',
    async (empty) => {
      mockHomeAggregate(buildAggregateNeedingSupportRefresh())
      mocks.getCommunityHighlights.mockResolvedValueOnce(
        communitySupportResponse(empty ? [] : structuredClone(TEST_COMMUNITY_HIGHLIGHTS))
      )
      const { setActive } = await mountKeptAliveHomePage()
      expect(mocks.getScheduleHighlights).toHaveBeenCalledOnce()
      expect(mocks.getCommunityHighlights).toHaveBeenCalledOnce()
      await setActive(false)
      await setActive(true)
      expect(mocks.getScheduleHighlights).toHaveBeenCalledOnce()
      expect(mocks.getCommunityHighlights).toHaveBeenCalledOnce()
      expect(mocks.loadHomepageBootstrap).toHaveBeenCalledOnce()
    }
  )

  it('keeps a completed sibling and resumes only unfinished support in KeepAlive', async () => {
    const old = Promise.withResolvers<ReturnType<typeof communitySupportResponse>>()
    mockHomeAggregate(buildAggregateNeedingSupportRefresh())
    mocks.getCommunityHighlights.mockReturnValueOnce(old.promise)
    const { wrapper, setActive } = await mountKeptAliveHomePage()
    await setActive(false)
    await setActive(true)
    expect(mocks.getScheduleHighlights).toHaveBeenCalledOnce()
    expect(mocks.getCommunityHighlights).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Fixture stream')
    expect(wrapper.text()).toContain('Fixture discussion')
    old.resolve(
      communitySupportResponse(
        TEST_COMMUNITY_HIGHLIGHTS.map((item) => ({ ...item, title: 'Stale discussion' }))
      )
    )
    await flushPromises()
    expect(wrapper.text()).not.toContain('Stale discussion')
    expect(mocks.loadHomepageBootstrap).toHaveBeenCalledOnce()
  })

  it('resumes an interrupted bootstrap without letting its old completion stop loading', async () => {
    const old = Promise.withResolvers<never>()
    const fresh = Promise.withResolvers<Awaited<ReturnType<typeof mocks.loadHomepageBootstrap>>>()
    mocks.loadHomepageBootstrap.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    const { wrapper, setActive } = await mountKeptAliveHomePage()
    expect(wrapper.find('.bubble-empty .spinner').exists()).toBe(true)
    const signal = mocks.loadHomepageBootstrap.mock.calls[0]![0].signal as AbortSignal
    await setActive(false)
    expect(signal.aborted).toBe(true)
    await setActive(true)
    expect(mocks.loadHomepageBootstrap).toHaveBeenCalledTimes(2)
    old.reject(new DOMException('aborted', 'AbortError'))
    await flushPromises()
    expect(wrapper.find('.bubble-empty .spinner').exists()).toBe(true)
    expect(mocks.buildHomepageBootstrapFallback).not.toHaveBeenCalled()
    fresh.resolve({
      payload: buildInteractiveAggregate(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })
    await flushPromises()
    expect(wrapper.find('.bubble-empty .spinner').exists()).toBe(false)
    expect(wrapper.findAll('.latest-bubble').length).toBeGreaterThan(0)
  })

  it('retains a newer interrupted support request after an old request settles in KeepAlive', async () => {
    const old = Promise.withResolvers<ReturnType<typeof communitySupportResponse>>()
    const fresh = Promise.withResolvers<ReturnType<typeof communitySupportResponse>>()
    mockHomeAggregate(buildAggregateNeedingCommunityRefreshOnly())
    mocks.getCommunityHighlights.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    const { wrapper, setActive } = await mountKeptAliveHomePage()
    await setActive(false)
    await setActive(true)
    expect(mocks.getCommunityHighlights).toHaveBeenCalledTimes(2)
    const signal = mocks.getCommunityHighlights.mock.calls[1]![1].signal as AbortSignal
    old.reject(new DOMException('aborted', 'AbortError'))
    await flushPromises()
    await setActive(false)
    expect(signal.aborted).toBe(true)
    await setActive(true)
    expect(mocks.getCommunityHighlights).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('Fixture discussion')
    fresh.resolve(
      communitySupportResponse(
        TEST_COMMUNITY_HIGHLIGHTS.map((item) => ({ ...item, title: 'Stale replacement' }))
      )
    )
    await flushPromises()
    expect(wrapper.text()).not.toContain('Stale replacement')
    expect(mocks.loadHomepageBootstrap).toHaveBeenCalledOnce()
  })
})
