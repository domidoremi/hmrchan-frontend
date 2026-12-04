#!/usr/bin/env node
/**
 * Automated PWA screenshot generator
 *
 * Uses Puppeteer to capture mobile and desktop screenshots
 *
 * Prerequisites:
 *   bun add -d puppeteer
 *
 * Usage:
 *   # Start dev server first
 *   bun run dev
 *
 *   # Run in another terminal
 *   bun run scripts/generate-screenshots.ts
 *
 * Mock mode needs Chrome 149+ and same-origin API URLs on an isolated preview
 * server. The browser URL allowlist is not an OS-level network sandbox. Use
 * SCREENSHOT_OUTPUT_DIR for staging; use SCREENSHOT_API_MODE=live only for the
 * configured live API.
 */

import puppeteer, { type Browser, type Viewport } from 'puppeteer'
import sharp from 'sharp'
import { existsSync, mkdirSync } from 'fs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'path'
import manifest from '../public/manifest.json' with { type: 'json' }
import { resolveAppearancePreset } from '../src/config/appearance.ts'
import { matchesExpectedBrowserRoute } from './lib/browser-route-path.js'
import { installScreenshotMock } from './lib/screenshot-mock.ts'

// Constants
const TIMEOUTS = {
  PAGE_LOAD: 30_000,
  RENDER_WAIT: 2_000,
  SERVER_CHECK: 5_000,
} as const

const RETRY_CONFIG = {
  MAX_ATTEMPTS: 3,
  DELAY_MS: 1_000,
} as const

// Configuration types
interface ScreenshotConfig {
  name: string
  url: string
  viewport: Viewport
  description: string
  waitForSelector?: string
  mockContentSelector?: string
  visualState?: VisualState
}

interface GeneratorOptions {
  outputDir: string
  baseUrl: string
  waitAfterLoad: number
  apiMode: 'mock' | 'live'
  screenshotConfigs: ScreenshotConfig[]
}

interface VisualState {
  preset?: string
  colorMode?: 'light' | 'dark'
  locale?: string
}

// Environment configuration with validation
function getConfig(): GeneratorOptions {
  const outputDir = process.env['SCREENSHOT_OUTPUT_DIR'] || 'public/screenshots'
  const baseUrl = process.env['SCREENSHOT_BASE_URL'] || 'http://127.0.0.1:5173'
  const waitAfterLoad = parseInt(process.env['SCREENSHOT_WAIT'] || '2000', 10)
  const apiMode = process.env['SCREENSHOT_API_MODE'] === 'live' ? 'live' : 'mock'
  const screenshotConfigs = expandScreenshots(SCREENSHOTS)

  if (isNaN(waitAfterLoad) || waitAfterLoad < 0) {
    throw new Error('SCREENSHOT_WAIT must be a positive number')
  }

  return {
    outputDir: resolve(process.cwd(), outputDir),
    baseUrl,
    waitAfterLoad,
    apiMode,
    screenshotConfigs,
  }
}

function parseCsv(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function appendVariantSuffix(filename: string, suffix: string): string {
  const lastDotIndex = filename.lastIndexOf('.')
  if (lastDotIndex === -1) return `${filename}--${suffix}`
  return `${filename.slice(0, lastDotIndex)}--${suffix}${filename.slice(lastDotIndex)}`
}

function applyManifestScreenshotSizes(configs: ScreenshotConfig[]): ScreenshotConfig[] {
  const bySource = new Map(configs.map((config) => [`/screenshots/${config.name}`, config]))

  for (const { src, sizes, type } of manifest.screenshots) {
    const config = bySource.get(src)
    if (!config || type !== 'image/png') {
      throw new Error(`Manifest screenshot ${src} (${type}) does not match a generated PNG`)
    }

    const dimensions = /^([1-9]\d*)x([1-9]\d*)$/.exec(sizes)
    const width = Number(dimensions?.[1])
    const height = Number(dimensions?.[2])
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) {
      throw new Error(`Invalid manifest screenshot size for ${src}: ${sizes}`)
    }

    bySource.set(src, { ...config, viewport: { ...config.viewport, width, height } })
  }

  return [...bySource.values()]
}

function expandScreenshots(baseConfigs: ScreenshotConfig[]): ScreenshotConfig[] {
  const presets = parseCsv(process.env['SCREENSHOT_PRESETS'])
  const colorModes = parseCsv(process.env['SCREENSHOT_COLOR_MODES'])
  const locale = process.env['SCREENSHOT_LOCALE'] || 'zh-CN'

  const shouldExpand = presets.length > 0 || colorModes.length > 0

  if (!shouldExpand) {
    return applyManifestScreenshotSizes(baseConfigs)
  }

  const resolvedPresets = (presets.length > 0 ? presets : ['minimal-editorial']).map((label) => {
    const preset = resolveAppearancePreset(label)
    if (!preset) throw new Error(`Unknown SCREENSHOT_PRESETS value: ${label}`)
    return { label, preset }
  })
  const resolvedColorModes = (colorModes.length > 0 ? colorModes : ['light']).map((colorMode) => {
    if (colorMode !== 'light' && colorMode !== 'dark') {
      throw new Error(`Invalid SCREENSHOT_COLOR_MODES value: ${colorMode} (expected light or dark)`)
    }
    return colorMode
  })

  return baseConfigs.flatMap((config) =>
    resolvedPresets.flatMap(({ label, preset }) =>
      resolvedColorModes.map((colorMode) => {
        const suffix = [label, colorMode].join('--')
        return {
          ...config,
          name: appendVariantSuffix(config.name, suffix),
          description: `${config.description} [${label} / ${colorMode}]`,
          visualState: {
            preset,
            colorMode,
            locale,
          },
        }
      })
    )
  )
}

// Screenshot configurations
const HOME_MOCK_CAPTURE_SELECTOR =
  '[data-journal-page="home"]:not(:has(.home-resource-state, .journal-browse-state)) :is(.cover-story, .idol-feature-story):not([inert]) h2 [data-open]'
const EXPLORE_CAPTURE_SELECTOR =
  '[data-journal-page="explore"]:not(:has(.journal-browse-state)) :is(.post-card[data-post], .archive-result-row[data-post])'

const SCREENSHOTS: ScreenshotConfig[] = [
  {
    name: 'home-mobile.png',
    url: '/',
    viewport: { width: 390, height: 844 }, // iPhone 12 Pro
    description: 'Home - Mobile',
    waitForSelector: '[data-journal-page="home"] :is(.editorial-home, .archive-home)',
    mockContentSelector: HOME_MOCK_CAPTURE_SELECTOR,
  },
  {
    name: 'home-desktop.png',
    url: '/',
    viewport: { width: 1440, height: 960 },
    description: 'Home - Desktop',
    waitForSelector: '[data-journal-page="home"] :is(.editorial-home, .archive-home)',
    mockContentSelector: HOME_MOCK_CAPTURE_SELECTOR,
  },
  {
    name: 'explore-mobile.png',
    url: '/explore',
    viewport: { width: 390, height: 844 },
    description: 'Explore - Mobile',
    waitForSelector: EXPLORE_CAPTURE_SELECTOR,
  },
  {
    name: 'explore-desktop.png',
    url: '/explore',
    viewport: { width: 1440, height: 960 },
    description: 'Explore - Desktop',
    waitForSelector: EXPLORE_CAPTURE_SELECTOR,
  },
  {
    name: 'search-desktop.png',
    url: '/search?q=design',
    viewport: { width: 1440, height: 960 },
    description: 'Search - Desktop',
    waitForSelector: '.search-page',
    mockContentSelector: '.search-results .posts-masonry__item .post-card[data-post-id]',
  },
  {
    name: 'community-desktop.png',
    url: '/community',
    viewport: { width: 1440, height: 960 },
    description: 'Community - Desktop',
    waitForSelector:
      '[data-journal-page="community"] :is(.editorial-community, .archive-community)',
    mockContentSelector:
      '[data-journal-page="community"]:not(:has(.journal-state)) :is(.editorial-discussion h3 [data-discussion], .forum-thread)',
  },
  {
    name: 'schedule-desktop.png',
    url: '/schedule',
    viewport: { width: 1440, height: 960 },
    description: 'Schedule - Desktop',
    waitForSelector: '[data-journal-page="schedule"] :is(.editorial-schedule, .archive-schedule)',
    mockContentSelector:
      '[data-journal-page="schedule"]:not(:has(.journal-state)) :is(.ledger-event, .calendar-inspector-event) [data-event]',
  },
  {
    name: 'login-desktop.png',
    url: '/login',
    viewport: { width: 1440, height: 960 },
    description: 'Login - Desktop',
    waitForSelector: '.auth-page--login',
    mockContentSelector: '.auth-page--login form.auth-form #login-identifier',
  },
]

/**
 * Check if development server is running
 */
async function checkServer(
  baseUrl: string,
  apiMode: GeneratorOptions['apiMode'] = 'mock'
): Promise<boolean> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUTS.SERVER_CHECK)

  try {
    const response = await fetch(baseUrl, {
      signal: controller.signal,
      redirect: apiMode === 'mock' ? 'error' : 'follow',
    })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Wait with exponential backoff
 */
async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function assertScreenshotLocation(actual: string, expected: URL): void {
  if (
    new URL(actual).origin !== expected.origin ||
    !matchesExpectedBrowserRoute(actual, expected.href)
  ) {
    throw new Error(`Expected screenshot route ${expected.href}, got ${actual}`)
  }
}

/**
 * Generate a single screenshot with retry logic
 */
async function generateScreenshot(
  browser: Browser,
  config: ScreenshotConfig,
  options: GeneratorOptions,
  attempt = 1
): Promise<void> {
  const { name, url, viewport, description, waitForSelector } = config
  const outputPath = resolve(options.outputDir, name)
  const targetUrl = new URL(`${options.baseUrl.replace(/\/+$/, '')}${url}`)

  console.log(`📸 Generating: ${description} (attempt ${attempt}/${RETRY_CONFIG.MAX_ATTEMPTS})`)
  console.log(`   URL: ${targetUrl.href}`)
  console.log(`   Size: ${viewport.width}x${viewport.height}`)

  const page = await browser.newPage()

  try {
    await page.setViewport({ ...viewport, deviceScaleFactor: 1 })

    if (config.visualState) {
      await page.evaluateOnNewDocument((visualState: VisualState) => {
        try {
          if (visualState.locale) {
            window.localStorage.setItem('locale', visualState.locale)
          }

          if (visualState.colorMode) {
            window.localStorage.setItem(
              'theme',
              JSON.stringify({
                theme: visualState.colorMode,
              })
            )
          }

          const persistedSettings = JSON.parse(window.localStorage.getItem('settings') || '{}')
          window.localStorage.setItem(
            'settings',
            JSON.stringify({
              ...persistedSettings,
              settings: {
                ...(persistedSettings.settings || {}),
                appearancePreset: visualState.preset,
                enableAnimations: false,
                animationIntensity: 'none',
              },
            })
          )
        } catch {
          // Ignore storage access issues in screenshot mode.
        }
      }, config.visualState)
    }

    if (options.apiMode === 'mock') {
      await installScreenshotMock(page, targetUrl.origin)
    }

    const response = await page.goto(targetUrl.href, {
      waitUntil: 'networkidle2',
      timeout: TIMEOUTS.PAGE_LOAD,
    })
    if (!response?.ok()) {
      const status = response ? `HTTP ${response.status()}` : 'no response'
      throw new Error(`Expected a successful document at ${targetUrl.href}, got ${status}`)
    }
    assertScreenshotLocation(page.url(), targetUrl)

    if (waitForSelector) {
      await page.waitForSelector(waitForSelector, { visible: true, timeout: TIMEOUTS.PAGE_LOAD })
    }

    if (config.visualState) {
      await page.waitForFunction(
        (visualState: VisualState) => {
          const root = document.documentElement
          const presetMatches =
            !visualState.preset || root.getAttribute('data-preset') === visualState.preset
          const colorModeMatches =
            !visualState.colorMode || root.getAttribute('data-color-mode') === visualState.colorMode

          return presetMatches && colorModeMatches
        },
        { timeout: TIMEOUTS.PAGE_LOAD },
        config.visualState
      )
    }

    // Wait for animations and content to settle
    await sleep(options.waitAfterLoad)

    if (options.apiMode === 'mock') {
      const selector = config.mockContentSelector ?? waitForSelector
      if (selector)
        await page.waitForSelector(selector, { visible: true, timeout: TIMEOUTS.PAGE_LOAD })
    }

    // The Vite-only Vue DevTools launcher is not part of the product UI.
    await page.evaluate(() => {
      document.getElementById('__vue-devtools-container__')?.remove()
    })

    assertScreenshotLocation(page.url(), targetUrl)
    const bytes = await page.screenshot({ type: 'png', fullPage: false })
    const image = sharp(bytes)
    const { format, width, height } = await image.metadata()
    if (format !== 'png' || width !== viewport.width || height !== viewport.height) {
      throw new Error(
        `Expected png ${viewport.width}x${viewport.height}, got ${format} ${width}x${height}`
      )
    }
    // Header metadata can be valid even when the pixel data is truncated.
    await image.raw().toBuffer()
    await writeFile(outputPath, bytes)

    console.log(`✅ Saved: ${name}\n`)
    return
  } catch (err) {
    const error = err as Error
    console.error(`❌ Failed to generate ${name}: ${error.message}`)

    if (attempt >= RETRY_CONFIG.MAX_ATTEMPTS) {
      throw error
    }
  } finally {
    await page.close().catch((error) => {
      console.warn(`Warning: Failed to close page: ${error.message}`)
    })
  }

  const delay = RETRY_CONFIG.DELAY_MS * attempt
  console.log(`🔄 Retrying in ${delay}ms...\n`)
  await sleep(delay)
  return generateScreenshot(browser, config, options, attempt + 1)
}

/**
 * Initialize browser instance
 */
async function initBrowser(options: GeneratorOptions): Promise<Browser> {
  console.log('🚀 Launching browser...')

  const executablePath = process.env['PUPPETEER_EXECUTABLE_PATH']
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--disable-dev-shm-usage'],
    ...(options.apiMode === 'mock' ? { allowlist: [`${new URL(options.baseUrl).origin}/*`] } : {}),
    ...(executablePath ? { executablePath } : {}),
  })

  console.log('✅ Browser launched\n')
  return browser
}

/**
 * Ensure output directory exists
 */
function ensureOutputDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
    console.log(`📁 Created output directory: ${dir}\n`)
  }
}

/**
 * Main execution function
 */
async function main(): Promise<void> {
  console.log('📸 PWA Screenshot Generator')
  console.log('═'.repeat(60))
  console.log('')

  const config = getConfig()

  // Check server availability
  console.log('🔍 Checking development server...')
  const serverRunning = await checkServer(config.baseUrl, config.apiMode)

  if (!serverRunning) {
    throw new Error(
      `Development server not running at ${config.baseUrl}\n\n` +
        'Please start the dev server first:\n' +
        '  bun run dev\n\n' +
        'Then run this script in another terminal'
    )
  }

  console.log('✅ Development server is running\n')

  ensureOutputDir(config.outputDir)

  const browser = await initBrowser(config)

  const results = {
    success: 0,
    failed: 0,
    errors: [] as Array<{ name: string; error: string }>,
  }

  try {
    for (const screenshotConfig of config.screenshotConfigs) {
      try {
        await generateScreenshot(browser, screenshotConfig, config)
        results.success++
      } catch (err) {
        results.failed++
        results.errors.push({
          name: screenshotConfig.name,
          error: (err as Error).message,
        })
      }
    }
  } finally {
    await browser.close()
  }

  // Summary
  console.log('═'.repeat(60))
  console.log(`✅ Screenshot generation complete!`)
  console.log(`   Success: ${results.success}`)
  console.log(`   Failed: ${results.failed}`)
  console.log('')
  console.log(`📁 Output directory: ${config.outputDir}`)

  if (results.errors.length > 0) {
    console.log('\n❌ Failed screenshots:')
    results.errors.forEach(({ name, error }) => {
      console.log(`   - ${name}: ${error}`)
    })
  }

  console.log('\n💡 Next steps:')
  console.log('  1. Review screenshot quality')
  console.log('  2. Adjust content if needed')
  console.log('  3. Commit to repository')

  if (results.failed > 0) {
    process.exit(1)
  }
}

// Execute with proper error handling
if (import.meta.main) {
  main().catch((err) => {
    console.error('\n❌ Fatal error:', (err as Error).message)
    process.exit(1)
  })
}

export { generateScreenshot, checkServer, getConfig, type ScreenshotConfig, type GeneratorOptions }
