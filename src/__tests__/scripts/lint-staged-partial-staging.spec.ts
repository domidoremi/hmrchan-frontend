// @vitest-environment node

import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../', import.meta.url))
const fixtureParent = resolve(appRoot, '.codex-temp')
const fixturePrefix = 'hmrchan-lint-staged-partial-'
const filename = '草稿 [entry].md'
const lintStagedUrl = pathToFileURL(createRequire(import.meta.url).resolve('lint-staged')).href
const baseline = [
  'title=base',
  'obsolete=one',
  'obsolete=two',
  'keep=one',
  'keep=two',
  'keep=three',
  'keep=four',
  'keep=five',
  'keep=six',
  'end=base',
  '',
].join('\n')
const draft = 'draft=only-worktree\n'
const inlineReduce = '.reduce((x, y) => x + y, 0);'
const multilineReduce = '.reduce(\n    (x, y) => x + y,\n    0,\n  );'

const runnerSource = `
import { readFileSync, writeFileSync } from 'node:fs'
import { format } from 'node:util'
const { default: lintStaged } = await import(process.argv[1])
const mode = process.argv[2]
const logs = []
const logger = Object.fromEntries(['log', 'warn', 'error', 'debug'].map(
  (level) => [level, (...args) => logs.push(format(...args))]
))
const passed = await lintStaged({
  cwd: process.cwd(),
  debug: true,
  color: false,
  config: {
    '*.md': {
      title: 'Format only staged fixture content',
      task(files) {
        if (files.length !== 1) throw new Error('Expected one staged fixture file')
        let content = readFileSync(files[0], 'utf8')
        if (content.includes('only-worktree')) {
          throw new Error('The task received unstaged content')
        }
        content = content.replace('title=staged', 'title=formatted')
        if (mode === 'prepend') content = 'generated=one\\ngenerated=two\\n' + content
        if (mode === 'delete') content = content.replace('obsolete=one\\nobsolete=two\\n', '')
        if (mode === 'wrap') content = content.replace(
          ${JSON.stringify(inlineReduce)}, ${JSON.stringify(multilineReduce)}
        )
        writeFileSync(files[0], content, 'utf8')
      },
    },
  },
}, logger)
process.stdout.write(JSON.stringify({
  passed,
  usedThreeWay: logs.some((line) => line.includes('Retrying with 3-way merge')),
  logs,
}))
process.exitCode = passed ? 0 : 1
`

type TaskMode = 'prepend' | 'delete' | 'wrap'

interface LintStagedResult {
  passed: boolean
  usedThreeWay: boolean
  logs: string[]
}

function checkFixtureTree(directory: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('Refusing to remove a linked fixture entry')
    if (entry.isDirectory()) checkFixtureTree(join(directory, entry.name))
  }
}

function createFixture(initial = baseline) {
  mkdirSync(fixtureParent, { recursive: true })
  if (lstatSync(fixtureParent).isSymbolicLink() || realpathSync(fixtureParent) !== fixtureParent) {
    throw new Error('Expected the fixture parent to be a real application directory')
  }
  const root = mkdtempSync(join(fixtureParent, fixturePrefix))
  const hooks = join(root, 'empty-hooks')
  mkdirSync(hooks)
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(root, '.git', 'fixture-global.config'),
  }
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 10_000,
    })
  const file = join(root, filename)
  const write = (content: string) => writeFileSync(file, content, 'utf8')
  const cleanup = () => {
    if (
      dirname(root) !== fixtureParent ||
      !basename(root).startsWith(fixturePrefix) ||
      lstatSync(root).isSymbolicLink() ||
      realpathSync(root) !== root
    ) {
      throw new Error('Refusing to remove an unexpected fixture directory')
    }
    checkFixtureTree(root)
    rmSync(root, { recursive: true, maxRetries: 3, retryDelay: 100 })
  }

  try {
    git('init', '--quiet', '--initial-branch=main', `--template=${hooks}`)
    appendFileSync(
      join(root, '.git', 'config'),
      [
        '',
        '[user]',
        '  name = Lint-staged fixture',
        '  email = lint-staged-fixture@example.invalid',
        '[commit]',
        '  gpgsign = false',
        '[core]',
        '  autocrlf = false',
        `  hooksPath = ${JSON.stringify(hooks)}`,
        '',
      ].join('\n'),
      'utf8'
    )
    write(initial)
    git('add', '--', filename)
    git('commit', '--quiet', '-m', 'Fixture baseline')
  } catch (error) {
    cleanup()
    throw error
  }

  function run(mode: TaskMode): LintStagedResult {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '--eval', runnerSource, lintStagedUrl, mode],
      { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 15_000 }
    )
    if (result.error) throw result.error
    const output = JSON.parse(result.stdout) as LintStagedResult
    expect(result.status, [...output.logs, result.stderr].join('\n')).toBe(0)
    const restorationLogs = output.logs.filter(
      (line) =>
        (line.includes('Running git command:') && line.includes("'apply'")) ||
        line.includes('Retrying with 3-way merge') ||
        line.includes('Error while restoring changes:')
    )
    console.info(`${mode} restoration diagnostics:\n${restorationLogs.join('\n')}`)
    return output
  }

  return { git, file, write, cleanup, run }
}

describe('lint-staged partial staging', () => {
  it.each(['prepend', 'delete'] as const)(
    'preserves index and worktree boundaries when a task performs %s',
    (mode) => {
      const fixture = createFixture()
      try {
        const head = fixture.git('rev-parse', 'HEAD')
        const staged = baseline.replace('title=base', 'title=staged')
        fixture.write(staged)
        fixture.git('add', '--', filename)
        fixture.write(staged.replace('keep=three\n', `keep=three\n${draft}`))

        const result = fixture.run(mode)
        let formatted = staged.replace('title=staged', 'title=formatted')
        formatted =
          mode === 'prepend'
            ? `generated=one\ngenerated=two\n${formatted}`
            : formatted.replace('obsolete=one\nobsolete=two\n', '')

        expect.soft(result.passed).toBe(true)
        expect.soft(fixture.git('rev-parse', 'HEAD')).toBe(head)
        expect.soft(fixture.git('show', `HEAD:${filename}`)).toBe(baseline)
        expect.soft(fixture.git('show', `:${filename}`)).toBe(formatted)
        expect
          .soft(readFileSync(fixture.file, 'utf8'))
          .toBe(formatted.replace('keep=three\n', `keep=three\n${draft}`))
        expect
          .soft(fixture.git('status', '--porcelain', '-z', '--untracked-files=no'))
          .toBe(`MM ${filename}\0`)
        console.info(JSON.stringify({ mode, usedThreeWay: result.usedThreeWay }))
      } finally {
        fixture.cleanup()
      }
    },
    20_000
  )

  it('preserves the position and staging boundary of a local insertion beside a wrapped line', () => {
    const initial = [
      'function demo(a, b) {',
      '  const first = a + b;',
      '  const second = "original";',
      '  return { first, second };',
      '}',
      '',
    ].join('\n')
    const longLine =
      '  const first = [a + b, a * 2, b * 2, a + 100, b + 200, a + 300, b + 400, a + 500]' +
      inlineReduce
    const unstaged = '  const draft = "only-worktree";\n'
    const anchor = '  const second = "original";\n'
    const fixture = createFixture(initial)
    try {
      const head = fixture.git('rev-parse', 'HEAD')
      const staged = initial.replace('  const first = a + b;', longLine)
      fixture.write(staged)
      fixture.git('add', '--', filename)
      fixture.write(staged.replace(anchor, anchor + unstaged))

      const result = fixture.run('wrap')
      const formatted = staged.replace(inlineReduce, multilineReduce)

      expect.soft(result.usedThreeWay).toBe(true)
      expect.soft(fixture.git('rev-parse', 'HEAD')).toBe(head)
      expect.soft(fixture.git('show', `HEAD:${filename}`)).toBe(initial)
      expect.soft(fixture.git('show', `:${filename}`)).toBe(formatted)
      expect
        .soft(readFileSync(fixture.file, 'utf8'))
        .toBe(formatted.replace(anchor, anchor + unstaged))
      expect
        .soft(fixture.git('status', '--porcelain', '-z', '--untracked-files=no'))
        .toBe(`MM ${filename}\0`)
      console.info(JSON.stringify({ mode: 'wrap', usedThreeWay: result.usedThreeWay }))
    } finally {
      fixture.cleanup()
    }
  }, 20_000)
})
