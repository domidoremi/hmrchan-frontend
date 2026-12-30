import { ApiError, apiClient, type RequestConfig } from './client'
import {
  DEFAULT_PUBLIC_VISIBILITY_SCOPE,
  readPublicVisibilityHeaders,
  type PublicVisibilityScope,
} from './publicVisibility'
import { isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
import { getContractResourceId } from '@/utils/contractResourceId'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'

let homepageBootstrapFallbackPromise: Promise<HomeAggregateResponse> | null = null

async function loadHomepageBootstrapFallback(): Promise<HomeAggregateResponse> {
  if (!homepageBootstrapFallbackPromise) {
    homepageBootstrapFallbackPromise = import('@/fallbacks/homepageBootstrapFallback').then(
      ({ buildHomepageBootstrapFallback }) => buildHomepageBootstrapFallback()
    )
  }

  return homepageBootstrapFallbackPromise
}

export interface HomeImageAsset {
  url?: string | null
  width: number | null
  height: number | null
  media_id?: string | null
  media_type?: string | null
  stream_url?: string | null
  thumbnail_url?: string | null
  alt: string
}

export interface HomeAuthorBrief {
  id: string | null
  display_name: string
  username: string | null
  avatar_url: string | null
  profile_url: string | null
  deep_link: string
  is_verified?: boolean | null
}

export interface HomeTagBrief {
  name: string
  display_text: string
  post_count?: number
  growth_rate?: number | null
  deep_link: string
}

export interface HomeHeroStat {
  key: string
  label: string
  value: number
  display_value: string
  hint: string
}

export interface HomeEditorialCard {
  post_id: string | null
  title: string | null
  text: string | null
  author: HomeAuthorBrief | null
  published_at?: string | null
  time_hint?: string | null
  tags: HomeTagBrief[]
  deep_link: string
}

export interface HomeHeroSpotlight {
  post_id: string | null
  title: string | null
  summary: string | null
  author: HomeAuthorBrief | null
  primary_tag?: HomeTagBrief | null
  image?: HomeImageAsset | null
  deep_link: string
}

export type HomePortalPreviewAuthor = HomeAuthorBrief | string | null

export interface HomePortalPreview {
  title: string
  summary: string
  meta: string
  deep_link: string
  author?: HomePortalPreviewAuthor
  image?: HomeImageAsset | null
}

export interface HomePortalItem {
  key: string
  title: string
  description: string
  count: number
  display_count: string
  icon: string
  accent: string
  deep_link: string
  preview?: HomePortalPreview | null
}

export interface HomeFeaturedAction {
  label: string
  type: string
  target: string
  tracking_key?: string | null
}

export interface HomeFeaturedRelatedPost {
  id?: string | null
  post_id?: string | null
  title?: string | null
  summary?: string | null
  excerpt?: string | null
  image?: HomeImageAsset | null
  cover?: HomeImageAsset | null
  thumbnail?: HomeImageAsset | null
  author?: HomeAuthorBrief | null
  content_type?: string | null
  platform?: string | null
  tags?: HomeTagBrief[]
  metrics?: {
    comment_count?: number | null
    like_count?: number | null
    share_count?: number | null
    view_count?: number | null
  } | null
  published_at?: string | null
  meta?: string | null
  deep_link?: string | null
}

export interface HomeFeaturedItem {
  id: string
  kind: string
  kicker: string
  title: string
  subtitle: string
  summary: string
  cover?: HomeImageAsset | null
  accent?: string | null
  primary_cta?: HomeFeaturedAction | null
  secondary_cta?: HomeFeaturedAction | null
  related_posts?: HomeFeaturedRelatedPost[]
  related_authors?: HomeAuthorBrief[]
}

export interface HomeLatestTextPostItem {
  rank: number
  post_id: string
  excerpt: string
  author: HomeAuthorBrief | null
  published_at?: string | null
  time_hint?: string | null
  tags: HomeTagBrief[]
  deep_link: string
}

export interface TrendsSummaryStats {
  fresh_post_count: number
  active_author_count: number
  rising_tag_count: number
}

export interface TrendsSummaryAuthor {
  id: string | null
  display_name: string
  avatar_url: string | null
  post_count: number
  engagement_score: number
  deep_link: string
}

export interface TrendsSummaryResponse {
  window: '24h' | '7d' | '30d' | string
  generated_at: string
  stats: TrendsSummaryStats
  tags: HomeTagBrief[]
  authors: TrendsSummaryAuthor[]
}

export interface HomeStoryDeckItem {
  rank: number
  post_id: string
  eyebrow: string
  title: string
  summary: string
  image?: HomeImageAsset | null
  author: HomeAuthorBrief | null
  published_at?: string | null
  meta?: string | null
  deep_link: string
}

export interface HomeScheduleHighlight {
  id: string
  title: string
  category: 'live' | 'media' | 'birth' | 'other' | string
  start_date: string
  end_date?: string | null
  is_all_day: boolean
  author: HomeAuthorBrief | null
  badge?: string | null
  deep_link: string
}

export interface HomeCommunityHighlight {
  discussion_id: string
  title: string
  excerpt: string
  comment_count: number
  participant_count: number
  updated_at: string
  deep_link: string
  author?: HomeAuthorBrief | null
}

export interface HomeAggregateResponse {
  version: string
  generated_at: string
  ttl_seconds?: number
  hero: {
    editorial_card: HomeEditorialCard | null
    spotlight: HomeHeroSpotlight | null
    stats: HomeHeroStat[]
    trending_tags: HomeTagBrief[]
  }
  portal: {
    items: HomePortalItem[]
  }
  featured: {
    items: HomeFeaturedItem[]
  }
  trends: {
    authors: TrendsSummaryAuthor[]
    tags: HomeTagBrief[]
    schedules: HomeScheduleHighlight[]
    community: HomeCommunityHighlight[]
  }
  latest_text_posts: HomeLatestTextPostItem[]
  story_deck: {
    items: HomeStoryDeckItem[]
    total: number
  }
}

export interface HomeFeaturedResponse {
  items: HomeFeaturedItem[]
}

export interface HomeStoryDeckResponse {
  items: HomeStoryDeckItem[]
  total: number
}

export interface HomeLatestTextPostsResponse {
  items: HomeLatestTextPostItem[]
  total: number
}

export interface HomeScheduleHighlightsResponse {
  items: HomeScheduleHighlight[]
  generated_at: string
}

export interface HomeCommunityHighlightsResponse {
  items: HomeCommunityHighlight[]
  generated_at: string
}

export interface HomeApiResult<T> {
  payload: T
  visibility: PublicVisibilityScope
  etag: string | null
}

export interface HomeBootstrapResult extends HomeApiResult<HomeAggregateResponse> {
  source: 'aggregate' | 'support' | 'cached' | 'fallback'
  reason?: string | null
}

const HOME_BOOTSTRAP_SNAPSHOT_SCOPE = 'home/bootstrap'

function collectHomeHeaders(config?: RequestConfig) {
  const meta = {
    visibility: DEFAULT_PUBLIC_VISIBILITY_SCOPE,
    etag: null as string | null,
  }

  return {
    meta,
    onResponseHeaders(headers: Headers) {
      meta.visibility = readPublicVisibilityHeaders(headers)
      meta.etag = headers.get('ETag')
      config?.onResponseHeaders?.(headers)
    },
  }
}

function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const query = new URLSearchParams()

  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue
    query.set(key, String(value))
  }

  const serialized = query.toString()
  return serialized ? `?${serialized}` : ''
}

const HOME_POST_LINK = /^\/post\/([^/?#]+)(.*)$/

function normalizeHomeLink(link: string | null | undefined): string {
  const value = String(link ?? '').trim()
  if (!value) return ''
  if (value.startsWith('/post/')) {
    const parsed = value.match(HOME_POST_LINK)
    if (!parsed) return ''
    const publicPostId = getContractResourceId(parsed[1])
    return publicPostId ? `/post/${publicPostId}${parsed[2] ?? ''}` : ''
  }
  if (value.startsWith('/discussion/')) {
    return value
  }
  return value
}

function normalizeAuthorBrief(author: HomeAuthorBrief | null | undefined): HomeAuthorBrief | null {
  if (!author) return null
  return {
    ...author,
    deep_link: normalizeHomeLink(author.deep_link),
  }
}

function normalizeTagBrief(tag: HomeTagBrief): HomeTagBrief {
  return {
    ...tag,
    deep_link: normalizeHomeLink(tag.deep_link),
  }
}

function objectItems<T extends object>(items: T[] | undefined): T[] {
  if (!Array.isArray(items)) return []
  return items.filter((item) => item !== null && typeof item === 'object' && !Array.isArray(item))
}

function normalizeTagList(tags: HomeTagBrief[] | undefined): HomeTagBrief[] {
  return objectItems(tags).map(normalizeTagBrief)
}

function normalizeImageAsset(image: HomeImageAsset | null | undefined): HomeImageAsset | null {
  if (!image) return null
  return { ...image }
}

function normalizePortalPreviewAuthor(
  author: HomePortalPreviewAuthor | undefined
): HomePortalPreviewAuthor {
  if (!author) return null
  if (typeof author === 'string') {
    const value = author.trim()
    return value || null
  }
  return normalizeAuthorBrief(author)
}

function normalizePortalPreview(
  preview: HomePortalPreview | null | undefined
): HomePortalPreview | null {
  if (!preview) return null
  return {
    ...preview,
    author: normalizePortalPreviewAuthor(preview.author),
    image: normalizeImageAsset(preview.image),
    deep_link: normalizeHomeLink(preview.deep_link),
  }
}

function normalizeFeaturedAction(action: HomeFeaturedAction | null | undefined) {
  return action ? { ...action, target: normalizeHomeLink(action.target) } : null
}

function featuredActionPostId(action: HomeFeaturedAction | null | undefined): string | null {
  const target = action?.target
  return getContractResourceId(target?.match(HOME_POST_LINK)?.[1] ?? target?.split(/[?#]/, 1)[0])
}

function normalizeFeaturedPost(post: HomeFeaturedRelatedPost): HomeFeaturedRelatedPost {
  return {
    ...post,
    post_id: nonEmptyString(post.post_id),
    id: nonEmptyString(post.id),
    published_at: nonEmptyString(post.published_at),
    author: normalizeAuthorBrief(post.author),
    deep_link: normalizeHomeLink(post.deep_link),
    image: normalizeImageAsset(post.image),
    cover: normalizeImageAsset(post.cover),
    thumbnail: normalizeImageAsset(post.thumbnail),
  }
}

function normalizeFeaturedItem(item: HomeFeaturedItem): HomeFeaturedItem | null {
  const primary = normalizeFeaturedAction(item.primary_cta)
  const posts = objectItems(item.related_posts).map(normalizeFeaturedPost)
  const id =
    nonEmptyString(item.id) ?? posts[0]?.post_id ?? posts[0]?.id ?? featuredActionPostId(primary)
  if (!id) return null
  return {
    ...item,
    id,
    cover: normalizeImageAsset(item.cover),
    primary_cta: primary,
    secondary_cta: normalizeFeaturedAction(item.secondary_cta),
    related_posts: posts,
    related_authors: objectItems(item.related_authors)
      .map(normalizeAuthorBrief)
      .filter((author) => author !== null),
  }
}

function normalizeFeaturedItems(items: HomeFeaturedItem[] | undefined): HomeFeaturedItem[] {
  return objectItems(items)
    .map(normalizeFeaturedItem)
    .filter((item) => item !== null)
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null
}

function normalizeHomePosts<T extends HomeStoryDeckItem | HomeLatestTextPostItem>(
  items: T[] | undefined,
  fields: (item: T) => Partial<T>
): T[] {
  if (!Array.isArray(items)) return []
  const posts: T[] = []
  for (const item of items) {
    const postId = nonEmptyString(item?.post_id)
    if (!postId) continue
    posts.push({
      ...item,
      ...fields(item),
      post_id: postId,
      published_at: nonEmptyString(item.published_at),
      author: normalizeAuthorBrief(item.author),
      deep_link: normalizeHomeLink(item.deep_link),
    })
  }
  return posts
}

function normalizeStoryDeck(deck: HomeStoryDeckResponse | undefined): HomeStoryDeckResponse {
  return {
    items: normalizeHomePosts(deck?.items, (item) => ({ image: normalizeImageAsset(item.image) })),
    total: deck?.total ?? 0,
  }
}

function normalizeLatestTextPosts(
  items: HomeLatestTextPostItem[] | undefined
): HomeLatestTextPostItem[] {
  return normalizeHomePosts(items, (item) => ({ tags: normalizeTagList(item.tags) }))
}

function normalizeScheduleHighlight(item: HomeScheduleHighlight): HomeScheduleHighlight {
  return {
    ...item,
    author: normalizeAuthorBrief(item.author),
    deep_link: normalizeHomeLink(item.deep_link),
  }
}

function normalizeCommunityHighlight(item: HomeCommunityHighlight): HomeCommunityHighlight {
  return {
    ...item,
    author: normalizeAuthorBrief(item.author),
    deep_link: normalizeHomeLink(item.deep_link),
  }
}

function normalizeHomeHero(
  hero: HomeAggregateResponse['hero'] | undefined
): HomeAggregateResponse['hero'] {
  const editorialCard = hero?.editorial_card
  const spotlight = hero?.spotlight
  const spotlightLink = normalizeHomeLink(spotlight?.deep_link)
  return {
    editorial_card: editorialCard
      ? {
          ...editorialCard,
          post_id: nonEmptyString(editorialCard.post_id),
          published_at: nonEmptyString(editorialCard.published_at),
          author: normalizeAuthorBrief(editorialCard.author),
          tags: normalizeTagList(editorialCard.tags),
          deep_link: normalizeHomeLink(editorialCard.deep_link),
        }
      : null,
    spotlight: spotlight
      ? {
          ...spotlight,
          post_id: spotlightLink.match(HOME_POST_LINK)?.[1] ?? nonEmptyString(spotlight.post_id),
          author: normalizeAuthorBrief(spotlight.author),
          primary_tag:
            spotlight.primary_tag && typeof spotlight.primary_tag === 'object'
              ? normalizeTagBrief(spotlight.primary_tag)
              : null,
          image: normalizeImageAsset(spotlight.image),
          deep_link: spotlightLink,
        }
      : null,
    stats: objectItems(hero?.stats),
    trending_tags: normalizeTagList(hero?.trending_tags),
  }
}

function normalizeTrendAuthors(authors: TrendsSummaryAuthor[] | undefined): TrendsSummaryAuthor[] {
  return objectItems(authors).map((author) => ({
    ...author,
    deep_link: normalizeHomeLink(author.deep_link),
  }))
}

function normalizeAggregate(payload: HomeAggregateResponse): HomeAggregateResponse {
  return {
    ...payload,
    hero: normalizeHomeHero(payload.hero),
    featured: { items: normalizeFeaturedItems(payload.featured?.items) },
    latest_text_posts: normalizeLatestTextPosts(payload.latest_text_posts),
    story_deck: normalizeStoryDeck(payload.story_deck),
    portal: {
      items: objectItems(payload.portal?.items).map((item) => ({
        ...item,
        deep_link: normalizeHomeLink(item.deep_link),
        preview: normalizePortalPreview(item.preview),
      })),
    },
    trends: {
      authors: normalizeTrendAuthors(payload.trends?.authors),
      tags: normalizeTagList(payload.trends?.tags),
      schedules: objectItems(payload.trends?.schedules).map(normalizeScheduleHighlight),
      community: objectItems(payload.trends?.community).map(normalizeCommunityHighlight),
    },
  }
}

function getPrimaryFeaturedAuthor(
  item: HomeFeaturedItem | null | undefined
): HomeAuthorBrief | null {
  if (!item) return null
  return item.related_authors?.[0] ?? item.related_posts?.[0]?.author ?? null
}

function buildPortalItems(data: {
  featured: HomeFeaturedResponse
  trends: TrendsSummaryResponse
  schedules: HomeScheduleHighlightsResponse
  community: HomeCommunityHighlightsResponse
}): HomePortalItem[] {
  const featuredCount = data.featured.items.length
  const authorCount = data.trends.authors.length
  const scheduleCount = data.schedules.items.length
  const communityCount = data.community.items.length

  return [
    {
      key: 'recommend',
      title: 'Featured',
      description: 'Curated full-screen stories for the homepage',
      count: featuredCount,
      display_count: String(featuredCount),
      icon: 'sparkles',
      accent: 'mist',
      deep_link: '/explore',
    },
    {
      key: 'authors',
      title: 'Authors',
      description: 'Active creators from the current public content window',
      count: authorCount,
      display_count: String(authorCount),
      icon: 'users',
      accent: 'sky',
      deep_link: '/authors',
    },
    {
      key: 'schedule',
      title: 'Schedule',
      description: 'Upcoming published events that are already safe for public browse',
      count: scheduleCount,
      display_count: String(scheduleCount),
      icon: 'calendar',
      accent: 'sun',
      deep_link: '/schedule',
    },
    {
      key: 'community',
      title: 'Community',
      description: 'Discussions bubbling up from the latest public conversations',
      count: communityCount,
      display_count: String(communityCount),
      icon: 'message-circle',
      accent: 'mint',
      deep_link: '/community',
    },
  ]
}

function buildSupportStats(stats: TrendsSummaryStats | undefined): HomeHeroStat[] {
  if (!stats) return []
  return [
    {
      key: 'updates',
      label: 'Updates',
      value: stats.fresh_post_count,
      hint: 'fresh posts in this window',
    },
    {
      key: 'authors',
      label: 'Authors',
      value: stats.active_author_count,
      hint: 'active authors in this window',
    },
    {
      key: 'tags',
      label: 'Tags',
      value: stats.rising_tag_count,
      hint: 'rising tags in this window',
    },
  ]
    .filter(({ value }) => Number.isSafeInteger(value) && value >= 0)
    .map((stat) => ({ ...stat, display_value: String(stat.value) }))
}

function buildAggregateFromSupport(data: {
  featured: HomeFeaturedResponse
  storyDeck: HomeStoryDeckResponse
  latestTextPosts: HomeLatestTextPostsResponse
  trends: TrendsSummaryResponse
  schedules: HomeScheduleHighlightsResponse
  community: HomeCommunityHighlightsResponse
}): HomeAggregateResponse {
  const editorial = data.latestTextPosts.items[0] ?? null
  const spotlight = data.featured.items[0] ?? null
  const relatedPost = spotlight?.related_posts?.[0]

  return normalizeAggregate({
    version: 'home.v1',
    generated_at:
      data.trends.generated_at ||
      data.schedules.generated_at ||
      data.community.generated_at ||
      new Date().toISOString(),
    ttl_seconds: 60,
    hero: {
      editorial_card: editorial
        ? {
            post_id: getContractResourceId(editorial.post_id),
            title: editorial.author?.display_name || editorial.excerpt,
            text: editorial.excerpt,
            author: editorial.author,
            published_at: editorial.published_at ?? null,
            time_hint: editorial.time_hint ?? null,
            tags: editorial.tags ?? [],
            deep_link: editorial.deep_link,
          }
        : null,
      spotlight: spotlight
        ? {
            post_id:
              featuredActionPostId(spotlight.primary_cta) ??
              getContractResourceId(relatedPost?.post_id) ??
              getContractResourceId(relatedPost?.id),
            title: spotlight.title,
            summary: spotlight.summary || spotlight.subtitle,
            author: getPrimaryFeaturedAuthor(spotlight),
            primary_tag: null,
            image: spotlight.cover ?? null,
            deep_link: spotlight.primary_cta?.target ?? '',
          }
        : null,
      stats: buildSupportStats(data.trends.stats),
      trending_tags: data.trends.tags ?? [],
    },
    portal: {
      items: buildPortalItems({
        featured: data.featured,
        trends: data.trends,
        schedules: data.schedules,
        community: data.community,
      }),
    },
    featured: data.featured,
    trends: {
      authors: data.trends.authors,
      tags: data.trends.tags,
      schedules: data.schedules.items,
      community: data.community.items,
    },
    latest_text_posts: data.latestTextPosts.items,
    story_deck: data.storyDeck,
  })
}

async function getWithMeta<T>(endpoint: string, config?: RequestConfig): Promise<HomeApiResult<T>> {
  const { meta, onResponseHeaders } = collectHomeHeaders(config)
  const payload = await apiClient.get<T>(endpoint, {
    ...config,
    onResponseHeaders,
  })

  return {
    payload,
    visibility: meta.visibility,
    etag: meta.etag,
  }
}

function resolveBootstrapFallbackReason(error: unknown): string | null {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return null
}

export const homeService = {
  async getHome(config?: RequestConfig): Promise<HomeApiResult<HomeAggregateResponse>> {
    const result = await getWithMeta<HomeAggregateResponse>('/home', config)
    return {
      ...result,
      payload: normalizeAggregate(result.payload),
    }
  },

  async getFeatured(
    limit = 4,
    config?: RequestConfig
  ): Promise<HomeApiResult<HomeFeaturedResponse>> {
    const result = await getWithMeta<HomeFeaturedResponse>(
      `/home/featured${buildQuery({ limit })}`,
      config
    )
    return {
      ...result,
      payload: {
        items: normalizeFeaturedItems(result.payload.items),
      },
    }
  },

  async getStoryDeck(
    limit = 5,
    config?: RequestConfig
  ): Promise<HomeApiResult<HomeStoryDeckResponse>> {
    const result = await getWithMeta<HomeStoryDeckResponse>(
      `/home/story-deck${buildQuery({ limit })}`,
      config
    )
    return {
      ...result,
      payload: normalizeStoryDeck(result.payload),
    }
  },

  async getLatestTextPosts(
    limit = 10,
    config?: RequestConfig
  ): Promise<HomeApiResult<HomeLatestTextPostsResponse>> {
    const result = await getWithMeta<HomeLatestTextPostsResponse>(
      `/posts/text/latest${buildQuery({ limit })}`,
      config
    )
    return {
      ...result,
      payload: {
        items: normalizeLatestTextPosts(result.payload.items),
        total: result.payload.total ?? 0,
      },
    }
  },

  async getTrendsSummary(
    window = '7d',
    config?: RequestConfig
  ): Promise<HomeApiResult<TrendsSummaryResponse>> {
    const result = await getWithMeta<TrendsSummaryResponse>(
      `/trends/summary${buildQuery({ window })}`,
      config
    )
    return {
      ...result,
      payload: {
        ...result.payload,
        tags: normalizeTagList(result.payload.tags),
        authors: normalizeTrendAuthors(result.payload.authors),
      },
    }
  },

  async getScheduleHighlights(
    limit = 6,
    config?: RequestConfig
  ): Promise<HomeApiResult<HomeScheduleHighlightsResponse>> {
    const result = await getWithMeta<HomeScheduleHighlightsResponse>(
      `/schedules/highlights${buildQuery({ limit })}`,
      config
    )
    return {
      ...result,
      payload: {
        ...result.payload,
        items: objectItems(result.payload.items).map(normalizeScheduleHighlight),
      },
    }
  },

  async getCommunityHighlights(
    limit = 6,
    config?: RequestConfig
  ): Promise<HomeApiResult<HomeCommunityHighlightsResponse>> {
    const result = await getWithMeta<HomeCommunityHighlightsResponse>(
      `/community/highlights${buildQuery({ limit })}`,
      config
    )
    return {
      ...result,
      payload: {
        ...result.payload,
        items: objectItems(result.payload.items).map(normalizeCommunityHighlight),
      },
    }
  },

  async loadHomepageBootstrap(config?: RequestConfig): Promise<HomeBootstrapResult> {
    const throwIfAborted = () => {
      if (config?.signal?.aborted) throw config.signal.reason
    }

    throwIfAborted()
    const cachedSnapshot = await getPublicSnapshot<HomeAggregateResponse>(
      HOME_BOOTSTRAP_SNAPSHOT_SCOPE
    )
    throwIfAborted()

    const buildUnavailableResult = async (reason: string | null): Promise<HomeBootstrapResult> => {
      if (cachedSnapshot) {
        return {
          payload: normalizeAggregate(cachedSnapshot),
          visibility: DEFAULT_PUBLIC_VISIBILITY_SCOPE,
          etag: null,
          source: 'cached',
          reason,
        }
      }

      const payload = await loadHomepageBootstrapFallback()
      throwIfAborted()

      return {
        payload,
        visibility: DEFAULT_PUBLIC_VISIBILITY_SCOPE,
        etag: null,
        source: 'fallback',
        reason,
      }
    }

    try {
      const result = await this.getHome(config)
      throwIfAborted()
      try {
        await setPublicSnapshot(HOME_BOOTSTRAP_SNAPSHOT_SCOPE, {}, result.payload)
      } catch {
        // Snapshot persistence must not discard a successful aggregate response.
      }
      throwIfAborted()
      return {
        ...result,
        source: 'aggregate',
        reason: null,
      }
    } catch (aggregateError) {
      throwIfAborted()

      if (isServiceUnavailableError(aggregateError)) {
        return buildUnavailableResult(resolveBootstrapFallbackReason(aggregateError))
      }

      const [
        featuredResult,
        storyDeckResult,
        latestTextPostsResult,
        trendsResult,
        scheduleHighlightsResult,
        communityHighlightsResult,
      ] = await Promise.allSettled([
        this.getFeatured(4, config),
        this.getStoryDeck(5, config),
        this.getLatestTextPosts(10, config),
        this.getTrendsSummary('7d', config),
        this.getScheduleHighlights(6, config),
        this.getCommunityHighlights(6, config),
      ])

      throwIfAborted()

      if (
        featuredResult.status !== 'fulfilled' ||
        storyDeckResult.status !== 'fulfilled' ||
        latestTextPostsResult.status !== 'fulfilled' ||
        trendsResult.status !== 'fulfilled' ||
        scheduleHighlightsResult.status !== 'fulfilled' ||
        communityHighlightsResult.status !== 'fulfilled'
      ) {
        return buildUnavailableResult(resolveBootstrapFallbackReason(aggregateError))
      }

      const payload = buildAggregateFromSupport({
        featured: featuredResult.value.payload,
        storyDeck: storyDeckResult.value.payload,
        latestTextPosts: latestTextPostsResult.value.payload,
        trends: trendsResult.value.payload,
        schedules: scheduleHighlightsResult.value.payload,
        community: communityHighlightsResult.value.payload,
      })
      try {
        await setPublicSnapshot(HOME_BOOTSTRAP_SNAPSHOT_SCOPE, {}, payload)
      } catch {
        // Snapshot persistence must not discard successful support responses.
      }
      throwIfAborted()

      return {
        payload,
        visibility:
          featuredResult.value.visibility ??
          storyDeckResult.value.visibility ??
          latestTextPostsResult.value.visibility,
        etag: null,
        source: 'support',
        reason: null,
      }
    }
  },
}
