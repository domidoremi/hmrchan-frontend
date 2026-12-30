import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BASELINE_PAGES,
  createPerformanceBaseline,
  performanceInputsMatch,
  savePerformanceBaseline,
  summarizePerformanceSamples,
  type BaselineSample,
} from '../../../scripts/lib/performance-baseline'

const temporaryDirectories: string[] = []

function samples(): BaselineSample[] {
  return BASELINE_PAGES.flatMap((page) =>
    (['desktop', 'mobile'] as const).flatMap((device) =>
      [3, 1, 2].map((round) => ({
        page,
        device,
        round,
        fcpMs: [500.25, 400.125, 600.875][round - 1]!,
        lcpMs: [1200.625, 1000.375, 1500.875][round - 1]!,
        transferBytes: [1300, 1100, 1400][round - 1]!,
        requestedUrl: 'http://127.0.0.1/',
        finalDisplayedUrl: 'http://127.0.0.1/',
        fetchTime: '2026-12-07T01:00:00Z',
        network: { valid: true, failures: [], requiredUrls: [], allowedFailures: [] },
      }))
    )
  )
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true })
  }
})

describe('performance baseline persistence and statistics', () => {
  it('computes median and range from raw unsorted measurements for all six groups', () => {
    const summary = summarizePerformanceSamples(samples())
    expect(summary).toHaveLength(6)
    expect(summary[0]).toEqual({
      page: 'home',
      device: 'desktop',
      count: 3,
      fcpMs: { median: 500.25, min: 400.125, max: 600.875 },
      lcpMs: { median: 1200.625, min: 1000.375, max: 1500.875 },
      transferBytes: { median: 1300, min: 1100, max: 1400 },
    })
  })

  it.each(['missing', 'duplicate', 'extra'] as const)('rejects %s sample keys', (kind) => {
    const data = samples()
    if (kind === 'missing') data.pop()
    if (kind === 'duplicate') data[0] = { ...data[1]! }
    if (kind === 'extra') data.push({ ...data[0]!, page: 'unknown' as BaselineSample['page'] })
    expect(() => summarizePerformanceSamples(data)).toThrow(/Baseline/)
  })

  it('compares nested input data independent of object key insertion order', () => {
    expect(
      performanceInputsMatch({ a: 1, b: { c: 2, d: [1, 2] } }, { b: { d: [1, 2], c: 2 }, a: 1 })
    ).toBe(true)
    expect(performanceInputsMatch({ files: [{ hash: 'old' }] }, { files: [{ hash: 'new' }] })).toBe(
      false
    )
    expect(performanceInputsMatch([1, 2], [2, 1])).toBe(false)
  })

  it('keeps each run separate and atomically replaces its canonical record', () => {
    const parent = join(realpathSync(process.cwd()), '.codex-temp')
    mkdirSync(parent, { recursive: true })
    const directory = mkdtempSync(join(parent, 'performance-baseline-spec-'))
    temporaryDirectories.push(directory)
    const first = createPerformanceBaseline(directory, { machine: 'test' })
    const second = createPerformanceBaseline(directory, { machine: 'test' })
    expect(first.path).not.toBe(second.path)
    expect(JSON.parse(readFileSync(first.path, 'utf8')).status).toBe('running')
    first.record.samples.push(samples()[0]!)
    first.record.status = 'failed'
    first.record.errors.push('Audit disconnected')
    savePerformanceBaseline(first.path, first.record)
    const saved = JSON.parse(readFileSync(first.path, 'utf8'))
    expect(saved).toMatchObject({
      status: 'failed',
      errors: ['Audit disconnected'],
      samples: [{ fcpMs: 600.875 }],
    })
    expect(existsSync(`${first.path}.tmp`)).toBe(false)
    expect(JSON.parse(readFileSync(second.path, 'utf8')).samples).toEqual([])
  })
})
