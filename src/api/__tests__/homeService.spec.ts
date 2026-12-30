import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildHomepageBootstrapFallback } from '@/fallbacks/homepageBootstrapFallback'

const { mockApiClient } = vi.hoisted(() => ({
  mockApiClient: {
    get: vi.fn(),
  },
}))
const { mockGetPublicSnapshot, mockSetPublicSnapshot } = vi.hoisted(() => ({
  mockGetPublicSnapshot: vi.fn(),
  mockSetPublicSnapshot: vi.fn(),
}))

vi.mock('../client', async () => {
  const actual = await vi.importActual<typeof import('../client')>('../client')

  return {
    ...actual,
    apiClient: mockApiClient,
  }
})

vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: mockGetPublicSnapshot,
  setPublicSnapshot: mockSetPublicSnapshot,
}))

import { homeService } from '../homeService'
import type { RequestConfig } from '../client'

const buildAuthor = (overrides: Record<string, unknown> = {}) => ({
  id: 'author-1',
  display_name: 'Momo',
  username: 'momo',
  avatar_url: 'https://example.com/avatar.jpg',
  profile_url: 'https://example.com/momo',
  deep_link: '/author/author-1',
  ...overrides,
})

function mockHomeResponse(source: 'aggregate' | 'cached', payload: unknown) {
  if (source === 'cached') {
    mockGetPublicSnapshot.mockResolvedValueOnce(payload)
    mockApiClient.get.mockRejectedValueOnce(new Error('Service Unavailable'))
  } else {
    mockApiClient.get.mockResolvedValueOnce(payload)
  }
}

function mockSuccessfulSupportRequests(
  featuredItems: unknown[] = [],
  trendOverrides: Record<string, unknown> = {}
) {
  mockApiClient.get.mockRejectedValueOnce(new Error('aggregate unavailable'))
  for (const payload of [
    { items: featuredItems },
    { items: [], total: 0 },
    { items: [], total: 0 },
    {
      window: '7d',
      generated_at: '2026-03-13T12:00:00Z',
      stats: { fresh_post_count: 3, active_author_count: 2, rising_tag_count: 1 },
      tags: [],
      authors: [],
      ...trendOverrides,
    },
    { items: [], generated_at: '2026-03-13T12:00:00Z' },
    { items: [], generated_at: '2026-03-13T12:00:00Z' },
  ]) {
    mockApiClient.get.mockResolvedValueOnce(payload)
  }
}

describe('homeService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetPublicSnapshot.mockResolvedValue(undefined)
    mockSetPublicSnapshot.mockResolvedValue(undefined)
  })

  it.each(['aggregate', 'cached'] as const)(
    'drops unusable story deck IDs but keeps valid stories from the %s homepage',
    async (source) => {
      const payload = {
        ...buildHomepageBootstrapFallback(),
        story_deck: {
          items: [
            { post_id: 42 },
            { post_id: 'legacy', deep_link: '/post/legacy', published_at: '2026-03-13T10:00:00Z' },
            { post_id: '   ' },
            {},
            null,
            { post_id: 'story-2', meta: 'Author · yesterday', published_at: 1700000000 },
          ],
          total: 21,
        },
      }
      mockHomeResponse(source, payload)

      const result = await homeService.loadHomepageBootstrap()

      expect(result.source).toBe(source)
      expect(result.payload.story_deck).toMatchObject({
        items: [
          { post_id: 'legacy', deep_link: '', published_at: '2026-03-13T10:00:00Z' },
          { post_id: 'story-2', meta: 'Author · yesterday', published_at: null },
        ],
        total: 21,
      })
      expect(mockSetPublicSnapshot.mock.calls).toEqual(
        source === 'cached' ? [] : [['home/bootstrap', {}, result.payload]]
      )
    }
  )

  it('clears non-string and blank times in the standalone story deck', async () => {
    mockApiClient.get.mockResolvedValueOnce({
      items: [
        { post_id: 'one', published_at: 1700000000 },
        { post_id: 'two', published_at: '  ' },
      ],
      total: 2,
    })

    const result = await homeService.getStoryDeck()

    expect(result.payload.items).toMatchObject([
      { post_id: 'one', published_at: null },
      { post_id: 'two', published_at: null },
    ])
  })

  it('ignores a malformed story deck collection without losing the rest of the homepage', async () => {
    mockApiClient.get.mockResolvedValueOnce({
      ...buildHomepageBootstrapFallback(),
      version: 'home.v1.live',
      story_deck: { items: {} },
    })

    await expect(homeService.loadHomepageBootstrap()).resolves.toMatchObject({
      source: 'aggregate',
      payload: { version: 'home.v1.live', story_deck: { items: [], total: 0 } },
    })
  })

  it.each(['aggregate', 'cached'] as const)(
    'keeps home text and homepage hero cards usable with invalid dates and IDs (%s)',
    async (source) => {
      const payload = {
        ...buildHomepageBootstrapFallback(),
        hero: {
          editorial_card: {
            post_id: 'text',
            title: 'Editorial',
            published_at: 1700000000,
            tags: {},
          },
          spotlight: { post_id: 42, title: 'Spotlight' },
          trending_tags: [null, { name: 'tag', deep_link: ' /explore ' }],
        },
        latest_text_posts: [
          { post_id: 42 },
          { post_id: '   ' },
          { post_id: 'text', published_at: 1700000000, time_hint: 'yesterday', tags: [null] },
        ],
      }
      mockHomeResponse(source, payload)

      const result = await homeService.loadHomepageBootstrap()

      expect(result).toMatchObject({
        source,
        payload: {
          hero: {
            editorial_card: { post_id: 'text', title: 'Editorial', published_at: null, tags: [] },
            spotlight: { post_id: null, title: 'Spotlight' },
            trending_tags: [{ name: 'tag', deep_link: '/explore' }],
          },
          latest_text_posts: [
            { post_id: 'text', published_at: null, time_hint: 'yesterday', tags: [] },
          ],
        },
      })
    }
  )

  it('keeps valid homepage hero IDs and dates after trimming', async () => {
    mockApiClient.get.mockResolvedValueOnce({
      hero: {
        editorial_card: { post_id: ' ', published_at: ' 2026-03-13T10:00:00Z ' },
        spotlight: { post_id: ' story ' },
      },
    })

    const result = await homeService.getHome()

    expect(result.payload.hero).toMatchObject({
      editorial_card: { post_id: null, published_at: '2026-03-13T10:00:00Z' },
      spotlight: { post_id: 'story' },
    })
  })

  it.each(['aggregate', 'cached'] as const)(
    'uses the spotlight post link instead of a stale ID from the %s homepage',
    async (source) => {
      const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a309'
      const target = '/post/' + id + '?from=home#read'
      mockHomeResponse(source, {
        ...buildHomepageBootstrapFallback(),
        hero: {
          spotlight: {
            post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a308',
            deep_link: ' ' + target + ' ',
          },
        },
      })

      const result = await homeService.loadHomepageBootstrap()

      expect(result.source).toBe(source)
      expect(result.payload.hero.spotlight).toMatchObject({ post_id: id, deep_link: target })
    }
  )

  it('keeps the spotlight key for non-post links', async () => {
    const target = '/discussion/0195fe30-6f9d-7f31-9e6f-c9a5c478a309'
    mockApiClient.get.mockResolvedValueOnce({
      hero: { spotlight: { post_id: ' story ', deep_link: target } },
    })

    const result = await homeService.getHome()

    expect(result.payload.hero.spotlight).toMatchObject({ post_id: 'story', deep_link: target })
  })

  it('filters invalid latest text posts before composing support data', async () => {
    mockApiClient.get.mockResolvedValueOnce({
      items: [
        null,
        { post_id: 42 },
        { post_id: ' one ', published_at: 1700000000 },
        { post_id: 'two', published_at: '2026-03-13T10:00:00Z', tags: [{ name: 'tag' }] },
      ],
      total: 12,
    })

    await expect(homeService.getLatestTextPosts()).resolves.toMatchObject({
      payload: {
        items: [
          { post_id: 'one', published_at: null },
          { post_id: 'two', published_at: '2026-03-13T10:00:00Z', tags: [{ name: 'tag' }] },
        ],
        total: 12,
      },
    })
  })

  it.each(['aggregate', 'cached'] as const)(
    'normalizes related post IDs and times on the %s homepage',
    async (source) => {
      const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a301'
      const payload = {
        ...buildHomepageBootstrapFallback(),
        featured: {
          items: [
            {
              id: 'card',
              related_posts: [
                { post_id: 42, id: ' ' + postId + ' ', published_at: 1700000000 },
                { post_id: ' legacy ', id: 7, published_at: ' 2026-03-13T10:00:00Z ' },
              ],
            },
          ],
        },
      }
      mockHomeResponse(source, payload)

      const result = await homeService.loadHomepageBootstrap()

      expect(result.source).toBe(source)
      expect(result.payload.featured.items).toMatchObject([
        {
          id: 'card',
          related_posts: [
            { post_id: null, id: postId, published_at: null },
            { post_id: 'legacy', id: null, published_at: '2026-03-13T10:00:00Z' },
          ],
        },
      ])
    }
  )

  it('keeps usable featured cards when a related post or a card key is malformed', async () => {
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a302'
    mockApiClient.get.mockResolvedValueOnce({
      items: [
        null,
        { id: 42 },
        { id: '  ', related_posts: [null, { post_id: ' text ', published_at: '   ' }] },
        { id: 42, primary_cta: { target: '/post/' + postId }, related_posts: {} },
        { id: 'card', related_authors: [null, buildAuthor()] },
      ],
    })

    const result = await homeService.getFeatured()

    expect(result.payload.items).toMatchObject([
      { id: 'text', related_posts: [{ post_id: 'text', published_at: null }] },
      { id: postId, primary_cta: { target: '/post/' + postId }, related_posts: [] },
      { id: 'card', related_authors: [{ id: 'author-1' }] },
    ])
  })

  it.each(['related', 'link'] as const)(
    'builds the spotlight from a valid %s target',
    async (source) => {
      const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a303'
      mockSuccessfulSupportRequests([
        source === 'related'
          ? { id: 'card', related_posts: [{ post_id: 42, id }] }
          : { id: 'card', primary_cta: { target: '/post/' + id + '?from=home#read' } },
      ])

      const result = await homeService.loadHomepageBootstrap()

      expect(result.source).toBe('support')
      expect(result.payload.hero.spotlight?.post_id).toBe(id)
    }
  )

  it.each([
    { stats: undefined, expected: [] },
    { stats: null, expected: [] },
    {
      stats: { fresh_post_count: 0, active_author_count: -1, rising_tag_count: '2' },
      expected: [{ key: 'updates', value: 0, display_value: '0' }],
    },
  ])(
    'keeps support content when trend counts are incomplete: $stats',
    async ({ stats, expected }) => {
      mockSuccessfulSupportRequests([{ id: 'card' }], { stats })

      const result = await homeService.loadHomepageBootstrap()

      expect(result.source).toBe('support')
      expect(result.payload.featured.items).toMatchObject([{ id: 'card' }])
      expect(result.payload.hero.stats).toMatchObject(expected)
    }
  )

  it.each(['related', 'link'] as const)(
    'skips legacy keys before a valid %s ID in the support spotlight',
    async (source) => {
      const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a304'
      const linkId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a305'
      mockSuccessfulSupportRequests([
        {
          id: 'card',
          related_posts: [{ post_id: 'legacy', id: source === 'related' ? id : null }],
          primary_cta:
            source === 'related' ? null : { target: '/post/' + linkId + '?from=home#read' },
        },
      ])

      const result = await homeService.loadHomepageBootstrap()

      expect(result.source).toBe('support')
      expect(result.payload.hero.spotlight?.post_id).toBe(source === 'related' ? id : linkId)
      expect(result.payload.featured.items[0]?.related_posts?.[0]?.post_id).toBe('legacy')
    }
  )

  it('uses a bare post target when the support card has no related post', async () => {
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a310'
    mockSuccessfulSupportRequests([{ primary_cta: { target: id } }])

    const result = await homeService.loadHomepageBootstrap()

    expect(result.payload.hero.spotlight?.post_id).toBe(id)
    expect(result.payload.featured.items[0]?.id).toBe(id)
  })

  it('keeps the spotlight on the primary post when the related post is different', async () => {
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a306'
    const target = '/post/' + id + '?from=home#read'
    mockSuccessfulSupportRequests([
      {
        id: 'card',
        related_posts: [{ post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a307' }],
        primary_cta: { target },
      },
    ])

    const result = await homeService.loadHomepageBootstrap()

    expect(result.payload.hero.spotlight).toMatchObject({ post_id: id, deep_link: target })
  })

  it.each(['aggregate', 'cached'] as const)(
    'keeps usable entries in homepage sections from %s data',
    async (source) => {
      const base = buildHomepageBootstrapFallback()
      mockHomeResponse(source, {
        ...base,
        hero: { ...base.hero, stats: [null, { key: 'authors', value: 4 }] },
        portal: { items: [null, { key: 'schedule', count: 1, deep_link: ' /schedule ' }] },
        trends: {
          authors: [null, buildAuthor()],
          tags: [false, { name: 'live', deep_link: ' /explore ' }],
          schedules: [[], { id: 'schedule-1' }],
          community: [null, { discussion_id: 'discussion-1' }],
        },
      })

      const result = await homeService.loadHomepageBootstrap()

      expect(result.source).toBe(source)
      expect(mockApiClient.get).toHaveBeenCalledTimes(1)
      expect(result.payload.hero.stats).toMatchObject([{ key: 'authors', value: 4 }])
      expect(result.payload.portal.items).toMatchObject([
        { key: 'schedule', deep_link: '/schedule' },
      ])
      expect(result.payload.trends).toMatchObject({
        authors: [{ id: 'author-1' }],
        tags: [{ name: 'live', deep_link: '/explore' }],
        schedules: [{ id: 'schedule-1' }],
        community: [{ discussion_id: 'discussion-1' }],
      })
    }
  )

  it.each(['aggregate', 'cached'] as const)(
    'ignores malformed homepage collections without losing posts (%s)',
    async (source) => {
      mockHomeResponse(source, {
        ...buildHomepageBootstrapFallback(),
        hero: { stats: 'missing' },
        portal: { items: {} },
        trends: { tags: {}, authors: 'invalid', schedules: false, community: null },
        latest_text_posts: [{ post_id: 'text-1' }],
      })

      await expect(homeService.loadHomepageBootstrap()).resolves.toMatchObject({
        source,
        payload: {
          hero: { stats: [] },
          portal: { items: [] },
          trends: { tags: [], authors: [], schedules: [], community: [] },
          latest_text_posts: [{ post_id: 'text-1' }],
        },
      })
    }
  )

  it('filters malformed entries in separate homepage sections', async () => {
    mockApiClient.get
      .mockResolvedValueOnce({ tags: {}, authors: [null, buildAuthor()] })
      .mockResolvedValueOnce({ items: [null, { id: 'schedule-1' }] })
      .mockResolvedValueOnce({ items: [null, { discussion_id: 'discussion-1' }] })

    const trends = await homeService.getTrendsSummary()
    const schedules = await homeService.getScheduleHighlights()
    const community = await homeService.getCommunityHighlights()

    expect(trends.payload).toMatchObject({ tags: [], authors: [{ id: 'author-1' }] })
    expect(schedules.payload.items).toMatchObject([{ id: 'schedule-1' }])
    expect(community.payload.items).toMatchObject([{ discussion_id: 'discussion-1' }])
  })

  it('keeps a successful aggregate result when its snapshot write fails', async () => {
    const payload = { ...buildHomepageBootstrapFallback(), version: 'home.v1.live' }
    mockGetPublicSnapshot.mockResolvedValueOnce({ ...payload, version: 'home.v1.cached' })
    mockApiClient.get.mockImplementationOnce((_endpoint: string, config?: RequestConfig) => {
      config?.onResponseHeaders?.(
        new Headers({ 'X-Content-Tier': 'guest', 'X-Content-Limit': '8', ETag: '"live"' })
      )
      return Promise.resolve(payload)
    })
    mockSetPublicSnapshot.mockRejectedValueOnce(
      new DOMException('Data could not be cloned', 'DataCloneError')
    )

    const result = await homeService.loadHomepageBootstrap()

    expect(result).toMatchObject({
      payload: { version: 'home.v1.live' },
      visibility: { tier: 'guest', limit: 8 },
      etag: '"live"',
      source: 'aggregate',
      reason: null,
    })
    expect(mockApiClient.get).toHaveBeenCalledOnce()
    expect(mockSetPublicSnapshot).toHaveBeenCalledExactlyOnceWith(
      'home/bootstrap',
      {},
      result.payload
    )
  })

  it('keeps successful support data when its snapshot write fails', async () => {
    mockSuccessfulSupportRequests()
    mockSetPublicSnapshot.mockRejectedValueOnce(
      new DOMException('Data could not be cloned', 'DataCloneError')
    )

    const result = await homeService.loadHomepageBootstrap()

    expect(result).toMatchObject({
      payload: {
        generated_at: '2026-03-13T12:00:00Z',
        hero: { stats: [{ value: 3 }, { value: 2 }, { value: 1 }] },
      },
      source: 'support',
      reason: null,
    })
    expect(mockApiClient.get).toHaveBeenCalledTimes(7)
    expect(mockSetPublicSnapshot).toHaveBeenCalledExactlyOnceWith(
      'home/bootstrap',
      {},
      result.payload
    )
  })

  it.each([
    ['aggregate', 'resolved'],
    ['aggregate', 'rejected'],
    ['support', 'resolved'],
    ['support', 'rejected'],
  ] as const)(
    'propagates cancellation while the %s snapshot write is %s',
    async (source, writeResult) => {
      if (source === 'aggregate') {
        mockApiClient.get.mockResolvedValueOnce(buildHomepageBootstrapFallback())
      } else {
        mockSuccessfulSupportRequests()
      }
      const pendingWrite = Promise.withResolvers<void>()
      const writeStarted = Promise.withResolvers<void>()
      mockSetPublicSnapshot.mockImplementationOnce(() => {
        writeStarted.resolve()
        return pendingWrite.promise
      })
      const controller = new AbortController()
      const request = homeService.loadHomepageBootstrap({ signal: controller.signal })
      await writeStarted.promise

      const reason = new DOMException('Request cancelled', 'AbortError')
      controller.abort(reason)
      if (writeResult === 'resolved') pendingWrite.resolve()
      else pendingWrite.reject(new Error('snapshot write failed'))

      await expect(request).rejects.toBe(reason)
      expect(mockApiClient.get).toHaveBeenCalledTimes(source === 'aggregate' ? 1 : 7)
      expect(mockSetPublicSnapshot).toHaveBeenCalledOnce()
    }
  )

  it('normalizes aggregate preview and community trend payloads', async () => {
    mockApiClient.get.mockResolvedValueOnce({
      version: 'home.v1',
      generated_at: '2026-03-13T12:00:00Z',
      hero: {
        editorial_card: null,
        spotlight: null,
        stats: [],
        trending_tags: [],
      },
      portal: {
        items: [
          {
            key: 'recommend',
            title: 'Featured',
            description: 'Featured stories',
            count: 1,
            display_count: '1',
            icon: 'sparkles',
            accent: 'mist',
            deep_link: '/explore',
          },
          {
            key: 'authors',
            title: 'Authors',
            description: 'Active authors',
            count: 1,
            display_count: '1',
            icon: 'users',
            accent: 'ocean',
            deep_link: '/authors',
          },
          {
            key: 'schedule',
            title: 'Schedule',
            description: 'Upcoming moments',
            count: 1,
            display_count: '1',
            icon: 'calendar',
            accent: 'gold',
            deep_link: '/schedule',
            preview: {
              title: 'Birthday stream',
              summary: 'Starts soon',
              meta: 'Mar 14 · 13:30',
              deep_link: ' /schedule/live-1 ',
              author: {
                ...buildAuthor({
                  id: 'author-2',
                  display_name: 'Schedule Host',
                  deep_link: ' /author/author-2 ',
                }),
              },
              image: {
                url: '/api/v1/media/schedule-1/thumbnail?size=medium',
                width: 1920,
                height: 1080,
                thumbnail_url: '/api/v1/media/schedule-1/thumbnail?size=small',
                alt: 'Schedule preview',
              },
            },
          },
          {
            key: 'community',
            title: 'Community',
            description: 'Recent discussions',
            count: 1,
            display_count: '1',
            icon: 'message-circle',
            accent: 'coral',
            deep_link: '/community',
            preview: {
              title: 'Discuss the live',
              summary: 'Share your reactions',
              meta: '12 comments · 1h ago',
              deep_link: ' /discussion/discussion-1 ',
              author: ' Community Lead ',
              image: null,
            },
          },
        ],
      },
      featured: { items: [] },
      trends: {
        authors: [],
        tags: [],
        schedules: [],
        community: [
          {
            discussion_id: 'discussion-1',
            title: 'Discuss the live',
            excerpt: 'Share your reactions',
            comment_count: 12,
            participant_count: 5,
            updated_at: '2026-03-13T11:30:00Z',
            deep_link: ' /discussion/discussion-1 ',
            author: {
              ...buildAuthor({
                id: 'author-3',
                display_name: 'Community Host',
                deep_link: ' /author/author-3 ',
              }),
            },
          },
        ],
      },
      latest_text_posts: [],
      story_deck: {
        items: [],
        total: 0,
      },
    })

    const result = await homeService.getHome()
    const scheduleItem = result.payload.portal.items.find((item) => item.key === 'schedule')
    const communityItem = result.payload.portal.items.find((item) => item.key === 'community')

    expect(scheduleItem?.preview).toEqual(
      expect.objectContaining({
        title: 'Birthday stream',
        deep_link: '/schedule/live-1',
        author: expect.objectContaining({
          display_name: 'Schedule Host',
          deep_link: '/author/author-2',
        }),
        image: expect.objectContaining({
          url: '/api/v1/media/schedule-1/thumbnail?size=medium',
        }),
      })
    )

    expect(communityItem?.preview).toEqual(
      expect.objectContaining({
        title: 'Discuss the live',
        deep_link: '/discussion/discussion-1',
        author: 'Community Lead',
      })
    )

    expect(result.payload.trends.community).toEqual([
      expect.objectContaining({
        discussion_id: 'discussion-1',
        deep_link: '/discussion/discussion-1',
        author: expect.objectContaining({
          display_name: 'Community Host',
          deep_link: '/author/author-3',
        }),
      }),
    ])
  })

  it('builds support bootstrap data with schedule and community trends when aggregate fails', async () => {
    mockApiClient.get
      .mockRejectedValueOnce(new Error('aggregate unavailable'))
      .mockResolvedValueOnce({
        items: [],
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
      })
      .mockResolvedValueOnce({
        items: [
          {
            rank: 1,
            post_id: 'post-1',
            excerpt: 'Hello world',
            author: buildAuthor(),
            published_at: '2026-03-13T10:00:00Z',
            time_hint: '2h ago',
            tags: [],
            deep_link: '/post/post-1',
          },
        ],
        total: 1,
      })
      .mockResolvedValueOnce({
        window: '7d',
        generated_at: '2026-03-13T12:00:00Z',
        stats: {
          fresh_post_count: 1,
          active_author_count: 1,
          rising_tag_count: 0,
        },
        tags: [],
        authors: [],
      })
      .mockResolvedValueOnce({
        generated_at: '2026-03-13T12:00:00Z',
        items: [
          {
            id: 'schedule-1',
            title: 'Live stream',
            category: 'live',
            start_date: '2026-03-14T13:30:00Z',
            end_date: null,
            is_all_day: false,
            author: buildAuthor({
              id: 'author-2',
              display_name: 'Schedule Host',
              deep_link: '/author/author-2',
            }),
            badge: 'LIVE',
            deep_link: '/schedule/schedule-1',
          },
        ],
      })
      .mockResolvedValueOnce({
        generated_at: '2026-03-13T12:00:00Z',
        items: [
          {
            discussion_id: 'discussion-1',
            title: 'After talk',
            excerpt: 'Discuss the stream',
            comment_count: 8,
            participant_count: 3,
            updated_at: '2026-03-13T11:45:00Z',
            deep_link: '/discussion/discussion-1',
            author: buildAuthor({
              id: 'author-3',
              display_name: 'Forum Host',
              deep_link: '/author/author-3',
            }),
          },
        ],
      })

    const result = await homeService.loadHomepageBootstrap()

    expect(result.source).toBe('support')
    expect(mockSetPublicSnapshot).toHaveBeenCalledTimes(1)
    expect(result.payload.portal.items.find((item) => item.key === 'schedule')?.count).toBe(1)
    expect(result.payload.portal.items.find((item) => item.key === 'community')?.count).toBe(1)
    expect(result.payload.trends.schedules).toEqual([
      expect.objectContaining({
        id: 'schedule-1',
        deep_link: '/schedule/schedule-1',
      }),
    ])
    expect(result.payload.trends.community).toEqual([
      expect.objectContaining({
        discussion_id: 'discussion-1',
        title: 'After talk',
        author: expect.objectContaining({
          display_name: 'Forum Host',
          deep_link: '/author/author-3',
        }),
      }),
    ])
  })

  it('prefers cached homepage snapshots before static fallback when live data is unavailable', async () => {
    const cachedPayload = {
      ...buildHomepageBootstrapFallback(),
      version: 'home.v1.cached',
    }
    mockGetPublicSnapshot.mockResolvedValueOnce(cachedPayload)
    mockApiClient.get.mockRejectedValueOnce(new Error('aggregate unavailable'))

    const result = await homeService.loadHomepageBootstrap()

    expect(result.source).toBe('cached')
    expect(result.payload.version).toBe('home.v1.cached')
  })

  it('stops homepage bootstrap before reading cache when the request is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(
      homeService.loadHomepageBootstrap({ signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(mockGetPublicSnapshot).not.toHaveBeenCalled()
    expect(mockApiClient.get).not.toHaveBeenCalled()
  })

  it('does not start support requests after the aggregate request is aborted', async () => {
    const controller = new AbortController()
    mockApiClient.get.mockImplementationOnce(() => {
      controller.abort()
      return Promise.reject(controller.signal.reason)
    })

    await expect(
      homeService.loadHomepageBootstrap({ signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(mockApiClient.get).toHaveBeenCalledOnce()
    expect(mockSetPublicSnapshot).not.toHaveBeenCalled()
  })

  it('propagates cancellation while loading homepage support data', async () => {
    const controller = new AbortController()
    let requestCount = 0
    mockGetPublicSnapshot.mockResolvedValueOnce(buildHomepageBootstrapFallback())
    mockApiClient.get.mockImplementation(() => {
      requestCount += 1
      if (requestCount === 1) return Promise.reject(new Error('aggregate unavailable'))

      controller.abort()
      return Promise.reject(controller.signal.reason)
    })

    await expect(
      homeService.loadHomepageBootstrap({ signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(mockApiClient.get).toHaveBeenCalledTimes(7)
    expect(mockSetPublicSnapshot).not.toHaveBeenCalled()
  })

  it('drops retired v4 post deep links from home payloads while preserving non-post links', async () => {
    const retiredPostId = 'dd8173a9-7ecc-4ecb-a362-0286d0eee53c'
    const validAuthorId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a001'
    mockApiClient.get.mockResolvedValueOnce({
      version: 'home.v1',
      generated_at: '2026-03-13T12:00:00Z',
      hero: {
        editorial_card: {
          post_id: retiredPostId,
          title: 'Retired Post',
          text: 'Legacy post still referenced',
          author: buildAuthor(),
          tags: [],
          deep_link: `/post/${retiredPostId}`,
        },
        spotlight: {
          post_id: retiredPostId,
          title: 'Legacy Spotlight',
          summary: 'Should be blocked',
          author: buildAuthor(),
          primary_tag: null,
          image: null,
          deep_link: `/post/${retiredPostId}`,
        },
        stats: [],
        trending_tags: [],
      },
      portal: {
        items: [
          {
            key: 'community',
            title: 'Community',
            description: 'Recent discussions',
            count: 1,
            display_count: '1',
            icon: 'message-circle',
            accent: 'coral',
            deep_link: '/community',
            preview: {
              title: 'Safe discussion',
              summary: 'Still allowed',
              meta: '1h ago',
              deep_link: '/discussion/discussion-1',
              author: {
                ...buildAuthor({
                  id: validAuthorId,
                  deep_link: `/author/${validAuthorId}`,
                }),
              },
            },
          },
        ],
      },
      featured: {
        items: [
          {
            id: 'feature-1',
            kind: 'hero',
            kicker: 'Legacy',
            title: 'Legacy Feature',
            subtitle: 'Should drop post links',
            summary: 'summary',
            primary_cta: {
              label: 'Open post',
              type: 'post',
              target: `/post/${retiredPostId}`,
            },
            secondary_cta: {
              label: 'Open author',
              type: 'author',
              target: `/author/${validAuthorId}`,
            },
            related_posts: [
              {
                id: retiredPostId,
                post_id: retiredPostId,
                title: 'Retired related post',
                deep_link: `/post/${retiredPostId}`,
              },
            ],
            related_authors: [],
          },
        ],
      },
      trends: {
        authors: [],
        tags: [],
        schedules: [],
        community: [],
      },
      latest_text_posts: [
        {
          rank: 1,
          post_id: retiredPostId,
          excerpt: 'Legacy post excerpt',
          author: buildAuthor(),
          tags: [],
          deep_link: `/post/${retiredPostId}`,
        },
      ],
      story_deck: {
        items: [
          {
            rank: 1,
            post_id: retiredPostId,
            eyebrow: 'Legacy',
            title: 'Legacy deck post',
            summary: 'Should not stay routable',
            author: buildAuthor(),
            deep_link: `/post/${retiredPostId}`,
          },
        ],
        total: 1,
      },
    })

    const result = await homeService.getHome()

    expect(result.payload.hero.editorial_card?.deep_link).toBe('')
    expect(result.payload.hero.spotlight?.deep_link).toBe('')
    expect(result.payload.featured.items[0]?.primary_cta?.target).toBe('')
    expect(result.payload.featured.items[0]?.secondary_cta?.target).toBe(`/author/${validAuthorId}`)
    expect(result.payload.featured.items[0]?.related_posts?.[0]?.deep_link).toBe('')
    expect(result.payload.latest_text_posts[0]?.deep_link).toBe('')
    expect(result.payload.story_deck.items[0]?.deep_link).toBe('')
    expect(result.payload.portal.items[0]?.preview?.deep_link).toBe('/discussion/discussion-1')
  })
})
