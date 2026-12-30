import { Audit, desktopConfig, Gatherer, type Artifacts, type Config } from 'lighthouse'

const ARTIFACT = 'HmrchanRenderedContent'
export const CONTENT_AUDIT_ID = 'hmrchan-rendered-content'
export type AuditDevice = 'desktop' | 'mobile'
export type PerformancePage = 'home' | 'explore' | 'search'

export interface PerformanceFixtureExpectation {
  page: PerformancePage
  posts: { id: string; mediaUrl: string | null }[]
  requiredApiPaths: string[]
  allowedApiPaths: string[]
}

export interface PerformancePrimaryMedia {
  postId: string
  expectedUrl: string
  url: string | null
  kind: 'image' | 'css' | 'missing'
  complete: boolean
  naturalWidth: number | null
  naturalHeight: number | null
  valid: boolean
}

export interface PerformanceContentObservation {
  page: PerformancePage
  url: string
  ownerMatches: boolean
  contentVisible: boolean
  postIds: string[]
  selectedPostId: string | null
  primaryMedia: PerformancePrimaryMedia[]
  failures: string[]
  valid: boolean
}

export interface PerformanceNetworkValidation {
  valid: boolean
  failures: string[]
  requiredUrls: string[]
  allowedFailures: { url: string; statusCode: number; reason: string }[]
}

declare module 'lighthouse/types/artifacts.js' {
  interface GathererArtifacts {
    HmrchanRenderedContent: boolean | PerformanceContentObservation
  }
}

type GatherContext = Parameters<Gatherer['stopInstrumentation']>[0]

class RenderedContentGatherer extends Gatherer {
  override meta: Gatherer['meta'] = { supportedModes: ['navigation'] }
  private ready: boolean | PerformanceContentObservation = false

  constructor(
    private readonly url: string,
    private readonly selector: string,
    private readonly expectation?: PerformanceFixtureExpectation
  ) {
    super()
  }

  override async stopInstrumentation({ driver }: GatherContext): Promise<void> {
    // Capture the audited navigation before gatherers such as BFCache can revisit the page.
    this.ready = await driver.executionContext.evaluate(
      (url: string, selector: string, expectation: PerformanceFixtureExpectation | null) => {
        const visible = (element: Element) => {
          const { width, height } = element.getBoundingClientRect()
          return (
            width > 0 &&
            height > 0 &&
            element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          )
        }
        if (!expectation) {
          return (
            location.href === url && Array.from(document.querySelectorAll(selector)).some(visible)
          )
        }

        const failures: string[] = []
        const ownerSelector =
          expectation.page === 'search'
            ? '.search-page'
            : `[data-journal-page="${expectation.page}"]`
        const owners = document.querySelectorAll(ownerSelector)
        const owner = owners.length === 1 ? owners[0] : undefined
        const ownerMatches = Boolean(owner)
        const active = (element: Element) => !element.closest('[inert], [aria-hidden="true"]')
        const content = Array.from(owner?.querySelectorAll(selector) ?? []).filter(active)
        const contentVisible = content.some(visible)
        const cards = Array.from(
          owner?.querySelectorAll(
            expectation.page === 'search'
              ? '.search-results .posts-masonry__item .post-card[data-post-id]'
              : '.post-card[data-post], .archive-result-row[data-post]'
          ) ?? []
        ).filter(active)
        const postIds = cards.map(
          (card) => card.getAttribute('data-post-id') ?? card.getAttribute('data-post') ?? ''
        )
        const expectedIds = new Set(expectation.posts.map(({ id }) => id))
        if (location.href !== url)
          failures.push('The navigation URL does not match the requested URL.')
        if (!ownerMatches)
          failures.push('The expected page does not have exactly one content owner.')
        if (!contentVisible)
          failures.push('The primary content selector has no visible active match.')
        if (
          postIds.length !== expectedIds.size ||
          new Set(postIds).size !== postIds.length ||
          postIds.some((id) => !expectedIds.has(id))
        ) {
          failures.push('The rendered post ID set does not match the fixed fixture.')
        }

        const selectedPostId =
          expectation.page === 'home'
            ? (content.find(visible)?.getAttribute('data-open') ?? null)
            : null
        if (expectation.page === 'home' && (!selectedPostId || !expectedIds.has(selectedPostId))) {
          failures.push('The active cover does not identify an expected fixture post.')
        }

        const primaryMedia: PerformancePrimaryMedia[] = []
        const inViewport = (element: Element) => {
          const rect = element.getBoundingClientRect()
          return (
            active(element) &&
            visible(element) &&
            rect.bottom > 0 &&
            rect.right > 0 &&
            rect.top < innerHeight &&
            rect.left < innerWidth
          )
        }
        const observeMedia = (slot: Element, post: { id: string; mediaUrl: string | null }) => {
          if (!post.mediaUrl || !inViewport(slot)) return
          const expectedUrl = new URL(post.mediaUrl, url).href
          const image = Array.from(slot.querySelectorAll('img')).find(inViewport)
          let media: PerformancePrimaryMedia
          if (image) {
            const source = image.currentSrc || image.getAttribute('src')
            const imageUrl = source ? new URL(source, url).href : null
            media = {
              postId: post.id,
              expectedUrl,
              url: imageUrl,
              kind: 'image',
              complete: image.complete,
              naturalWidth: image.naturalWidth,
              naturalHeight: image.naturalHeight,
              valid:
                imageUrl === expectedUrl &&
                image.complete &&
                image.naturalWidth > 0 &&
                image.naturalHeight > 0,
            }
          } else {
            const backgrounds = [slot, ...slot.querySelectorAll('*')]
              .filter(inViewport)
              .flatMap((element) =>
                Array.from(
                  getComputedStyle(element).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g),
                  (match) => new URL(match[1]!, url).href
                )
              )
            const cssUrl =
              backgrounds.find((source) => source === expectedUrl) ?? backgrounds[0] ?? null
            media = {
              postId: post.id,
              expectedUrl,
              url: cssUrl,
              kind: cssUrl ? 'css' : 'missing',
              complete: Boolean(cssUrl),
              naturalWidth: null,
              naturalHeight: null,
              valid: cssUrl === expectedUrl,
            }
          }
          primaryMedia.push(media)
          if (!media.valid) failures.push(`Primary media is not ready for fixture post ${post.id}.`)
        }

        for (const card of cards) {
          const id = card.getAttribute('data-post-id') ?? card.getAttribute('data-post')
          const post = expectation.posts.find((post) => post.id === id)
          if (!post) continue
          const slot = card.querySelector(
            '.post-media, .next-gallery-media, .post-image-wrapper, .journal-image'
          )
          observeMedia(slot ?? card, post)
        }
        if (selectedPostId && owner) {
          const post = expectation.posts.find((post) => post.id === selectedPostId)
          const sheet = owner.querySelector('.cover-sheet.is-current')
          if (sheet && sheet.getAttribute('data-cover-id') !== selectedPostId) {
            failures.push('The active cover image belongs to a different post than its heading.')
          }
          const slot =
            sheet ??
            owner.querySelector('.idol-photo-take:not([inert]) .idol-photo-subject') ??
            owner.querySelector('.idol-feature-media')
          if (post?.mediaUrl) {
            if (slot) observeMedia(slot, post)
            else failures.push('The active cover has no primary media container.')
          }
        }

        return {
          page: expectation.page,
          url: location.href,
          ownerMatches,
          contentVisible,
          postIds,
          selectedPostId,
          primaryMedia,
          failures,
          valid: failures.length === 0,
        }
      },
      { args: [this.url, this.selector, this.expectation ?? null], useIsolation: true }
    )
  }

  override getArtifact(): boolean | PerformanceContentObservation {
    return this.ready
  }
}

class RenderedContentAudit extends Audit {
  static override get meta(): typeof Audit.meta {
    return {
      id: CONTENT_AUDIT_ID,
      title: 'The expected page content rendered',
      failureTitle: 'The expected page content did not render',
      description: 'Checks that the audited page showed its primary content during navigation.',
      requiredArtifacts: [ARTIFACT],
    }
  }

  static override audit(artifacts: Artifacts) {
    const observation = artifacts[ARTIFACT]
    if (typeof observation === 'boolean') return { score: observation ? 1 : 0 }
    return {
      score: observation.valid ? 1 : 0,
      details: { type: 'debugdata' as const, observation },
      ...(observation.failures.length ? { explanation: observation.failures.join(' ') } : {}),
    }
  }
}

/** Validates the network audit table without making requests or changing page loading. */
export function validatePerformanceNetwork(
  items: unknown,
  expectation: PerformanceFixtureExpectation,
  observation: unknown,
  requestedUrl: string
): PerformanceNetworkValidation {
  const failures: string[] = []
  const allowedFailures: PerformanceNetworkValidation['allowedFailures'] = []
  const requested = new URL(requestedUrl)
  const primaryUrls: string[] = []
  const content = observation as Partial<PerformanceContentObservation> | null | undefined
  const expectedIds = new Set(expectation.posts.map(({ id }) => id))
  if (
    !content ||
    typeof content !== 'object' ||
    content.valid !== true ||
    content.ownerMatches !== true ||
    content.contentVisible !== true ||
    content.page !== expectation.page ||
    content.url !== requestedUrl ||
    !Array.isArray(content.failures) ||
    content.failures.length !== 0 ||
    !Array.isArray(content.postIds) ||
    content.postIds.length !== expectedIds.size ||
    new Set(content.postIds).size !== expectedIds.size ||
    content.postIds.some((id) => !expectedIds.has(id)) ||
    (expectation.page === 'home'
      ? !content.selectedPostId || !expectedIds.has(content.selectedPostId)
      : content.selectedPostId !== null) ||
    !Array.isArray(content.primaryMedia)
  ) {
    failures.push('Missing, malformed, or invalid fixed-fixture content observation.')
  } else {
    for (const media of content.primaryMedia) {
      const post = expectation.posts.find(({ id }) => id === media?.postId)
      if (
        !media ||
        typeof media !== 'object' ||
        !post?.mediaUrl ||
        media.expectedUrl !== new URL(post.mediaUrl, requested).href ||
        !['image', 'css'].includes(media.kind) ||
        media.complete !== true ||
        (media.kind === 'image' &&
          (typeof media.naturalWidth !== 'number' ||
            media.naturalWidth <= 0 ||
            typeof media.naturalHeight !== 'number' ||
            media.naturalHeight <= 0)) ||
        media.valid !== true ||
        media.url !== media.expectedUrl
      ) {
        failures.push('Malformed or invalid primary media observation.')
      } else {
        primaryUrls.push(media.expectedUrl)
      }
    }
  }
  const requiredUrls = [
    requestedUrl,
    ...expectation.requiredApiPaths.map((path) => new URL(path, requested).href),
    ...primaryUrls,
  ]
  const result = () => ({
    valid: failures.length === 0,
    failures,
    requiredUrls: [...new Set(requiredUrls)],
    allowedFailures,
  })
  if (!Array.isArray(items)) {
    failures.push('The Lighthouse network-requests audit has no request detail array.')
    return result()
  }

  const records: { url: URL; type: string; statusCode: number; finished: boolean }[] = []
  for (const item of items) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.url !== 'string' ||
      typeof item.resourceType !== 'string' ||
      typeof item.statusCode !== 'number' ||
      !Number.isFinite(item.statusCode) ||
      typeof item.finished !== 'boolean'
    ) {
      failures.push('The Lighthouse network-requests audit contains a malformed request.')
      continue
    }
    const url = URL.parse(item.url)
    if (!url) {
      failures.push('The Lighthouse network-requests audit contains an invalid request URL.')
      continue
    }
    const type = item.resourceType.toLowerCase()
    records.push({ url, type, statusCode: item.statusCode, finished: item.finished })
    const api = url.pathname.startsWith('/api') || url.pathname.startsWith('/uploads')
    // resolveSession explicitly POSTs this path; the read-only fixture returns 405 for
    // non-GET requests and 503 for unknown GETs. No other bootstrap rejection is allowed.
    if (
      url.origin === requested.origin &&
      url.pathname === '/api/v1/auth/session:resolve' &&
      !url.search &&
      ['fetch', 'xhr'].includes(type) &&
      item.statusCode === 405 &&
      item.finished
    ) {
      allowedFailures.push({
        url: url.href,
        statusCode: 405,
        reason: 'The read-only local fixture rejects the application session bootstrap POST.',
      })
      continue
    }
    if (
      api &&
      (url.origin !== requested.origin || !expectation.allowedApiPaths.includes(url.pathname))
    ) {
      failures.push(`Unexpected fixture API request: ${url.href}`)
    }
    const required =
      api ||
      ['document', 'script', 'stylesheet', 'fetch', 'xhr'].includes(type) ||
      primaryUrls.includes(url.href)
    if (required && (!item.finished || item.statusCode < 200 || item.statusCode >= 300)) {
      failures.push(`Required request failed or did not finish: ${url.href} (${item.statusCode}).`)
    }
  }

  if (!records.some(({ url, type }) => type === 'document' && url.href === requestedUrl)) {
    failures.push('The network audit is missing the requested document.')
  }
  for (const path of expectation.requiredApiPaths) {
    if (!records.some(({ url }) => url.origin === requested.origin && url.pathname === path)) {
      failures.push(`The network audit is missing the required fixture API: ${path}`)
    }
  }
  for (const primaryUrl of new Set(primaryUrls)) {
    if (!records.some(({ url }) => url.href === primaryUrl)) {
      failures.push(`The network audit is missing primary media: ${primaryUrl}`)
    }
  }
  return result()
}

export function getContentConfig(
  url: string,
  selector: string,
  device: AuditDevice,
  expectation?: PerformanceFixtureExpectation
): Config {
  return {
    ...(device === 'desktop' ? desktopConfig : { extends: 'lighthouse:default' }),
    artifacts: [
      {
        id: ARTIFACT,
        gatherer: { instance: new RenderedContentGatherer(url, selector, expectation) },
      },
    ],
    audits: [RenderedContentAudit],
  }
}
