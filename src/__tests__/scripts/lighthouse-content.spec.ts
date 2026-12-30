import { Audit, Gatherer, type Artifacts, type Config } from 'lighthouse'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getContentConfig,
  validatePerformanceNetwork,
  type PerformanceContentObservation,
  type PerformanceFixtureExpectation,
} from '../../../scripts/lib/lighthouse-content.ts'

const origin = 'http://127.0.0.1:5173'
const expectation: PerformanceFixtureExpectation = {
  page: 'explore',
  posts: [
    { id: 'one', mediaUrl: '/journal/one.webp' },
    { id: 'two', mediaUrl: '/journal/two.webp' },
  ],
  requiredApiPaths: ['/api/v1/posts'],
  allowedApiPaths: ['/api/v1/posts'],
}
const selectors = {
  home: '[data-journal-page="home"] :is(.cover-story, .idol-feature-story):not([inert]) h2 [data-open]',
  explore:
    '[data-journal-page="explore"] :is(.post-card[data-post], .archive-result-row[data-post])',
  search: '.search-results .posts-masonry__item .post-card[data-post-id]',
}

function cards(attributes = '', firstImage = '<img src="/journal/one.webp">') {
  return `<article class="post-card" data-post="one">
    <button class="post-media">${firstImage}</button>
  </article>
  <article class="post-card" data-post="two" ${attributes}>
    <button class="post-media"><img src="/journal/two.webp"></button>
  </article>`
}

async function capture(
  html: string,
  fixture: PerformanceFixtureExpectation | null = expectation,
  observedUrl = `${origin}/${fixture?.page ?? 'explore'}`
) {
  const page = fixture?.page ?? 'explore'
  const url = `${origin}/${page === 'home' ? '' : page}`
  const config = getContentConfig(url, selectors[page], 'desktop', fixture ?? undefined)
  const definition = config.artifacts?.[0]?.gatherer
  if (typeof definition !== 'object' || !('instance' in definition)) {
    throw new Error('Missing content gatherer')
  }
  const gatherer = definition.instance
  const documentFixture = document.implementation.createHTMLDocument('')
  documentFixture.body.innerHTML = html
  for (const element of documentFixture.querySelectorAll('*')) {
    element.getBoundingClientRect = () =>
      new DOMRect(0, element.closest('[data-offscreen]') ? 2_000 : 0, 100, 100)
    element.checkVisibility = () => !element.closest('[data-hidden]')
    if (element instanceof HTMLImageElement) {
      Object.defineProperties(element, {
        complete: { value: !element.hasAttribute('data-incomplete') },
        naturalWidth: { value: element.hasAttribute('data-broken') ? 0 : 480 },
        naturalHeight: { value: element.hasAttribute('data-broken') ? 0 : 640 },
      })
    }
  }
  vi.stubGlobal('document', documentFixture)
  vi.stubGlobal('location', new URL(observedUrl))
  vi.stubGlobal('innerWidth', 1200)
  vi.stubGlobal('innerHeight', 900)
  // Detached documents have no browsing context for JSDOM's computed styles.
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    backgroundImage: element.style.backgroundImage,
  }))
  vi.stubGlobal('fetch', vi.fn())
  vi.stubGlobal('scrollTo', vi.fn())
  const context = {
    driver: {
      executionContext: {
        evaluate: async (fn: (...args: unknown[]) => unknown, { args }: { args: unknown[] }) =>
          fn(...args),
      },
    },
  } as Parameters<Gatherer['stopInstrumentation']>[0]
  await gatherer.stopInstrumentation(context)
  expect(fetch).not.toHaveBeenCalled()
  expect(scrollTo).not.toHaveBeenCalled()
  return { artifact: await gatherer.getArtifact(context), config }
}

async function observe(html: string, fixture = expectation, observedUrl?: string) {
  const { artifact } = await capture(html, fixture, observedUrl)
  expect(typeof artifact).toBe('object')
  return artifact as PerformanceContentObservation
}

function audit(config: Config, artifact: unknown) {
  const implementation = config.audits?.[0] as typeof Audit
  return implementation.audit({ HmrchanRenderedContent: artifact } as Artifacts, {} as never)
}

afterEach(() => vi.unstubAllGlobals())

describe('fixed-fixture Lighthouse content', () => {
  it('preserves the boolean artifact and audit product when no fixture is requested', async () => {
    const { artifact, config } = await capture(
      '<main data-journal-page="explore"><article class="post-card" data-post="live">Live content</article></main>',
      null
    )
    expect(artifact).toBe(true)
    expect(audit(config, artifact)).toEqual({ score: 1 })
  })

  it('records the exact post set and loaded primary media in audit details', async () => {
    const { artifact, config } = await capture(
      `<main data-journal-page="explore">${cards()}</main>`
    )
    expect(artifact).toMatchObject({
      page: 'explore',
      url: `${origin}/explore`,
      ownerMatches: true,
      contentVisible: true,
      postIds: ['one', 'two'],
      selectedPostId: null,
      failures: [],
      valid: true,
    })
    expect((artifact as PerformanceContentObservation).primaryMedia).toEqual(
      ['one', 'two'].map((id) => ({
        postId: id,
        expectedUrl: `${origin}/journal/${id}.webp`,
        url: `${origin}/journal/${id}.webp`,
        kind: 'image',
        complete: true,
        naturalWidth: 480,
        naturalHeight: 640,
        valid: true,
      }))
    )
    expect(audit(config, artifact)).toEqual({
      score: 1,
      details: { type: 'debugdata', observation: artifact },
    })
  })

  it.each(['editorial', 'archive'])(
    'checks the active %s cover independently of offscreen cards',
    async (edition) => {
      const fixture = { ...expectation, page: 'home' as const }
      const feature =
        edition === 'editorial'
          ? `<article class="cover-story"><h2><button data-open="one">Cover</button></h2></article>
           <button class="cover-sheet is-current" data-cover-id="one"><img src="/journal/one.webp"></button>
           <article class="cover-story" inert><h2><button data-open="two">Inactive</button></h2></article>
           <button class="cover-sheet" aria-hidden="true"><img src="/journal/two.webp" data-broken></button>`
          : `<article class="idol-feature-story"><h2><button data-open="one">Cover</button></h2></article>
           <img class="idol-photo-field" aria-hidden="true" src="/journal/wrong.webp" data-broken>
           <div class="idol-feature-media"><div class="idol-photo-take"><span class="idol-photo-subject"><img src="/journal/one.webp"></span></div></div>`
      const result = await observe(
        `<main data-journal-page="home">${feature}<section data-offscreen>${cards()}</section></main>`,
        fixture,
        `${origin}/`
      )
      expect(result).toMatchObject({ selectedPostId: 'one', postIds: ['one', 'two'], valid: true })
      expect(result.primaryMedia).toHaveLength(1)
    }
  )

  it('recognizes search cards through the SearchPage owner and data-post-id', async () => {
    const fixture = { ...expectation, page: 'search' as const }
    const result = await observe(
      `<main class="search-page"><div class="search-results">${cards()
        .replaceAll('data-post=', 'data-post-id=')
        .replaceAll('post-media', 'post-image-wrapper')
        .replaceAll('<article ', '<div class="posts-masonry__item"><article ')
        .replaceAll('</article>', '</article></div>')}</div></main>`,
      fixture
    )
    expect(result.valid).toBe(true)
  })

  it.each([
    ['wrong page owner', `<main data-journal-page="home">${cards()}</main>`, `${origin}/explore`],
    ['wrong URL', `<main data-journal-page="explore">${cards()}</main>`, `${origin}/search`],
    [
      'missing post',
      `<main data-journal-page="explore">${cards().replace('data-post="two"', '')}</main>`,
      `${origin}/explore`,
    ],
    [
      'unexpected post',
      `<main data-journal-page="explore">${cards().replace('data-post="two"', 'data-post="other"')}</main>`,
      `${origin}/explore`,
    ],
    [
      'duplicate post',
      `<main data-journal-page="explore">${cards().replace('data-post="two"', 'data-post="one"')}</main>`,
      `${origin}/explore`,
    ],
    [
      'hidden primary content',
      `<main data-journal-page="explore" data-hidden>${cards()}</main>`,
      `${origin}/explore`,
    ],
  ])('rejects %s', async (_reason, html, url) => {
    const result = await observe(html, expectation, url)
    expect(result.valid).toBe(false)
    expect(result.failures.length).toBeGreaterThan(0)
  })

  it.each([
    '<img src="/journal/one.webp" data-broken>',
    '<img src="/journal/one.webp" data-incomplete>',
    '<img src="/journal/wrong.webp">',
    '<span class="image-fallback">Unavailable</span>',
    '<img src="/journal/one.webp" data-hidden>',
  ])(
    'rejects a broken, incomplete, missing, or mismatched first-viewport image: %s',
    async (image) => {
      const result = await observe(`<main data-journal-page="explore">${cards('', image)}</main>`)
      expect(result.valid).toBe(false)
      expect(result.primaryMedia[0]?.valid).toBe(false)
    }
  )

  it('ignores offscreen lazy media and inert content without changing image loading', async () => {
    const result = await observe(
      `<main data-journal-page="explore">${cards('data-offscreen').replace(
        'src="/journal/two.webp"',
        'src="/journal/two.webp" loading="lazy" data-incomplete'
      )}<article inert class="post-card" data-post="other"><img src="/journal/missing.webp" data-broken></article></main>`
    )
    expect(result).toMatchObject({ postIds: ['one', 'two'], valid: true })
    expect(result.primaryMedia).toHaveLength(1)
  })

  it('observes an exact CSS media URL and rejects a different background', async () => {
    const html = `<main data-journal-page="explore">${cards('', '<span style="background-image:url(/journal/one.webp)"></span>')}</main>`
    const result = await observe(html)
    expect(result.valid).toBe(true)
    expect(result.primaryMedia[0]).toMatchObject({ kind: 'css', url: `${origin}/journal/one.webp` })
    const wrong = await observe(html.replace('url(/journal/one.webp)', 'url(/journal/wrong.webp)'))
    expect(wrong.valid).toBe(false)
  })

  it('rejects a cover whose active heading and media identify different posts', async () => {
    const fixture = { ...expectation, page: 'home' as const }
    const result = await observe(
      `<main data-journal-page="home"><article class="cover-story"><h2><button data-open="one">Cover</button></h2></article>
       <button class="cover-sheet is-current" data-cover-id="two"><img src="/journal/one.webp"></button>
       <section data-offscreen>${cards()}</section></main>`,
      fixture,
      `${origin}/`
    )
    expect(result.valid).toBe(false)
    expect(result.failures).toContain(
      'The active cover image belongs to a different post than its heading.'
    )
  })
})

function request(path: string, resourceType: string, changes: Record<string, unknown> = {}) {
  return {
    url: new URL(path, origin).href,
    resourceType,
    statusCode: 200,
    finished: true,
    ...changes,
  }
}

describe('fixed-fixture Lighthouse network validity', () => {
  const url = `${origin}/explore`
  const content: PerformanceContentObservation = {
    page: 'explore',
    url,
    ownerMatches: true,
    contentVisible: true,
    postIds: ['one', 'two'],
    selectedPostId: null,
    primaryMedia: [
      {
        postId: 'one',
        expectedUrl: `${origin}/journal/one.webp`,
        url: `${origin}/journal/one.webp`,
        kind: 'image',
        complete: true,
        naturalWidth: 480,
        naturalHeight: 640,
        valid: true,
      },
    ],
    failures: [],
    valid: true,
  }
  const requests = () => [
    request('/explore', 'Document'),
    request('/assets/main.js', 'Script'),
    request('/assets/main.css', 'Stylesheet'),
    request('/api/v1/posts?limit=24', 'Fetch'),
    request('/journal/one.webp', 'Image'),
  ]
  const validate = (items: unknown, observation: unknown = content) =>
    validatePerformanceNetwork(items, expectation, observation, url)

  it('requires the navigation, page API, and observed first-viewport primary media', () => {
    expect(validate(requests())).toEqual({
      valid: true,
      failures: [],
      requiredUrls: [url, `${origin}/api/v1/posts`, `${origin}/journal/one.webp`],
      allowedFailures: [],
    })
  })

  it.each([0, 1, 2, 3, 4])('rejects failed or unfinished required request %s', (index) => {
    for (const changes of [
      { statusCode: 503 },
      { statusCode: 0, finished: false },
      { finished: false },
    ]) {
      const items = requests()
      items[index] = { ...items[index]!, ...changes }
      expect(validate(items).valid).toBe(false)
    }
  })

  it.each([0, 3, 4])(
    'rejects a missing required document, API, or primary media request %s',
    (index) => {
      const items = requests().filter((_, itemIndex) => itemIndex !== index)
      expect(validate(items).valid).toBe(false)
    }
  )

  it.each(['/api/v1/unknown', '/api-extra', '/uploads/avatar.webp'])(
    'rejects unknown API requests even when successful: %s',
    (path) => {
      expect(validate([...requests(), request(path, 'Fetch')]).valid).toBe(false)
    }
  )

  it('records only the completed local bootstrap 405 as an allowed rejection', () => {
    const result = validate([
      ...requests(),
      request('/api/v1/auth/session:resolve', 'Fetch', { statusCode: 405 }),
    ])
    expect(result.valid).toBe(true)
    expect(result.allowedFailures).toEqual([
      {
        url: `${origin}/api/v1/auth/session:resolve`,
        statusCode: 405,
        reason: expect.stringContaining('session bootstrap POST'),
      },
    ])
  })

  it.each([
    ['/api/v1/auth/session:resolve', { statusCode: 401 }],
    ['/api/v1/auth/session:resolve', { statusCode: 503 }],
    ['/api/v1/auth/session:resolve', { statusCode: 405, finished: false }],
    ['/api/v1/auth/session:resolve/', { statusCode: 405 }],
    ['/api/v1/auth/session:resolve?unexpected=true', { statusCode: 405 }],
    ['https://outside.invalid/api/v1/auth/session:resolve', { statusCode: 405 }],
    ['/api/v1/other-bootstrap', { statusCode: 405 }],
  ])('rejects all other bootstrap failures: %s %j', (path, changes) => {
    const result = validate([...requests(), request(path, 'Fetch', changes)])
    expect(result.valid).toBe(false)
    expect(result.allowedFailures).toEqual([])
  })

  it('does not require an unobserved offscreen image', () => {
    expect(
      validate([
        ...requests(),
        request('/journal/two.webp', 'Image', { statusCode: 0, finished: false }),
      ]).valid
    ).toBe(true)
  })

  it.each([undefined, null, {}, [], [{ url: 'not a URL' }]])(
    'rejects missing or malformed network details: %j',
    (items) => {
      expect(validate(items).valid).toBe(false)
    }
  )

  it.each([
    undefined,
    null,
    {},
    { ...content, valid: false },
    { ...content, postIds: ['one', 'one'] },
    { ...content, primaryMedia: [{}] },
    { ...content, primaryMedia: [{ ...content.primaryMedia[0], expectedUrl: 'bad' }] },
  ])('rejects missing or malformed content details: %j', (observation) => {
    expect(validatePerformanceNetwork(requests(), expectation, observation, url).valid).toBe(false)
  })
})
