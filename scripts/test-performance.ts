#!/usr/bin/env bun

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import lighthouse, { type Result } from 'lighthouse'
import * as chromeLauncher from 'chrome-launcher'
import {
  applyLocalAuditEnvToProcess,
  createLocalAuditEnv,
  LOCAL_AUDIT_CONTRACT_VERSION,
} from './lib/audit-env.js'
import { withBuildArtifactLock } from './lib/build-artifact-lock.js'
import { runCommand } from './lib/command-runner.js'
import { CONTENT_AUDIT_ID, getContentConfig, type AuditDevice } from './lib/lighthouse-content.js'
import { PreviewShellManager, runBunTask } from './lib/preview-shell.js'

const LIGHTHOUSE_REPORTS_DIR = join(process.cwd(), '.lighthouse')
const BASELINE_ROUNDS = 3
const BASELINE_METRICS = ['first-contentful-paint', 'largest-contentful-paint', 'total-byte-weight']

interface TestConfig {
  url: string
  name: string
  selector: string
}

function getAuditEnv(useFixtures: boolean): NodeJS.ProcessEnv {
  if (useFixtures) {
    return {
      ...process.env,
      NODE_ENV: 'production',
      VITE_CLIENT_CONTRACT_VERSION: LOCAL_AUDIT_CONTRACT_VERSION,
      VITE_API_ENDPOINT: '/api/v1',
      VITE_API_URL: '/api',
      VITE_ENABLE_CLIENT_INIT: 'false',
      VITE_ENABLE_SCHEDULE_API: 'false',
      VITE_ENABLE_DATA_PREFETCH: 'false',
      VITE_CF_BEACON_TOKEN: '',
      VITE_DISABLE_PREVIEW_PROXY: 'true',
      LOCAL_AUDIT_AUTO_API_BRIDGE: 'false',
      LOCAL_PERF_FIXTURES: 'false',
    }
  }

  applyLocalAuditEnvToProcess()
  return {
    ...createLocalAuditEnv(process.env, { includeContractFallback: true }),
    VITE_ENABLE_CLIENT_INIT: process.env['VITE_ENABLE_CLIENT_INIT'] ?? 'false',
    VITE_ENABLE_SCHEDULE_API: process.env['VITE_ENABLE_SCHEDULE_API'] ?? 'false',
    VITE_ENABLE_DATA_PREFETCH: process.env['VITE_ENABLE_DATA_PREFETCH'] ?? 'false',
    VITE_DISABLE_PREVIEW_PROXY: process.env['VITE_DISABLE_PREVIEW_PROXY'] ?? 'true',
  }
}

function getTestUrls(baseUrl: string, query: string): TestConfig[] {
  const searchUrl = new URL('/search', baseUrl)
  searchUrl.searchParams.set('q', query)
  return [
    {
      url: new URL('/', baseUrl).href,
      name: 'home',
      selector:
        '[data-journal-page="home"]:not(:has(.home-resource-state, .journal-browse-state)) :is(.cover-story, .idol-feature-story):not([inert]) h2 [data-open]',
    },
    {
      url: new URL('/explore', baseUrl).href,
      name: 'explore',
      selector:
        '[data-journal-page="explore"]:not(:has(.journal-browse-state)) :is(.post-card[data-post], .archive-result-row[data-post])',
    },
    {
      url: searchUrl.href,
      name: 'search',
      selector: '.search-results .posts-masonry__item .post-card[data-post-id]',
    },
  ]
}

async function resolveChromePath(): Promise<string | null> {
  const configuredPath =
    process.env['LIGHTHOUSE_CHROMIUM_PATH'] ??
    process.env['CHROME_PATH'] ??
    process.env['CHROME_BIN'] ??
    process.env['PUPPETEER_EXECUTABLE_PATH']
  if (configuredPath) return configuredPath

  try {
    const puppeteer = await import('puppeteer')
    const executablePath = await puppeteer.executablePath()
    if (executablePath && existsSync(executablePath)) return executablePath
  } catch {
    // Let chrome-launcher look for a system installation.
  }

  return null
}

async function runContentAudit(
  { url, name, selector }: TestConfig,
  chromePort: number,
  device: AuditDevice,
  baseline: boolean
) {
  console.log(`📊 Running Lighthouse for ${name} (${device})...`)

  const runnerResult = await lighthouse(
    url,
    {
      port: chromePort,
      logLevel: 'error',
      ...(baseline
        ? {
            output: 'json',
            disableStorageReset: false,
            clearStorageTypes: ['all'],
            disableFullPageScreenshot: true,
            onlyAudits: [CONTENT_AUDIT_ID, ...BASELINE_METRICS],
          }
        : {
            output: ['html', 'json'],
            onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
            onlyAudits: [CONTENT_AUDIT_ID],
          }),
    },
    getContentConfig(url, selector, device)
  )

  if (!runnerResult) {
    throw new Error(`Lighthouse returned empty result for ${name}`)
  }

  const { lhr } = runnerResult
  if (lhr.runtimeError) {
    const { code, message } = lhr.runtimeError
    throw new Error(`Lighthouse failed for ${name} (${code}): ${message}`)
  }
  if (lhr.audits[CONTENT_AUDIT_ID]?.score !== 1) {
    throw new Error(
      `Expected content did not render for ${name}; check that local data is available`
    )
  }
  return runnerResult
}

async function runLighthouseWithApi(test: TestConfig, chromePort: number, reportDir: string) {
  const { name } = test
  const { lhr, report } = await runContentAudit(test, chromePort, 'desktop', false)
  const [htmlReport, jsonReport] = Array.isArray(report) ? report : []
  if (!htmlReport || !jsonReport) {
    throw new Error(`Lighthouse did not return both HTML and JSON reports for ${name}`)
  }

  writeFileSync(join(reportDir, `${name}.html`), htmlReport)
  writeFileSync(join(reportDir, `${name}.json`), jsonReport)

  const perfScore = Math.round((lhr.categories['performance']?.score ?? 0) * 100)
  console.log(`✅ Lighthouse report saved: ${join(reportDir, `${name}.html`)}`)
  console.log(`   Performance: ${perfScore}/100\n`)
}

function baselineProfile(lhr: Result) {
  const { screenEmulation, throttling, throttlingMethod } = lhr.configSettings
  return {
    lighthouse: lhr.lighthouseVersion,
    chromeMajor: lhr.environment.hostUserAgent.match(/Chrome\/(\d+)\./)?.[1],
    screenEmulation,
    throttlingMethod,
    throttling,
  }
}

async function runBaseline(tests: TestConfig[], chromePort: number) {
  const profiles: Partial<Record<AuditDevice, ReturnType<typeof baselineProfile>>> = {}
  const samples: {
    round: number
    device: AuditDevice
    page: string
    fcpMs: number
    lcpMs: number
    transferBytes: number
  }[] = []

  for (let round = 1; round <= BASELINE_ROUNDS; round++) {
    const devices: AuditDevice[] = round % 2 === 1 ? ['desktop', 'mobile'] : ['mobile', 'desktop']
    for (const device of devices) {
      for (const test of tests) {
        const { lhr } = await runContentAudit(test, chromePort, device, true)
        if (lhr.runWarnings.length) {
          throw new Error(`Baseline warning for ${test.name}: ${lhr.runWarnings.join('; ')}`)
        }
        const metric = (id: string) => {
          const value = lhr.audits[id]?.numericValue
          if (value === undefined || !Number.isFinite(value) || value <= 0) {
            throw new Error(`Missing baseline metric ${id} for ${test.name}`)
          }
          return Math.round(value)
        }
        profiles[device] ??= baselineProfile(lhr)
        samples.push({
          round,
          device,
          page: test.name,
          fcpMs: metric('first-contentful-paint'),
          lcpMs: metric('largest-contentful-paint'),
          transferBytes: metric('total-byte-weight'),
        })
      }
    }
  }

  return { profiles, samples }
}

export async function main(baseline = false): Promise<number> {
  console.log('🔍 MomiChan Performance Testing\n')

  // Live preview is opt-in and uses the configured API origins.
  const useFixtures = process.env['PERF_API_MODE'] !== 'live'
  const reportDir = useFixtures ? join(LIGHTHOUSE_REPORTS_DIR, 'fixtures') : LIGHTHOUSE_REPORTS_DIR
  let exitCode = 0
  let previewServer: PreviewShellManager | null = null
  let chrome: chromeLauncher.LaunchedChrome | null = null
  let fixtureBuildDir: string | undefined
  let measurements: Awaited<ReturnType<typeof runBaseline>> | undefined

  try {
    if (baseline && !useFixtures)
      throw new Error('--baseline requires local fixtures, not live API')
    const auditEnv = getAuditEnv(useFixtures)
    const searchQuery = useFixtures ? 'design' : auditEnv['PERF_SEARCH_QUERY']?.trim() || 'design'
    mkdirSync(reportDir, { recursive: true })
    console.log(useFixtures ? 'Data: local fixtures' : 'Data: configured API')

    console.log('🏗️ Building production bundle...')
    if (useFixtures) {
      fixtureBuildDir = mkdtempSync(join(realpathSync(reportDir), 'preview-'))
      await runCommand(
        ['node', 'node_modules/vite/bin/vite.js', 'build', '--outDir', fixtureBuildDir],
        { env: auditEnv }
      )
    } else {
      await withBuildArtifactLock('vite-dist-build', () => runBunTask('build', { env: auditEnv }), {
        onWait: () => {
          console.log('🔒 Waiting for another build process to release the dist artifact lock...')
        },
      })
    }
    console.log('✅ Build completed\n')

    previewServer = new PreviewShellManager({
      env: { ...auditEnv, LOCAL_PERF_FIXTURES: useFixtures ? 'true' : 'false' },
      outDir: fixtureBuildDir,
      logOutput: true,
    })
    await previewServer.start()
    if (!previewServer.baseUrl) throw new Error('Preview did not provide a local address')
    const tests = getTestUrls(previewServer.baseUrl, searchQuery)

    const chromePath = await resolveChromePath()
    chrome = await chromeLauncher.launch({
      chromeFlags: [
        '--headless',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        ...(useFixtures
          ? [
              '--no-proxy-server',
              '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
            ]
          : []),
      ],
      ...(chromePath ? { chromePath } : {}),
    })

    if (baseline) {
      measurements = await runBaseline(tests, chrome.port)
    } else {
      for (const test of tests) {
        await runLighthouseWithApi(test, chrome.port, reportDir)
      }
    }
  } catch (error) {
    console.error('❌ Performance testing failed:', error)
    exitCode = 1
  } finally {
    if (chrome) {
      try {
        await chrome.kill()
      } catch (error) {
        console.error('❌ Failed to stop Lighthouse Chrome:', error)
        exitCode = 1
      }
    }

    if (previewServer) {
      console.log('\n🛑 Stopping preview server...')
      try {
        await previewServer.stop()
      } catch (error) {
        console.error('❌ Failed to stop the preview server:', error)
        exitCode = 1
      }
    }

    if (fixtureBuildDir) {
      try {
        if (realpathSync(fixtureBuildDir) !== fixtureBuildDir) {
          throw new Error('The temporary build directory no longer resolves to its original path')
        }
        rmSync(fixtureBuildDir, { recursive: true })
      } catch (error) {
        console.error(`❌ Failed to remove the temporary build at ${fixtureBuildDir}:`, error)
        exitCode = 1
      }
    }
  }

  if (exitCode === 0) {
    console.log('✅ All performance tests completed!')
    if (measurements) {
      console.log(`PERF_BASELINE ${JSON.stringify(measurements)}`)
    } else {
      console.log(`📁 Reports saved in: ${reportDir}`)
    }
  }
  return exitCode
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2).includes('--baseline'))
}
