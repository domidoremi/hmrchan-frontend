import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  capturePerformanceBuild,
  capturePerformanceInputs,
  getPerformanceAttribution,
} from '../../../scripts/lib/performance-inputs'

vi.mock('node:child_process', () => ({
  execFileSync: (_command: string, args: string[]) => {
    if (args[0] === 'rev-parse') return 'test-head\n'
    if (args[0] === 'branch') return 'main\n'
    if (args[0] === 'status') return ' M src/main.ts\0'
    return 'v26.14.0\n'
  },
}))

const directories: string[] = []
function fixture() {
  const parent = join(realpathSync(process.cwd()), '.codex-temp')
  mkdirSync(parent, { recursive: true })
  const root = mkdtempSync(join(parent, 'performance-inputs-spec-'))
  directories.push(root)
  for (const name of ['src', 'public', 'build', 'scripts']) mkdirSync(join(root, name))
  writeFileSync(join(root, 'src', 'main.ts'), 'export const value = 1\n', 'utf8')
  writeFileSync(join(root, 'package.json'), '{"name":"fixture"}\n', 'utf8')
  writeFileSync(join(root, '.env.production'), 'PRIVATE_VALUE=private-test-value\n', 'utf8')
  return root
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true })
})

describe('performance input attribution', () => {
  it('hashes selected inputs and env files without storing their content', () => {
    const root = fixture()
    const before = capturePerformanceInputs(root)
    expect(before).toMatchObject({
      head: 'test-head',
      branch: 'main',
      dirtyTrackedEntries: [' M src/main.ts'],
    })
    expect(before.files.map(({ path }) => path)).toEqual([
      '.env.production',
      'package.json',
      'src/main.ts',
    ])
    expect(JSON.stringify(before)).not.toContain('private-test-value')
    expect(before.files.every(({ sha256 }) => /^[a-f0-9]{64}$/.test(sha256))).toBe(true)
    writeFileSync(join(root, 'src', 'main.ts'), 'export const value = 2\n', 'utf8')
    expect(capturePerformanceInputs(root).files).not.toEqual(before.files)
  })

  it('records added, removed and modified build inputs in the served bundle', () => {
    const root = fixture()
    const output = join(root, 'build')
    writeFileSync(join(output, 'index.html'), '<title>One</title>', 'utf8')
    const before = capturePerformanceBuild(output)
    writeFileSync(join(output, 'index.html'), '<title>Two</title>', 'utf8')
    writeFileSync(join(output, 'app.js'), 'export {}', 'utf8')
    const after = capturePerformanceBuild(output)
    expect(after).toHaveLength(2)
    expect(after.find(({ path }) => path === 'index.html')?.sha256).not.toBe(before[0]?.sha256)
    rmSync(join(output, 'app.js'))
    expect(capturePerformanceBuild(output)).toHaveLength(1)
  })

  it('records explicit public build switches and installed tools without dumping process env', () => {
    const root = fixture()
    for (const name of [
      'lighthouse',
      'chrome-launcher',
      'puppeteer',
      'vite',
      'vue',
      '@vue/compiler-sfc',
    ]) {
      const directory = join(root, 'node_modules', name)
      mkdirSync(directory, { recursive: true })
      writeFileSync(join(directory, 'package.json'), '{"version":"1.2.3"}', 'utf8')
    }
    const attribution = getPerformanceAttribution(
      { NODE_ENV: 'production', LOCAL_PERF_FIXTURES: 'false', PRIVATE_TOKEN: 'private-test-value' },
      root
    )
    expect(attribution.buildEnv).toMatchObject({
      NODE_ENV: 'production',
      LOCAL_PERF_FIXTURES: 'false',
    })
    expect(attribution.runtime).toMatchObject({
      node: 'v26.14.0',
      tools: { lighthouse: '1.2.3', vue: '1.2.3' },
    })
    expect(attribution.machine.idSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(attribution)).not.toContain('private-test-value')
    expect(attribution.scope).toContain('not a complete installed dependency closure')
  })
})
