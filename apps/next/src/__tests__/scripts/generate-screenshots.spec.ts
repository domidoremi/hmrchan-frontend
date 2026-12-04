// @vitest-environment node

import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Browser } from 'puppeteer'
import sharp from 'sharp'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkServer,
  generateScreenshot,
  getConfig,
  type GeneratorOptions,
  type ScreenshotConfig,
} from '../../../scripts/generate-screenshots.ts'

vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  writeFile: vi.fn().mockResolvedValue(undefined),
}))

describe('screenshot variant settings', () => {
  beforeEach(() => {
    vi.stubEnv('SCREENSHOT_PRESETS', '')
    vi.stubEnv('SCREENSHOT_COLOR_MODES', '')
    vi.stubEnv('SCREENSHOT_WAIT', '0')
  })

  afterEach(() => vi.unstubAllEnvs())

  it.each([
    {
      label: 'an explicit legacy alias',
      input: 'fluent-soft',
      suffix: 'fluent-soft',
      preset: 'fluent-workspace',
    },
    {
      label: 'a color-only variant',
      input: '',
      suffix: 'minimal-editorial',
      preset: 'apple-native',
    },
    {
      label: 'a current preset',
      input: 'carbon-index',
      suffix: 'carbon-index',
      preset: 'carbon-index',
    },
  ])('plans $label with the canonical preset and original label', ({ input, suffix, preset }) => {
    vi.stubEnv('SCREENSHOT_PRESETS', input)
    vi.stubEnv('SCREENSHOT_COLOR_MODES', 'dark')

    expect(getConfig().screenshotConfigs).toContainEqual(
      expect.objectContaining({
        name: `home-desktop--${suffix}--dark.png`,
        description: `Home - Desktop [${suffix} / dark]`,
        visualState: expect.objectContaining({ preset, colorMode: 'dark' }),
      })
    )
  })

  it.each([
    {
      variable: 'SCREENSHOT_PRESETS',
      value: 'unknown-style',
      error: 'Unknown SCREENSHOT_PRESETS value: unknown-style',
    },
    {
      variable: 'SCREENSHOT_COLOR_MODES',
      value: 'light,sepia',
      error: 'Invalid SCREENSHOT_COLOR_MODES value: sepia (expected light or dark)',
    },
  ])('rejects invalid $variable before planning a capture', ({ variable, value, error }) => {
    vi.stubEnv(variable, value)

    expect(() => getConfig()).toThrow(error)
  })
})

describe('screenshot server check', () => {
  const url = 'http://127.0.0.1:5173'

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('disallows redirects in mock mode and clears the timeout after failure', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Redirect not allowed'))
    vi.stubGlobal('fetch', fetch)
    const clear = vi.spyOn(globalThis, 'clearTimeout')

    await expect(checkServer(url)).resolves.toBe(false)

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({ redirect: 'error' })
    )
    expect(clear).toHaveBeenCalledOnce()
  })

  it('allows redirects in live mode', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetch)

    await expect(checkServer(url, 'live')).resolves.toBe(true)

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({ redirect: 'follow' })
    )
  })
})

describe('screenshot navigation', () => {
  const baseUrl = 'http://127.0.0.1:5173'
  const capture: ScreenshotConfig = {
    name: 'search-desktop.png',
    url: '/search?q=design',
    viewport: { width: 8, height: 6, deviceScaleFactor: 2 },
    description: 'Search fixture',
    waitForSelector: '.search-page',
  }
  const options: GeneratorOptions = {
    baseUrl: `${baseUrl}/`,
    outputDir: resolve('unused-screenshot-output'),
    waitAfterLoad: 0,
    apiMode: 'live',
    screenshotConfigs: [capture],
  }
  const target = `${baseUrl}${capture.url}`
  const searchShell = '.search-page'
  const searchResult = '.search-results .posts-masonry__item .post-card[data-post-id]'
  const visible = { visible: true, timeout: 30_000 }
  let png: Buffer

  function image(width: number, height: number, format: 'png' | 'jpeg') {
    return sharp({ create: { width, height, channels: 3, background: 'white' } })
      .toFormat(format)
      .toBuffer()
  }

  function fakeCapture(status: number | null = 200) {
    const response = status === null ? null : { ok: () => status === 200, status: () => status }
    const page = {
      setViewport: vi.fn(),
      setBypassServiceWorker: vi.fn().mockResolvedValue(undefined),
      setCacheEnabled: vi.fn().mockResolvedValue(undefined),
      on: vi.fn(),
      setRequestInterception: vi.fn().mockResolvedValue(undefined),
      goto: vi.fn().mockResolvedValue(response),
      url: vi.fn().mockReturnValue(target),
      waitForSelector: vi.fn().mockResolvedValue({}),
      evaluate: vi.fn(),
      screenshot: vi.fn().mockResolvedValue(png),
      close: vi.fn().mockResolvedValue(undefined),
    }
    const browser = { newPage: vi.fn().mockResolvedValue(page) } as unknown as Browser
    return { browser, page }
  }

  function plannedSearchCapture() {
    const planned = getConfig().screenshotConfigs.find(({ name }) => name === 'search-desktop.png')
    if (!planned) throw new Error('Search screenshot is missing from the default plan')
    return planned
  }

  beforeAll(async () => {
    png = await image(8, 6, 'png')
  })

  beforeEach(() => {
    vi.stubEnv('SCREENSHOT_PRESETS', '')
    vi.stubEnv('SCREENSHOT_COLOR_MODES', '')
    vi.stubEnv('SCREENSHOT_WAIT', '0')
    vi.mocked(writeFile).mockClear()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('waits for the visible route content before capturing and writes a valid PNG unchanged', async () => {
    const { browser, page } = fakeCapture()

    await generateScreenshot(browser, capture, options)

    expect(page.goto).toHaveBeenCalledWith(target, { waitUntil: 'networkidle2', timeout: 30_000 })
    expect(page.waitForSelector).toHaveBeenCalledWith(capture.waitForSelector, {
      visible: true,
      timeout: 30_000,
    })
    expect(page.waitForSelector).toHaveBeenCalledBefore(page.screenshot)
    expect(page.setViewport).toHaveBeenCalledExactlyOnceWith({
      width: 8,
      height: 6,
      deviceScaleFactor: 1,
    })
    expect(page.screenshot).toHaveBeenCalledExactlyOnceWith({ type: 'png', fullPage: false })
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(resolve(options.outputDir, capture.name), png)
    expect(page.on).not.toHaveBeenCalled()
    expect(page.setRequestInterception).not.toHaveBeenCalled()
    expect(page.setBypassServiceWorker).not.toHaveBeenCalled()
    expect(page.setCacheEnabled).not.toHaveBeenCalled()
  })

  it('activates the mock hooks before the first navigation', async () => {
    const { browser, page } = fakeCapture()
    const ready = Promise.withResolvers<void>()
    page.setRequestInterception.mockReturnValue(ready.promise)

    const result = generateScreenshot(browser, capture, { ...options, apiMode: 'mock' })

    try {
      await vi.waitFor(() => expect(page.setRequestInterception).toHaveBeenCalledWith(true))
      expect(page.setBypassServiceWorker).toHaveBeenCalledWith(true)
      expect(page.setCacheEnabled).toHaveBeenCalledWith(false)
      expect(page.on).toHaveBeenCalledWith('request', expect.any(Function))
      expect(page.goto).not.toHaveBeenCalled()
    } finally {
      ready.resolve()
      await result
    }

    expect(page.goto).toHaveBeenCalledOnce()
  })

  it('captures the search shell in live mode even when results are unavailable', async () => {
    const planned = plannedSearchCapture()
    const { browser, page } = fakeCapture()
    const bytes = await image(planned.viewport.width, planned.viewport.height, 'png')
    page.screenshot.mockResolvedValue(bytes)
    page.waitForSelector.mockImplementation((selector: string) => {
      if (selector === searchShell) return Promise.resolve({})
      return Promise.reject(new Error('No visible search result'))
    })

    await generateScreenshot(browser, planned, options, 3)

    expect(page.waitForSelector).toHaveBeenCalledExactlyOnceWith(searchShell, visible)
    expect(page.screenshot).toHaveBeenCalledOnce()
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      resolve(options.outputDir, planned.name),
      bytes
    )
  })

  it('does not capture or write a visible mock search shell without a visible result', async () => {
    const planned = plannedSearchCapture()
    const { browser, page } = fakeCapture()
    page.waitForSelector.mockImplementation((selector: string) => {
      if (selector === searchShell) return Promise.resolve({})
      return Promise.reject(new Error('No visible search result'))
    })

    await expect(
      generateScreenshot(browser, planned, { ...options, apiMode: 'mock' }, 3)
    ).rejects.toThrow('No visible search result')

    expect(page.waitForSelector).toHaveBeenNthCalledWith(1, searchShell, visible)
    expect(page.waitForSelector).toHaveBeenNthCalledWith(2, searchResult, visible)
    expect(page.screenshot).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('waits for a late visible mock search result before capturing and writing', async () => {
    const planned = plannedSearchCapture()
    const { browser, page } = fakeCapture()
    const bytes = await image(planned.viewport.width, planned.viewport.height, 'png')
    const ready = Promise.withResolvers<object>()
    page.screenshot.mockResolvedValue(bytes)
    page.waitForSelector.mockImplementation((selector: string) =>
      selector === searchResult ? ready.promise : Promise.resolve({})
    )

    const result = generateScreenshot(browser, planned, { ...options, apiMode: 'mock' }, 3)

    try {
      await vi.waitFor(() =>
        expect(page.waitForSelector).toHaveBeenNthCalledWith(2, searchResult, visible)
      )
      expect(page.screenshot).not.toHaveBeenCalled()
      expect(writeFile).not.toHaveBeenCalled()
    } finally {
      ready.resolve({})
      await result
    }

    expect(page.screenshot).toHaveBeenCalledOnce()
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      resolve(options.outputDir, planned.name),
      bytes
    )
  })

  it.each([
    { status: 503, detail: 'HTTP 503' },
    { status: null, detail: 'no response' },
  ])('does not capture a navigation with $detail', async ({ status, detail }) => {
    const { browser, page } = fakeCapture(status)

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(
      `Expected a successful document at ${target}, got ${detail}`
    )
    expect(page.waitForSelector).not.toHaveBeenCalled()
    expect(page.screenshot).not.toHaveBeenCalled()
  })

  it('closes each page once when a 503 retry successfully captures and writes', async () => {
    const { page: failedPage } = fakeCapture(503)
    const { page: successfulPage } = fakeCapture()
    const pageOrder: string[] = []
    failedPage.close.mockImplementation(async () => {
      pageOrder.push('close failed page')
    })
    successfulPage.close.mockImplementation(async () => {
      pageOrder.push('close successful page')
    })
    const browser = {
      newPage: vi
        .fn()
        .mockImplementationOnce(async () => {
          pageOrder.push('open failed page')
          return failedPage
        })
        .mockImplementationOnce(async () => {
          pageOrder.push('open successful page')
          return successfulPage
        }),
    } as unknown as Browser

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      const result = generateScreenshot(browser, capture, options)
      await Promise.all([vi.runAllTimersAsync(), result])
    } finally {
      vi.useRealTimers()
    }

    expect(pageOrder).toEqual([
      'open failed page',
      'close failed page',
      'open successful page',
      'close successful page',
    ])
    expect(failedPage.screenshot).not.toHaveBeenCalled()
    expect(successfulPage.screenshot).toHaveBeenCalledOnce()
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(resolve(options.outputDir, capture.name), png)
  })

  it.each([
    { reason: 'different path', actual: `${baseUrl}/login` },
    { reason: 'different origin', actual: `http://127.0.0.1:5174${capture.url}` },
    { reason: 'missing search', actual: `${baseUrl}/search` },
  ])('does not capture a navigation with $reason', async ({ actual }) => {
    const { browser, page } = fakeCapture()
    page.url.mockReturnValue(actual)

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(
      `Expected screenshot route ${target}, got ${actual}`
    )
    expect(page.waitForSelector).not.toHaveBeenCalled()
    expect(page.screenshot).not.toHaveBeenCalled()
  })

  it('does not capture when the route content fails to become visible', async () => {
    const { browser, page } = fakeCapture()
    page.waitForSelector.mockRejectedValue(new Error('Timed out waiting for visible content'))

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(
      'Timed out waiting for visible content'
    )
    expect(page.waitForSelector).toHaveBeenCalledWith(capture.waitForSelector, {
      visible: true,
      timeout: 30_000,
    })
    expect(page.screenshot).not.toHaveBeenCalled()
  })

  it('does not capture after the route changes before the screenshot', async () => {
    const { browser, page } = fakeCapture()
    const actual = `${baseUrl}/login`
    page.evaluate.mockImplementation(() => {
      page.url.mockReturnValue(actual)
    })

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(
      `Expected screenshot route ${target}, got ${actual}`
    )
    expect(page.waitForSelector).toHaveBeenCalledOnce()
    expect(page.screenshot).not.toHaveBeenCalled()
  })

  it.each([
    { width: 6, height: 8, format: 'png', actual: 'png 6x8' },
    { width: 8, height: 6, format: 'jpeg', actual: 'jpeg 8x6' },
  ] as const)('does not write incompatible capture bytes ($actual)', async (fixture) => {
    const { browser, page } = fakeCapture()
    page.screenshot.mockResolvedValue(await image(fixture.width, fixture.height, fixture.format))

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(fixture.actual)

    expect(writeFile).not.toHaveBeenCalled()
  })

  it('does not write a truncated PNG even when its dimensions match', async () => {
    const truncated = png.subarray(0, png.indexOf('IDAT') + 5)
    const { browser, page } = fakeCapture()
    page.screenshot.mockResolvedValue(truncated)

    await expect(sharp(truncated).metadata()).resolves.toMatchObject({
      format: 'png',
      width: 8,
      height: 6,
    })
    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow()

    expect(writeFile).not.toHaveBeenCalled()
  })
})
