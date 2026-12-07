#!/usr/bin/env bun

import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import lighthouse from 'lighthouse'
import * as chromeLauncher from 'chrome-launcher'
import {
  applyLocalAuditEnvToProcess,
  createLocalAuditEnv,
  LOCAL_AUDIT_CONTRACT_VERSION,
} from './lib/audit-env.js'
import { withBuildArtifactLock } from './lib/build-artifact-lock.js'
import { runCommand } from './lib/command-runner.js'
import { CONTENT_AUDIT_ID, getContentConfig, type AuditDevice } from './lib/lighthouse-content.js'
import {
  acceptPerformanceSample,
  BASELINE_METRICS,
  BASELINE_ROUNDS,
  createPerformanceBaseline,
  performanceInputsMatch,
  savePerformanceBaseline,
  summarizePerformanceSamples,
  type BaselineKey,
  type BaselinePage,
} from './lib/performance-baseline.js'
import {
  capturePerformanceBuild,
  capturePerformanceInputs,
  getPerformanceAttribution,
} from './lib/performance-inputs.js'
import {
  createOwnedPerformanceDirectory,
  removeOwnedPerformanceDirectory,
  verifyPerformanceRuntimeStopped,
  type OwnedPerformanceDirectory,
} from './lib/performance-runtime.js'
import { PreviewShellManager, runBunTask } from './lib/preview-shell.js'
import { getPerformanceFixtureExpectation } from './lib/screenshot-mock.js'

const LIGHTHOUSE_REPORTS_DIR = join(process.cwd(), '.lighthouse')

interface TestConfig {
  url: string
  name: BaselinePage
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
  baseline: boolean,
  onResult?: (lhr: NonNullable<Awaited<ReturnType<typeof lighthouse>>>['lhr']) => void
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
            onlyAudits: [CONTENT_AUDIT_ID, ...BASELINE_METRICS, 'network-requests'],
          }
        : {
            output: ['html', 'json'],
            onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
            onlyAudits: [CONTENT_AUDIT_ID],
          }),
    },
    getContentConfig(
      url,
      selector,
      device,
      baseline ? getPerformanceFixtureExpectation(name) : undefined
    )
  )

  if (!runnerResult) {
    throw new Error(`Lighthouse returned empty result for ${name}`)
  }

  const { lhr } = runnerResult
  onResult?.(lhr)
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

async function runBaseline(
  tests: TestConfig[],
  chromePort: number,
  baseline: ReturnType<typeof createPerformanceBaseline>
) {
  for (let round = 1; round <= BASELINE_ROUNDS; round++) {
    const devices: AuditDevice[] = round % 2 === 1 ? ['desktop', 'mobile'] : ['mobile', 'desktop']
    for (const device of devices) {
      for (const test of tests) {
        const key: BaselineKey = { round, device, page: test.name }
        const attempt: (typeof baseline.record.attempts)[number] = {
          ...key,
          requestedUrl: test.url,
          startedAt: new Date().toISOString(),
        }
        baseline.record.attempts.push(attempt)
        savePerformanceBaseline(baseline.path, baseline.record)
        try {
          const { lhr } = await runContentAudit(test, chromePort, device, true, (lhr) => {
            attempt.lhr = lhr
            savePerformanceBaseline(baseline.path, baseline.record)
          })
          acceptPerformanceSample(
            baseline.record,
            key,
            test.url,
            lhr,
            getPerformanceFixtureExpectation(test.name)
          )
          savePerformanceBaseline(baseline.path, baseline.record)
        } catch (error) {
          attempt.error = error instanceof Error ? error.message : String(error)
          throw error
        }
      }
    }
  }

  baseline.record.summary = summarizePerformanceSamples(baseline.record.samples)
  savePerformanceBaseline(baseline.path, baseline.record)
}

export async function main(baseline = false): Promise<number> {
  console.log('🔍 MomiChan Performance Testing\n')

  // Live preview is opt-in and uses the configured API origins.
  const useFixtures = process.env['PERF_API_MODE'] !== 'live'
  const reportDir = useFixtures ? join(LIGHTHOUSE_REPORTS_DIR, 'fixtures') : LIGHTHOUSE_REPORTS_DIR
  let exitCode = 0
  let previewServer: PreviewShellManager | null = null
  let chrome: chromeLauncher.LaunchedChrome | null = null
  let fixtureBuild: OwnedPerformanceDirectory | undefined
  let chromeProfile: OwnedPerformanceDirectory | undefined
  let measurements: ReturnType<typeof createPerformanceBaseline> | undefined
  let chromeLaunchAttempted = false
  let buildTimedOut = false
  const fail = (label: string, error: unknown) => {
    const message = `${label}: ${error instanceof Error ? error.message : String(error)}`
    console.error(`❌ ${message}`)
    measurements?.record.errors.push(message)
    exitCode = 1
  }

  try {
    if (baseline && !useFixtures)
      throw new Error('--baseline requires local fixtures, not live API')
    const auditEnv = getAuditEnv(useFixtures)
    const searchQuery = useFixtures ? 'design' : auditEnv['PERF_SEARCH_QUERY']?.trim() || 'design'
    mkdirSync(reportDir, { recursive: true })
    if (baseline) {
      measurements = createPerformanceBaseline(reportDir, null)
      console.log(`Baseline record: ${measurements.path}`)
      measurements.record.attribution = getPerformanceAttribution(auditEnv)
      measurements.record.inputsBefore = capturePerformanceInputs()
      savePerformanceBaseline(measurements.path, measurements.record)
    }
    console.log(useFixtures ? 'Data: local fixtures' : 'Data: configured API')

    console.log('🏗️ Building production bundle...')
    if (useFixtures) {
      fixtureBuild = await createOwnedPerformanceDirectory(reportDir, 'preview-')
      try {
        await runCommand(
          ['node', 'node_modules/vite/bin/vite.js', 'build', '--outDir', fixtureBuild.path],
          { env: auditEnv }
        )
      } catch (error) {
        buildTimedOut = Boolean(
          error && typeof error === 'object' && 'timedOut' in error && error.timedOut
        )
        throw error
      }
      if (measurements) {
        measurements.record.buildBefore = capturePerformanceBuild(fixtureBuild.path)
        savePerformanceBaseline(measurements.path, measurements.record)
      }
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
      outDir: fixtureBuild?.path,
      logOutput: true,
    })
    await previewServer.start()
    if (!previewServer.baseUrl) throw new Error('Preview did not provide a local address')
    const tests = getTestUrls(previewServer.baseUrl, searchQuery)

    const chromePath = await resolveChromePath()
    chromeProfile = await createOwnedPerformanceDirectory(reportDir, 'chrome-')
    chromeLaunchAttempted = true
    chrome = await chromeLauncher.launch({
      userDataDir: chromeProfile.path,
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

    if (measurements) {
      await runBaseline(tests, chrome.port, measurements)
    } else {
      for (const test of tests) {
        await runLighthouseWithApi(test, chrome.port, reportDir)
      }
    }
  } catch (error) {
    fail('Performance testing failed', error)
  } finally {
    const runtime = {
      chromePid: chrome?.pid,
      previewPid: previewServer?.child?.pid,
      previewPort: previewServer?.port,
      previewHost: previewServer?.host,
    }
    if (measurements?.record.inputsBefore) {
      try {
        const record = measurements.record
        record.inputsAfter = capturePerformanceInputs()
        if (fixtureBuild && record.buildBefore) {
          record.buildAfter = capturePerformanceBuild(fixtureBuild.path)
        }
        record.inputsStable =
          performanceInputsMatch(record.inputsBefore, record.inputsAfter) &&
          performanceInputsMatch(record.buildBefore, record.buildAfter)
        if (!record.inputsStable)
          throw new Error('Selected source/config/build inputs changed during sampling')
      } catch (error) {
        fail('Failed to verify performance inputs', error)
      }
    }
    if (chrome) {
      try {
        await chrome.kill()
      } catch (error) {
        fail('Failed to stop Lighthouse Chrome', error)
      }
    }

    if (previewServer) {
      console.log('\n🛑 Stopping preview server...')
      try {
        await previewServer.stop()
      } catch (error) {
        fail('Failed to stop the preview server', error)
      }
    }

    try {
      const verification = await verifyPerformanceRuntimeStopped(runtime)
      if ((chromeLaunchAttempted && !chrome?.pid) || buildTimedOut) {
        verification.verified = false
        verification.errors.push('A launch/build failure left runtime ownership unconfirmed')
      }
      if (previewServer?.baseUrl && (!runtime.previewPid || !runtime.previewPort)) {
        verification.verified = false
        verification.errors.push('Preview PID or port attribution is missing')
      }
      if (measurements) measurements.record.runtime = verification
      if (!verification.verified)
        fail('Runtime shutdown unconfirmed', verification.errors.join('; '))
      const cleanup = []
      for (const directory of [chromeProfile, fixtureBuild]) {
        if (!directory) continue
        const result = await removeOwnedPerformanceDirectory(directory, verification)
        cleanup.push(result)
        if (!result.removed) fail(`Temporary directory retained at ${directory.path}`, result.error)
      }
      if (measurements) measurements.record.cleanup = cleanup
    } catch (error) {
      fail('Failed to verify runtime shutdown or remove owned directories', error)
    }
    if (measurements) {
      measurements.record.status = exitCode === 0 ? 'complete' : 'failed'
      measurements.record.finishedAt = new Date().toISOString()
      try {
        savePerformanceBaseline(measurements.path, measurements.record)
      } catch (error) {
        fail('Failed to persist baseline final state', error)
      }
    }
  }

  if (exitCode === 0) {
    console.log('✅ All performance tests completed!')
    if (measurements) {
      const { profiles, samples, summary, status } = measurements.record
      console.log(
        `PERF_BASELINE ${JSON.stringify({ path: measurements.path, status, profiles, samples, summary })}`
      )
    } else {
      console.log(`📁 Reports saved in: ${reportDir}`)
    }
  }
  return exitCode
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2).includes('--baseline'))
}
