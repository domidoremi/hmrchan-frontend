// @vitest-environment node

import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const cleanScript = fileURLToPath(new URL('../../../scripts/clean.mjs', import.meta.url))
const roots: string[] = []

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'hmrchan-clean-'))
  roots.push(root)
  return root
}

function file(root: string, name: string) {
  const target = join(root, name)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, 'retained fixture')
  return target
}

function runClean(root: string, args: string[] = []) {
  return spawnSync(process.execPath, [cleanScript, ...args], { cwd: root, encoding: 'utf8' })
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('clean command boundaries', () => {
  it('removes reproducible output and caches while retaining evidence, state and source', () => {
    const root = fixture()
    const generated = [
      'dist/index.html',
      '.wrangler/tmp/generated.js',
      'node_modules/.vite/deps.js',
    ]
    const retained = [
      'CLAUDE.md',
      'docs/refactor-modernization-plan.md',
      'docs/refactor-parity-checks.md',
      '.wrangler/state/v3/workflows/data',
      'output/validation/run/summary.json',
      '.lighthouse/fixtures/home.json',
      '.lighthouse-prod-retained/report.json',
      'vitest-results-retained.json',
      'coverage/lcov.info',
      'tmp/diagnose.mjs',
      'build/vite/plugins/sri.ts',
      'src/__tests__/behavior.spec.ts',
    ]
    for (const name of [...generated, ...retained]) file(root, name)

    const result = runClean(root)
    expect(result.status, result.stderr).toBe(0)
    for (const name of generated) expect(existsSync(join(root, name)), name).toBe(false)
    for (const name of retained)
      expect(readFileSync(join(root, name), 'utf8'), name).toBe('retained fixture')
  })

  it('dry-run reports only eligible targets and leaves them intact', () => {
    const root = fixture()
    file(root, 'dist/index.html')
    file(root, '.wrangler/state/retained')
    file(root, 'output/validation/summary.json')

    const result = runClean(root, ['--dry-run'])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout.trim()).toBe('would remove dist')
    expect(existsSync(join(root, 'dist/index.html'))).toBe(true)
  })

  it('rejects an external cache junction before deleting any other targets', () => {
    const root = fixture()
    const outside = fixture()
    file(root, 'dist/index.html')
    file(outside, 'keep.txt')
    symlinkSync(outside, join(root, '.vite'), process.platform === 'win32' ? 'junction' : 'dir')

    const result = runClean(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('outside the project')
    expect(existsSync(join(root, 'dist/index.html'))).toBe(true)
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('retained fixture')
  })
})
