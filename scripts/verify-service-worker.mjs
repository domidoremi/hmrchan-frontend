/**
 * Opt-in verification of freshly built, unmodified production service workers.
 * Importing this module or requesting help opens no server or browser.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from './lib/command-runner.js'
import { createSwBrowserFixtures } from './lib/sw-browser-fixtures.mjs'
import {
  armMediaUpgradeBlocker,
  releaseMediaUpgradeBlocker,
  snapshotMediaUpgradeBlocker,
} from './lib/sw-browser-idb-upgrade.mjs'
import { createSwBrowserMedia } from './lib/sw-browser-media.mjs'
import { consumeElement, consumeResponse, readMediaState } from './lib/sw-browser-observers.mjs'

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PRECACHE = {
  main: [
    '/',
    '/index.html',
    '/manifest.json',
    '/icons/sitting-32.webp',
    '/icons/sitting-192.webp',
    '/offline.html',
  ],
  next: [
    '/',
    '/index.html',
    '/manifest.json',
    '/icons/photo.svg',
    '/icons/photo-192.png',
    '/offline.html',
  ],
}
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

function assert(value, message) {
  if (!value) throw new Error(message)
}

async function bounded(promise, ms, label) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}: timeout after ${ms}ms`)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function poll(read, predicate, label) {
  const deadline = Date.now() + 10_000
  let latest
  do {
    latest = await bounded(read(), 5000, label)
    if (predicate(latest)) return latest
    await delay(45)
  } while (Date.now() < deadline)
  const error = new Error(`${label}: condition not observed within 10000ms`)
  error.latest = latest
  throw error
}

const errorRecord = (error) => ({
  message: String(error),
  stack: error?.stack ?? null,
  latest: error?.latest ?? null,
})

async function step(report, name, operation) {
  const result = { name, startedAt: new Date().toISOString(), status: 'running' }
  report.steps.push(result)
  try {
    result.evidence = await operation()
    result.status = 'passed'
    return result.evidence
  } catch (error) {
    result.status = 'failed'
    result.error = errorRecord(error)
    throw error
  } finally {
    result.finishedAt = new Date().toISOString()
  }
}

function git(args) {
  return execFileSync('git', args, {
    cwd: repository,
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  })
}

async function sourceSnapshot() {
  const files = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    .split('\0')
    .filter(Boolean)
    .sort()
  const inputs = []
  for (const file of files) {
    const absolute = path.resolve(repository, file)
    assert(absolute.startsWith(`${repository}${path.sep}`), 'Source path escaped repository')
    const info = await lstat(absolute)
    assert(info.isFile() && !info.isSymbolicLink(), `Source is not a regular file: ${file}`)
    const bytes = await readFile(absolute)
    inputs.push({ file, bytes: bytes.length, sha256: sha256(bytes) })
  }
  return {
    head: git(['rev-parse', 'HEAD']).trim(),
    branch: git(['branch', '--show-current']).trim(),
    status: git(['status', '--porcelain=v1']),
    inputs,
    sha256: sha256(JSON.stringify(inputs)),
  }
}

function buildEnv() {
  return {
    ...process.env,
    NODE_ENV: 'production',
    VITE_CLIENT_CONTRACT_VERSION: 'sw-browser-fixture-v1',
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

async function buildApp(app, appDir) {
  const root = app === 'main' ? repository : path.join(repository, 'apps/next')
  const outDir = path.join(appDir, 'dist')
  await runCommand(
    [
      process.execPath,
      path.join(root, 'node_modules/vite/bin/vite.js'),
      'build',
      '--mode',
      'production',
      '--outDir',
      outDir,
    ],
    {
      cwd: root,
      env: buildEnv(),
      artifactDir: path.join(appDir, 'build'),
      timeoutMs: 600_000,
      stdio: 'pipe',
    }
  )
  const startup = JSON.parse(await readFile(path.join(outDir, 'sw-startup-assets.json'), 'utf8'))
  assert(
    Array.isArray(startup) &&
      startup.length > 0 &&
      startup.every(
        (asset) =>
          typeof asset === 'string' &&
          /^\/assets\/[a-zA-Z0-9_./-]+\.(?:js|css)$/u.test(asset) &&
          !asset.split('/').includes('..')
      ) &&
      new Set(startup).size === startup.length,
    'Invalid generated startup precache list'
  )
  const precache = [...PRECACHE[app], ...startup]
  const assets = new Map()
  for (const pathname of [...precache, '/sw.js']) {
    const file = pathname === '/' ? 'index.html' : pathname.slice(1)
    assets.set(pathname, {
      bytes: await readFile(path.join(outDir, file)),
      contentType: MIME[path.extname(file)],
    })
  }
  return {
    assets,
    precache,
    manifest: [...assets].map(([pathname, item]) => ({
      pathname,
      bytes: item.bytes.length,
      sha256: sha256(item.bytes),
    })),
  }
}

async function ownedDirectory(parent, name, allowExisting = false) {
  const expectedParent = await realpath(parent)
  assert(expectedParent === parent, 'Owned directory parent is not canonical')
  const directory = path.join(parent, name)
  try {
    await mkdir(directory)
  } catch (error) {
    if (!allowExisting || error.code !== 'EEXIST') throw error
  }
  const info = await lstat(directory)
  assert(
    info.isDirectory() && !info.isSymbolicLink() && (await realpath(directory)) === directory,
    'Owned directory is not an ordinary contained directory'
  )
  return directory
}

function attachNetwork(session, report, label, origin) {
  const safeURL = (url) => {
    try {
      const parsed = new URL(url)
      return parsed.origin === origin && !parsed.search && !parsed.username && !parsed.password
        ? `${parsed.origin}${parsed.pathname}`
        : '[non-fixture URL]'
    } catch {
      return '[non-HTTP URL]'
    }
  }
  session.on('Network.requestWillBeSent', (event) =>
    report.network.push({
      target: label,
      type: 'request',
      requestId: event.requestId,
      timestamp: event.timestamp,
      url: safeURL(event.request.url),
      method: event.request.method,
    })
  )
  session.on('Network.responseReceived', (event) =>
    report.network.push({
      target: label,
      type: 'response',
      requestId: event.requestId,
      timestamp: event.timestamp,
      url: safeURL(event.response.url),
      status: event.response.status,
      fromServiceWorker: event.response.fromServiceWorker ?? false,
      fromDiskCache: event.response.fromDiskCache ?? false,
      encodedDataLength: event.response.encodedDataLength,
    })
  )
  session.on('Network.loadingFinished', (event) =>
    report.network.push({
      target: label,
      type: 'finished',
      requestId: event.requestId,
      timestamp: event.timestamp,
      encodedDataLength: event.encodedDataLength,
    })
  )
  session.on('Network.loadingFailed', (event) =>
    report.network.push({
      target: label,
      type: 'failed',
      requestId: event.requestId,
      timestamp: event.timestamp,
      errorText: event.errorText,
      canceled: event.canceled ?? false,
    })
  )
  session.on('Runtime.exceptionThrown', (event) =>
    report.diagnostics.push({ target: label, type: 'exception', details: event.exceptionDetails })
  )
}

async function completedPageRequests(report, start, url) {
  return poll(
    async () => {
      const entries = report.network.slice(start).filter((entry) => entry.target === 'page')
      const ids = new Set(
        entries
          .filter((entry) => entry.type === 'request' && entry.url === url)
          .map((entry) => entry.requestId)
      )
      return entries.filter((entry) => ids.has(entry.requestId))
    },
    (entries) => {
      const requests = entries.filter((entry) => entry.type === 'request')
      return (
        requests.length > 0 &&
        requests.every((request) =>
          entries.some(
            (entry) =>
              entry.requestId === request.requestId &&
              (entry.type === 'finished' || entry.type === 'failed')
          )
        )
      )
    },
    'Exact consumer request CDP completion'
  )
}

function assertResponseOwner(entries, fromServiceWorker, label) {
  const responses = entries.filter((entry) => entry.type === 'response')
  assert(
    responses.length > 0 &&
      responses.every(
        (entry) => entry.status === 200 && entry.fromServiceWorker === fromServiceWorker
      ),
    `${label}: response did not have the expected native or worker owner`
  )
}

async function registerWorker(page, origin, runId) {
  return bounded(
    page.evaluate(
      async ({ expectedOrigin, id }) => {
        const oldName = `hmrchan-browser-old-${id}`
        const foreignName = `browser-unrelated-${id}`
        for (const name of [oldName, foreignName]) {
          const cache = await caches.open(name)
          await cache.put('/_sw_probe/seed', new Response('owned synthetic seed'))
        }
        const registration = await navigator.serviceWorker.register('/sw.js', {
          scope: '/',
          type: 'classic',
          updateViaCache: 'none',
        })
        await navigator.serviceWorker.ready
        const active = registration.active
        if (!active) throw new Error('Ready registration has no active worker')
        await new Promise((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timer)
            navigator.serviceWorker.removeEventListener('controllerchange', check)
            active.removeEventListener('statechange', check)
          }
          const timer = setTimeout(() => {
            cleanup()
            reject(
              new Error(
                `Controller and activation did not settle: ${JSON.stringify({
                  controller: navigator.serviceWorker.controller?.scriptURL ?? null,
                  activeState: active.state,
                })}`
              )
            )
          }, 10_000)
          function check() {
            if (
              navigator.serviceWorker.controller?.scriptURL !== `${expectedOrigin}/sw.js` ||
              active.state !== 'activated'
            )
              return
            cleanup()
            resolve()
          }
          navigator.serviceWorker.addEventListener('controllerchange', check)
          active.addEventListener('statechange', check)
          check()
        })
        const names = await caches.keys()
        if (names.includes(oldName) || !names.includes(foreignName))
          throw new Error('Activation cache cleanup crossed its product prefix boundary')
        return {
          scope: registration.scope,
          scriptURL: registration.active.scriptURL,
          activeState: registration.active.state,
          controller: navigator.serviceWorker.controller.scriptURL,
          names,
          removedOldCache: oldName,
          retainedForeignCache: foreignName,
          navigationPreload: await registration.navigationPreload.getState(),
        }
      },
      { expectedOrigin: origin, id: runId }
    ),
    30_000,
    'Native registration, install and activation'
  )
}

async function staticCacheState(page, name) {
  return page.evaluate(async (cacheName) => {
    const cache = await caches.open(cacheName)
    const entries = []
    for (const request of await cache.keys()) {
      const response = await cache.match(request)
      const bytes = new Uint8Array(await response.arrayBuffer())
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      entries.push({
        pathname: new URL(request.url).pathname,
        status: response.status,
        bytes: bytes.length,
        sha256: Array.from(new Uint8Array(digest), (item) =>
          item.toString(16).padStart(2, '0')
        ).join(''),
      })
    }
    return entries
  }, name)
}

function assertBody(result, media, label) {
  assert(
    result.success &&
      result.status === 200 &&
      result.bytes === media.bytes.length &&
      result.sha256 === media.sha256,
    `${label}: complete response bytes differ`
  )
}

function cacheComplete(state, media) {
  const cache = state.cache
  const meta = state.database?.meta
  return (
    cache?.status === 200 &&
    cache.bytes === media.bytes.length &&
    cache.sha256 === media.sha256 &&
    Number.isFinite(Date.parse(cache.cachedAt)) &&
    state.database.version === 5 &&
    meta?.size === media.bytes.length &&
    meta.cachedAt > 0 &&
    meta.lastAccess >= meta.cachedAt
  )
}

function originCount(fixtures, pathname) {
  return fixtures.requests.filter((item) => item.server === 'origin' && item.pathname === pathname)
    .length
}

async function verifyApp(app, appDir, runId, media) {
  const report = { app, steps: [], network: [], diagnostics: [], cleanup: [], cleanupIssues: [] }
  let fixtures, browser, page, workerSession, workerTarget, child, profile, launchPromise
  let launchAttempted = false
  const sessions = []
  const pendingAttachments = []
  const probe = `/_sw_probe/${runId}`
  const routes = {
    png: `${probe}/image.png`,
    video: `${probe}/video.webm`,
    imageStream: `/api/v1/media/${randomUUID()}/stream`,
    videoStream: `/api/v1/media/${randomUUID()}/stream`,
    negative: `${probe}/network-only.txt`,
    documents: [`${probe}/index.html`, `${probe}/fresh.html`],
  }
  const cleanupStep = async (name, operation) => {
    try {
      await bounded(operation(), 10_000, name)
      report.cleanup.push({ name, success: true })
    } catch (error) {
      report.cleanupIssues.push({ name, ...errorRecord(error) })
    }
  }
  try {
    const build = await step(report, 'production-build', () => buildApp(app, appDir))
    report.assets = build.manifest
    const probeBytes = Buffer.from(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>Owned service worker probe</title><link rel="icon" href="data:,"><body>Owned synthetic service worker consumers</body></html>'
    )
    for (const pathname of routes.documents)
      build.assets.set(pathname, { bytes: probeBytes, contentType: MIME['.html'] })
    build.assets.set(routes.negative, {
      bytes: Buffer.from('owned online negative control'),
      contentType: 'text/plain',
    })
    const mediaRoutes = new Map([
      [routes.png, { ...media.png, stream: true }],
      [routes.video, { ...media.webm, stream: true }],
      [routes.imageStream, { ...media.png, stream: true }],
      [routes.videoStream, { ...media.webm, stream: true }],
    ])
    fixtures = await createSwBrowserFixtures({
      assets: build.assets,
      media: mediaRoutes,
      runId: `${runId}-${app}`,
    })
    report.origin = fixtures.origin
    report.routes = routes
    profile = await ownedDirectory(appDir, 'profile')
    const { default: puppeteer } = await import('puppeteer')
    launchAttempted = true
    launchPromise = puppeteer.launch({
      headless: true,
      pipe: true,
      userDataDir: profile,
      timeout: 20_000,
      args: [
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-default-apps',
        '--disable-extensions',
        '--disable-sync',
        '--disable-domain-reliability',
        '--disable-quic',
        '--no-first-run',
        '--metrics-recording-only',
        '--autoplay-policy=no-user-gesture-required',
        `--proxy-server=${fixtures.proxyOrigin}`,
        '--proxy-bypass-list=<-loopback>',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    })
    browser = await bounded(launchPromise, 25_000, 'Launch owned disposable Chrome')
    child = browser.process()
    assert(child?.pid, 'Owned browser process handle is missing')
    report.browser = {
      version: await browser.version(),
      pid: child.pid,
      headless: true,
      httpCacheDisabled: false,
      httpCacheScope:
        'Page and worker acknowledgments precede media consumers. Worker attachment follows target creation and may miss the earliest install requests; installation uses a fresh profile, no-store shell/worker, and revalidated public startup assets.',
    }
    browser.on('targetcreated', (target) => {
      if (target.type() !== 'service_worker' || target.url() !== `${fixtures.origin}/sw.js`) return
      const attachment = (async () => {
        assert(!workerTarget, 'Unexpected second worker target')
        workerTarget = target
        workerSession = await target.createCDPSession()
        sessions.push(workerSession)
        attachNetwork(workerSession, report, 'worker', fixtures.origin)
        await workerSession.send('Runtime.enable')
        await workerSession.send('Network.enable')
        await workerSession.send('Network.setCacheDisabled', { cacheDisabled: true })
        report.browser.workerCacheDisabledReadyAt = new Date().toISOString()
        return true
      })()
      // The operation is awaited below; this catch only prevents a transient Node rejection.
      attachment.catch((error) =>
        report.diagnostics.push({ target: 'worker-attachment', ...errorRecord(error) })
      )
      pendingAttachments.push(attachment)
    })
    page = await browser.newPage()
    page.on('pageerror', (error) =>
      report.diagnostics.push({ target: 'page', ...errorRecord(error) })
    )
    const pageSession = await page.createCDPSession()
    sessions.push(pageSession)
    attachNetwork(pageSession, report, 'page', fixtures.origin)
    pageSession.on('ServiceWorker.workerErrorReported', (event) =>
      report.diagnostics.push({
        target: 'registration',
        type: 'worker-error',
        details: event.errorMessage,
      })
    )
    await pageSession.send('Runtime.enable')
    await pageSession.send('Network.enable')
    await pageSession.send('ServiceWorker.enable')
    await page.setCacheEnabled(false)
    report.browser.pageCacheDisabledReadyAt = new Date().toISOString()
    await page.goto(`${fixtures.origin}${routes.documents[0]}`, {
      waitUntil: 'load',
      timeout: 10_000,
    })
    await page.bringToFront()
    report.onlineDocument = await page.evaluate(() => ({
      url: location.href,
      timeOrigin: performance.timeOrigin,
      visibility: document.visibilityState,
    }))
    const activation = await step(report, 'native-install-activate-controller', () =>
      registerWorker(page, fixtures.origin, runId)
    )
    assert(activation.navigationPreload.enabled, 'Navigation preload is not enabled')
    assert(activation.scope === `${fixtures.origin}/`, 'Registration scope differs')
    await poll(
      async () => pendingAttachments.length,
      (count) => count === 1,
      'Exact production worker target'
    )
    await Promise.all(pendingAttachments)
    assert(
      report.browser.pageCacheDisabledReadyAt && report.browser.workerCacheDisabledReadyAt,
      'Page and worker HTTP cache disabling were not both acknowledged'
    )
    report.browser.httpCacheDisabled = true
    const staticNames = activation.names.filter((name) => name.startsWith('hmrchan-static-'))
    assert(staticNames.length === 1, 'Expected one current static cache')
    const cacheName = staticNames[0].replace('hmrchan-static-', 'hmrchan-media-')
    report.cacheName = cacheName
    await step(report, 'precache-exact-production-bytes', async () => {
      const entries = await staticCacheState(page, staticNames[0])
      assert(entries.length === build.precache.length, 'Unexpected precache entry count')
      for (const pathname of build.precache) {
        const entry = entries.find((item) => item.pathname === pathname)
        const expected = build.manifest.find((item) => item.pathname === pathname)
        assert(
          entry?.status === 200 &&
            entry.bytes === expected.bytes &&
            entry.sha256 === expected.sha256,
          `Precache byte mismatch: ${pathname}`
        )
        assert(
          originCount(fixtures, pathname) > 0,
          `Precache did not reach fixture origin: ${pathname}`
        )
      }
      return entries
    })
    const state = (pathname) =>
      page.evaluate(readMediaState, { url: `${fixtures.origin}${pathname}`, cacheName })
    const response = (pathname) =>
      bounded(
        page.evaluate(consumeResponse, `${fixtures.origin}${pathname}`),
        12_000,
        'Client response consumption'
      )
    const element = async (kind, pathname, expectFailure = false) => {
      await page.bringToFront()
      const result = await bounded(
        page.evaluate(consumeElement, {
          kind,
          url: `${fixtures.origin}${pathname}`,
          expectFailure,
        }),
        12_000,
        'Real media consumer'
      )
      if (!result.success) {
        const error = new Error('Real media consumer failed')
        error.latest = result
        throw error
      }
      assert(
        result.controller === `${fixtures.origin}/sw.js`,
        'Consumer lost production controller'
      )
      return result
    }
    const waitCache = async (pathname, fixture) => {
      const observations = []
      const complete = await poll(
        async () => {
          const observation = await state(pathname)
          observations.push(observation)
          return observation
        },
        (value) => cacheComplete(value, fixture),
        'Complete cache and committed media metadata'
      )
      assert(
        complete.database.meta.url === `${fixtures.origin}${pathname}`,
        'Metadata URL mismatch'
      )
      return {
        observations,
        complete,
        timingMeaning:
          'First observed complete cache body and committed metadata; not the internal maintenance or FetchEvent lifetime endpoint.',
      }
    }
    await step(report, 'png-script-miss-persist-hit', async () => {
      const initial = await state(routes.png)
      assert(!initial.cache && initial.database?.exists === false, 'PNG or IDB was not cold')
      const id = `${runId}-${app}-empty-v4`
      const upgrade = {
        id,
        initial,
        scope:
          'A newly created empty native v4 database holds the production v5 open. This is upgrade blocking, not historical data migration or object-store transaction contention.',
        heldSnapshots: [],
        cacheObservations: [],
      }
      report.idbUpgrade = upgrade
      const before = originCount(fixtures, routes.png)
      let miss, missNetwork
      try {
        upgrade.armed = await bounded(
          page.evaluate(armMediaUpgradeBlocker, { id }),
          5000,
          'Create and hold a native empty v4 database'
        )
        const assertHeld = (snapshot) => {
          assert(
            snapshot.id === id &&
              snapshot.document === report.onlineDocument.url &&
              snapshot.timeOrigin === report.onlineDocument.timeOrigin &&
              snapshot.version === 4 &&
              snapshot.stores.length === 0 &&
              snapshot.creation?.oldVersion === 0 &&
              snapshot.creation?.newVersion === 4 &&
              snapshot.held &&
              !snapshot.disposed &&
              snapshot.firstRelease === null &&
              snapshot.watchdog.firedAt === null &&
              snapshot.abnormalClose === null &&
              snapshot.errors.length === 0 &&
              snapshot.lateOpenCleanup.length === 0,
            'Native empty v4 connection was not continuously held without errors'
          )
        }
        assertHeld(upgrade.armed)
        const missStart = report.network.length
        miss = await response(routes.png)
        upgrade.miss = miss
        assertBody(miss, media.png, 'PNG miss during blocked upgrade')
        assert(
          miss.controller === `${fixtures.origin}/sw.js` &&
            miss.document === upgrade.armed.document &&
            miss.start >= upgrade.armed.openedAt &&
            Number.isFinite(miss.eof),
          'PNG miss did not finish in the document holding the old database connection'
        )
        assert(miss.contentLength === null, 'Stream fixture unexpectedly declares a length')
        missNetwork = await completedPageRequests(
          report,
          missStart,
          `${fixtures.origin}${routes.png}`
        )
        upgrade.missNetwork = missNetwork
        assertResponseOwner(missNetwork, true, 'PNG miss')
        assert(
          missNetwork.filter((entry) => entry.type === 'request').length === 1 &&
            missNetwork.filter((entry) => entry.type === 'response').length === 1 &&
            missNetwork.filter((entry) => entry.type === 'finished').length === 1 &&
            !missNetwork.some((entry) => entry.type === 'failed'),
          'Blocked-upgrade PNG miss did not finish exactly one successful page request'
        )
        upgrade.cacheWhileHeld = await poll(
          async () => {
            const observation = await page.evaluate(readMediaState, {
              url: `${fixtures.origin}${routes.png}`,
              cacheName,
              cacheOnly: true,
            })
            upgrade.cacheObservations.push(observation)
            return observation
          },
          (value) =>
            value.database === null &&
            value.cache?.status === 200 &&
            value.cache.bytes === media.png.bytes.length &&
            value.cache.sha256 === media.png.sha256 &&
            Number.isFinite(Date.parse(value.cache.cachedAt)),
          'Complete Cache Storage bytes without opening IDB while upgrade is blocked'
        )
        upgrade.beforeRelease = await poll(
          async () => {
            const snapshot = await page.evaluate(snapshotMediaUpgradeBlocker, id)
            upgrade.heldSnapshots.push(snapshot)
            assertHeld(snapshot)
            return snapshot
          },
          (value) =>
            value.versionChanges.some(
              (event) =>
                event.oldVersion === 4 && event.newVersion === 5 && event.held && !event.disposed
            ),
          'Native v5 open reaches the held v4 connection'
        )
        assert(
          upgrade.beforeRelease.observedAt >= miss.eof &&
            upgrade.beforeRelease.observedAt >= upgrade.cacheWhileHeld.observedAt &&
            originCount(fixtures, routes.png) === before + 1,
          'Response and cache were not complete before explicit old-connection release'
        )
        upgrade.released = await bounded(
          page.evaluate(releaseMediaUpgradeBlocker, { id, reason: 'explicit' }),
          5000,
          'Explicitly close the native v4 connection'
        )
        assert(
          upgrade.released.firstRelease?.reason === 'explicit' &&
            upgrade.released.firstRelease.closeReturned &&
            upgrade.released.firstRelease.at >= upgrade.beforeRelease.observedAt &&
            upgrade.released.disposed &&
            !upgrade.released.held &&
            upgrade.released.watchdog.firedAt === null &&
            upgrade.released.watchdog.clearedAt !== null &&
            upgrade.released.abnormalClose === null &&
            upgrade.released.errors.length === 0,
          'Old connection was not first released explicitly after successful held observations'
        )
      } finally {
        await cleanupStep('Dispose native media upgrade blocker before navigation', async () => {
          upgrade.cleanup = await page.evaluate(releaseMediaUpgradeBlocker, {
            id,
            reason: 'cleanup',
          })
          assert(
            upgrade.cleanup.disposed && !upgrade.cleanup.held,
            'Native upgrade blocker cleanup left a connection held'
          )
        })
      }
      const persisted = await waitCache(routes.png, media.png)
      upgrade.persistedAfterRelease = persisted
      const hitStart = report.network.length
      const hit = await response(routes.png)
      assertBody(hit, media.png, 'PNG hit')
      assert(Number.isFinite(Date.parse(hit.cachedAt)), 'PNG hit lacks cache timestamp')
      const hitNetwork = await completedPageRequests(
        report,
        hitStart,
        `${fixtures.origin}${routes.png}`
      )
      assertResponseOwner(hitNetwork, true, 'PNG hit')
      assert(
        originCount(fixtures, routes.png) === before + 1,
        'PNG hit reached the origin or miss was duplicated'
      )
      return { initial, miss, missNetwork, upgrade, persisted, hit, hitNetwork }
    })
    if (app === 'main') {
      await step(report, 'image-stream-real-consumer-persist', async () => {
        const consumer = await element('image', routes.imageStream)
        const persisted = await waitCache(routes.imageStream, media.png)
        assert(
          originCount(fixtures, routes.imageStream) === 1,
          'Image stream was not fetched exactly once'
        )
        return { consumer, persisted }
      })
    } else {
      await step(report, 'webm-real-consumer-persist', async () => {
        const consumer = await element('video', routes.video)
        const persisted = await waitCache(routes.video, media.webm)
        assert(originCount(fixtures, routes.video) === 1, 'WebM was not fetched exactly once')
        return { consumer, persisted }
      })
    }
    await step(report, 'video-stream-real-native-consumer', async () => {
      const start = report.network.length
      const consumer = await element('video', routes.videoStream)
      const network = await completedPageRequests(
        report,
        start,
        `${fixtures.origin}${routes.videoStream}`
      )
      assertResponseOwner(network, false, 'Online native video stream')
      assert(
        !report.network
          .slice(start)
          .some(
            (entry) =>
              entry.target === 'worker' &&
              entry.type === 'request' &&
              entry.url === `${fixtures.origin}${routes.videoStream}`
          ),
        'Native video stream was fetched by the worker'
      )
      const observed = await state(routes.videoStream)
      assert(!observed.cache && !observed.database?.meta, 'Native stream persisted media data')
      assert(originCount(fixtures, routes.videoStream) > 0, 'Native video did not reach origin')
      return { consumer, network, observed }
    })
    await step(report, 'online-negative-control', async () => {
      const result = await response(routes.negative)
      assert(
        result.success &&
          result.status === 200 &&
          result.sha256 === sha256('owned online negative control'),
        'Online negative control failed'
      )
      return result
    })
    await page.goto(`${fixtures.origin}${routes.documents[1]}`, {
      waitUntil: 'load',
      timeout: 10_000,
    })
    const freshDocument = await page.evaluate(() => ({
      url: location.href,
      controller: navigator.serviceWorker.controller?.scriptURL,
      timeOrigin: performance.timeOrigin,
    }))
    assert(
      freshDocument.url === `${fixtures.origin}${routes.documents[1]}` &&
        freshDocument.controller === `${fixtures.origin}/sw.js`,
      'Fresh controlled offline document missing'
    )
    assert(
      workerTarget ===
        browser
          .targets()
          .find(
            (target) =>
              target.type() === 'service_worker' && target.url() === `${fixtures.origin}/sw.js`
          ),
      'Production worker target changed before offline test'
    )
    report.offline = {
      freshDocument,
      workerTargetURL: workerTarget.url(),
      beforeOriginRequests: fixtures.requests.filter((item) => item.server === 'origin').length,
    }
    await page.setOfflineMode(true)
    await workerSession.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    })
    await step(report, 'offline-negative-control', async () => {
      const result = await response(routes.negative)
      assert(
        result.success && result.status === 503 && result.sha256 === sha256('Offline'),
        'Worker network was not offline'
      )
      return result
    })
    await step(report, 'offline-png-script-and-real-image', async () => {
      const start = report.network.length
      const script = await response(routes.png)
      assertBody(script, media.png, 'Offline PNG')
      const network = await completedPageRequests(report, start, `${fixtures.origin}${routes.png}`)
      assertResponseOwner(network, true, 'Offline PNG')
      assert(
        Number.isFinite(Date.parse(script.cachedAt)),
        'Offline PNG did not carry a cached timestamp'
      )
      const consumer = await element('image', routes.png)
      const observed = await state(routes.png)
      assert(cacheComplete(observed, media.png), 'Offline PNG cache changed')
      return { script, network, consumer, observed }
    })
    if (app === 'main') {
      await step(report, 'offline-image-stream-real-consumer', async () => {
        const consumer = await element('image', routes.imageStream)
        const observed = await state(routes.imageStream)
        assert(cacheComplete(observed, media.png), 'Offline image stream cache changed')
        return { consumer, observed }
      })
    } else {
      await step(report, 'offline-webm-real-consumer', async () => {
        const consumer = await element('video', routes.video)
        const observed = await state(routes.video)
        assert(cacheComplete(observed, media.webm), 'Offline WebM cache changed')
        return { consumer, observed }
      })
    }
    await step(report, 'offline-native-video-stream-failure', async () => {
      const start = report.network.length
      const consumer = await element('video', routes.videoStream, true)
      const network = await completedPageRequests(
        report,
        start,
        `${fixtures.origin}${routes.videoStream}`
      )
      assert(
        network.some((entry) => entry.type === 'failed' && !entry.canceled) &&
          !network.some((entry) => entry.type === 'response'),
        'Offline native stream did not fail directly without a synthesized response'
      )
      assert(
        !report.network
          .slice(start)
          .some(
            (entry) =>
              entry.target === 'worker' &&
              entry.type === 'request' &&
              entry.url === `${fixtures.origin}${routes.videoStream}`
          ),
        'Offline native video stream was fetched by the worker'
      )
      const observed = await state(routes.videoStream)
      assert(
        !observed.cache && !observed.database?.meta,
        'Offline native stream persisted media data'
      )
      return { consumer, network, observed }
    })
    await step(report, 'offline-auth-navigation-fallback', async () => {
      const result = await page.goto(`${fixtures.origin}/login`, {
        waitUntil: 'domcontentloaded',
        timeout: 10_000,
      })
      assert(
        result?.status() === 200 && result.fromServiceWorker(),
        'Offline auth navigation did not return SW fallback'
      )
      const bytes = await result.buffer()
      const expected = build.assets.get('/offline.html').bytes
      assert(
        sha256(bytes) === sha256(expected),
        'Offline auth navigation differs from production offline.html'
      )
      return {
        status: result.status(),
        fromServiceWorker: result.fromServiceWorker(),
        bytes: bytes.length,
        sha256: sha256(bytes),
      }
    })
    report.offline.afterOriginRequests = fixtures.requests.filter(
      (item) => item.server === 'origin'
    ).length
    assert(
      report.offline.afterOriginRequests === report.offline.beforeOriginRequests,
      'Offline consumer reached fixture origin'
    )
    assert(
      report.diagnostics.length === 0,
      'Unmodified product worker or page emitted a runtime exception'
    )
  } catch (error) {
    report.error = errorRecord(error)
  } finally {
    if (!browser && launchPromise)
      await cleanupStep('Settle owned browser launch before cleanup', async () => {
        browser = await launchPromise
        child = browser.process()
        assert(child?.pid, 'Settled browser launch has no owned process handle')
      })
    if (browser) {
      if (page && !page.isClosed())
        await cleanupStep('Restore owned page network', () => page.setOfflineMode(false))
      if (workerSession)
        await cleanupStep('Restore owned worker network', () =>
          workerSession.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          })
        )
      await cleanupStep('Finish diagnostic attachment operations', () =>
        Promise.all(pendingAttachments)
      )
      for (const session of sessions)
        await cleanupStep('Detach owned diagnostic session', () => session.detach())
      await cleanupStep('Close owned browser', () => browser.close())
      await cleanupStep('Confirm owned browser process exited', async () => {
        assert(child?.pid, 'Owned browser process handle is missing during cleanup')
        if (child.exitCode === null && child.signalCode === null) {
          child.kill()
          await new Promise((resolve) => child.once('exit', resolve))
        }
        assert(
          child.exitCode !== null || child.signalCode !== null,
          'Owned browser exit was not confirmed'
        )
      })
    }
    if (fixtures) {
      report.fixtureBeforeClose = fixtures.snapshot()
      await cleanupStep('Close owned fixture servers, sockets and timers', () => fixtures.close())
      report.fixtureAfterClose = fixtures.snapshot()
      if (Object.values(report.fixtureAfterClose.resources).some((value) => value !== 0))
        report.cleanupIssues.push({ name: 'Fixture resources survived close' })
    }
    if (
      profile &&
      (!launchAttempted || (child && (child.exitCode !== null || child.signalCode !== null)))
    ) {
      await cleanupStep('Verify and delete only this run browser profile', async () => {
        const info = await lstat(profile)
        const actual = await realpath(profile)
        const parent = await realpath(appDir)
        const expected = path.join(
          await realpath(repository),
          'output',
          'sw-browser',
          runId,
          app,
          'profile'
        )
        assert(
          info.isDirectory() &&
            !info.isSymbolicLink() &&
            actual === expected &&
            actual === path.join(parent, 'profile'),
          'Owned profile canonical path failed containment check'
        )
        await rm(actual, { recursive: true })
      })
    } else if (profile)
      report.cleanupIssues.push({ name: 'Browser exit unconfirmed; owned profile retained' })
    report.success =
      !report.error &&
      report.cleanupIssues.length === 0 &&
      report.diagnostics.length === 0 &&
      (report.fixtureAfterClose?.errors.length ?? 0) === 0
    await writeFile(path.join(appDir, 'results.json'), `${JSON.stringify(report, null, 2)}\n`)
  }
  return report
}

export async function verifyServiceWorkers(apps = ['main', 'next']) {
  assert(
    apps.length > 0 && apps.every((app) => Object.hasOwn(PRECACHE, app)),
    'Unknown application'
  )
  const runId = randomUUID()
  const outputRoot = await ownedDirectory(await realpath(repository), 'output', true)
  const base = await ownedDirectory(outputRoot, 'sw-browser', true)
  const output = await ownedDirectory(base, runId)
  const report = {
    schemaVersion: 1,
    runId,
    startedAt: new Date().toISOString(),
    scope:
      'Fresh production sw.js, native install/activate, synthetic media and offline shell; not full UI, deployment, device or comparative performance validation.',
    conditions: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      network: 'Unthrottled loopback, fixed two-write media with 40ms separation, closed proxy',
      clocks:
        'Consumer timestamps are document performance.now; CDP timestamp and server ISO time are separate clock domains.',
      storageObservation:
        'The first PNG miss creates and holds an empty native v4 database. Cache-only reads never open IDB while v5 waits; existing v5 metadata is read after explicit release. Other observations read native Cache Storage and existing IDB. No observer RPC or product Promise wrapper.',
      upgradeBlocking:
        'A page versionchange 4-to-5 event proves the native v5 open reached the held old connection; it does not observe worker onblocked scheduling. EOF and storage snapshots share one document clock, with no required ordering between versionchange and EOF. This is not a historical-data migration, transaction-contention or comparative performance test.',
    },
    apps: [],
    success: false,
  }
  const media = createSwBrowserMedia()
  try {
    for (const fixture of Object.values(media))
      assert(sha256(fixture.bytes) === fixture.sha256, 'Fixed media digest mismatch')
    report.before = await sourceSnapshot()
    assert(report.before.branch === 'main', 'Service worker verification must run on main')
    for (const app of apps) {
      const appDir = await ownedDirectory(output, app)
      console.log(
        `[sw-browser] ${app}: production build and unmodified service worker verification`
      )
      const result = await verifyApp(app, appDir, runId, media)
      report.apps.push({
        app,
        success: result.success,
        passed: result.steps.filter((item) => item.status === 'passed').length,
        failed: result.steps.filter((item) => item.status === 'failed').length,
        cleanupIssues: result.cleanupIssues.length,
      })
    }
    report.after = await sourceSnapshot()
    report.inputsUnchanged =
      report.before.head === report.after.head &&
      report.before.sha256 === report.after.sha256 &&
      report.before.status === report.after.status
    assert(report.inputsUnchanged, 'Repository inputs changed during verification')
    report.success = report.apps.length === apps.length && report.apps.every((app) => app.success)
  } catch (error) {
    report.error = errorRecord(error)
  } finally {
    report.finishedAt = new Date().toISOString()
    await writeFile(path.join(output, 'results.json'), `${JSON.stringify(report, null, 2)}\n`)
    console.log(
      `[sw-browser] ${report.success ? 'passed' : 'failed'}; ${path.join(output, 'results.json')}`
    )
  }
  return report
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.length === 0 || args.includes('--help')) {
    console.log(
      'Usage: node scripts/verify-service-worker.mjs --run [--app main|next|all]\nBuilds fresh production workers and verifies them in an owned offline-capable Chrome profile. Evidence: output/sw-browser/<uuid>/.'
    )
  } else {
    assert(
      args[0] === '--run' &&
        (args.length === 1 ||
          (args.length === 3 && args[1] === '--app' && ['main', 'next', 'all'].includes(args[2]))),
      'Expected --run [--app main|next|all]'
    )
    const apps = !args[2] || args[2] === 'all' ? ['main', 'next'] : [args[2]]
    const result = await verifyServiceWorkers(apps)
    if (!result.success) process.exitCode = 1
  }
}
