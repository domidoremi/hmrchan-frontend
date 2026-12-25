import { enableAutoUnmount, flushPromises, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, KeepAlive, ref, type Ref } from 'vue'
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
  prefersReducedMotion: () => false,
  throttleRAF: mocks.throttleRAF,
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

vi.mock('gsap', () => ({
  default: { registerPlugin: vi.fn() },
}))

vi.mock('gsap/ScrollTrigger', () => ({
  ScrollTrigger: { create: vi.fn(() => ({ kill: vi.fn() })) },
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

async function mountHomePage(
  visible?: Ref<boolean>,
  options: { renderPostsSection?: boolean } = {}
) {
  const { default: HomePage } = await import('../HomePage.vue')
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

  const component = visible
    ? defineComponent({
        setup: () => () =>
          h(KeepAlive, null, { default: () => (visible.value ? h(HomePage) : null) }),
      })
    : HomePage

  return shallowMount(component, {
    global: {
      plugins: [router, i18n],
      renderStubDefaultSlot: true,
      stubs: {
        HomePage: false,
        KeepAlive: false,
        ...(options.renderPostsSection ? { LatestPostsSection: false } : {}),
        RouterLink: {
          template: '<a><slot /></a>',
        },
      },
    },
  })
}

async function settleHomeMotion(ms = 96) {
  await vi.advanceTimersByTimeAsync(ms)
  await flushPromises()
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

  it('reveals hero editorial content after the active loading transition', async () => {
    const wrapper = await mountHomePage(ref(true))
    await flushPromises()
    expect(wrapper.get('.hero-editorial__title').text()).not.toBe('')
    expect(wrapper.get('.hero-editorial').classes()).not.toContain('hero-editorial--loaded')

    await settleHomeMotion(219)
    expect(wrapper.get('.hero-editorial').classes()).not.toContain('hero-editorial--loaded')
    await settleHomeMotion(1)
    expect(wrapper.get('.hero-editorial').classes()).toContain('hero-editorial--loaded')
  })

  it('resumes an interrupted hero editorial reveal when the cached page is reactivated', async () => {
    const visible = ref(true)
    const wrapper = await mountHomePage(visible)
    await flushPromises()
    const pageInstance = wrapper.getComponent({ name: 'HomePage' }).vm.$
    const editorialTitle = wrapper.get('.hero-editorial__title').text()
    expect(editorialTitle).not.toBe('')
    await settleHomeMotion(100)
    expect(wrapper.get('.hero-editorial').classes()).not.toContain('hero-editorial--loaded')

    visible.value = false
    await flushPromises()
    await settleHomeMotion(1000)
    visible.value = true
    await flushPromises()
    await settleHomeMotion(220)

    expect(wrapper.getComponent({ name: 'HomePage' }).vm.$).toBe(pageInstance)
    expect(mocks.loadHomepageBootstrap).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.hero-editorial__title').text()).toBe(editorialTitle)
    expect(wrapper.get('.hero-editorial').classes()).toContain('hero-editorial--loaded')
  })

  it('keeps revealed hero editorial content visible when the cached page is reactivated', async () => {
    const visible = ref(true)
    const wrapper = await mountHomePage(visible)
    await flushPromises()
    await settleHomeMotion(220)
    expect(wrapper.get('.hero-editorial').classes()).toContain('hero-editorial--loaded')

    visible.value = false
    await flushPromises()
    await settleHomeMotion(1000)
    visible.value = true
    await flushPromises()

    expect(wrapper.get('.hero-editorial').classes()).toContain('hero-editorial--loaded')
    await settleHomeMotion(220)
    expect(wrapper.get('.hero-editorial').classes()).toContain('hero-editorial--loaded')
    expect(mocks.loadHomepageBootstrap).toHaveBeenCalledTimes(1)
  })

  it('keeps the newer request loading while a canceled request settles', async () => {
    let resolveFirst!: (value: unknown) => void
    let resolveSecond!: (value: unknown) => void
    mocks.loadHomepageBootstrap.mockReset()
    mocks.loadHomepageBootstrap
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve
          })
      )

    const wrapper = await mountHomePage()
    const fetchHomeData = (wrapper.vm as unknown as { fetchHomeData: () => Promise<boolean> })
      .fetchHomeData
    const newerRequest = fetchHomeData()
    await flushPromises()

    resolveFirst({
      payload: buildInteractiveAggregate(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })
    await flushPromises()

    expect((wrapper.vm as unknown as { isLoading: boolean }).isLoading).toBe(true)

    resolveSecond({
      payload: buildInteractiveAggregate(),
      visibility: 'public',
      etag: null,
      source: 'aggregate',
      reason: null,
    })
    await newerRequest

    expect((wrapper.vm as unknown as { isLoading: boolean }).isLoading).toBe(false)
  })

  it.each(['resolve', 'reject'] as const)(
    'retries an initial load after reactivation while the abandoned request later %ss',
    async (outcome) => {
      const first = Promise.withResolvers<unknown>()
      const second = Promise.withResolvers<unknown>()
      mocks.loadHomepageBootstrap
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)

      const visible = ref(true)
      const wrapper = await mountHomePage(visible)
      await flushPromises()
      const page = wrapper.getComponent({ name: 'HomePage' })
      const homeInstance = page.vm.$
      const home = page.vm as unknown as {
        isLoading: boolean
        homeAggregate: HomeAggregateResponse
        homeDataSource: string
      }
      const firstSignal = mocks.loadHomepageBootstrap.mock.calls[0]?.[0].signal as AbortSignal
      expect(home.isLoading).toBe(true)
      expect(mocks.loadHomepageBootstrap).toHaveBeenCalledTimes(1)

      visible.value = false
      await flushPromises()
      expect(firstSignal.aborted).toBe(true)
      expect(home.isLoading).toBe(false)

      visible.value = true
      await flushPromises()
      expect(wrapper.getComponent({ name: 'HomePage' }).vm.$).toBe(homeInstance)
      expect(mocks.loadHomepageBootstrap).toHaveBeenCalledTimes(2)
      expect(home.isLoading).toBe(true)

      if (outcome === 'resolve') {
        first.resolve({
          payload: buildInteractiveAggregate(),
          visibility: 'public',
          etag: null,
          source: 'aggregate',
          reason: null,
        })
      } else {
        first.reject(new Error('Abandoned homepage request failed'))
      }
      await flushPromises()
      expect(home.isLoading).toBe(true)
      expect(home.homeDataSource).toBe('idle')
      expect(mocks.buildHomepageBootstrapFallback).not.toHaveBeenCalled()

      const payload = buildAggregateWithTrendingAuthors()
      second.resolve({
        payload,
        visibility: 'public',
        etag: null,
        source: 'aggregate',
        reason: null,
      })
      await flushPromises()

      expect(home.isLoading).toBe(false)
      expect(home.homeAggregate).toEqual(payload)
      expect(home.homeDataSource).toBe('aggregate')
      expect(wrapper.find('.trends-authors-highlight__title').text()).toBe('Fixture creator 1')
    }
  )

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

  it('disposes the open preview when the homepage is cached and keeps it closed on return', async () => {
    const visible = ref(true)
    const wrapper = await mountHomePage(visible)
    await flushPromises()
    const page = wrapper.getComponent({ name: 'HomePage' }).vm.$

    await wrapper.get('.latest-bubble').trigger('click')
    await flushPromises()
    const preview = wrapper.findComponent({ name: 'HomepagePreviewController' })
    expect(preview.exists()).toBe(true)

    visible.value = false
    await flushPromises()
    expect(preview.exists()).toBe(false)

    visible.value = true
    await flushPromises()
    expect(wrapper.getComponent({ name: 'HomePage' }).vm.$).toBe(page)
    expect(wrapper.findComponent({ name: 'HomepagePreviewController' }).exists()).toBe(false)
    expect(wrapper.find('.is-persistent-selected').exists()).toBe(false)

    await wrapper.get('.latest-bubble').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'HomepagePreviewController' }).exists()).toBe(true)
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

  it('ignores delayed enhancement setup while cached and resumes it after reactivation', async () => {
    setViewport(1280, 900)
    vi.stubGlobal('IntersectionObserver', vi.fn())
    const visible = ref(true)
    const wrapper = await mountHomePage(visible, { renderPostsSection: true })
    await flushPromises()
    const pageInstance = wrapper.getComponent({ name: 'HomePage' }).vm.$
    const scheduledEnhancement = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
    )
    expect(scheduledEnhancement).toBeTruthy()
    const [runEnhancement] = scheduledEnhancement!

    visible.value = false
    await flushPromises()
    mocks.createVisibilityObserver.mockClear()
    const addListener = vi.spyOn(window, 'addEventListener')

    ;(runEnhancement as () => void)()
    await flushPromises()

    expect(mocks.createVisibilityObserver).not.toHaveBeenCalled()
    expect(addListener).not.toHaveBeenCalledWith('wheel', expect.any(Function), { passive: true })
    window.dispatchEvent(new Event('wheel'))
    expect(window.document.documentElement.dataset['homeRailNavLock']).toBeUndefined()

    visible.value = true
    await flushPromises()

    expect(wrapper.getComponent({ name: 'HomePage' }).vm.$).toBe(pageInstance)
    expect(mocks.createVisibilityObserver).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ rootMargin: '35% 0% 35% 0%' })
    )
    expect(addListener).toHaveBeenCalledWith('wheel', expect.any(Function), { passive: true })
    window.dispatchEvent(new Event('wheel'))
    expect(window.document.documentElement.dataset['homeRailNavLock']).toBe('true')
  })

  it('ignores delayed enhancement setup after unmount', async () => {
    setViewport(1280, 900)
    const wrapper = await mountHomePage()
    await flushPromises()
    const scheduledEnhancement = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
    )
    expect(scheduledEnhancement).toBeTruthy()
    const [runEnhancement] = scheduledEnhancement!

    wrapper.unmount()
    mocks.createVisibilityObserver.mockClear()
    const addListener = vi.spyOn(window, 'addEventListener')
    ;(runEnhancement as () => void)()
    await flushPromises()

    expect(mocks.createVisibilityObserver).not.toHaveBeenCalled()
    expect(addListener).not.toHaveBeenCalledWith('wheel', expect.any(Function), { passive: true })
  })

  it.each(['active', 'deactivate', 'unmount'] as const)(
    'only applies queued scene paint work while the page remains active: %s',
    async (lifecycle) => {
      setViewport(1280, 900)
      vi.stubGlobal('IntersectionObserver', vi.fn())
      const originalRootStyle = document.documentElement.getAttribute('style')
      const visible = ref(true)
      const wrapper = await mountHomePage(visible, { renderPostsSection: true })
      const addListener = vi.spyOn(window, 'addEventListener')
      const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
      try {
        await flushPromises()
        const deferredEnhancement = mocks.scheduleTask.mock.calls.find(
          ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
        )
        expect(deferredEnhancement).toBeTruthy()
        await (deferredEnhancement![0] as () => void)()
        await flushPromises()
        window.dispatchEvent(new Event('wheel'))
        const sceneEnhancement = mocks.scheduleTask.mock.calls.find(
          ([, options]) => (options as { delay?: number } | undefined)?.delay === 0
        )
        expect(sceneEnhancement).toBeTruthy()
        await (sceneEnhancement![0] as () => Promise<void>)()
        await settleHomeMotion(16)

        if (lifecycle === 'deactivate') {
          visible.value = false
          await flushPromises()
        } else if (lifecycle === 'unmount') {
          wrapper.unmount()
        }
        addListener.mockClear()
        dispatchEvent.mockClear()
        const setRootStyle = vi.spyOn(document.documentElement.style, 'setProperty')
        await settleHomeMotion(32)

        const listenerCalls = addListener.mock.calls.filter(([type]) =>
          ['scroll', 'resize'].includes(type)
        )
        const scrollEvents = dispatchEvent.mock.calls.filter(([event]) => event.type === 'scroll')
        const isActive = lifecycle === 'active'
        expect
          .soft(listenerCalls.map(([type]) => type))
          .toEqual(isActive ? ['scroll', 'resize'] : [])
        expect.soft(scrollEvents).toHaveLength(Number(isActive))
        expect
          .soft(setRootStyle.mock.calls.some(([property]) => property === '--home-footer-opacity'))
          .toBe(isActive)
      } finally {
        wrapper.unmount()
        for (const [type, listener, options] of addListener.mock.calls) {
          window.removeEventListener(type, listener, options)
        }
        if (originalRootStyle === null) document.documentElement.removeAttribute('style')
        else document.documentElement.setAttribute('style', originalRootStyle)
      }
    }
  )

  it('restores primed tablet bubbles when the cached page is reactivated', async () => {
    setViewport(820, 1180)
    vi.stubGlobal('IntersectionObserver', vi.fn())
    const visible = ref(true)
    const wrapper = await mountHomePage(visible, { renderPostsSection: true })
    await flushPromises()
    const pageInstance = wrapper.getComponent({ name: 'HomePage' }).vm.$
    const scheduledEnhancement = mocks.scheduleTask.mock.calls.find(
      ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
    )
    expect(scheduledEnhancement).toBeTruthy()
    ;(scheduledEnhancement![0] as () => void)()
    await flushPromises()

    const deferredObserver = mocks.createVisibilityObserver.mock.calls.find(
      ([, options]) =>
        (options as { rootMargin?: string } | undefined)?.rootMargin === '35% 0% 35% 0%'
    )
    expect(deferredObserver).toBeTruthy()
    const postsElement = wrapper.get('#home-posts').element
    ;(
      deferredObserver![0] as (entries: Array<{ isIntersecting: boolean; target: Element }>) => void
    )([{ isIntersecting: true, target: postsElement }])
    await flushPromises()
    expect(wrapper.get('#home-posts').classes()).toContain('posts--revealed')

    visible.value = false
    await flushPromises()
    expect(window.document.documentElement.dataset['homeRailNavLock']).toBeUndefined()
    visible.value = true
    await flushPromises()

    expect(wrapper.getComponent({ name: 'HomePage' }).vm.$).toBe(pageInstance)
    expect(wrapper.get('#home-posts').classes()).toContain('posts--revealed')
    expect(window.document.documentElement.dataset['homeRailNavLock']).toBeUndefined()
  })

  it.each(['deactivate', 'unmount'] as const)(
    'ignores queued visibility notifications after %s',
    async (lifecycle) => {
      setViewport(1280, 900)
      vi.stubGlobal('IntersectionObserver', vi.fn())
      const visible = ref(true)
      const wrapper = await mountHomePage(visible, { renderPostsSection: true })
      await flushPromises()
      const scheduledEnhancement = mocks.scheduleTask.mock.calls.find(
        ([, options]) => (options as { delay?: number } | undefined)?.delay === 140
      )
      expect(scheduledEnhancement).toBeTruthy()
      const [runEnhancement] = scheduledEnhancement!
      ;(runEnhancement as () => void)()
      await flushPromises()
      const postsElement = wrapper.find('#home-posts').element
      const deferredObserver = mocks.createVisibilityObserver.mock.calls.find(
        ([, options]) =>
          (options as { rootMargin?: string } | undefined)?.rootMargin === '35% 0% 35% 0%'
      )
      expect(deferredObserver).toBeTruthy()
      const [notify] = deferredObserver!

      if (lifecycle === 'deactivate') {
        visible.value = false
        await flushPromises()
      } else {
        wrapper.unmount()
      }
      mocks.scheduleTask.mockClear()
      mocks.createResizeObserver.mockClear()

      ;(notify as (entries: Array<{ isIntersecting: boolean; target: Element }>) => void)([
        { isIntersecting: true, target: postsElement },
      ])
      await flushPromises()

      expect(window.document.documentElement.dataset['homeRailNavLock']).toBeUndefined()
      expect(mocks.scheduleTask).not.toHaveBeenCalled()
      expect(mocks.createResizeObserver).not.toHaveBeenCalled()
    }
  )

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
})
