import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const invalidBase = 'https://fixture-user@audit.invalid/fixture-path?fixture-query#fixture-fragment'
const expectedError = 'Invalid --base: expected an HTTP(S) site origin, e.g. https://example.com.'
const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const discoveredPostIds = [
  'cafebabe-cafe-7aaa-8bbb-cafebabecaf1',
  'cafebabe-cafe-7aaa-8bbb-cafebabecaf2',
  'cafebabe-cafe-7aaa-8bbb-cafebabecaf3',
] as const

const offlineEntrypoint = `
import childProcess from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const runnerMode = process.env.OFFLINE_RUNNER_MODE
const discoveryReport = runnerMode === 'discovery-report'
const noOp = () => {}

function deny(operation) {
  return () => {
    const message = 'Unexpected Lighthouse side effect: ' + operation
    console.error(message)
    throw new Error(message)
  }
}

globalThis.fetch = deny('fetch')
if (runnerMode === 'legacy' || runnerMode === 'skip' || discoveryReport) {
  globalThis.fetch = async (input) => {
    const url = new URL(input)
    console.log('Offline API request: ' + url.href)
    if (discoveryReport) {
      const ids = ${JSON.stringify(discoveredPostIds)}
      if (url.pathname === '/api/v1/posts') {
        return Response.json({ items: ids.map((id) => ({ id })) })
      }
      if (url.pathname === '/api/v1/posts/' + ids[0]) {
        return new Response(null, { status: 503, statusText: 'fixture-status-reason' })
      }
      if (url.pathname === '/api/v1/posts/' + ids[1]) {
        throw new TypeError('fixture-transport-reason')
      }
    }
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } })
  }
}
globalThis.launchFixtureBrowser = deny('Chrome')
globalThis.launchFunctionalFixtureBrowser =
  runnerMode === 'skip'
    ? () => { throw new Error('Reached offline functional browser') }
    : deny('Puppeteer')
childProcess.spawn = deny('spawn')
fs.rmSync = deny('rmSync')
for (const operation of ['mkdirSync', 'writeFileSync']) {
  fs[operation] = runnerMode ? noOp : deny(operation)
}
if (discoveryReport) {
  fs.writeFileSync = (file, body) => {
    if (file === join(process.env.ARTIFACT_DIR, 'summary.json')) {
      console.log('Offline report: ' + JSON.stringify(JSON.parse(body)))
    }
  }
}
for (const operation of ['mkdir', 'writeFile']) {
  fsPromises[operation] = runnerMode === 'preflight' ? noOp : deny(operation)
}
for (const operation of ['existsSync', 'readFileSync']) {
  const original = fs[operation]
  fs[operation] = (file, ...args) => {
    if (String(file).endsWith('fixture-manifest.json')) {
      if (runnerMode === 'profiles' && operation === 'readFileSync') return '/'
      return deny(operation)()
    }
    return original(file, ...args)
  }
}
syncBuiltinESMExports()

const stubs = {
  './lib/audit-env.js': 'export function applyLocalAuditEnvToProcess() {}',
  lighthouse: 'export const desktopConfig = {}; export default globalThis.launchFixtureBrowser',
  'chrome-launcher': 'export const launch = globalThis.launchFixtureBrowser',
  puppeteer: 'export default { launch: globalThis.launchFunctionalFixtureBrowser }',
}
if (runnerMode === 'profiles') {
  fs.rmSync = noOp
  globalThis.launchFixtureBrowser = async () => ({ port: 9222, kill: noOp })
  globalThis.auditFixture = async (_url, flags, config) => {
    console.log('Audit profile: ' + (config?.settings.formFactor ?? 'mobile'))
    return { report: ['', JSON.stringify({ categories: { performance: { score: 1 } }, audits: {} })] }
  }
  stubs.lighthouse = 'export const desktopConfig = { settings: { formFactor: "desktop" } }; export default globalThis.auditFixture'
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!Object.hasOwn(stubs, specifier)) return nextResolve(specifier, context)
    return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true }
  },
})

await import(pathToFileURL(process.argv[1]).href)
`

function runOfflineCli(file: string, flags: readonly string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(
    process.execPath,
    [
      '--permission',
      '--allow-fs-read=*',
      '--input-type=module',
      '--eval',
      offlineEntrypoint,
      '--',
      resolve(siteRoot, file),
      ...flags,
    ],
    {
      cwd: siteRoot,
      encoding: 'utf8',
      env: { SystemRoot: process.env['SystemRoot'], NODE_DISABLE_COMPILE_CACHE: '1', ...env },
      timeout: 3000,
    }
  )
}

describe('production Lighthouse CLI', () => {
  it('uses the mobile default and the desktop configuration for the two profiles', () => {
    const result = runOfflineCli(
      'scripts/lighthouse-prod-audit.mjs',
      [
        '--profile',
        'both',
        '--base',
        'https://audit.invalid',
        '--urls-file',
        'fixture-manifest.json',
      ],
      { OFFLINE_RUNNER_MODE: 'profiles' }
    )

    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout.match(/Audit profile: \w+/g)).toEqual([
      'Audit profile: mobile',
      'Audit profile: desktop',
    ])
  })

  const modes = [
    ['single', 'scripts/lighthouse-prod-audit.mjs', ['--profile', 'mobile']],
    ['orchestrate', 'scripts/lighthouse-prod-audit.mjs', ['--orchestrate']],
    ['full', 'scripts/lighthouse-prod-full-audit.mjs', []],
  ] as const

  it.each(modes)(
    'rejects an invalid or missing --base before %s audit side effects',
    (_, file, flags) => {
      for (const baseArgument of [['--base', invalidBase], ['--base'], [`--base=${invalidBase}`]]) {
        const result = runOfflineCli(file, [
          ...flags,
          '--urls-file',
          'fixture-manifest.json',
          ...baseArgument,
        ])

        expect(result.error).toBeUndefined()
        expect(result.status).toBe(1)
        expect(result.stdout).toBe('')
        expect(result.stderr).toContain(expectedError)
        expect(result.stderr).not.toMatch(/Unexpected Lighthouse side effect:|fixture-/)
      }
    }
  )

  it.each(modes)('does not swallow --base as an option value in %s mode', (_, file, flags) => {
    for (const args of [
      ['--output', '--base'],
      ['--output', ''],
    ]) {
      const result = runOfflineCli(file, [...flags, ...args])

      expect(result.error).toBeUndefined()
      expect(result.status).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('Missing value for --output.')
      expect(result.stderr).not.toContain('Unexpected Lighthouse side effect:')
    }
  })
})

describe('production deep-regression runner', () => {
  const file = 'scripts/prod-regression-runner.mjs'
  const functionalEnv = {
    BASE_URL: 'https://audit.invalid/#fixture-fragment',
    VITE_CLIENT_CONTRACT_VERSION: 'offline-fixture-contract',
  }
  const env = {
    ...functionalEnv,
    PRIMARY_USERNAME: 'offline-fixture-user',
    PRIMARY_PASSWORD: 'unused-offline-credential',
  }

  it('rejects the raw BASE_URL before side effects when Lighthouse is enabled', () => {
    const result = runOfflineCli(file, [], env)

    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(expectedError.replace('--base', 'BASE_URL'))
    expect(result.stderr).not.toMatch(/Unexpected Lighthouse side effect:|fixture-fragment/)
  })

  it('allows a functional BASE_URL in preflight mode', () => {
    const result = runOfflineCli(file, ['--preflight'], {
      ...env,
      OFFLINE_RUNNER_MODE: 'preflight',
    })

    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Preflight summary:')
    expect(result.stderr).toBe('')
  })

  it('allows a functional BASE_URL in legacy-post-only mode', () => {
    const result = runOfflineCli(file, ['--legacy-post-audit-only'], {
      ...functionalEnv,
      OFFLINE_RUNNER_MODE: 'legacy',
    })

    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Offline API request: https://audit.invalid/api/v1/home')
    expect(result.stdout).toContain('Legacy post residual report:')
    expect(result.stderr).toBe('')
  })

  it('keeps discovery sample paths and statuses without including raw probe errors', () => {
    const result = runOfflineCli(file, ['--legacy-post-audit-only'], {
      ...functionalEnv,
      ARTIFACT_DIR: resolve(siteRoot, 'offline-regression-report'),
      OFFLINE_RUNNER_MODE: 'discovery-report',
    })

    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    const lines = result.stdout.split(/\r?\n/)
    expect(
      lines.filter((line) =>
        line.startsWith('Offline API request: https://audit.invalid/api/v1/posts/')
      )
    ).toEqual(
      discoveredPostIds.map((id) => `Offline API request: https://audit.invalid/api/v1/posts/${id}`)
    )
    const reportPrefix = 'Offline report: '
    const reportLine = lines.find((line) => line.startsWith(reportPrefix))
    expect(reportLine).toBeDefined()
    expect(result.stdout).not.toMatch(/fixture-status-reason|fixture-transport-reason/)
    expect(JSON.parse(reportLine?.slice(reportPrefix.length) ?? '')).toMatchObject({
      discoveries: {
        invalidPostSamples: [
          {
            id: discoveredPostIds[0],
            path: `/post/${discoveredPostIds[0]}`,
            status: 503,
            error: 'HTTP 503',
          },
          {
            id: discoveredPostIds[1],
            path: `/post/${discoveredPostIds[1]}`,
            status: null,
            error: 'Request failed before receiving an HTTP status.',
          },
        ],
        post: { id: discoveredPostIds[2], path: `/post/${discoveredPostIds[2]}` },
      },
    })
  })

  it('allows a functional BASE_URL with Lighthouse explicitly skipped', () => {
    const result = runOfflineCli(file, [], {
      ...env,
      OFFLINE_RUNNER_MODE: 'skip',
      PROD_REGRESSION_SKIP_LIGHTHOUSE: 'true',
    })

    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('Offline API request: https://audit.invalid/api/v1/home')
    expect(result.stdout).toContain('PROD_REGRESSION_SKIP_LIGHTHOUSE=true')
    expect(result.stderr).toContain('Reached offline functional browser')
    expect(result.stderr).not.toMatch(/Unexpected Lighthouse side effect:|Invalid BASE_URL/)
  })
})
