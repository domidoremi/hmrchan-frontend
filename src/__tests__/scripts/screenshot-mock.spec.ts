// @vitest-environment node

import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HTTPRequest, Page, ResponseForRequest } from 'puppeteer'
import { preview, resolveConfig, type PreviewServer } from 'vite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPerformanceFixtureExpectation,
  installScreenshotMock,
} from '../../../scripts/lib/screenshot-mock.ts'

const origin = 'http://127.0.0.1:5173'
const authorId = '019ab001-0000-7000-8001-000000000005'
const authorDetailPath = `/api/v1/authors/${authorId}`
type Listener = (request: HTTPRequest) => Promise<void>
type FixtureResponse = { items: Record<string, unknown>[]; next_cursor: null; has_more: false }

function createPage() {
  const calls: string[] = []
  let intercept: Listener | undefined
  const page = {
    setBypassServiceWorker: vi.fn(async () => {
      calls.push('bypass')
    }),
    setCacheEnabled: vi.fn(async () => {
      calls.push('cache')
    }),
    on: vi.fn((_: 'request', listener: Listener) => {
      calls.push('listener')
      intercept = listener
    }),
    setRequestInterception: vi.fn(async () => {
      calls.push('interception')
    }),
  }

  return {
    calls,
    page,
    async request(url: string, method = 'GET') {
      const request = {
        url: () => url,
        method: () => method,
        respond: vi.fn<(response: Partial<ResponseForRequest>) => Promise<void>>(),
        continue: vi.fn<() => Promise<void>>(),
        abort: vi.fn<() => Promise<void>>(),
      }
      if (!intercept) throw new Error('Request interceptor not installed')
      await intercept(request as unknown as HTTPRequest)
      return request
    },
  }
}

function readCollection(request: Awaited<ReturnType<ReturnType<typeof createPage>['request']>>) {
  expect(request.continue).not.toHaveBeenCalled()
  expect(request.abort).not.toHaveBeenCalled()
  expect(request.respond).toHaveBeenCalledExactlyOnceWith({
    status: 200,
    contentType: 'application/json',
    body: expect.any(String),
  })
  const payload = JSON.parse(String(request.respond.mock.calls[0]![0].body)) as FixtureResponse
  expect(payload).toMatchObject({ next_cursor: null, has_more: false })
  return payload.items
}

describe('screenshot mock interception', () => {
  let fake: ReturnType<typeof createPage>

  beforeEach(async () => {
    fake = createPage()
    await installScreenshotMock(fake.page as unknown as Page, origin)
  })

  it('disables service workers and HTTP cache before enabling interception', () => {
    expect(fake.page.setBypassServiceWorker).toHaveBeenCalledExactlyOnceWith(true)
    expect(fake.page.setCacheEnabled).toHaveBeenCalledExactlyOnceWith(false)
    expect(fake.page.on).toHaveBeenCalledExactlyOnceWith('request', expect.any(Function))
    expect(fake.page.setRequestInterception).toHaveBeenCalledExactlyOnceWith(true)
    expect(fake.calls).toEqual(['bypass', 'cache', 'listener', 'interception'])
  })

  it('serves local post and author records by exact pathname, not misleading query text', async () => {
    const posts = readCollection(await fake.request(`${origin}/api/v1/posts?limit=24`))
    const authors = readCollection(
      await fake.request(`${origin}/api/v1/authors?limit=20&source=/posts`)
    )
    expect(posts[0]).toMatchObject({
      id: expect.any(String),
      title: expect.stringMatching(/\S/),
      content: expect.stringMatching(/\S/),
      author_id: authors[0]?.['id'],
      author_name: authors[0]?.['display_name'],
      published_at: expect.stringContaining('T'),
      media_type: 'image',
      thumbnail_url: expect.stringMatching(/^\/journal\/.+\.webp$/),
    })
    expect(authors[0]).toMatchObject({
      username: expect.stringMatching(/\S/),
      display_name: expect.stringMatching(/\S/),
      avatar_url: posts[0]?.['thumbnail_url'],
    })
    expect(posts.map((post) => post['thumbnail_url']).filter(Boolean)).toHaveLength(7)
    for (const file of posts.map((post) => post['thumbnail_url']).filter(Boolean)) {
      expect(existsSync(new URL(`../../../public${String(file)}`, import.meta.url))).toBe(true)
    }
  })

  it('serves meaningful search results and an empty collection for a query with no matches', async () => {
    const posts = readCollection(
      await fake.request(`${origin}/api/v1/search/posts?q=design&limit=20`)
    )
    const authors = readCollection(
      await fake.request(`${origin}/api/v1/search/authors?q=design&limit=20`)
    )
    expect(posts.length).toBeGreaterThan(1)
    expect(posts.every((post) => String(post['content']).includes('design'))).toBe(true)
    expect(authors.length).toBeGreaterThan(1)
    expect(authors[0]).toMatchObject({ description: expect.stringContaining('design') })
    expect(readCollection(await fake.request(`${origin}/api/v1/search/posts?q=no-match`))).toEqual(
      []
    )
  })

  it('derives expected home, explore, and search post IDs and media from the served fixture', async () => {
    const posts = readCollection(await fake.request(`${origin}/api/v1/posts?limit=24`))
    const results = readCollection(
      await fake.request(`${origin}/api/v1/search/posts?q=design&limit=20`)
    )
    const expectedPosts = (items: Record<string, unknown>[]) =>
      items.map((item) => ({ id: item['id'], mediaUrl: item['thumbnail_url'] }))
    expect(getPerformanceFixtureExpectation('home')).toMatchObject({
      page: 'home',
      posts: expectedPosts(posts.slice(0, 6)),
      requiredApiPaths: ['/api/v1/posts', '/api/v1/schedules', '/api/v1/discussions'],
    })
    expect(getPerformanceFixtureExpectation('explore').posts).toEqual(expectedPosts(posts))
    expect(getPerformanceFixtureExpectation('search').posts).toEqual(expectedPosts(results))
    expect(getPerformanceFixtureExpectation('search', 'no-match').posts).toEqual([])
  })

  it('rejects exactly the session bootstrap POST locally and never serves it as a fixture GET', async () => {
    const path = `${origin}/api/v1/auth/session:resolve`
    const bootstrap = await fake.request(path, 'POST')
    const unknownGet = await fake.request(path)
    expect(bootstrap.respond).toHaveBeenCalledWith(expect.objectContaining({ status: 405 }))
    expect(unknownGet.respond).toHaveBeenCalledWith(expect.objectContaining({ status: 503 }))
  })

  it('serves a known author detail as the same object returned by the author list', async () => {
    const authors = readCollection(await fake.request(`${origin}/api/v1/authors`))
    const author = authors.find(({ id }) => id === authorId)
    expect(author).toBeDefined()
    const result = await fake.request(`${origin}${authorDetailPath}`)
    expect(result.respond).toHaveBeenCalledExactlyOnceWith({
      status: 200,
      contentType: 'application/json',
      body: expect.any(String),
    })
    expect(JSON.parse(String(result.respond.mock.calls[0]![0].body))).toEqual(author)
    expect(result.continue).not.toHaveBeenCalled()
    expect(result.abort).not.toHaveBeenCalled()
  })

  it('returns real discussion titles, authors, and reply counts', async () => {
    const items = readCollection(await fake.request(`${origin}/api/v1/discussions?limit=20`))
    expect(items.length).toBeGreaterThan(1)
    expect(items[0]).toMatchObject({
      title: expect.stringMatching(/\S/),
      content: expect.stringMatching(/\S/),
      category: 'general',
      author: { username: expect.stringMatching(/\S/) },
      comments_count: expect.any(Number),
      is_pinned: true,
    })
  })

  it('uses the requested Taipei month and clips events to the requested interval', async () => {
    const query = new URLSearchParams({
      limit: '100',
      start: '2028-02-09T00:00:00+08:00',
      end: '2028-02-29T23:59:59+08:00',
      published_only: 'true',
    })
    const items = readCollection(await fake.request(`${origin}/api/v1/schedules?${query}`))
    expect(items.map((item) => item['start_date'])).toEqual([
      '2028-02-10T20:00:00+08:00',
      '2028-02-12T21:00:00+08:00',
    ])
    expect(items[0]).toMatchObject({
      category: 'media',
      title: expect.stringMatching(/\S/),
      description: expect.stringMatching(/\S/),
      is_published: true,
    })
    const month = readCollection(await fake.request(`${origin}/api/v1/schedules?month=2027-01`))
    expect(month[0]?.['start_date']).toBe('2027-01-08T18:00:00+08:00')
  })

  it.each([
    [`${origin}/explore`, 'GET'],
    [`${origin}/@vite/client`, 'GET'],
    [`${origin}/src/main.ts?proxy=/api/v1/posts`, 'GET'],
    [`${origin}/assets/main.css`, 'GET'],
    [`${origin}/journal/himeri-garden.webp`, 'GET'],
    ['data:image/gif;base64,R0lGODlh', 'GET'],
    [`blob:${origin}/local-image`, 'GET'],
  ])('continues local resources: %s', async (url, method) => {
    const result = await fake.request(url, method)
    expect(result.continue).toHaveBeenCalledTimes(1)
    expect(result.abort).not.toHaveBeenCalled()
    expect(result.respond).not.toHaveBeenCalled()
  })

  it.each([
    ['https://outside.invalid/redirect-target', 'GET'],
    ['http://127.0.0.1:5174/api/v1/posts', 'GET'],
    ['blob:https://outside.invalid/image', 'GET'],
    ['file:///tmp/local.html', 'GET'],
    ['not a URL', 'GET'],
    [`${origin}/explore`, 'POST'],
  ])('aborts external or unsupported requests: %s', async (url, method) => {
    const result = await fake.request(url, method)
    expect(result.abort).toHaveBeenCalledExactlyOnceWith('blockedbyclient')
    expect(result.continue).not.toHaveBeenCalled()
    expect(result.respond).not.toHaveBeenCalled()
  })

  it.each([
    ['/api', 'GET', 503],
    ['/api-extra', 'GET', 503],
    ['/api/v1/posts/detail?source=/api/v1/posts', 'GET', 503],
    ['/api/v1/posts/', 'GET', 503],
    ['/api/v1/authors/019ab001-0000-7000-8001-000000000999', 'GET', 503],
    [`${authorDetailPath}/`, 'GET', 503],
    [`${authorDetailPath}/posts`, 'GET', 503],
    [authorDetailPath, 'PUT', 405],
    ['/api/v2/unknown', 'GET', 503],
    ['/uploads', 'GET', 503],
    ['/uploads/avatars/example.webp', 'GET', 503],
    ['/api/v1/posts', 'POST', 405],
    ['/uploads/avatar', 'PUT', 405],
    ['/api/v1/schedules?month=2028-13', 'GET', 400],
    ['/api/v1/schedules?start=bad', 'GET', 400],
    ['/api/v1/schedules?start=2028-02-29&end=2028-02-01', 'GET', 400],
  ])('never forwards a failing proxy request: %s %s', async (path, method, status) => {
    const result = await fake.request(`${origin}${path}`, method)
    expect(result.respond).toHaveBeenCalledExactlyOnceWith({
      status,
      contentType: 'application/json',
      body: expect.stringContaining('"detail"'),
    })
    expect(result.continue).not.toHaveBeenCalled()
    expect(result.abort).not.toHaveBeenCalled()
  })
})

describe('Vite performance fixtures', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('keeps fixture middleware out of builds and ordinary preview', async () => {
    vi.stubEnv('VITE_CLIENT_CONTRACT_VERSION', 'local-perf-fixture-test')
    vi.stubEnv('VITE_DISABLE_PREVIEW_PROXY', 'false')
    vi.stubEnv('LOCAL_PERF_FIXTURES', 'true')
    const build = await resolveConfig({ logLevel: 'silent' }, 'build', 'production')
    vi.stubEnv('LOCAL_PERF_FIXTURES', 'false')
    const ordinaryPreview = await resolveConfig(
      { logLevel: 'silent' },
      'serve',
      'production',
      'production',
      true
    )
    expect(build.plugins.map(({ name }) => name)).not.toContain('local-perf-fixtures')
    expect(ordinaryPreview.plugins.map(({ name }) => name)).not.toContain('local-perf-fixtures')
    expect(ordinaryPreview.preview.proxy).toHaveProperty('/api')
    expect(ordinaryPreview.preview.proxy).toHaveProperty('/uploads')
  }, 30_000)

  it('fails before binding a port when the preview build is missing', async () => {
    vi.stubEnv('VITE_CLIENT_CONTRACT_VERSION', 'local-perf-fixture-test')
    vi.stubEnv('LOCAL_PERF_FIXTURES', 'true')
    const outDir = await mkdtemp(join(tmpdir(), 'hmrchan-perf-preview-'))
    let server: Awaited<ReturnType<typeof preview>> | undefined

    try {
      await expect(
        preview({
          logLevel: 'silent',
          build: { outDir },
          preview: { host: '127.0.0.1', port: 0, open: false },
        }).then((result) => {
          server = result
        })
      ).rejects.toThrow('Performance fixture preview requires a built index.html')
    } finally {
      await server?.close()
      await rmdir(outDir)
    }
  }, 30_000)

  it('forwards only in ordinary preview and serves read-only fixtures locally', async () => {
    let upstreamRequests = 0
    const upstream = createServer((_, res) => {
      upstreamRequests++
      res.writeHead(502).end('loopback upstream')
    })
    const outDir = await mkdtemp(join(tmpdir(), 'hmrchan-perf-preview-'))
    const indexFile = join(outDir, 'index.html')
    let server: Awaited<ReturnType<typeof preview>> | undefined

    try {
      await writeFile(indexFile, '<!doctype html><title>Isolated preview</title>', 'utf8')
      upstream.listen(0, '127.0.0.1')
      await once(upstream, 'listening')
      const upstreamAddress = upstream.address()
      if (!upstreamAddress || typeof upstreamAddress === 'string')
        throw new Error('No upstream port')
      const upstreamUrl = `http://127.0.0.1:${upstreamAddress.port}`
      vi.stubEnv('VITE_CLIENT_CONTRACT_VERSION', 'local-perf-fixture-test')
      vi.stubEnv('VITE_DISABLE_PREVIEW_PROXY', 'false')
      for (const name of [
        'VITE_API_BASE_URL',
        'VITE_IDENTITY_API_BASE_URL',
        'VITE_COMMUNITY_API_BASE_URL',
        'VITE_CONTENT_API_BASE_URL',
      ]) {
        vi.stubEnv(name, upstreamUrl)
      }
      const probePath = '/fixture-proxy-probe'
      const startPreview = (host: string) =>
        preview({
          logLevel: 'silent',
          build: { outDir },
          preview: {
            host,
            port: 0,
            open: false,
            proxy: { '/api': upstreamUrl, '/uploads': upstreamUrl, [probePath]: upstreamUrl },
          },
        })
      const previewOrigin = ({ httpServer }: PreviewServer) => {
        const address = httpServer.address()
        if (!address || typeof address === 'string') throw new Error('No preview port')
        expect(address.address).toBe('127.0.0.1')
        return `http://127.0.0.1:${address.port}`
      }

      vi.stubEnv('LOCAL_PERF_FIXTURES', 'false')
      server = await startPreview('127.0.0.1')
      const forwarded = await fetch(`${previewOrigin(server)}${probePath}`, {
        headers: { Accept: 'text/html' },
        redirect: 'error',
      })
      expect(forwarded.status).toBe(502)
      expect(await forwarded.text()).toBe('loopback upstream')
      expect(upstreamRequests).toBe(1)
      await server.close()
      upstreamRequests = 0

      vi.stubEnv('LOCAL_PERF_FIXTURES', 'true')
      server = await startPreview('localhost')
      const localOrigin = previewOrigin(server)
      const get = (path: string, init?: RequestInit) =>
        fetch(`${localOrigin}${path}`, { redirect: 'error', ...init })

      const [
        home,
        explore,
        search,
        unproxied,
        posts,
        results,
        empty,
        unknown,
        upload,
        write,
        preflight,
      ] = await Promise.all([
        get('/'),
        get('/explore', { headers: { Accept: 'text/html' } }),
        get('/search?q=design', { headers: { Accept: 'text/html' } }),
        get(probePath, { headers: { Accept: 'text/html' } }),
        get('/api/v1/posts?limit=24'),
        get('/api/v1/search/posts?q=design&limit=20'),
        get('/api/v1/search/posts?q=no-match'),
        get('/api/v1/unknown', { headers: { Accept: 'text/html' } }),
        get('/uploads/avatar.webp', { headers: { Accept: 'text/html' } }),
        get('/api/v1/posts', { method: 'POST' }),
        get('/api/v1/posts', {
          method: 'OPTIONS',
          headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
        }),
      ])
      for (const page of [home, explore, search, unproxied]) {
        expect(page.status).toBe(200)
        expect(await page.text()).toContain('<title>Isolated preview</title>')
      }
      expect([
        posts.status,
        results.status,
        empty.status,
        unknown.status,
        upload.status,
        write.status,
        preflight.status,
      ]).toEqual([200, 200, 200, 503, 503, 405, 405])
      expect(((await posts.json()) as FixtureResponse).items).toHaveLength(8)
      expect(((await results.json()) as FixtureResponse).items).toHaveLength(4)
      expect(await empty.json()).toEqual({ items: [], next_cursor: null, has_more: false })
      expect(write.headers.get('Allow')).toBe('GET')
      for (const failure of [unknown, upload, write, preflight]) {
        expect(await failure.json()).toEqual({ detail: expect.any(String) })
      }
      expect(upstreamRequests).toBe(0)
      expect(server.config.preview.proxy).toBeUndefined()
    } finally {
      try {
        await server?.close()
      } finally {
        if (upstream.listening)
          await new Promise<void>((resolve) => upstream.close(() => resolve()))
        if (existsSync(indexFile)) await unlink(indexFile)
        await rmdir(outDir)
      }
    }
  }, 30_000)
})
