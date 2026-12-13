import { setImmediate } from 'node:timers/promises'
import { sep } from 'node:path'
import { defaultConfig, desktopConfig, Gatherer, type Config } from 'lighthouse'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { main } from '../../../scripts/test-performance.ts'

const mocks = vi.hoisted(() => ({
  executablePath: vi.fn<() => Promise<string>>(),
  existsSync: vi.fn(() => true),
  launch: vi.fn<(options: { chromeFlags: string[] }) => Promise<unknown>>(),
  lighthouse: vi.fn(),
  kill: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  previewOptions: vi.fn(),
  runBunTask: vi.fn(),
  runCommand: vi.fn(),
  applyLiveEnv: vi.fn(),
  realpath: vi.fn((path: string) => path),
  removeBuild: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock('fs', () => ({
  existsSync: mocks.existsSync,
  mkdirSync: vi.fn(),
  mkdtempSync: (prefix: string) => `${prefix}fixture`,
  realpathSync: mocks.realpath,
  rmSync: mocks.removeBuild,
  writeFileSync: mocks.writeFile,
}))
vi.mock('chrome-launcher', () => ({ launch: mocks.launch }))
vi.mock('lighthouse', async (importOriginal) => ({
  ...(await importOriginal<typeof import('lighthouse')>()),
  default: mocks.lighthouse,
}))
vi.mock('puppeteer', () => ({ executablePath: mocks.executablePath }))
vi.mock('../../../scripts/lib/audit-env.js', () => ({
  applyLocalAuditEnvToProcess: mocks.applyLiveEnv,
  createLocalAuditEnv: (env: NodeJS.ProcessEnv) => ({ ...env }),
  LOCAL_AUDIT_CONTRACT_VERSION: 'local-audit-contract',
}))
vi.mock('../../../scripts/lib/build-artifact-lock.js', () => ({
  withBuildArtifactLock: (_name: string, task: () => Promise<void>) => task(),
}))
vi.mock('../../../scripts/lib/command-runner.js', () => ({ runCommand: mocks.runCommand }))
vi.mock('../../../scripts/lib/preview-shell.js', () => ({
  PreviewShellManager: class {
    baseUrl = 'http://127.0.0.1:5173'
    start = mocks.start
    stop = mocks.stop

    constructor(options: unknown) {
      mocks.previewOptions(options)
    }
  },
  runBunTask: mocks.runBunTask,
}))

const report = {
  report: ['<!doctype html><title>Report</title>', '{"report":"test"}'],
  lhr: {
    audits: { 'hmrchan-rendered-content': { score: 1 } },
    categories: { performance: { score: 0.75 } },
  },
}

const baselineReport = {
  report: '{}',
  lhr: {
    lighthouseVersion: '13.6.0',
    environment: { hostUserAgent: 'HeadlessChrome/158.0' },
    configSettings: defaultConfig.settings,
    runWarnings: [],
    audits: {
      ...report.lhr.audits,
      'first-contentful-paint': { numericValue: 500.2 },
      'largest-contentful-paint': { numericValue: 1200.6 },
      'total-byte-weight': { numericValue: 245_000 },
    },
  },
}

function baselineOutput() {
  const prefix = 'PERF_BASELINE '
  return vi
    .mocked(console.log)
    .mock.calls.flatMap(([line]) =>
      typeof line === 'string' && line.startsWith(prefix) ? [line.slice(prefix.length)] : []
    )
}

const routeContent = new Map([
  [
    '/',
    `<main data-journal-page="home">
      <article class="cover-story"><h2><a data-open>Cover story</a></h2></article>
    </main>`,
  ],
  [
    '/explore',
    `<main data-journal-page="explore">
      <article class="archive-result-row" data-post="1">Result</article>
    </main>`,
  ],
  [
    '/search?q=design',
    `<main class="search-page">
      <section class="search-results">
        <div class="posts-masonry__item"><article class="post-card" data-post-id="1">Stage design</article></div>
      </section>
    </main>`,
  ],
])

function contentGatherer(config: Config): Gatherer {
  const gatherer = config.artifacts?.[0]?.gatherer
  if (typeof gatherer !== 'object' || !('instance' in gatherer)) {
    throw new Error('Missing content gatherer')
  }
  return gatherer.instance
}

async function captureContent(gatherer: Gatherer, url: string, html: string, visible: boolean) {
  const fixture = document.implementation.createHTMLDocument('')
  fixture.body.innerHTML = html
  for (const element of fixture.querySelectorAll('*')) {
    element.getBoundingClientRect = () => new DOMRect(0, 0, 10, 10)
    element.checkVisibility = () => visible
  }
  vi.stubGlobal('document', fixture)
  vi.stubGlobal('location', new URL(url))
  const context = {
    driver: {
      executionContext: {
        evaluate: async (fn: (...args: string[]) => boolean, { args }: { args: string[] }) =>
          fn(...args),
      },
    },
  } as Parameters<Gatherer['stopInstrumentation']>[0]

  try {
    await gatherer.stopInstrumentation(context)
    return await gatherer.getArtifact(context)
  } finally {
    vi.unstubAllGlobals()
  }
}

describe('performance audit runner', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('LIGHTHOUSE_CHROMIUM_PATH', undefined)
    vi.stubEnv('CHROME_PATH', undefined)
    vi.stubEnv('CHROME_BIN', undefined)
    vi.stubEnv('PUPPETEER_EXECUTABLE_PATH', undefined)
    vi.stubEnv('PERF_API_MODE', undefined)
    vi.stubEnv('PERF_SEARCH_QUERY', undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('The audit must not terminate the process before cleanup')
    })
    mocks.executablePath.mockResolvedValue('/test/chrome')
    mocks.launch.mockResolvedValue({ port: 9222, kill: mocks.kill })
    mocks.lighthouse.mockResolvedValue(report)
    mocks.kill.mockResolvedValue(undefined)
    mocks.start.mockResolvedValue(undefined)
    mocks.stop.mockResolvedValue(undefined)
    mocks.runBunTask.mockResolvedValue(undefined)
    mocks.runCommand.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('awaits browser and preview shutdown before returning an audit failure', async () => {
    const events: string[] = []
    mocks.lighthouse.mockRejectedValueOnce(new Error('audit disconnected'))
    mocks.kill.mockImplementationOnce(async () => {
      await setImmediate()
      events.push('browser stopped')
    })
    mocks.stop.mockImplementationOnce(async () => {
      await setImmediate()
      events.push('preview stopped')
    })
    mocks.removeBuild.mockImplementationOnce(() => {
      events.push('build removed')
    })

    const status = main().then((code) => {
      events.push('returned')
      return code
    })
    await expect(status).resolves.toBe(1)

    expect(mocks.kill).toHaveBeenCalledOnce()
    expect(mocks.stop).toHaveBeenCalledOnce()
    expect(events).toEqual(['browser stopped', 'preview stopped', 'build removed', 'returned'])
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it('stops the preview when Chrome fails to launch', async () => {
    mocks.launch.mockRejectedValueOnce(new Error('Chrome could not start'))

    await expect(main()).resolves.toBe(1)

    expect(mocks.start).toHaveBeenCalledOnce()
    expect(mocks.stop).toHaveBeenCalledOnce()
    expect(mocks.kill).not.toHaveBeenCalled()
    expect(mocks.lighthouse).not.toHaveBeenCalled()
  })

  it.each([
    [
      'runtime error',
      { ...report, lhr: { ...report.lhr, runtimeError: { code: 'NO_FCP', message: 'No paint' } } },
    ],
    ['empty result', undefined],
    ['missing report format', { ...report, report: [report.report[0]] }],
    [
      'page without expected content',
      {
        ...report,
        lhr: { ...report.lhr, audits: { 'hmrchan-rendered-content': { score: 0 } } },
      },
    ],
    ['missing content check', { ...report, lhr: { ...report.lhr, audits: {} } }],
  ])('fails without writing reports for a Lighthouse %s', async (_label, result) => {
    mocks.lighthouse.mockResolvedValueOnce(result)

    await expect(main()).resolves.toBe(1)

    expect(mocks.lighthouse).toHaveBeenCalledOnce()
    expect(mocks.writeFile).not.toHaveBeenCalled()
    expect(mocks.kill).toHaveBeenCalledOnce()
    expect(mocks.stop).toHaveBeenCalledOnce()
  })

  it.each(['kill', 'stop'] as const)(
    'still finishes cleanup and fails if %s rejects',
    async (key) => {
      mocks[key].mockRejectedValueOnce(new Error('cleanup failed'))

      await expect(main()).resolves.toBe(1)

      expect(mocks.kill).toHaveBeenCalledOnce()
      expect(mocks.stop).toHaveBeenCalledOnce()
    }
  )

  it('uses the resolved Puppeteer browser when no path is configured', async () => {
    await expect(main()).resolves.toBe(0)

    expect(mocks.launch).toHaveBeenCalledWith(
      expect.objectContaining({ chromePath: '/test/chrome' })
    )
  })

  it('keeps the configured browser path ahead of the Puppeteer fallback', async () => {
    vi.stubEnv('LIGHTHOUSE_CHROMIUM_PATH', '/configured/chrome')

    await expect(main()).resolves.toBe(0)

    expect(mocks.launch).toHaveBeenCalledWith(
      expect.objectContaining({ chromePath: '/configured/chrome' })
    )
    expect(mocks.executablePath).not.toHaveBeenCalled()
  })

  it('skips empty overrides and uses the first configured browser', async () => {
    vi.stubEnv('LIGHTHOUSE_CHROMIUM_PATH', '')
    vi.stubEnv('CHROME_PATH', '/configured/chrome')
    vi.stubEnv('CHROME_BIN', '/secondary/chrome')
    vi.stubEnv('PUPPETEER_EXECUTABLE_PATH', '/other/chrome')

    await expect(main()).resolves.toBe(0)

    expect(mocks.launch).toHaveBeenCalledWith(
      expect.objectContaining({ chromePath: '/configured/chrome' })
    )
    expect(mocks.executablePath).not.toHaveBeenCalled()
  })

  it('leaves browser discovery to chrome-launcher if the resolved file is missing', async () => {
    mocks.existsSync.mockReturnValueOnce(false)

    await expect(main()).resolves.toBe(0)

    expect(mocks.existsSync).toHaveBeenCalledWith('/test/chrome')
    expect(mocks.launch.mock.calls[0]?.[0]).not.toHaveProperty('chromePath')
  })

  it('lets chrome-launcher find an installed browser if Puppeteer has no browser', async () => {
    mocks.executablePath.mockRejectedValueOnce(new Error('browser not installed'))

    await expect(main()).resolves.toBe(0)

    expect(mocks.launch.mock.calls[0]?.[0]).not.toHaveProperty('chromePath')
  })

  it('checks the audited route and visible content for all three pages', async () => {
    mocks.lighthouse.mockImplementation(async (url: string, _flags: unknown, config: Config) => {
      const browserUrl = new URL(url)
      const html = routeContent.get(browserUrl.pathname + browserUrl.search)
      if (!html) throw new Error(`Missing fixture for ${url}`)
      const gatherer = contentGatherer(config)
      expect(await captureContent(gatherer, url, html, true)).toBe(true)
      expect(await captureContent(gatherer, url, html, false)).toBe(false)
      expect(await captureContent(gatherer, url, '<main>Loading</main>', true)).toBe(false)
      expect(await captureContent(gatherer, new URL('/different', url).href, html, true)).toBe(
        false
      )
      return report
    })

    await expect(main()).resolves.toBe(0)
    expect(mocks.lighthouse).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['empty', '<div class="search-results"><p>No matching posts</p></div>'],
    ['failed', '<div role="alert">Search unavailable</div>'],
    [
      'discovery',
      '<div class="discover-masonry"><article class="post-card" data-post-id="1">Recommendation</article></div>',
    ],
  ])('keeps completed reports but writes none for the %s search state', async (_label, html) => {
    mocks.lighthouse
      .mockResolvedValueOnce(report)
      .mockResolvedValueOnce(report)
      .mockImplementationOnce(async (url: string, _flags: unknown, config: Config) => {
        const rendered = await captureContent(
          contentGatherer(config),
          url,
          `<main class="search-page">${html}</main>`,
          true
        )
        return {
          ...report,
          lhr: {
            ...report.lhr,
            audits: { 'hmrchan-rendered-content': { score: Number(rendered) } },
          },
        }
      })

    await expect(main()).resolves.toBe(1)

    expect(mocks.lighthouse.mock.calls[2]?.[0]).toBe('http://127.0.0.1:5173/search?q=design')
    expect(mocks.writeFile).toHaveBeenCalledTimes(4)
    expect(mocks.writeFile.mock.calls.map(([name]) => name)).not.toContainEqual(
      expect.stringMatching(/search\.(html|json)$/)
    )
    expect(mocks.kill).toHaveBeenCalledOnce()
    expect(mocks.stop).toHaveBeenCalledOnce()
  })

  it('defaults to loopback fixtures without starting a bridge or loading live settings', async () => {
    vi.stubEnv('LOCAL_PERF_FIXTURES', 'true')
    vi.stubEnv('VITE_DISABLE_PREVIEW_PROXY', 'false')
    vi.stubEnv('LOCAL_AUDIT_AUTO_API_BRIDGE', 'true')
    vi.stubEnv('VITE_API_ENDPOINT', 'https://example.invalid/api/v1')
    vi.stubEnv('PERF_SEARCH_QUERY', 'not the fixed fixture query')

    await expect(main()).resolves.toBe(0)

    const { env: previewEnv, outDir } = mocks.previewOptions.mock.calls[0]![0]
    expect(previewEnv).toMatchObject({
      LOCAL_PERF_FIXTURES: 'true',
      LOCAL_AUDIT_AUTO_API_BRIDGE: 'false',
      VITE_DISABLE_PREVIEW_PROXY: 'true',
      VITE_API_ENDPOINT: '/api/v1',
    })
    expect(outDir).toContain(`${sep}fixtures${sep}preview-`)
    expect(mocks.runBunTask).not.toHaveBeenCalled()
    expect(mocks.runCommand).toHaveBeenCalledWith(
      ['node', 'node_modules/vite/bin/vite.js', 'build', '--outDir', outDir],
      expect.objectContaining({
        env: expect.objectContaining({
          NODE_ENV: 'production',
          LOCAL_PERF_FIXTURES: 'false',
          VITE_API_ENDPOINT: '/api/v1',
        }),
      })
    )
    expect(mocks.removeBuild).toHaveBeenCalledWith(outDir, { recursive: true })
    expect(mocks.applyLiveEnv).not.toHaveBeenCalled()
    expect(mocks.lighthouse.mock.calls[2]?.[0]).toBe('http://127.0.0.1:5173/search?q=design')
    const reports = mocks.writeFile.mock.calls.map(([name]) => name)
    expect(reports).toHaveLength(6)
    expect(reports.every((name) => name.includes(`${sep}fixtures${sep}`))).toBe(true)
  })

  it('removes the temporary output if the fixture build fails before preview', async () => {
    mocks.runCommand.mockRejectedValueOnce(new Error('build failed'))

    await expect(main()).resolves.toBe(1)

    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.removeBuild).toHaveBeenCalledWith(mocks.runCommand.mock.calls[0]![0][4], {
      recursive: true,
    })
  })

  it('does not delete a build path that resolves to another directory', async () => {
    mocks.realpath.mockImplementation((path) =>
      path.endsWith('preview-fixture') ? `${path}-other` : path
    )

    await expect(main()).resolves.toBe(1)

    expect(mocks.removeBuild).not.toHaveBeenCalled()
  })

  it('preserves the configured API and encoded query only in explicit live mode', async () => {
    vi.stubEnv('PERF_API_MODE', 'live')
    vi.stubEnv('PERF_SEARCH_QUERY', '  stage notes & wardrobe  ')
    vi.stubEnv('VITE_DISABLE_PREVIEW_PROXY', 'false')
    vi.stubEnv('VITE_API_ENDPOINT', 'https://example.invalid/api/v1')

    await expect(main()).resolves.toBe(0)

    expect(mocks.previewOptions.mock.calls[0]?.[0]?.env).toMatchObject({
      LOCAL_PERF_FIXTURES: 'false',
      VITE_DISABLE_PREVIEW_PROXY: 'false',
      VITE_API_ENDPOINT: 'https://example.invalid/api/v1',
    })
    expect(mocks.applyLiveEnv).toHaveBeenCalledOnce()
    expect(mocks.runBunTask).toHaveBeenCalledWith('build', expect.any(Object))
    expect(mocks.runCommand).not.toHaveBeenCalled()
    expect(mocks.removeBuild).not.toHaveBeenCalled()
    const searchUrl = new URL(mocks.lighthouse.mock.calls[2]![0])
    expect(searchUrl.searchParams.get('q')).toBe('stage notes & wardrobe')
    const reports = mocks.writeFile.mock.calls.map(([name]) => name)
    expect(reports.every((name) => !name.includes(`${sep}fixtures${sep}`))).toBe(true)
  })

  it('preserves the Chrome sandbox and writes both formats for each successful audit', async () => {
    await expect(main()).resolves.toBe(0)

    expect(mocks.launch).toHaveBeenCalledOnce()
    expect(mocks.launch).toHaveBeenCalledWith(
      expect.objectContaining({ chromeFlags: expect.not.arrayContaining(['--no-sandbox']) })
    )
    expect(mocks.lighthouse).toHaveBeenCalledTimes(3)
    for (const call of mocks.lighthouse.mock.calls) {
      expect(call[1]).toMatchObject({
        onlyAudits: ['hmrchan-rendered-content'],
        onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      })
      expect(call[2]).toMatchObject(desktopConfig)
    }
    expect(mocks.writeFile).toHaveBeenCalledTimes(6)
    for (const route of ['home', 'explore', 'search']) {
      expect(mocks.writeFile).toHaveBeenCalledWith(
        expect.stringMatching(`${route}\\.html$`),
        report.report[0]
      )
      expect(mocks.writeFile).toHaveBeenCalledWith(
        expect.stringMatching(`${route}\\.json$`),
        report.report[1]
      )
    }
    expect(mocks.kill).toHaveBeenCalledOnce()
    expect(mocks.stop).toHaveBeenCalledOnce()
  })

  it('samples each fixture page three times per device without writing legacy reports', async () => {
    const calls: string[] = []
    mocks.lighthouse.mockImplementation(async (url: string, flags: unknown, config: Config) => {
      const settings = { ...defaultConfig.settings, ...config.settings }
      const route = new URL(url)
      const path = route.pathname + route.search
      const html = routeContent.get(path)
      if (!html) throw new Error(`Missing fixture for ${url}`)
      expect(config.extends).toBe('lighthouse:default')
      expect(flags).toMatchObject({
        output: 'json',
        disableStorageReset: false,
        clearStorageTypes: ['all'],
        disableFullPageScreenshot: true,
        onlyAudits: [
          'hmrchan-rendered-content',
          'first-contentful-paint',
          'largest-contentful-paint',
          'total-byte-weight',
        ],
      })
      expect(await captureContent(contentGatherer(config), url, html, true)).toBe(true)
      calls.push(`${settings.formFactor} ${path}`)
      return {
        ...baselineReport,
        lhr: {
          ...baselineReport.lhr,
          configSettings: settings,
          audits: {
            ...baselineReport.lhr.audits,
            'total-byte-weight': { numericValue: 245_000 + calls.length },
          },
        },
      }
    })

    await expect(main(true)).resolves.toBe(0)

    const pages = ['home', 'explore', 'search']
    const paths = ['/', '/explore', '/search?q=design']
    const devices = ['desktop', 'mobile', 'mobile', 'desktop', 'desktop', 'mobile']
    expect(calls).toEqual(devices.flatMap((device) => paths.map((path) => `${device} ${path}`)))
    expect(mocks.runCommand).toHaveBeenCalledOnce()
    expect(mocks.runBunTask).not.toHaveBeenCalled()
    expect(mocks.writeFile).not.toHaveBeenCalled()
    expect(mocks.removeBuild).toHaveBeenCalledOnce()

    const lines = baselineOutput()
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({
      profiles: {
        desktop: {
          lighthouse: '13.6.0',
          chromeMajor: '158',
          screenEmulation: { mobile: false },
          throttlingMethod: 'simulate',
          throttling: desktopConfig.settings?.throttling,
        },
        mobile: {
          lighthouse: '13.6.0',
          chromeMajor: '158',
          screenEmulation: { mobile: true },
          throttlingMethod: 'simulate',
          throttling: defaultConfig.settings?.throttling,
        },
      },
      samples: devices.flatMap((device, batch) =>
        pages.map((page, index) => ({
          round: Math.floor(batch / 2) + 1,
          device,
          page,
          fcpMs: 500,
          lcpMs: 1201,
          transferBytes: 245_001 + batch * pages.length + index,
        }))
      ),
    })
  })

  it('rejects a live baseline before loading API settings or building', async () => {
    vi.stubEnv('PERF_API_MODE', 'live')

    await expect(main(true)).resolves.toBe(1)

    expect(mocks.applyLiveEnv).not.toHaveBeenCalled()
    expect(mocks.runBunTask).not.toHaveBeenCalled()
    expect(mocks.runCommand).not.toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.lighthouse).not.toHaveBeenCalled()
    expect(baselineOutput()).toEqual([])
  })

  it.each([undefined, Number.NaN])(
    'does not publish samples when a metric is %s',
    async (value) => {
      mocks.lighthouse.mockResolvedValue(baselineReport).mockResolvedValueOnce(baselineReport)
      mocks.lighthouse.mockResolvedValueOnce({
        ...baselineReport,
        lhr: {
          ...baselineReport.lhr,
          audits: {
            ...baselineReport.lhr.audits,
            'largest-contentful-paint': { numericValue: value },
          },
        },
      })

      await expect(main(true)).resolves.toBe(1)

      expect(mocks.lighthouse).toHaveBeenCalledTimes(2)
      expect(mocks.kill).toHaveBeenCalledOnce()
      expect(mocks.stop).toHaveBeenCalledOnce()
      expect(mocks.removeBuild).toHaveBeenCalledOnce()
      expect(mocks.writeFile).not.toHaveBeenCalled()
      expect(baselineOutput()).toEqual([])
    }
  )

  it('does not publish a completed baseline if cleanup fails', async () => {
    mocks.lighthouse.mockResolvedValue(baselineReport)
    mocks.stop.mockRejectedValueOnce(new Error('preview cleanup failed'))

    await expect(main(true)).resolves.toBe(1)

    expect(mocks.lighthouse).toHaveBeenCalledTimes(18)
    expect(mocks.kill).toHaveBeenCalledOnce()
    expect(mocks.removeBuild).toHaveBeenCalledOnce()
    expect(baselineOutput()).toEqual([])
  })
})
