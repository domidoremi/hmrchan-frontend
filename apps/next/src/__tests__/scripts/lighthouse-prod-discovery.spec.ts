import { describe, expect, it, vi } from 'vitest'

import { discoverAuditTargets } from '../../../scripts/lib/lighthouse-prod-discovery.mjs'

function createTextResponse(body: string) {
  return new Response(body)
}

function createJsonResponse(body: unknown) {
  return Response.json(body)
}

function createStatusResponse(status: number) {
  return new Response(null, { status })
}

describe('discoverAuditTargets', () => {
  it.each([
    'https://fixture-user@audit.invalid',
    'https://audit.invalid/fixture-path',
    'https://audit.invalid/?fixture-query',
    'https://audit.invalid/#fixture-fragment',
    'https://@audit.invalid/',
    'https://audit.invalid/?',
    'https://audit.invalid/#',
    'https://audit.invalid/subpath/..',
    'https://audit.invalid//',
    'https://audit.invalid\\',
    'https://audit.invalid:65536/',
    'ftp://audit.invalid/',
    '',
  ])('rejects non-origin input %j before starting discovery', async (base) => {
    const fetchImpl = vi.fn<typeof fetch>()

    await expect(discoverAuditTargets({ base, fallbackEntries: [], fetchImpl })).rejects.toThrow(
      'expected an HTTP(S) site origin'
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('uses the default origin when no base is supplied', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }))

    const manifest = await discoverAuditTargets({ fallbackEntries: [], fetchImpl })

    expect(manifest.base).toBe('https://momichan.com')
    expect(fetchImpl.mock.calls.slice(0, 2).map(([url]) => url)).toEqual([
      'https://momichan.com/sitemap.xml',
      'https://momichan.com/robots.txt',
    ])
  })

  it.each([
    ['https://Audit.Invalid:443/', 'https://audit.invalid'],
    ['http://[0:0:0:0:0:0:0:1]:4181/', 'http://[::1]:4181'],
  ])('discovers from the canonical origin for %s', async (base, origin) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }))

    const manifest = await discoverAuditTargets({ base, fallbackEntries: [], fetchImpl })

    expect(manifest.base).toBe(origin)
    expect(fetchImpl.mock.calls.slice(0, 2).map(([url]) => url)).toEqual([
      `${origin}/sitemap.xml`,
      `${origin}/robots.txt`,
    ])
  })

  it('combines sitemap, whitelist, api samples, and exclusion rules into a manifest', async () => {
    const origin = 'http://127.0.0.1:4181'
    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset>
        <url><loc>${origin}/</loc></url>
        <url><loc>${origin}/explore?sort=recent</loc></url>
        <url><loc>${origin}/authors</loc></url>
        <url><loc>${origin}/favorites</loc></url>
      </urlset>`

    const robots = `
      User-agent: *
      Allow: /
      Disallow: /api/
      Disallow: /favorites
      Disallow: /login
      Disallow: /register
      Disallow: /forgot-password
      Disallow: /reset-password
      Disallow: /verify-email
    `

    const liveDetailPattern =
      /\/api\/v1\/(?:authors|posts|discussions|schedules)\/(?:author-\d+|post-\d+|discussion-\d+|schedule-\d+)$/
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/sitemap.xml')) return createTextResponse(sitemap)
      if (url.endsWith('/robots.txt')) return createTextResponse(robots)
      if (url.includes('/api/v1/authors')) {
        return createJsonResponse({ items: [{ id: 'author-1' }, { id: 'author-2' }] })
      }
      if (url.includes('/api/v1/posts')) {
        return createJsonResponse({
          items: [{ id: 'post-1' }, { id: 'post-2' }, { id: 'post-3' }],
        })
      }
      if (url.includes('/api/v1/discussions')) {
        return createJsonResponse({ items: [{ id: 'discussion-1' }] })
      }
      if (url.includes('/api/v1/schedules')) {
        return createJsonResponse({ items: [{ id: 'schedule-1' }] })
      }
      if (liveDetailPattern.test(url)) return createJsonResponse({ id: url.split('/').pop() })

      throw new Error(`Unexpected URL: ${url}`)
    })

    const manifest = await discoverAuditTargets({
      base: `${origin}/`,
      fallbackEntries: [],
      fetchImpl,
    })

    expect(manifest).toMatchObject({
      base: origin,
      sitemapUrl: `${origin}/sitemap.xml`,
      robotsUrl: `${origin}/robots.txt`,
    })
    expect(fetchImpl.mock.calls.slice(0, 2).map(([url]) => url)).toEqual([
      `${origin}/sitemap.xml`,
      `${origin}/robots.txt`,
    ])
    expect(manifest.entries).toHaveLength(21)
    expect(manifest.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ url: `${origin}/explore?sort=recent`, indexedInSitemap: true }),
      ])
    )
    expect(manifest.entries.map((entry) => entry.url)).not.toContain(`${origin}/favorites`)
    expect(manifest.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: `${origin}/favorites`,
        }),
      ])
    )

    const home = manifest.entries.find((entry) => entry.url === `${origin}/`)
    expect(home).toMatchObject({
      pageType: 'home',
      discoverySource: 'sitemap',
      indexedInSitemap: true,
    })

    const login = manifest.entries.find((entry) => entry.url === `${origin}/login`)
    expect(login).toMatchObject({
      pageType: 'anonymous-auth',
      discoverySource: 'route-whitelist',
      robotsDisallowed: true,
    })

    expect(
      manifest.entries
        .filter((entry) => entry.pageType === 'author-detail')
        .map((entry) => entry.url)
    ).toEqual([`${origin}/author/author-1`, `${origin}/author/author-2`])
    expect(
      manifest.entries.filter((entry) => entry.pageType === 'post-detail').map((entry) => entry.url)
    ).toEqual([`${origin}/post/post-1`, `${origin}/post/post-2`, `${origin}/post/post-3`])
    expect(
      manifest.entries
        .filter((entry) => entry.pageType === 'discussion-detail')
        .map((entry) => entry.url)
    ).toEqual([`${origin}/community/discussions/discussion-1`])
    expect(
      manifest.entries
        .filter((entry) => entry.pageType === 'schedule-detail')
        .map((entry) => entry.url)
    ).toEqual([`${origin}/schedule/schedule-1`])

    expect(manifest.coverage.gaps).toEqual([])
  })

  it('uses fallback entries when live detail discovery cannot satisfy quotas', async () => {
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (url.endsWith('/sitemap.xml')) return createTextResponse('<urlset></urlset>')
      if (url.endsWith('/robots.txt')) return createTextResponse('User-agent: *\nAllow: /')
      if (url.includes('/api/v1/authors')) return createJsonResponse({ items: [] })
      if (url.endsWith('/api/v1/posts/post-1')) return createJsonResponse({ id: 'post-1' })
      if (url.includes('/api/v1/posts')) return createJsonResponse({ items: [{ id: 'post-1' }] })
      if (url.includes('/api/v1/discussions')) return createJsonResponse({ items: [] })
      if (url.includes('/api/v1/schedules')) return createJsonResponse({ items: [] })
      if (url.endsWith('/api/v1/authors/fallback-author-a')) {
        return createJsonResponse({ id: 'fallback-author-a' })
      }
      if (url.endsWith('/api/v1/authors/fallback-author-b')) {
        return createJsonResponse({ id: 'fallback-author-b' })
      }
      if (url.endsWith('/api/v1/discussions/fallback-discussion')) {
        return createJsonResponse({ id: 'fallback-discussion' })
      }
      if (init?.method === 'HEAD') {
        return createStatusResponse(200)
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const manifest = await discoverAuditTargets({
      base: 'https://momichan.com',
      fetchImpl,
      fallbackEntries: [
        { url: 'https://momichan.com/author/fallback-author-a' },
        { url: 'https://momichan.com/author/fallback-author-b' },
        { url: 'https://momichan.com/community/discussions/fallback-discussion' },
      ],
    })

    expect(
      manifest.entries
        .filter((entry) => entry.pageType === 'author-detail')
        .map((entry) => entry.url)
    ).toEqual([
      'https://momichan.com/author/fallback-author-a',
      'https://momichan.com/author/fallback-author-b',
    ])

    expect(
      manifest.entries
        .filter((entry) => entry.pageType === 'discussion-detail')
        .map((entry) => entry.url)
    ).toEqual(['https://momichan.com/community/discussions/fallback-discussion'])

    expect(manifest.coverage.gaps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ pageType: 'schedule-detail', missing: 1 }),
        expect.objectContaining({ pageType: 'post-detail', missing: 2 }),
      ])
    )
    expect(manifest.coverage.rejectedFallbacks).toEqual([])
  })

  it('rejects unreachable fallback detail URLs before they enter the manifest', async () => {
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (url.endsWith('/sitemap.xml')) return createTextResponse('<urlset></urlset>')
      if (url.endsWith('/robots.txt')) return createTextResponse('User-agent: *\nAllow: /')
      if (url.includes('/api/v1/authors')) return createJsonResponse({ items: [] })
      if (url.includes('/api/v1/posts')) return createJsonResponse({ items: [] })
      if (url.includes('/api/v1/discussions')) return createJsonResponse({ items: [] })
      if (url.endsWith('/api/v1/schedules/stale-sample')) return createStatusResponse(404)
      if (url.includes('/api/v1/schedules')) return createJsonResponse({ items: [] })
      if (init?.method === 'HEAD' && url.endsWith('/schedule/stale-sample')) {
        return createStatusResponse(200)
      }
      if (init?.method === 'HEAD') return createStatusResponse(200)
      throw new Error(`Unexpected URL: ${url}`)
    }

    const manifest = await discoverAuditTargets({
      base: 'https://momichan.com',
      fetchImpl,
      fallbackEntries: [
        { url: 'https://momichan.com/schedule/stale-sample', pageType: 'schedule-detail' },
      ],
    })

    expect(manifest.entries.map((entry) => entry.url)).not.toContain(
      'https://momichan.com/schedule/stale-sample'
    )
    expect(manifest.coverage.rejectedFallbacks).toEqual([
      expect.objectContaining({
        url: 'https://momichan.com/schedule/stale-sample',
        pageType: 'schedule-detail',
        status: 404,
        phase: 'detail-api',
        probeUrl: 'https://momichan.com/api/v1/schedules/stale-sample',
      }),
    ])
    expect(manifest.coverage.gaps).toEqual(
      expect.arrayContaining([expect.objectContaining({ pageType: 'schedule-detail', missing: 1 })])
    )
  })

  it('rejects legacy UUIDv4 post samples before probing detail APIs', async () => {
    const legacyPostId = '4df78e2b-4a70-4df1-8956-2e249376a336'
    const strictPostId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a001'
    const probedUrls: string[] = []

    const fetchImpl = async (url: string) => {
      probedUrls.push(url)
      if (url.endsWith('/sitemap.xml')) return createTextResponse('<urlset></urlset>')
      if (url.endsWith('/robots.txt')) return createTextResponse('User-agent: *\nAllow: /')
      if (url.includes('/api/v1/authors')) return createJsonResponse({ items: [] })
      if (url.endsWith(`/api/v1/posts/${strictPostId}`)) {
        return createJsonResponse({ id: strictPostId })
      }
      if (url.endsWith('/api/v1/posts?limit=10')) {
        return createJsonResponse({ items: [{ id: legacyPostId }, { id: strictPostId }] })
      }
      if (url.includes('/api/v1/discussions')) return createJsonResponse({ items: [] })
      if (url.includes('/api/v1/schedules')) return createJsonResponse({ items: [] })
      throw new Error(`Unexpected URL: ${url}`)
    }

    const manifest = await discoverAuditTargets({
      base: 'https://momichan.com',
      fallbackEntries: [],
      fetchImpl,
    })

    expect(manifest.entries.map((entry) => entry.url)).toContain(
      `https://momichan.com/post/${strictPostId}`
    )
    expect(manifest.entries.map((entry) => entry.url)).not.toContain(
      `https://momichan.com/post/${legacyPostId}`
    )
    expect(probedUrls).not.toContain(`https://momichan.com/api/v1/posts/${legacyPostId}`)
    expect(manifest.coverage.rejectedFallbacks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: `https://momichan.com/post/${legacyPostId}`,
          pageType: 'post-detail',
          phase: 'strict-uuidv7-contract',
        }),
      ])
    )
  })
})
