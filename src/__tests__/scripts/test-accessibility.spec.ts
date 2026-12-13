import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const entry = resolve(import.meta.dirname, '../../../scripts/test-accessibility.ts')

// Exercise the real process exit path without building, starting services or writing reports.
const stubs = {
  fs: 'export const existsSync = () => true, mkdirSync = () => {}, writeFileSync = () => {}',
  './lib/audit-env.js':
    'export const applyLocalAuditEnvToProcess = () => {}, createLocalAuditEnv = () => ({})',
  './lib/build-artifact-lock.js': 'export const withBuildArtifactLock = (_, task) => task()',
  './lib/lighthouse-chrome.js': 'export const resolveChromePath = async () => null',
  './lib/preview-shell.js': `
    export const runBunTask = async () => {}
    export class PreviewShellManager {
      baseUrl = 'http://127.0.0.1:5173'
      async start() {}
      async stop() {
        await new Promise(resolve => setImmediate(resolve))
        console.log('cleanup:preview')
        if (process.env.FAIL_AT === 'stop') throw new Error('fixture-stop')
      }
    }`,
  'chrome-launcher': `
    export async function launch() {
      if (process.env.FAIL_AT === 'launch') throw new Error('fixture-launch')
      return { port: 9222, async kill() {
        await new Promise(resolve => setImmediate(resolve))
        console.log('cleanup:chrome')
        if (process.env.FAIL_AT === 'kill') throw new Error('fixture-kill')
      } }
    }`,
  lighthouse: `
    export const desktopConfig = { settings: { formFactor: 'desktop' } }
    export default async function audit(_url, flags, config) {
      if (config !== desktopConfig || 'preset' in flags) throw new Error('Expected desktop config')
      if (process.env.FAIL_AT === 'audit') throw new Error('fixture-audit')
      return { report: '{}', lhr: { categories: { accessibility: { score: 1 } }, audits: {} } }
    }`,
}

const preload = `
  import { registerHooks } from 'node:module'
  const stubs = ${JSON.stringify(stubs)}
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!Object.hasOwn(stubs, specifier)) return nextResolve(specifier, context)
      return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true }
    },
  })
`

describe('accessibility audit CLI', () => {
  it.each(['launch', 'audit', 'kill', 'stop', 'success'])('cleans up on %s', (stage) => {
    const result = spawnSync(
      process.execPath,
      [
        '--permission',
        '--allow-fs-read=*',
        '--import',
        `data:text/javascript,${encodeURIComponent(preload)}`,
        entry,
      ],
      {
        encoding: 'utf8',
        env: {
          SystemRoot: process.env['SystemRoot'],
          NODE_DISABLE_COMPILE_CACHE: '1',
          FAIL_AT: stage,
        },
        timeout: 3000,
      }
    )

    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr).toBe(stage === 'success' ? 0 : 1)
    if (stage !== 'success') expect(result.stderr).toContain(`fixture-${stage}`)
    expect(result.stdout.match(/cleanup:\w+/g)).toEqual(
      stage === 'launch' ? ['cleanup:preview'] : ['cleanup:chrome', 'cleanup:preview']
    )
  })
})
