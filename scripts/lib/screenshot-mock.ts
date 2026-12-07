import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { HTTPRequest, Page } from 'puppeteer'
import type { Plugin } from 'vite'
import type { PerformanceFixtureExpectation, PerformancePage } from './lighthouse-content'
import type { AuthorListItem } from '../../src/api/authorService'
import type { Discussion, DiscussionCategory } from '../../src/api/discussionService'
import type { PostListItem } from '../../src/api/postService'
import type { ScheduleCategory, ScheduleResponse } from '../../src/api/scheduleService'
import reference from '../../src/features/journal/reference-data.json' with { type: 'json' }

const fixtureDate = '2026-11-01T12:00:00+08:00'
const fixtureId = (group: number, index: number) =>
  `019ab001-0000-7000-800${group}-${String(index + 1).padStart(12, '0')}`
const localPhoto = (image: string | null) => (image ? `/journal/${image}` : null)

const authors = reference.posts.map((post, index): AuthorListItem => ({
  id: fixtureId(1, index),
  platform: post.platform,
  username: `journal-${post.id}`,
  display_name: post.author,
  avatar_url: localPhoto(post.image),
  description: index % 2 === 0 ? 'Stage design and wardrobe notes' : 'Music and photo journal',
  is_verified: false,
  post_count: 20 + index,
}))

const posts = reference.posts.map((post, index): PostListItem => {
  const author = authors[index]!
  const image = localPhoto(post.image)
  const content = index % 2 === 0 ? `${post.text} Stage design notes.` : post.text
  return {
    id: fixtureId(2, index),
    platform: post.platform,
    title: post.title,
    content,
    description: content,
    author_id: author.id,
    author_name: post.author,
    author_username: author.username,
    author_avatar_url: author.avatar_url ?? null,
    published_at: fixtureDate,
    media_type: image ? 'image' : 'text',
    thumbnail_url: image,
    stream_url: image,
    media_count: image ? 1 : 0,
    like_count: post.likes,
    view_count: post.likes * 10,
    comment_count: index + 2,
    tags: post.tags,
  }
})

const discussionCategories: DiscussionCategory[] = ['general', 'sharing']
const discussions = reference.discussions.map((item, index): Discussion => ({
  id: fixtureId(3, index),
  title: item.title,
  content: item.text,
  category: discussionCategories[index % discussionCategories.length]!,
  author: { id: fixtureId(4, index), username: item.author },
  tags: [item.category],
  view_count: item.replies * 12,
  likes_count: item.replies * 2,
  comments_count: item.replies,
  is_pinned: item.pinned ?? false,
  created_at: fixtureDate,
}))

const scheduleCategories: Record<string, ScheduleCategory> = {
  LIVE: 'live',
  RADIO: 'media',
}

function scheduleItems(query: URLSearchParams): ScheduleResponse[] | null {
  const start = query.get('start')
  const end = query.get('end')
  const month = query.get('month') ?? (start ?? end ?? fixtureDate).slice(0, 7)
  const lowerBound = start === null ? -Infinity : Date.parse(start)
  const upperBound = end === null ? Infinity : Date.parse(end)
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    Number.isNaN(lowerBound) ||
    Number.isNaN(upperBound) ||
    lowerBound > upperBound
  ) {
    return null
  }

  return reference.events
    .map((event, index): ScheduleResponse => {
      const day = String(event.day).padStart(2, '0')
      return {
        id: fixtureId(5, index),
        title: event.title,
        description: event.desc,
        category: scheduleCategories[event.type] ?? 'other',
        start_date: `${month}-${day}T${event.time.slice(0, 5)}:00+08:00`,
        is_all_day: false,
        venue: event.venue,
        is_published: true,
        created_at: fixtureDate,
      }
    })
    .filter((event) => {
      const time = Date.parse(event.start_date)
      return time >= lowerBound && time <= upperBound
    })
}

function matches(query: URLSearchParams, ...fields: (string | null | undefined)[]): boolean {
  const term = query.get('q')?.trim().toLowerCase() ?? ''
  return fields.some((field) => (field ?? '').toLowerCase().includes(term))
}

function collection(url: URL): readonly unknown[] | null | undefined {
  const query = url.searchParams
  switch (url.pathname) {
    case '/api/v1/posts':
      return posts
    case '/api/v1/search/posts':
      return posts.filter((item) => matches(query, item.title, item.content, ...(item.tags ?? [])))
    case '/api/v1/authors':
      return authors
    case '/api/v1/search/authors':
      return authors.filter((item) =>
        matches(query, item.username, item.display_name, item.description)
      )
    case '/api/v1/schedules':
      return scheduleItems(query)
    case '/api/v1/discussions':
      return discussions
    default:
      return undefined
  }
}

/** Mirrors the initial post collection rendered by both Journal editions. */
export function getPerformanceFixtureExpectation(
  page: PerformancePage,
  query = 'design'
): PerformanceFixtureExpectation {
  const path = page === 'search' ? '/api/v1/search/posts' : '/api/v1/posts'
  const url = new URL(path, 'http://127.0.0.1')
  if (page === 'search') url.searchParams.set('q', query)
  const items = collection(url) as PostListItem[]
  return {
    page,
    posts: (page === 'home' ? items.slice(0, 6) : items).map((post) => ({
      id: post.id,
      mediaUrl: post.thumbnail_url ?? null,
    })),
    requiredApiPaths: page === 'home' ? [path, '/api/v1/schedules', '/api/v1/discussions'] : [path],
    allowedApiPaths: [
      '/api/v1/posts',
      '/api/v1/search/posts',
      '/api/v1/authors',
      '/api/v1/search/authors',
      '/api/v1/schedules',
      '/api/v1/discussions',
      ...authors.map(({ id }) => `/api/v1/authors/${id}`),
    ],
  }
}

function getLocalFixtureResponse(
  url: URL,
  method: string | undefined
): { status: number; payload: object } | undefined {
  // Vite's proxy uses prefix matches, including paths outside the fixture routes.
  if (!url.pathname.startsWith('/api') && !url.pathname.startsWith('/uploads')) return undefined
  if (method !== 'GET') {
    return { status: 405, payload: { detail: 'Screenshot fixtures are read-only.' } }
  }
  const items = collection(url)
  if (items === undefined) {
    const author = authors.find(({ id }) => url.pathname === `/api/v1/authors/${id}`)
    if (author) return { status: 200, payload: author }
    return { status: 503, payload: { detail: 'No screenshot fixture for this endpoint.' } }
  }
  if (items === null) {
    return { status: 400, payload: { detail: 'Invalid screenshot schedule range.' } }
  }
  const limit = Number(url.searchParams.get('limit'))
  const page = url.searchParams.get('cursor')
    ? []
    : Number.isSafeInteger(limit) && limit > 0
      ? items.slice(0, limit)
      : items
  return { status: 200, payload: { items: page, next_cursor: null, has_more: false } }
}

function intercept(request: HTTPRequest, origin: string): Promise<void> {
  const url = URL.parse(request.url())
  if (!url) return request.abort('blockedbyclient')

  const method = request.method()
  const isGet = method === 'GET'
  if (isGet && (url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === origin))) {
    return request.continue()
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) {
    return request.abort('blockedbyclient')
  }

  const fixture = getLocalFixtureResponse(url, method)
  if (fixture) {
    return request.respond({
      status: fixture.status,
      contentType: 'application/json',
      body: JSON.stringify(fixture.payload),
    })
  }

  return isGet ? request.continue() : request.abort('blockedbyclient')
}

/** Intercepts this page's requests before navigation; it is not a network sandbox. */
export async function installScreenshotMock(page: Page, origin: string): Promise<void> {
  const target = new URL(origin)
  if (!['http:', 'https:'].includes(target.protocol)) {
    throw new Error('Screenshot mock requires an HTTP(S) origin.')
  }
  await page.setBypassServiceWorker(true)
  await page.setCacheEnabled(false)
  page.on('request', (request) => intercept(request, target.origin))
  await page.setRequestInterception(true)
}

export function localPerfFixturesPlugin(): Plugin {
  return {
    name: 'local-perf-fixtures',
    configResolved({ preview, root, environments }) {
      // Vite skips its missing-build check for configurePreviewServer plugins.
      const index = resolve(root, environments['client']!.build.outDir, 'index.html')
      if (!statSync(index, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`Performance fixture preview requires a built index.html: ${index}`)
      }
      // Vite has already merged CLI/inline overrides and inherited the dev proxy.
      preview.host = '127.0.0.1'
      delete preview.proxy
      preview.cors = false
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = URL.parse(req.url ?? '', 'http://127.0.0.1')
        const fixture = url && getLocalFixtureResponse(url, req.method)
        if (!fixture && req.method === 'GET') return next()

        res.statusCode = fixture ? fixture.status : 405
        if (res.statusCode === 405) res.setHeader('Allow', 'GET')
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(fixture ? fixture.payload : { detail: 'Fixtures are read-only.' }))
      })
    },
  }
}
