// @vitest-environment node

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSwCacheVersion } from '../../../build/vite/swCacheVersion'

type GitQuery = 'hash' | 'count'
type CommandOptions = {
  cwd?: string
  timeout?: number
  maxBuffer?: number
  encoding?: string
  windowsHide?: boolean
  shell?: boolean | string
}

const processMocks = vi.hoisted(() => ({
  execSync: vi.fn<(command: string) => string>(),
  execFileSync:
    vi.fn<(file: string, args: readonly string[], options?: CommandOptions) => string>(),
}))
vi.mock('node:child_process', () => processMocks)

const fixtures: string[] = []
let output: Record<GitQuery, string>
let nextFailure: { query: GitQuery; reason: Error } | undefined

function queryFromArgs(args: string): GitQuery {
  if (args === 'rev-parse --short HEAD') return 'hash'
  if (args === 'rev-list --count HEAD') return 'count'
  throw new Error(`Unexpected Git arguments: ${args}`)
}

function respond(query: GitQuery): string {
  if (nextFailure?.query === query) {
    const reason = nextFailure.reason
    nextFailure = undefined
    throw reason
  }
  return output[query]
}

function createProject(packageJson: string | null = '{"version":"1.2.3"}'): string {
  const fixture = mkdtempSync(join(tmpdir(), 'hmrchan-sw-cache-version-'))
  fixtures.push(fixture)
  const projectRoot = join(fixture, 'package root 写真')
  mkdirSync(projectRoot)
  if (packageJson !== null) writeFileSync(join(projectRoot, 'package.json'), packageJson)
  return projectRoot
}

beforeEach(() => {
  vi.resetAllMocks()
  output = { hash: '  abc1234\r\n', count: '  57\n' }
  nextFailure = undefined
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
  // Support the legacy shell implementation so pre-fix failures reach behavior assertions.
  processMocks.execSync.mockImplementation((command) => {
    if (!command.startsWith('git ')) throw new Error(`Unexpected command: ${command}`)
    return respond(queryFromArgs(command.slice(4)))
  })
  processMocks.execFileSync.mockImplementation((file, args) => {
    if (file !== 'git') throw new Error(`Unexpected executable: ${file}`)
    return respond(queryFromArgs(args.join(' ')))
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const fixture of fixtures.splice(0)) {
    const absoluteFixture = resolve(fixture)
    if (
      dirname(absoluteFixture) !== resolve(tmpdir()) ||
      !basename(absoluteFixture).startsWith('hmrchan-sw-cache-version-')
    ) {
      throw new Error('Refusing to remove an unexpected fixture path')
    }
    rmSync(absoluteFixture, { recursive: true, force: true })
  }
})

describe('Service Worker cache version', () => {
  it('preserves the version format and trims successful Git output', () => {
    const root = createProject()

    expect(getSwCacheVersion(root)).toBe('v1-2-3-abc1234-b57')
  })

  it.each(['{}', '{"version":""}'])('uses the default version for %s', (packageJson) => {
    const root = createProject(packageJson)

    expect(getSwCacheVersion(root)).toBe('v0-0-0-abc1234-b57')
  })

  it('keeps empty successful Git output instead of applying failure fallbacks', () => {
    const root = createProject()
    output = { hash: ' \r\n', count: '\n ' }

    expect(getSwCacheVersion(root)).toBe('v1-2-3--b')
  })

  it('queries Git with argument arrays without invoking a shell command', () => {
    const root = createProject()

    expect(getSwCacheVersion(root)).toBe('v1-2-3-abc1234-b57')
    expect(processMocks.execSync).not.toHaveBeenCalled()
    expect(processMocks.execFileSync).toHaveBeenCalledTimes(2)
    expect(processMocks.execFileSync.mock.calls.map(([file, args]) => [file, args])).toEqual(
      expect.arrayContaining([
        ['git', ['rev-parse', '--short', 'HEAD']],
        ['git', ['rev-list', '--count', 'HEAD']],
      ])
    )
  })

  it('bounds each query and decodes hidden-window output without a shell', () => {
    const root = createProject()

    expect(getSwCacheVersion(root)).toBe('v1-2-3-abc1234-b57')
    expect(processMocks.execFileSync).toHaveBeenCalledTimes(2)
    for (const [, , options] of processMocks.execFileSync.mock.calls) {
      expect(options).toEqual(expect.objectContaining({ encoding: 'utf8', windowsHide: true }))
      expect(Number.isFinite(options?.timeout)).toBe(true)
      expect(options?.timeout).toBeGreaterThan(0)
      expect(options?.timeout).toBeLessThanOrEqual(5_000)
      expect(Number.isFinite(options?.maxBuffer)).toBe(true)
      expect(options?.maxBuffer).toBeGreaterThan(0)
      expect(options?.maxBuffer).toBeLessThanOrEqual(64 * 1024)
      expect(options?.shell === undefined || options.shell === false).toBe(true)
    }
  })

  it('queries the resolved package root rather than the ambient working directory', () => {
    const root = createProject()
    const projectRoot = `${relative(process.cwd(), root)}${sep}.`
    const ambientCwd = process.cwd()
    expect(resolve(projectRoot)).not.toBe(ambientCwd)

    expect(getSwCacheVersion(projectRoot)).toBe('v1-2-3-abc1234-b57')
    expect(processMocks.execFileSync).toHaveBeenCalledTimes(2)
    for (const [, , options] of processMocks.execFileSync.mock.calls) {
      expect(options?.cwd).toBe(resolve(projectRoot))
    }
    expect(process.cwd()).toBe(ambientCwd)
  })

  describe.each(['hash', 'count'] as const)('%s lookup failure', (query) => {
    it.each([
      { name: 'ENOENT', reason: Object.assign(new Error('Git unavailable'), { code: 'ENOENT' }) },
      { name: 'nonzero exit', reason: Object.assign(new Error('Git failed'), { status: 1 }) },
      {
        name: 'ETIMEDOUT',
        reason: Object.assign(new Error('Git timed out'), { code: 'ETIMEDOUT' }),
      },
    ])('falls back after $name and permits the next lookup to recover', ({ reason }) => {
      const root = createProject()
      nextFailure = { query, reason }

      expect(getSwCacheVersion(root)).toBe(
        query === 'hash' ? 'v1-2-3-oyw3v28-b57' : 'v1-2-3-abc1234-b0'
      )
      expect(getSwCacheVersion(root)).toBe('v1-2-3-abc1234-b57')
    })
  })

  it('still throws for a missing package file without querying Git', () => {
    const root = createProject(null)

    expect(() => getSwCacheVersion(root)).toThrow()
    expect(processMocks.execSync).not.toHaveBeenCalled()
    expect(processMocks.execFileSync).not.toHaveBeenCalled()
  })

  it('still throws for invalid package JSON without querying Git', () => {
    const root = createProject('{')

    expect(() => getSwCacheVersion(root)).toThrow(SyntaxError)
    expect(processMocks.execSync).not.toHaveBeenCalled()
    expect(processMocks.execFileSync).not.toHaveBeenCalled()
  })
})
