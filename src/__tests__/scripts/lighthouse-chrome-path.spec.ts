// @vitest-environment node

import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const browserPath = resolve(siteRoot, 'offline-puppeteer-chrome.exe')
const configuredPath = resolve(siteRoot, 'offline-configured-chrome.exe')

// Exercise real entrypoints without builds, browsers, network, or writes.
const offlineEntrypoint = String.raw`
import fs from 'node:fs'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'

const exists = fs.existsSync, read = fs.readFileSync
fs.existsSync = (file) => String(file) === process.env.FIXTURE_BROWSER_PATH
  ? process.env.FIXTURE_PROVIDER !== 'missing' : exists(file)
fs.readFileSync = (file, ...args) => String(file).endsWith('offline-chrome-manifest.json')
  ? JSON.stringify({ entries: [{ path: '/', pageType: 'home' }] }) : read(file, ...args)
for (const operation of ['mkdirSync', 'rmSync', 'writeFileSync']) fs[operation] = () => {}
syncBuiltinESMExports()
globalThis.fetch = () => { throw new Error('Unexpected offline network request') }
globalThis.recordChromeOptions = (options) => {
  console.log('OFFLINE_CHROME ' + JSON.stringify({ chromePath: options.chromePath ?? null }))
  throw new Error('offline-stop-after-chrome-options')
}
const resolver = [
  'async function executablePath() {',
  "console.log('OFFLINE_PATH_CALL')",
  "if (process.env.FIXTURE_PROVIDER === 'reject') throw new Error('offline-path-rejected')",
  'await Promise.resolve()',
  'return process.env.FIXTURE_BROWSER_PATH', '}',
].join('\n')
const stubs = {
  lighthouse: "export const desktopConfig = {}; export default () => { throw new Error('Unexpected offline Lighthouse run') }",
  'chrome-launcher': 'export const launch = globalThis.recordChromeOptions',
  puppeteer: resolver + (process.env.FIXTURE_PROVIDER === 'default'
    ? '; export default { executablePath }' : '; export { executablePath }'),
  './lib/audit-env.js': 'export function applyLocalAuditEnvToProcess() {}; export function createLocalAuditEnv(env) { return env }',
  './lib/build-artifact-lock.js': 'export const withBuildArtifactLock = (_name, task) => task()',
  './lib/preview-shell.js': [
    'export class PreviewShellManager {',
    "baseUrl = 'http://audit.invalid'",
    'async start() {}; async stop() {}', '}',
    'export async function runBunTask() {}',
  ].join('\n'),
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!Object.hasOwn(stubs, specifier)) return nextResolve(specifier, context)
    return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true }
  },
})
await import(pathToFileURL(process.argv[1]).href)
`

function runOfflineCli(file: string, flags: readonly string[], provider: string, configured = '') {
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
      env: {
        SystemRoot: process.env['SystemRoot'],
        NODE_DISABLE_COMPILE_CACHE: '1',
        FIXTURE_BROWSER_PATH: browserPath,
        FIXTURE_PROVIDER: provider,
        LIGHTHOUSE_CHROMIUM_PATH: configured,
      },
      timeout: 5000,
    }
  )
}

describe.each([
  { file: 'scripts/test-accessibility.ts', flags: [], status: 1 },
  {
    file: 'scripts/lighthouse-prod-audit.mjs',
    flags: [
      '--base',
      'http://audit.invalid',
      '--profile',
      'mobile',
      '--urls-file',
      'offline-chrome-manifest.json',
    ],
    status: 0,
  },
])('$file browser resolution', ({ file, flags, status }) => {
  it.each(['named', 'default', 'reject', 'missing'])(
    'waits for the %s Puppeteer resolver before selecting a browser',
    (provider) => {
      const result = runOfflineCli(file, flags, provider)
      expect(result.error).toBeUndefined()
      expect(result.status, result.stdout + result.stderr).toBe(status)
      expect(
        result.stdout.match(/^OFFLINE_PATH_CALL$/gm),
        result.stdout + result.stderr
      ).toHaveLength(1)
      const optionsLine = result.stdout
        .split(/\r?\n/)
        .find((line) => line.startsWith('OFFLINE_CHROME '))
      expect(optionsLine, result.stdout + result.stderr).toBeDefined()
      expect(JSON.parse(optionsLine?.slice('OFFLINE_CHROME '.length) ?? '{}')).toEqual({
        chromePath: provider === 'reject' || provider === 'missing' ? null : browserPath,
      })
      expect(result.stderr).not.toMatch(
        /offline-path-rejected|Unexpected offline|ERR_ACCESS_DENIED/
      )
    }
  )

  it('keeps an explicitly configured browser ahead of Puppeteer discovery', () => {
    const result = runOfflineCli(file, flags, 'reject', configuredPath)
    expect(result.error).toBeUndefined()
    expect(result.status, result.stdout + result.stderr).toBe(status)
    expect(result.stdout).not.toContain('OFFLINE_PATH_CALL')
    const optionsLine = result.stdout
      .split(/\r?\n/)
      .find((line) => line.startsWith('OFFLINE_CHROME '))
    expect(optionsLine, result.stdout + result.stderr).toBeDefined()
    expect(JSON.parse(optionsLine?.slice('OFFLINE_CHROME '.length) ?? '{}')).toEqual({
      chromePath: configuredPath,
    })
  })
})
