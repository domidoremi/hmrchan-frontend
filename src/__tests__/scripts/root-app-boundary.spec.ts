// @vitest-environment node

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { GlobOptionsWithoutFileTypes } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

import authSurfaceAudit, { searchTrackedFiles } from '../../../scripts/audit/auth-surface'
import textStyleAudit from '../../../scripts/audit/text-style'

const globObservation = vi.hoisted(() => ({ entries: [] as string[] }))

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    async *glob(pattern: string | readonly string[], options: GlobOptionsWithoutFileTypes) {
      for await (const entry of actual.glob(pattern, options)) {
        globObservation.entries.push(entry.replaceAll('\\', '/'))
        yield entry
      }
    },
  }
})

const roots: string[] = []
const temporaryRoot = resolve(tmpdir())
const fixturePrefix = 'hmrchan-app-boundary-'
const legacyHost = ['auth', '.momichan.com'].join('')
const hasRipgrep = spawnSync('rg', ['--version'], { stdio: 'ignore' }).status === 0
const hasBun = spawnSync('bun', ['--version'], { stdio: 'ignore' }).status === 0
const rootPackage = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8')
) as { scripts: Record<string, string> }

function fixture() {
  const root = mkdtempSync(join(temporaryRoot, fixturePrefix))
  roots.push(root)
  return root
}

function file(root: string, relativePath: string, content: string) {
  const target = join(root, relativePath)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content, 'utf8')
}

function trackFixture(root: string) {
  execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'pipe' })
  execFileSync('git', ['add', '--force', '--', '.'], {
    cwd: root,
    stdio: 'pipe',
  })
}

function runCollector(root: string, script: string) {
  const scriptPath = fileURLToPath(new URL(`../../../scripts/${script}`, import.meta.url))
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10000,
  })
  if (result.error) throw result.error
  return {
    status: result.status,
    output: `${result.stdout}\n${result.stderr}`,
  }
}

function reportedFiles(output: string) {
  return [...output.matchAll(/^- (.+?):\d+ \[/gm)].map((match) => match[1]).sort()
}

function normalizedPath(path: string) {
  return path.replaceAll('\\', '/').replace(/^\.\//, '')
}

function authFixture() {
  const root = fixture()
  for (const relativePath of [
    'src/root.ts',
    'apps/next/src/excluded.ts',
    'apps/next/node_modules/dependency/excluded.ts',
    'apps/nextish/src/retained.ts',
  ]) {
    file(root, relativePath, `${legacyHost}\n`)
  }
  return root
}

afterEach(() => {
  globObservation.entries.length = 0
  for (const root of roots.splice(0)) {
    if (dirname(root) !== temporaryRoot || !basename(root).startsWith(fixturePrefix)) {
      throw new Error('Refusing to clean an unexpected fixture directory')
    }
    rmSync(root, { recursive: true, force: true })
  }
})

describe('root quality tools respect the nested app boundary', () => {
  it.skipIf(!hasBun)('delegates the actual Next type-check command and preserves failure', () => {
    const root = fixture()
    file(
      root,
      'package.json',
      JSON.stringify({
        scripts: {
          'type-check:next': rootPackage.scripts['type-check:next'],
        },
      })
    )
    file(
      root,
      'apps/next/package.json',
      JSON.stringify({
        type: 'module',
        scripts: { 'type-check': 'node record.mjs' },
      })
    )
    file(
      root,
      'apps/next/record.mjs',
      [
        "import { writeFileSync } from 'node:fs'",
        "writeFileSync('delegation.json', JSON.stringify({ cwd: process.cwd() }))",
        'process.exit(23)',
        '',
      ].join('\n')
    )

    const result = spawnSync('bun', ['run', 'type-check:next'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10000,
    })
    if (result.error) throw result.error
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(23)
    expect(JSON.parse(readFileSync(join(root, 'apps/next/delegation.json'), 'utf8'))).toEqual({
      cwd: join(root, 'apps/next'),
    })
  })

  it('checks root and similarly named code paths without collecting Next comments', () => {
    const root = fixture()
    const retained = ['src/root.ts', 'apps/nextish/src/retained.ts']
    for (const relativePath of [...retained, 'apps/next/src/excluded.ts']) {
      file(root, relativePath, '// 中文注释\n')
    }
    trackFixture(root)

    const failing = runCollector(root, 'check-comment-language.mjs')
    expect(failing.status, failing.output).toBe(1)
    expect(reportedFiles(failing.output)).toEqual([...retained].sort())

    for (const relativePath of retained) file(root, relativePath, '// English comment\n')
    const passing = runCollector(root, 'check-comment-language.mjs')
    expect(passing.status, passing.output).toBe(0)
    expect(passing.output).toContain('Code comments use English consistently.')
  })

  it('sanitizes tracked and untracked root docs without collecting Next docs', () => {
    const root = fixture()
    const violation = ['file:', '///private/report.html'].join('')
    const tracked = ['docs/root.md', 'apps/nextish/docs/retained.md']
    for (const relativePath of [...tracked, 'apps/next/docs/excluded.md']) {
      file(root, relativePath, `${violation}\n`)
    }
    trackFixture(root)
    const untracked = 'docs/untracked.md'
    file(root, untracked, `${violation}\n`)
    file(root, 'apps/next/docs/untracked.md', `${violation}\n`)

    const failing = runCollector(root, 'check-doc-sanitization.mjs')
    expect(failing.status, failing.output).toBe(1)
    expect(reportedFiles(failing.output)).toEqual([...tracked, untracked].sort())

    for (const relativePath of [...tracked, untracked]) file(root, relativePath, '# Fixture\n')
    const passing = runCollector(root, 'check-doc-sanitization.mjs')
    expect(passing.status, passing.output).toBe(0)
    expect(passing.output).toContain('Markdown sanitization check passed.')
  })

  it('keeps the same exact app boundary when ripgrep is unavailable', async () => {
    const root = authFixture()
    const output = await searchTrackedFiles(root, [legacyHost], async () => {
      throw new Error('spawn rg ENOENT')
    })

    expect(output.split(/\r?\n/).sort()).toEqual(
      [`src/root.ts:1:${legacyHost}`, `apps/nextish/src/retained.ts:1:${legacyHost}`].sort()
    )
  })

  it.skipIf(!hasRipgrep)('reports root and nextish violations through real ripgrep', async () => {
    const root = authFixture()
    const result = await authSurfaceAudit.run({
      projectRoot: root,
      fix: false,
      verbose: false,
    })

    expect(result.status).toBe('fail')
    expect(
      result.issues
        .map(({ file, line, rule, severity }) => ({
          file: normalizedPath(file ?? ''),
          line,
          rule,
          severity,
        }))
        .sort((left, right) => left.file.localeCompare(right.file))
    ).toEqual([
      {
        file: 'apps/nextish/src/retained.ts',
        line: 1,
        rule: 'legacy-auth-host',
        severity: 'error',
      },
      {
        file: 'src/root.ts',
        line: 1,
        rule: 'legacy-auth-host',
        severity: 'error',
      },
    ])
  })

  it('prunes Next docs and nested dependencies from the real Markdown glob', async () => {
    const root = fixture()
    for (const relativePath of [
      'docs/root.md',
      'apps/next/docs/excluded.md',
      'apps/next/node_modules/dependency/nested/excluded.md',
      'apps/nextish/docs/retained.md',
    ]) {
      file(root, relativePath, 'maybe\n')
    }

    const result = await textStyleAudit.run({
      projectRoot: root,
      fix: false,
      verbose: false,
    })

    expect(result.status).toBe('fail')
    expect(result.issues.map((issue) => issue.file).sort()).toEqual([
      'apps/nextish/docs/retained.md',
      'docs/root.md',
    ])
    expect(globObservation.entries.sort()).toEqual([
      'apps/nextish/docs/retained.md',
      'docs/root.md',
    ])
  })
})
