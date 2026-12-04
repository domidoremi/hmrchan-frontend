// @vitest-environment node

import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Browser } from 'puppeteer'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import manifest from '../../../public/manifest.json' with { type: 'json' }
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

describe('screenshot generation plan', () => {
  beforeEach(() => {
    vi.stubEnv('SCREENSHOT_PRESETS', '')
    vi.stubEnv('SCREENSHOT_COLOR_MODES', '')
    vi.stubEnv('SCREENSHOT_WAIT', '0')
  })

  afterEach(() => vi.unstubAllEnvs())

  it('uses declared screenshot dimensions and keeps defaults for undeclared captures', () => {
    const { screenshotConfigs } = getConfig()
    const declared: ReadonlyArray<{ src: string; sizes: string }> = manifest.screenshots
    for (const entry of declared) {
      const capture = screenshotConfigs.find(({ name }) => `/screenshots/${name}` === entry.src)
      expect(capture, entry.src).toBeDefined()
      expect(`${capture?.viewport.width}x${capture?.viewport.height}`, entry.src).toBe(entry.sizes)
    }
    if (!declared.some(({ src }) => src === '/screenshots/home-desktop.png')) {
      expect(screenshotConfigs.find(({ name }) => name === 'home-desktop.png')?.viewport).toEqual({
        width: 1440,
        height: 960,
      })
    }
    expect(screenshotConfigs.find(({ name }) => name === 'explore-desktop.png')?.viewport).toEqual({
      width: 1440,
      height: 960,
    })
  })

  it('keeps the desktop preview viewport when writing preset variants', () => {
    vi.stubEnv('SCREENSHOT_PRESETS', 'minimal-editorial')
    vi.stubEnv('SCREENSHOT_COLOR_MODES', 'dark')
    const { screenshotConfigs } = getConfig()
    expect(screenshotConfigs.find(({ name }) => name === 'home-desktop.png')).toBeUndefined()
    expect(screenshotConfigs).toContainEqual(
      expect.objectContaining({
        name: 'home-desktop--minimal-editorial--dark.png',
        viewport: { width: 1440, height: 960 },
        visualState: expect.objectContaining({ preset: 'apple-native', colorMode: 'dark' }),
      })
    )
  })

  it('uses the canonical theme for a color-only variant while keeping its filename', () => {
    vi.stubEnv('SCREENSHOT_COLOR_MODES', 'dark')
    const { screenshotConfigs } = getConfig()
    expect(screenshotConfigs).toContainEqual(
      expect.objectContaining({
        name: 'home-mobile--minimal-editorial--dark.png',
        visualState: expect.objectContaining({ preset: 'apple-native', colorMode: 'dark' }),
      })
    )
  })

  it('keeps current preset names and defaults to light for a preset-only variant', () => {
    vi.stubEnv('SCREENSHOT_PRESETS', 'fluent-workspace')
    const { screenshotConfigs } = getConfig()
    expect(screenshotConfigs).toContainEqual(
      expect.objectContaining({
        name: 'home-mobile--fluent-workspace--light.png',
        visualState: expect.objectContaining({ preset: 'fluent-workspace', colorMode: 'light' }),
      })
    )
  })

  it.each([
    ['SCREENSHOT_PRESETS', 'typo-theme'],
    ['SCREENSHOT_COLOR_MODES', 'auto'],
  ])('rejects an unsupported %s before starting a capture', (key, value) => {
    vi.stubEnv(key, value)
    expect(() => getConfig()).toThrow(new RegExp(`${key}.*${value}`))
  })
})

describe('screenshot server probe', () => {
  const baseUrl = 'http://127.0.0.1:5173'

  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['mock', 'error'],
    ['live', 'follow'],
  ] as const)('sets the redirect policy for %s mode', async (apiMode, redirect) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetch)

    await expect(checkServer(baseUrl, apiMode)).resolves.toBe(true)

    expect(fetch).toHaveBeenCalledExactlyOnceWith(baseUrl, expect.objectContaining({ redirect }))
  })

  it('rejects a redirected mock probe and releases the timeout on failure', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('redirect disallowed'))
    vi.stubGlobal('fetch', fetch)
    vi.useFakeTimers()
    try {
      await expect(checkServer(baseUrl)).resolves.toBe(false)
      expect(fetch).toHaveBeenCalledWith(baseUrl, expect.objectContaining({ redirect: 'error' }))
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('captured screenshot validation', () => {
  const capture: ScreenshotConfig = {
    name: 'home-desktop.png',
    url: '/',
    viewport: { width: 8, height: 6 },
    description: 'Screenshot fixture',
  }
  const options: GeneratorOptions = {
    outputDir: resolve('unused-screenshot-output'),
    baseUrl: 'http://127.0.0.1:5173',
    waitAfterLoad: 0,
    apiMode: 'live',
    screenshotConfigs: [capture],
  }

  function fakeCapture(bytes: Uint8Array) {
    const documentUrl = new URL(capture.url, options.baseUrl).href
    const page = {
      setViewport: vi.fn(),
      setBypassServiceWorker: vi.fn(),
      setCacheEnabled: vi.fn(),
      setRequestInterception: vi.fn(),
      on: vi.fn(),
      goto: vi.fn().mockResolvedValue({ ok: () => true, status: () => 200 }),
      url: vi.fn().mockReturnValue(documentUrl),
      waitForSelector: vi.fn().mockResolvedValue({}),
      evaluate: vi.fn(),
      screenshot: vi.fn().mockResolvedValue(bytes),
      close: vi.fn().mockResolvedValue(undefined),
    }
    const browser = { newPage: vi.fn().mockResolvedValue(page) } as unknown as Browser
    return { browser, page }
  }

  function image(width: number, height: number, format: 'png' | 'jpeg') {
    return sharp({ create: { width, height, channels: 3, background: 'white' } })
      .toFormat(format)
      .toUint8Array()
      .then(({ data }) => data)
  }

  beforeEach(() => {
    vi.mocked(writeFile).mockClear()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => vi.restoreAllMocks())

  it('writes unchanged PNG bytes only when the capture matches the viewport', async () => {
    const bytes = await image(8, 6, 'png')
    const { browser, page } = fakeCapture(bytes)

    await generateScreenshot(browser, capture, options)

    expect(page.setViewport).toHaveBeenCalledWith({ width: 8, height: 6, deviceScaleFactor: 1 })
    expect(page.screenshot).toHaveBeenCalledWith({ type: 'png', fullPage: false })
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      resolve(options.outputDir, capture.name),
      bytes
    )
    expect(page.setBypassServiceWorker).not.toHaveBeenCalled()
    expect(page.setRequestInterception).not.toHaveBeenCalled()
  })

  it('installs the mock before the first page navigation', async () => {
    const { browser, page } = fakeCapture(await image(8, 6, 'png'))

    await generateScreenshot(browser, capture, { ...options, apiMode: 'mock' })

    expect(page.setBypassServiceWorker).toHaveBeenCalledWith(true)
    expect(page.setCacheEnabled).toHaveBeenCalledWith(false)
    expect(page.setRequestInterception).toHaveBeenCalledWith(true)
    expect(page.on).toHaveBeenCalledWith('request', expect.any(Function))
    expect(page.on).toHaveBeenCalledBefore(page.goto)
  })

  it('waits for visible content on the requested route before capture', async () => {
    const { browser, page } = fakeCapture(await image(8, 6, 'png'))
    const config = { ...capture, url: '/explore', waitForSelector: '[data-post]' }
    const targetUrl = new URL(config.url, options.baseUrl).href
    page.url.mockReturnValue(targetUrl)

    await generateScreenshot(browser, config, { ...options, baseUrl: `${options.baseUrl}/` })

    expect(page.goto).toHaveBeenCalledWith(targetUrl, {
      waitUntil: 'networkidle2',
      timeout: 30_000,
    })
    expect(page.waitForSelector).toHaveBeenCalledWith('[data-post]', {
      visible: true,
      timeout: 30_000,
    })
    expect(page.waitForSelector).toHaveBeenCalledBefore(page.screenshot)
    expect(page.screenshot).toHaveBeenCalledOnce()
  })

  it('does not capture a visible mock search shell without visible results', async () => {
    const { browser, page } = fakeCapture(await image(8, 6, 'png'))
    const config = getConfig().screenshotConfigs.find(({ url }) => url === '/search?q=design')!
    page.url.mockReturnValue(new URL(config.url, options.baseUrl).href)
    page.waitForSelector.mockImplementation(async (selector: string) => {
      if (selector !== '.search-page') throw new Error('No visible search results')
      return {}
    })

    await expect(
      generateScreenshot(browser, config, { ...options, apiMode: 'mock' }, 3)
    ).rejects.toThrow('No visible search results')

    expect(page.screenshot).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('allows a live search shell to render a legitimate empty result', async () => {
    const { browser, page } = fakeCapture(await image(8, 6, 'png'))
    const planned = getConfig().screenshotConfigs.find(({ url }) => url === '/search?q=design')!
    const config = { ...planned, viewport: capture.viewport }
    page.url.mockReturnValue(new URL(config.url, options.baseUrl).href)
    page.waitForSelector.mockImplementation(async (selector: string) => {
      if (selector !== '.search-page') throw new Error('No visible search results')
      return {}
    })

    await generateScreenshot(browser, config, options)

    expect(writeFile).toHaveBeenCalledOnce()
  })

  it.each([
    { response: { ok: () => false, status: () => 503 }, reason: 'HTTP 503' },
    { response: null, reason: 'no response' },
  ])('never captures an unsuccessful document ($reason)', async ({ response, reason }) => {
    const { browser, page } = fakeCapture(new Uint8Array())
    page.goto.mockResolvedValue(response)

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(reason)

    expect(page.screenshot).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('closes a failed page once before opening the successful retry', async () => {
    const bytes = await image(8, 6, 'png')
    const { page: failedPage } = fakeCapture(bytes)
    const { page: retryPage } = fakeCapture(bytes)
    failedPage.goto.mockResolvedValue({ ok: () => false, status: () => 503 })
    const newPage = vi
      .fn()
      .mockResolvedValueOnce(failedPage)
      .mockImplementationOnce(async () => {
        expect(failedPage.close).toHaveBeenCalledOnce()
        return retryPage
      })

    vi.useFakeTimers()
    try {
      const result = generateScreenshot({ newPage } as unknown as Browser, capture, options)
      await vi.runAllTimersAsync()
      await result
    } finally {
      vi.useRealTimers()
    }

    expect(failedPage.close).toHaveBeenCalledOnce()
    expect(failedPage.screenshot).not.toHaveBeenCalled()
    expect(retryPage.close).toHaveBeenCalledOnce()
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      resolve(options.outputDir, capture.name),
      bytes
    )
  })

  it.each([
    'http://127.0.0.1:5173/login',
    'http://127.0.0.1:5173/search',
    'http://127.0.0.1:5174/search?q=design',
  ])('never captures an unexpected destination (%s)', async (actualUrl) => {
    const { browser, page } = fakeCapture(new Uint8Array())
    page.url.mockReturnValue(actualUrl)

    await expect(
      generateScreenshot(browser, { ...capture, url: '/search?q=design' }, options, 3)
    ).rejects.toThrow(/Expected screenshot route.*\/search\?q=design/)

    expect(page.screenshot).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('does not capture a route whose content never becomes visible', async () => {
    const { browser, page } = fakeCapture(await image(8, 6, 'png'))
    page.waitForSelector.mockRejectedValue(new Error('Readiness timed out'))

    await expect(
      generateScreenshot(browser, { ...capture, waitForSelector: '[data-post]' }, options, 3)
    ).rejects.toThrow('Readiness timed out')

    expect(page.waitForSelector).toHaveBeenCalledWith('[data-post]', {
      visible: true,
      timeout: 30_000,
    })
    expect(page.screenshot).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('rechecks the destination after the content wait', async () => {
    const { browser, page } = fakeCapture(new Uint8Array())
    page.url.mockReturnValueOnce(new URL('/', options.baseUrl).href)
    page.url.mockReturnValue(new URL('/login', options.baseUrl).href)

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(
      /Expected screenshot route.*\/login/
    )

    expect(page.screenshot).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it.each([
    { width: 6, height: 8, format: 'png', actual: 'png 6x8' },
    { width: 8, height: 6, format: 'jpeg', actual: 'jpeg 8x6' },
  ] as const)('does not write incompatible capture bytes ($actual)', async (fixture) => {
    const { browser } = fakeCapture(await image(fixture.width, fixture.height, fixture.format))

    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow(fixture.actual)

    expect(writeFile).not.toHaveBeenCalled()
  })

  it('does not write a truncated PNG even when its dimensions match', async () => {
    const bytes = Buffer.from(await image(8, 6, 'png'))
    const truncated = bytes.subarray(0, bytes.indexOf('IDAT') + 5)
    const { browser } = fakeCapture(truncated)

    await expect(sharp(truncated).metadata()).resolves.toMatchObject({
      format: 'png',
      width: 8,
      height: 6,
    })
    await expect(generateScreenshot(browser, capture, options, 3)).rejects.toThrow()

    expect(writeFile).not.toHaveBeenCalled()
  })
})
