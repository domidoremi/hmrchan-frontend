// @vitest-environment node

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBuildHash } from '../../../build/vite/gitMetadata'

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

function createProject(): string {
  const fixture = mkdtempSync(join(tmpdir(), 'hmrchan-build-hash-'))
  fixtures.push(fixture)
  const projectRoot = join(fixture, 'project root 写真')
  mkdirSync(projectRoot)
  return projectRoot
}

beforeEach(() => {
  vi.resetAllMocks()
  processMocks.execSync.mockReturnValue('  abc1234\r\n')
  processMocks.execFileSync.mockReturnValue('  abc1234\r\n')
})

afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    const absoluteFixture = resolve(fixture)
    if (
      dirname(absoluteFixture) !== resolve(tmpdir()) ||
      !basename(absoluteFixture).startsWith('hmrchan-build-hash-')
    ) {
      throw new Error('Refusing to remove an unexpected fixture path')
    }
    rmSync(absoluteFixture, { recursive: true, force: true })
  }
})

describe('Build hash', () => {
  it('trims successful Git output', () => {
    expect(getBuildHash()).toBe('abc1234')
  })

  it.each(['', ' \r\n'])('preserves empty successful Git output %j', (output) => {
    processMocks.execSync.mockReturnValue(output)
    processMocks.execFileSync.mockReturnValue(output)

    expect(getBuildHash()).toBe('')
  })

  it('uses the resolved current working directory by default', () => {
    const ambientCwd = process.cwd()

    expect(getBuildHash()).toBe('abc1234')
    expect(processMocks.execFileSync).toHaveBeenCalledTimes(1)
    expect(processMocks.execFileSync.mock.calls[0]?.[2]?.cwd).toBe(resolve(ambientCwd))
    expect(process.cwd()).toBe(ambientCwd)
  })

  it('uses an explicitly supplied resolved project root', () => {
    const root = createProject()
    const projectRoot = `${relative(process.cwd(), root)}${sep}.`
    const ambientCwd = process.cwd()
    expect(resolve(projectRoot)).not.toBe(ambientCwd)

    expect(getBuildHash(projectRoot)).toBe('abc1234')
    expect(processMocks.execFileSync).toHaveBeenCalledTimes(1)
    expect(processMocks.execFileSync.mock.calls[0]?.[2]?.cwd).toBe(resolve(projectRoot))
    expect(process.cwd()).toBe(ambientCwd)
  })

  it('queries Git with argument arrays without invoking a shell command', () => {
    expect(getBuildHash()).toBe('abc1234')
    expect(processMocks.execSync).not.toHaveBeenCalled()
    expect(processMocks.execFileSync).toHaveBeenCalledTimes(1)
    expect(processMocks.execFileSync.mock.calls[0]?.slice(0, 2)).toEqual([
      'git',
      ['rev-parse', '--short', 'HEAD'],
    ])
  })

  it('bounds the query and decodes hidden-window output without a shell', () => {
    expect(getBuildHash()).toBe('abc1234')
    expect(processMocks.execFileSync).toHaveBeenCalledTimes(1)
    const options = processMocks.execFileSync.mock.calls[0]?.[2]
    expect(options).toEqual(expect.objectContaining({ encoding: 'utf8', windowsHide: true }))
    expect(Number.isFinite(options?.timeout)).toBe(true)
    expect(options?.timeout).toBeGreaterThan(0)
    expect(options?.timeout).toBeLessThanOrEqual(5_000)
    expect(Number.isFinite(options?.maxBuffer)).toBe(true)
    expect(options?.maxBuffer).toBeGreaterThan(0)
    expect(options?.maxBuffer).toBeLessThanOrEqual(64 * 1024)
    expect(options?.shell === undefined || options.shell === false).toBe(true)
  })

  it.each([
    { name: 'ENOENT', reason: Object.assign(new Error('Git unavailable'), { code: 'ENOENT' }) },
    { name: 'nonzero exit', reason: Object.assign(new Error('Git failed'), { status: 1 }) },
    {
      name: 'ETIMEDOUT',
      reason: Object.assign(new Error('Git timed out'), { code: 'ETIMEDOUT' }),
    },
  ])('returns unknown after $name and permits the next lookup to recover', ({ reason }) => {
    processMocks.execSync.mockImplementationOnce(() => {
      throw reason
    })
    processMocks.execFileSync.mockImplementationOnce(() => {
      throw reason
    })

    expect(getBuildHash()).toBe('unknown')
    expect(getBuildHash()).toBe('abc1234')
  })
})
