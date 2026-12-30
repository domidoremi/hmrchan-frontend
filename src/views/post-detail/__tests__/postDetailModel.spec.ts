import { describe, expect, it } from 'vitest'

import {
  buildActiveMediaElementStyle,
  buildActiveMediaViewerStyle,
  buildDetailDescription,
  buildPostDetailNotFoundRouteParams,
  buildPostDetailPageMeta,
  buildDetailTitle,
  buildPublishedMeta,
  computePostDetailScrollProgress,
  getAdjacentMediaPreloadIndexes,
  getCommentsPreloadMargin,
  getThumbnailPlaceholderCount,
  hasDetailRenderableMedia,
  isMediaPending,
  isPostDetailAbortError,
  resolveActiveImageSource,
  resolveActiveImageSrcset,
  resolveAdjacentImagePreloadTargets,
  resolveAutoAdvanceMediaTransition,
  resolveFallbackMediaSource,
  resolveFallbackMediaSrcset,
  resolveMediaAspectRatio,
  resolvePlaceholderSource,
  resolvePostDetailFallbackCandidate,
  resolvePostDetailFallbackRecovery,
  resolvePostDetailFallbackRecoveryFromError,
  resolvePostDetailFetchErrorOutcome,
  resolvePostDetailMediaHintSource,
  resolvePostDetailNavigationRequest,
  resolvePostDetailNavigationTarget,
  resolvePostDetailText,
  resolvePostDetailTouchNavigationDirection,
  resolvePostDetailWheelIntent,
  resolvePostDetailMediaState,
  resolveSelectedMediaTransition,
  resolveSteppedMediaTransition,
  shouldIgnorePostDetailInteractionTarget,
  shouldLoadCommentsForViewport,
  shouldShowReadFullText,
  shouldShowThumbnailRail,
} from '../postDetailModel'

describe('postDetailModel', () => {
  it('keeps the title when the description also contains it', () => {
    expect(buildDetailTitle({ title: 'Same', description: 'Same' })).toBe('Same')
    expect(buildDetailTitle({ title: 'Lead', description: 'Lead with more context' })).toBe('Lead')
    const emojiPost = { title: '💙', description: '💙' }
    expect(
      [buildDetailTitle(emojiPost), buildDetailDescription(emojiPost)].filter(Boolean)
    ).toEqual(['💙'])
    expect(buildDetailTitle({ title: 'Distinct title', description: 'Body copy' })).toBe(
      'Distinct title'
    )
  })

  it('strips duplicated title prefixes from descriptions', () => {
    expect(buildDetailDescription({ title: 'Same', description: 'Same' })).toBe('')
    expect(buildDetailDescription({ title: 'Lead', description: 'Lead with more context' })).toBe(
      'with more context'
    )
    expect(buildDetailDescription({ title: 'Lead', description: 'Lead：with punctuation' })).toBe(
      'with punctuation'
    )
    expect(buildDetailDescription({ title: 'Distinct title', description: 'Body copy' })).toBe(
      'Body copy'
    )
  })

  it('builds page meta only when post title is present', () => {
    expect(buildPostDetailPageMeta(null, '/post/missing')).toBeNull()
    expect(
      buildPostDetailPageMeta({ title: '   ', description: 'Body' }, '/post/missing')
    ).toBeNull()

    expect(
      buildPostDetailPageMeta(
        { title: 'Lead', description: 'Lead：with punctuation' },
        '/post/lead'
      )
    ).toEqual({
      title: 'Lead',
      description: 'with punctuation',
      canonicalPath: '/post/lead',
      ogType: 'article',
      ogImage: null,
    })

    expect(buildPostDetailPageMeta({ title: 'Only title' }, '/post/title')).toEqual({
      title: 'Only title',
      description: 'Only title',
      canonicalPath: '/post/title',
      ogType: 'article',
      ogImage: null,
    })
  })

  it('classifies abort errors without treating unrelated errors as aborts', () => {
    expect(isPostDetailAbortError(new DOMException('cancelled', 'AbortError'))).toBe(true)

    const abortError = new Error('cancelled')
    abortError.name = 'AbortError'
    expect(isPostDetailAbortError(abortError)).toBe(true)

    expect(isPostDetailAbortError(new Error('network'))).toBe(false)
    expect(isPostDetailAbortError({ name: 'AbortError' })).toBe(false)
    expect(isPostDetailAbortError(null)).toBe(false)
  })

  it('builds stable media sizing fallbacks', () => {
    expect(resolveMediaAspectRatio({ width: 1920, height: 1080 })).toBeCloseTo(16 / 9)
    expect(buildActiveMediaViewerStyle({ width: 1080, height: 1350 })).toEqual({
      '--aspect-ratio': String(1080 / 1350),
      '--media-min-block-size': '1350px',
    })
    expect(buildActiveMediaElementStyle(null)).toEqual({ aspectRatio: String(16 / 9) })
  })

  it('tracks description expansion and thumbnail placeholders', () => {
    expect(shouldShowReadFullText('x'.repeat(281))).toBe(true)
    expect(shouldShowReadFullText('x'.repeat(100))).toBe(false)
    expect(getThumbnailPlaceholderCount(1)).toBe(2)
    expect(getThumbnailPlaceholderCount(9)).toBe(6)
  })

  it('keeps media fallback rules aligned with fetch state', () => {
    const pendingPost = {
      media_count: 2,
      media_files: [] as [],
      media_type: 'image',
      thumbnail_url: '/api/v1/media/media-1/thumbnail',
    }
    expect(isMediaPending(pendingPost, false)).toBe(true)
    expect(isMediaPending(pendingPost, true)).toBe(false)
    expect(shouldShowThumbnailRail({ ...pendingPost, media_count: 3 }, false)).toBe(true)
    expect(
      shouldShowThumbnailRail({ media_count: 1, media_files: [{ id: '1' }, { id: '2' }] }, true)
    ).toBe(true)
  })

  it('hides the published label if the date formatter has no valid date', () => {
    expect(
      buildPublishedMeta(
        { published_at: 'not-a-date' },
        {
          formatDate: () => '',
          translate: (key) => key,
        }
      )
    ).toBe('')
  })

  it('derives published metadata through injected formatters', () => {
    expect(
      buildPublishedMeta(
        { published_at: '2026-04-14T00:00:00Z' },
        {
          formatDate: (value) => `formatted:${value}`,
          translate: (key, params) => `${key}:${params?.['date']}`,
        }
      )
    ).toBe('post.publishedAt:formatted:2026-04-14T00:00:00Z')
    expect(
      buildPublishedMeta(
        { published_at: 'not-a-date' },
        {
          formatDate: () => '',
          translate: (key) => key,
        }
      )
    ).toBe('')
    expect(
      buildPublishedMeta(null, {
        formatDate: (value) => value,
        translate: (key) => key,
      })
    ).toBe('')
  })

  it('builds not-found route params for invalid post ids', () => {
    expect(buildPostDetailNotFoundRouteParams('missing-post')).toEqual({
      pathMatch: ['post', 'missing-post'],
    })
  })

  it('resolves post detail fallback recovery sources', () => {
    expect(
      resolvePostDetailFallbackRecovery({
        notFound: true,
        serviceUnavailable: false,
        hasNavigationSummary: true,
      })
    ).toBe('navigation-summary')

    expect(
      resolvePostDetailFallbackRecovery({
        notFound: true,
        serviceUnavailable: false,
        hasNavigationSummary: false,
      })
    ).toBe('none')

    expect(
      resolvePostDetailFallbackRecovery({
        notFound: false,
        serviceUnavailable: true,
        hasNavigationSummary: false,
      })
    ).toBe('static-fallback')

    expect(
      resolvePostDetailFallbackRecovery({
        notFound: false,
        serviceUnavailable: false,
        hasNavigationSummary: true,
      })
    ).toBe('none')
  })

  it('resolves post detail fallback recovery from injected error classifiers', () => {
    const notFoundError = { status: 404 }
    const serviceUnavailableError = { code: 'SERVICE_UNAVAILABLE' }
    const otherError = { status: 500 }

    const classify = (err: unknown, hasNavigationSummary: boolean) =>
      resolvePostDetailFallbackRecoveryFromError({
        err,
        hasNavigationSummary,
        isNotFoundError: (value) =>
          typeof value === 'object' &&
          value !== null &&
          (value as { status?: unknown }).status === 404,
        isServiceUnavailableError: (value) =>
          typeof value === 'object' &&
          value !== null &&
          (value as { code?: unknown }).code === 'SERVICE_UNAVAILABLE',
      })

    expect(classify(notFoundError, true)).toBe('navigation-summary')
    expect(classify(notFoundError, false)).toBe('none')
    expect(classify(serviceUnavailableError, false)).toBe('static-fallback')
    expect(classify(otherError, true)).toBe('none')
  })

  it('resolves post detail fallback candidates without reading unused sources', () => {
    let navigationBuilds = 0
    let staticReads = 0

    expect(
      resolvePostDetailFallbackCandidate({
        recovery: 'navigation-summary',
        navigationSummary: { id: 'summary-post' },
        buildNavigationFallback: (summary) => {
          navigationBuilds += 1
          return { id: summary.id, source: 'navigation' }
        },
        resolveStaticFallback: () => {
          staticReads += 1
          return { id: 'static-post', source: 'static' }
        },
      })
    ).toEqual({ id: 'summary-post', source: 'navigation' })
    expect(navigationBuilds).toBe(1)
    expect(staticReads).toBe(0)

    expect(
      resolvePostDetailFallbackCandidate({
        recovery: 'static-fallback',
        navigationSummary: { id: 'summary-post' },
        buildNavigationFallback: (summary) => {
          navigationBuilds += 1
          return { id: summary.id, source: 'navigation' }
        },
        resolveStaticFallback: () => {
          staticReads += 1
          return { id: 'static-post', source: 'static' }
        },
      })
    ).toEqual({ id: 'static-post', source: 'static' })
    expect(navigationBuilds).toBe(1)
    expect(staticReads).toBe(1)

    expect(
      resolvePostDetailFallbackCandidate({
        recovery: 'none',
        navigationSummary: null,
        buildNavigationFallback: (summary: { id: string }) => {
          navigationBuilds += 1
          return { id: summary.id, source: 'navigation' }
        },
        resolveStaticFallback: () => {
          staticReads += 1
          return { id: 'static-post', source: 'static' }
        },
      })
    ).toBeNull()
    expect(navigationBuilds).toBe(1)
    expect(staticReads).toBe(1)
  })

  it('resolves post detail fetch error outcomes through injected classifiers', () => {
    const notFoundError = { kind: 'api', status: 404, message: 'missing' }
    const apiError = { kind: 'api', status: 500, message: 'server failed' }
    const emptyMessageApiError = { kind: 'api', status: 503, message: '' }
    const genericError = new Error('network')

    const resolve = (err: unknown) =>
      resolvePostDetailFetchErrorOutcome({
        err,
        isNotFoundError: (value) =>
          typeof value === 'object' &&
          value !== null &&
          (value as { status?: unknown }).status === 404,
        getApiErrorMessage: (value) =>
          typeof value === 'object' &&
          value !== null &&
          (value as { kind?: unknown }).kind === 'api' &&
          typeof (value as { message?: unknown }).message === 'string'
            ? (value as { message: string }).message
            : null,
      })

    expect(resolve(notFoundError)).toEqual({ action: 'not-found-redirect' })
    expect(resolve(apiError)).toEqual({ action: 'api-error', message: 'server failed' })
    expect(resolve(emptyMessageApiError)).toEqual({ action: 'api-error', message: '' })
    expect(resolve(genericError)).toEqual({ action: 'generic-error' })
  })

  it('matches UUID aliases for the current post but never navigates to the same post', () => {
    const currentPostId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const target = (ids: string[]) =>
      resolvePostDetailNavigationTarget({ context: { ids, index: 0 }, currentPostId, offset: 1 })
    expect(target([currentPostId.toUpperCase(), 'Next'])?.postId).toBe('Next')
    expect(target([currentPostId, currentPostId.toUpperCase()])).toBeNull()
  })

  it('resolves adjacent post navigation targets within stored context bounds', () => {
    expect(
      resolvePostDetailNavigationTarget({
        context: { ids: ['a', 'b', 'c'], index: 1 },
        currentPostId: 'b',
        offset: 1,
      })
    ).toEqual({
      index: 2,
      postId: 'c',
      transition: 'left',
    })

    expect(
      resolvePostDetailNavigationTarget({
        context: { ids: ['a', 'b', 'c'], index: 1 },
        currentPostId: 'b',
        offset: -1,
      })?.transition
    ).toBe('right')

    expect(
      resolvePostDetailNavigationTarget({
        context: { ids: ['a', 'b'], index: 1 },
        currentPostId: 'b',
        offset: 1,
      })
    ).toBeNull()
  })

  it('requires a same-direction second post navigation gesture before navigating', () => {
    expect(
      resolvePostDetailNavigationRequest({
        direction: 1,
        pending: null,
        now: 1000,
      })
    ).toEqual({
      action: 'prime',
      pending: {
        direction: 1,
        expiresAt: 1800,
      },
      hint: 'left',
    })

    expect(
      resolvePostDetailNavigationRequest({
        direction: 1,
        pending: { direction: 1, expiresAt: 1800 },
        now: 1200,
      })
    ).toEqual({
      action: 'navigate',
      direction: 1,
    })

    expect(
      resolvePostDetailNavigationRequest({
        direction: -1,
        pending: { direction: 1, expiresAt: 1800 },
        now: 1200,
      })
    ).toMatchObject({
      action: 'prime',
      hint: 'right',
    })
  })

  it('resolves horizontal wheel navigation intent after threshold accumulation', () => {
    const first = resolvePostDetailWheelIntent({
      deltaX: 60,
      deltaY: 10,
      shiftKey: false,
      now: 100,
      state: { accumulator: 0, lastEventTime: 0 },
    })

    expect(first).toEqual({
      direction: null,
      state: { accumulator: 60, lastEventTime: 100 },
      shouldPreventDefault: false,
    })

    expect(
      resolvePostDetailWheelIntent({
        deltaX: 55,
        deltaY: 8,
        shiftKey: false,
        now: 180,
        state: first.state,
      })
    ).toEqual({
      direction: 1,
      state: { accumulator: 0, lastEventTime: 180 },
      shouldPreventDefault: true,
    })
  })

  it('supports shift wheel and ignores vertical-dominant gestures', () => {
    expect(
      resolvePostDetailWheelIntent({
        deltaX: 0,
        deltaY: -130,
        shiftKey: true,
        now: 100,
        state: { accumulator: 0, lastEventTime: 0 },
      }).direction
    ).toBe(-1)

    expect(
      resolvePostDetailWheelIntent({
        deltaX: 40,
        deltaY: 120,
        shiftKey: false,
        now: 100,
        state: { accumulator: 0, lastEventTime: 0 },
      })
    ).toEqual({
      direction: null,
      state: { accumulator: 0, lastEventTime: 0 },
      shouldPreventDefault: false,
    })
  })

  it('resolves touch navigation direction only for clear horizontal swipes', () => {
    expect(
      resolvePostDetailTouchNavigationDirection({
        start: { x: 300, y: 200 },
        end: { x: 180, y: 215 },
      })
    ).toBe(1)

    expect(
      resolvePostDetailTouchNavigationDirection({
        start: { x: 180, y: 200 },
        end: { x: 300, y: 215 },
      })
    ).toBe(-1)

    expect(
      resolvePostDetailTouchNavigationDirection({
        start: { x: 300, y: 200 },
        end: { x: 260, y: 360 },
      })
    ).toBeNull()
  })

  it('ignores post navigation gestures from interactive targets only', () => {
    const root = document.createElement('div')
    const panel = document.createElement('section')
    const paragraph = document.createElement('p')
    const button = document.createElement('button')
    const input = document.createElement('input')
    const textNode = document.createTextNode('plain text')

    panel.className = 'post-panel'
    panel.append(paragraph)
    root.append(panel, button, input, textNode)

    expect(shouldIgnorePostDetailInteractionTarget(paragraph)).toBe(true)
    expect(shouldIgnorePostDetailInteractionTarget(button)).toBe(true)
    expect(shouldIgnorePostDetailInteractionTarget(input)).toBe(true)
    expect(shouldIgnorePostDetailInteractionTarget(root)).toBe(false)
    expect(shouldIgnorePostDetailInteractionTarget(textNode)).toBe(false)
    expect(shouldIgnorePostDetailInteractionTarget(null)).toBe(false)
  })

  it('clamps back navigation scroll progress to a stable range', () => {
    expect(
      computePostDetailScrollProgress({
        scrollTop: 250,
        scrollHeight: 1000,
        clientHeight: 500,
      })
    ).toBe(0.5)

    expect(
      computePostDetailScrollProgress({
        scrollTop: 900,
        scrollHeight: 1000,
        clientHeight: 500,
      })
    ).toBe(1)

    expect(
      computePostDetailScrollProgress({
        scrollTop: -50,
        scrollHeight: 1000,
        clientHeight: 500,
      })
    ).toBe(0)

    expect(
      computePostDetailScrollProgress({
        scrollTop: 50,
        scrollHeight: 500,
        clientHeight: 500,
      })
    ).toBe(0)
  })

  it('derives comments preload viewport thresholds', () => {
    expect(getCommentsPreloadMargin(300)).toBe(160)
    expect(getCommentsPreloadMargin(700)).toBeCloseTo(245)
    expect(getCommentsPreloadMargin(1200)).toBe(320)

    expect(
      shouldLoadCommentsForViewport({
        rect: { top: 900, bottom: 1200, width: 640, height: 300 },
        viewportHeight: 700,
      })
    ).toBe(true)
    expect(
      shouldLoadCommentsForViewport({
        rect: { top: 1001, bottom: 1300, width: 640, height: 300 },
        viewportHeight: 700,
      })
    ).toBe(false)
    expect(
      shouldLoadCommentsForViewport({
        rect: { top: 0, bottom: 0, width: 0, height: 0 },
        viewportHeight: 700,
      })
    ).toBe(false)
  })

  it('derives active media navigation state', () => {
    const state = resolvePostDetailMediaState(
      {
        media_files: [
          { id: 'image-1', file_type: 'image' },
          { id: 'video-1', file_type: 'video', subtitles: [{ language: 'en' }] },
        ],
      },
      1
    )

    expect(state.activeMedia?.id).toBe('video-1')
    expect(state.subtitlesAvailable).toBe(true)
    expect(state.hasMultipleMedia).toBe(true)
    expect(state.mediaCount).toBe(2)
    expect(state.canGoPrevMedia).toBe(true)
    expect(state.canGoNextMedia).toBe(false)
    expect(state.showMediaNavButtons).toBe(false)
    expect(state.isImageSequence).toBe(false)
  })

  it('resolves selected media transitions without accepting invalid targets', () => {
    expect(resolveSelectedMediaTransition(2, 0, 4)).toEqual({
      activeMediaIndex: 2,
      mediaTransitionName: 'media-slide-left',
    })
    expect(resolveSelectedMediaTransition(1, 3, 4)).toEqual({
      activeMediaIndex: 1,
      mediaTransitionName: 'media-slide-right',
    })
    expect(resolveSelectedMediaTransition(1, 1, 4)).toBeNull()
    expect(resolveSelectedMediaTransition(4, 1, 4)).toBeNull()
  })

  it('resolves stepped media transitions within media bounds', () => {
    expect(resolveSteppedMediaTransition(1, 3, -1)).toEqual({
      activeMediaIndex: 0,
      mediaTransitionName: 'media-slide-right',
    })
    expect(resolveSteppedMediaTransition(1, 3, 1)).toEqual({
      activeMediaIndex: 2,
      mediaTransitionName: 'media-slide-left',
    })
    expect(resolveSteppedMediaTransition(0, 3, -1)).toBeNull()
    expect(resolveSteppedMediaTransition(2, 3, 1)).toBeNull()
  })

  it('resolves auto advance transitions with wraparound', () => {
    expect(resolveAutoAdvanceMediaTransition(1, 3)).toEqual({
      activeMediaIndex: 2,
      mediaTransitionName: 'media-slide-left',
    })
    expect(resolveAutoAdvanceMediaTransition(2, 3)).toEqual({
      activeMediaIndex: 0,
      mediaTransitionName: 'media-slide-left',
    })
    expect(resolveAutoAdvanceMediaTransition(0, 1)).toBeNull()
  })

  it('resolves image, fallback, and placeholder media URLs through injected resolvers', () => {
    const activeImage = { id: 'media-1', file_type: 'image' }
    const video = { id: 'media-2', file_type: 'video' }

    expect(
      resolveActiveImageSource(activeImage, {
        getMediaThumbnailUrl: (id, size) => `/media/${id}/${size}.jpg`,
      })
    ).toBe('/media/media-1/large.jpg')
    expect(
      resolveActiveImageSrcset(video, {
        getMediaThumbnailSrcset: (id) => `/media/${id}/small.jpg 1x`,
      })
    ).toBeNull()
    expect(
      // media_count must be positive for the legacy thumbnail fallback path; a
      // zero count now means "no media", so the fallback source stays empty.
      resolveFallbackMediaSource(
        { thumbnail_url: '/thumb.jpg', media_count: 1 },
        {
          resolveThumbnailSrc: (url, size) => `${url}?size=${size}`,
        }
      )
    ).toBe('/thumb.jpg?size=large')
    expect(
      resolveFallbackMediaSrcset(
        { thumbnail_url: '/thumb.jpg' },
        {
          resolveThumbnailSrcset: (url) => `${url} 1x`,
        }
      )
    ).toBe('/thumb.jpg 1x')

    expect(
      resolvePlaceholderSource({
        activeMedia: activeImage,
        activeMediaIndex: 0,
        cachedThumbnailUrl: '/cached.jpg',
        preloadedImages: new Set(),
        getMediaThumbnailUrl: (id, size) => `/media/${id}/${size}.jpg`,
      })
    ).toBe('/cached.jpg')
    expect(
      resolvePlaceholderSource({
        activeMedia: activeImage,
        activeMediaIndex: 1,
        cachedThumbnailUrl: '/cached.jpg',
        preloadedImages: new Set(['/media/media-1/medium.jpg']),
        getMediaThumbnailUrl: (id, size) => `/media/${id}/${size}.jpg`,
      })
    ).toBe('/media/media-1/medium.jpg')
  })

  it('resolves the first visible image or video poster before considering a fallback', () => {
    const calls: string[] = []
    const resolver = {
      getMediaThumbnailUrl: (id: string, size: string) => {
        calls.push(`media:${id}:${size}`)
        return `/media/${id}/${size}.jpg`
      },
      resolveThumbnailSrc: (url: string | null, size: string) => {
        calls.push(`fallback:${url ?? 'none'}:${size}`)
        return url ? `${url}?size=${size}` : ''
      },
    }

    expect(
      resolvePostDetailMediaHintSource(
        {
          thumbnail_url: '/fallback.jpg',
          media_files: [
            { id: 'video-1', file_type: 'video' },
            { id: 'image-1', file_type: 'image' },
          ],
        },
        resolver
      )
    ).toBe('/media/video-1/medium.jpg')
    expect(calls).toEqual(['media:video-1:medium'])

    calls.length = 0
    expect(
      resolvePostDetailMediaHintSource(
        { thumbnail_url: '/fallback.jpg', media_files: [{ id: 'video-1', file_type: 'video' }] },
        resolver
      )
    ).toBe('/media/video-1/medium.jpg')
    expect(calls).toEqual(['media:video-1:medium'])

    calls.length = 0
    expect(
      resolvePostDetailMediaHintSource(
        { media_files: [{ id: 'image-1', file_type: 'image' }] },
        resolver
      )
    ).toBe('/media/image-1/large.jpg')
    expect(calls).toEqual(['media:image-1:large'])

    calls.length = 0
    expect(
      resolvePostDetailMediaHintSource({ media_count: 0, thumbnail_url: '/old.jpg' }, resolver)
    ).toBeNull()
    expect(
      resolvePostDetailMediaHintSource({ media_count: 1, thumbnail_url: '  ' }, resolver)
    ).toBeNull()
    expect(resolvePostDetailMediaHintSource(null, resolver)).toBeNull()
    expect(calls).toEqual([])
    expect(
      resolvePostDetailMediaHintSource({ media_count: 1, thumbnail_url: ' /cover.jpg ' }, resolver)
    ).toBe('/cover.jpg?size=large')
  })

  it('returns adjacent media preload indexes with wraparound', () => {
    expect(getAdjacentMediaPreloadIndexes(1, 0)).toEqual([])
    expect(getAdjacentMediaPreloadIndexes(2, 0)).toEqual([1])
    expect(getAdjacentMediaPreloadIndexes(2, 1)).toEqual([0])
    expect(getAdjacentMediaPreloadIndexes(4, 0)).toEqual([1, 3])
    expect(getAdjacentMediaPreloadIndexes(4, 3)).toEqual([0, 2])
  })

  it('resolves adjacent image preload targets without browser side effects', () => {
    const mediaFiles = [
      { id: 'image-0', file_type: 'image' },
      { id: 'image-1', file_type: 'image' },
      { id: 'video-2', file_type: 'video' },
      { id: 'image-3', file_type: 'image' },
    ]

    expect(
      resolveAdjacentImagePreloadTargets({
        mediaFiles,
        activeMediaIndex: 0,
        preloadedImages: new Set(['/media/image-3/medium.jpg']),
        getMediaThumbnailUrl: (id, size) => `/media/${id}/${size}.jpg`,
      })
    ).toEqual([
      {
        mediaId: 'image-1',
        thumbnailUrl: '/media/image-1/medium.jpg',
        fullSizeUrl: '/media/image-1/large.jpg',
        shouldPreloadThumbnail: true,
      },
      {
        mediaId: 'image-3',
        thumbnailUrl: '/media/image-3/medium.jpg',
        fullSizeUrl: '/media/image-3/large.jpg',
        shouldPreloadThumbnail: false,
      },
    ])

    expect(
      resolveAdjacentImagePreloadTargets({
        mediaFiles,
        activeMediaIndex: 1,
        preloadedImages: new Set(),
        getMediaThumbnailUrl: (id, size) => `/media/${id}/${size}.jpg`,
      })
    ).toEqual([
      {
        mediaId: 'image-0',
        thumbnailUrl: '/media/image-0/medium.jpg',
        fullSizeUrl: '/media/image-0/large.jpg',
        shouldPreloadThumbnail: true,
      },
    ])

    expect(
      resolveAdjacentImagePreloadTargets({
        mediaFiles: [{ id: 'image-0', file_type: 'image' }],
        activeMediaIndex: 0,
        preloadedImages: new Set(),
        getMediaThumbnailUrl: (id, size) => `/media/${id}/${size}.jpg`,
      })
    ).toEqual([])
  })
})

describe('no-media vs unavailable-media semantics', () => {
  const resolveThumbnailSrc = (url: string | null) => url || undefined
  const textOnlyPost = {
    title: '@saara_hazuki すきー！！！',
    description: '@saara_hazuki すきー！！！',
    media_type: 'text',
    media_count: 1,
    media_files: [],
  }

  it('treats text-only posts with an inflated media_count as having no media', () => {
    expect(hasDetailRenderableMedia(textOnlyPost)).toBe(false)
    expect(isMediaPending(textOnlyPost, false)).toBe(false)
    expect(shouldShowThumbnailRail(textOnlyPost, false)).toBe(false)
    expect(resolveFallbackMediaSource(textOnlyPost, { resolveThumbnailSrc })).toBe('')
  })

  it('treats null, empty, or missing media metadata as no media', () => {
    expect(hasDetailRenderableMedia(null)).toBe(false)
    expect(hasDetailRenderableMedia(undefined)).toBe(false)
    expect(hasDetailRenderableMedia({})).toBe(false)
    expect(hasDetailRenderableMedia({ media_files: null })).toBe(false)
    expect(hasDetailRenderableMedia({ media_files: [] })).toBe(false)
    expect(hasDetailRenderableMedia({ media_count: 4, media_files: [] })).toBe(false)
    expect(resolveFallbackMediaSource({}, { resolveThumbnailSrc })).toBe('')
    expect(isMediaPending({ media_count: 3, media_files: [] }, false)).toBe(false)
  })

  it('rejects empty or invalid media urls without falling back to defaults', () => {
    expect(hasDetailRenderableMedia({ media_type: 'image', thumbnail_url: '' })).toBe(false)
    expect(hasDetailRenderableMedia({ media_type: 'image', thumbnail_url: '   ' })).toBe(false)
    expect(hasDetailRenderableMedia({ media_type: 'text', thumbnail_url: '/thumb.jpg' })).toBe(
      false
    )
    expect(
      hasDetailRenderableMedia({
        media_files: [{ id: 'media-1', file_type: 'image', file_path: '' }],
      })
    ).toBe(false)
  })

  it('detects genuinely renderable image and video posts', () => {
    expect(hasDetailRenderableMedia({ media_type: 'image', thumbnail_url: '/thumb.jpg' })).toBe(
      true
    )
    expect(hasDetailRenderableMedia({ media_type: 'video', thumbnail_url: '/thumb.jpg' })).toBe(
      true
    )
    expect(
      hasDetailRenderableMedia({
        media_files: [{ id: 'media-1', file_type: 'image', file_path: '/files/a.jpg' }],
      })
    ).toBe(true)
    expect(
      hasDetailRenderableMedia({
        media_files: [{ id: 'media-2', file_type: 'video', file_path: '/files/a.mp4' }],
      })
    ).toBe(true)
    expect(
      isMediaPending(
        { media_count: 1, media_files: [], media_type: 'image', thumbnail_url: '/thumb.jpg' },
        false
      )
    ).toBe(true)
  })

  it('keeps fallback media for posts that genuinely have a thumbnail source', () => {
    expect(
      resolveFallbackMediaSource(
        { media_count: 1, media_type: 'image', thumbnail_url: '/thumb.jpg' },
        { resolveThumbnailSrc }
      )
    ).toBe('/thumb.jpg')
  })

  it('combines title and description for the text-only detail body', () => {
    expect(resolvePostDetailText(textOnlyPost)).toBe('@saara_hazuki すきー！！！')
    expect(resolvePostDetailText({ title: 'T', description: 'T body copy' })).toBe('T body copy')
    expect(resolvePostDetailText({ title: 'T', description: 'Body' })).toBe('T Body')
    expect(resolvePostDetailText({ title: 'T', description: '' })).toBe('')
    expect(resolvePostDetailText(null)).toBe('')
  })
})
