import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  analyzeBundleBudget,
  buildBundleBudgetFailureSummary,
  collectBundleBudgetMetrics,
  countHomeInitialAssets,
  formatBundleBudgetReport,
} from '../../../scripts/lib/bundle-budget.js'

const tempDirs: string[] = []
function createTempDir() {
  const directory = mkdtempSync(path.join(tmpdir(), 'hmrchan-bundle-budget-'))
  tempDirs.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of tempDirs.splice(0)) rmSync(directory, { recursive: true })
})

describe('bundle budget helpers', () => {
  it('projects precise budget violations without paths or diagnostic text', () => {
    const summary = buildBundleBudgetFailureSummary({
      status: 'failed',
      metrics: { distDir: '/private/dist' },
      diagnostic: 'Synthetic diagnostic detail',
      violations: [
        {
          metric: 'totalJsBytes',
          actual: 1955001,
          limit: 1955000,
          overBy: 1,
          reasonCode: 'Synthetic reason',
        },
        { metric: 'homeInitialAssetCount', actual: 9, limit: 8, overBy: 1 },
      ],
    })

    expect(summary).toEqual({
      violations: [
        { metric: 'totalJsBytes', actual: 1955001, limit: 1955000, overBy: 1 },
        { metric: 'homeInitialAssetCount', actual: 9, limit: 8, overBy: 1 },
      ],
    })
  })

  it('preserves fractional configured limits without rounding the excess', () => {
    expect(
      buildBundleBudgetFailureSummary({
        status: 'failed',
        violations: [{ metric: 'totalJsBytes', actual: 100, limit: 99.5, overBy: 0.5 }],
      })
    ).toEqual({
      violations: [{ metric: 'totalJsBytes', actual: 100, limit: 99.5, overBy: 0.5 }],
    })
  })

  it.each([
    null,
    { status: 'passed', violations: [] },
    { status: 'failed', violations: [] },
    { status: 'failed', violations: 'invalid' },
    { status: 'failed', violations: [null] },
    ...[
      { metric: 'unknownMetric' },
      { actual: Infinity },
      { actual: 100.5, overBy: 1.5 },
      { actual: Number.MAX_SAFE_INTEGER + 1 },
      { actual: 99, overBy: 0 },
      { actual: 98, overBy: -1 },
      { limit: -1, overBy: 101 },
      { limit: NaN },
      { overBy: 2 },
    ].map((overrides) => ({
      status: 'failed',
      violations: [{ metric: 'totalJsBytes', actual: 100, limit: 99, overBy: 1, ...overrides }],
    })),
    {
      status: 'failed',
      violations: Array.from({ length: 2 }, () => ({
        metric: 'totalJsBytes',
        actual: 100,
        limit: 99,
        overBy: 1,
      })),
    },
  ])('omits a budget summary for an invalid report (%j)', (report) => {
    expect(buildBundleBudgetFailureSummary(report)).toBeNull()
  })

  it('counts unique home initial assets while preserving tag reference count', () => {
    const summary = countHomeInitialAssets(`
      <script type="module" src="/assets/js/index.js"></script>
      <link rel="preload" href="/assets/css/index.css" as="style">
      <link rel="stylesheet" href="/assets/css/index.css">
      <link rel="manifest" href="/manifest.json">
    `)

    expect(summary.tagReferences).toBe(3)
    expect(summary.uniqueAssetReferences).toBe(2)
    expect(summary.urls).toEqual(['/assets/css/index.css', '/assets/js/index.js'])
  })

  it('collects dist metrics and flags budget violations', () => {
    const distDir = createTempDir()
    mkdirSync(path.join(distDir, 'assets', 'js'), { recursive: true })
    mkdirSync(path.join(distDir, 'assets', 'css'), { recursive: true })
    mkdirSync(path.join(distDir, 'icons'), { recursive: true })
    writeFileSync(path.join(distDir, 'index.html'), '<script src="/assets/js/app.js"></script>')
    writeFileSync(path.join(distDir, 'assets', 'js', 'app.js'), 'x'.repeat(100))
    writeFileSync(path.join(distDir, 'assets', 'css', 'app.css'), 'y'.repeat(60))
    writeFileSync(path.join(distDir, 'icons', 'sitting.webp'), 'z'.repeat(30))

    const metrics = collectBundleBudgetMetrics({ distDir })
    const result = analyzeBundleBudget(metrics, {
      maxTotalJsBytes: 99,
      maxTotalCssBytes: 100,
      maxTotalImageBytes: 100,
      maxLargestChunkBytes: 100,
      maxHomeInitialAssetCount: 1,
    })

    expect(metrics.totalJsBytes).toBe(100)
    expect(metrics.totalCssBytes).toBe(60)
    expect(metrics.totalImageBytes).toBe(30)
    expect(metrics.largestChunkPath).toBe('assets/js/app.js')
    expect(metrics.largestJsChunkPath).toBe('assets/js/app.js')
    expect(metrics.largestCssChunkPath).toBe('assets/css/app.css')
    expect(result.status).toBe('failed')
    expect(result.violations.map((violation) => violation.metric)).toEqual(['totalJsBytes'])
    expect(result.violations[0]).toEqual(
      expect.objectContaining({
        reasonCode: 'total-js-budget-exceeded',
        overBy: 1,
      })
    )
    expect(formatBundleBudgetReport(result)).toContain('totalJsBytes')
  })

  it('reports locator details for largest chunk and home initial asset violations', () => {
    const result = analyzeBundleBudget(
      {
        totalJsBytes: 100,
        totalCssBytes: 20,
        totalImageBytes: 30,
        largestChunkBytes: 80,
        largestChunkPath: 'assets/js/dashboard.js',
        largestJsChunkBytes: 80,
        largestJsChunkPath: 'assets/js/dashboard.js',
        largestCssChunkBytes: 20,
        largestCssChunkPath: 'assets/css/app.css',
        homeInitialAssetCount: 3,
        homeInitialAssetTagCount: 4,
        homeInitialAssetUrls: ['/assets/css/app.css', '/assets/js/app.js', '/assets/js/vendor.js'],
        fileCounts: {
          js: 2,
          css: 1,
          images: 1,
          chunks: 3,
          total: 4,
        },
      },
      {
        maxTotalJsBytes: 120,
        maxTotalCssBytes: 30,
        maxTotalImageBytes: 40,
        maxLargestChunkBytes: 64,
        maxHomeInitialAssetCount: 2,
      }
    )

    expect(result.violations).toEqual([
      expect.objectContaining({
        metric: 'largestChunkBytes',
        reasonCode: 'largest-chunk-budget-exceeded',
        overBy: 16,
      }),
      expect.objectContaining({
        metric: 'homeInitialAssetCount',
        reasonCode: 'home-initial-asset-count-exceeded',
        overBy: 1,
      }),
    ])

    const report = formatBundleBudgetReport(result)

    expect(report).toContain('largestChunkPath: assets/js/dashboard.js')
    expect(report).toContain('homeInitialAssetUrls: /assets/css/app.css, /assets/js/app.js')
  })

  it('enforces separate JS and CSS largest chunk budgets', () => {
    const result = analyzeBundleBudget(
      {
        totalJsBytes: 120,
        totalCssBytes: 220,
        totalImageBytes: 30,
        largestChunkBytes: 140,
        largestChunkPath: 'assets/css/index.css',
        largestJsChunkBytes: 90,
        largestJsChunkPath: 'assets/js/index.js',
        largestCssChunkBytes: 140,
        largestCssChunkPath: 'assets/css/index.css',
        homeInitialAssetCount: 2,
        homeInitialAssetTagCount: 2,
        homeInitialAssetUrls: ['/assets/css/index.css', '/assets/js/index.js'],
        fileCounts: {
          js: 1,
          css: 1,
          images: 1,
          chunks: 2,
          total: 3,
        },
      },
      {
        maxTotalJsBytes: 200,
        maxTotalCssBytes: 300,
        maxTotalImageBytes: 100,
        maxLargestJsChunkBytes: 80,
        maxLargestCssChunkBytes: 128,
        maxHomeInitialAssetCount: 3,
      }
    )

    expect(result.status).toBe('failed')
    expect(result.violations.map((violation) => violation.metric)).toEqual([
      'largestJsChunkBytes',
      'largestCssChunkBytes',
    ])
    expect(result.violations.map((violation) => violation.reasonCode)).toEqual([
      'largest-js-chunk-budget-exceeded',
      'largest-css-chunk-budget-exceeded',
    ])

    const report = formatBundleBudgetReport(result)

    expect(report).toContain('largestJsChunkPath: assets/js/index.js')
    expect(report).toContain('largestCssChunkPath: assets/css/index.css')
  })
})

describe('bundle budget structured report', () => {
  it.each([
    { limit: 99, status: 'failed', exitCode: 1 },
    { limit: 100, status: 'passed', exitCode: 0 },
  ])(
    'writes a $status report without changing the budget verdict',
    ({ limit, status, exitCode }) => {
      const fixtureDir = createTempDir()
      const distDir = path.join(fixtureDir, 'dist')
      mkdirSync(distDir)
      writeFileSync(path.join(distDir, 'app.js'), 'x'.repeat(100), 'utf8')
      const budgetPath = path.join(fixtureDir, 'budget.json')
      writeFileSync(budgetPath, JSON.stringify({ maxTotalJsBytes: limit }), 'utf8')
      const reportPath = path.join(fixtureDir, 'reports', 'budget.json')

      const command = spawnSync(process.execPath, ['scripts/check-bundle-budget.mjs'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          BUNDLE_BUDGET_DIST_DIR: distDir,
          BUNDLE_BUDGET_FILE: budgetPath,
          BUNDLE_BUDGET_REPORT_FILE: reportPath,
        },
        encoding: 'utf8',
        timeout: 10000,
      })

      expect(command.error).toBeUndefined()
      expect(command.status).toBe(exitCode)
      expect(command.stdout).toContain(`[bundle-budget] status=${status}`)
      const report = JSON.parse(readFileSync(reportPath, 'utf8'))
      expect(report).toEqual({
        status,
        violations:
          exitCode === 0
            ? []
            : [
                {
                  metric: 'totalJsBytes',
                  actual: 100,
                  limit: 99,
                  overBy: 1,
                  reasonCode: 'total-js-budget-exceeded',
                },
              ],
      })
    }
  )

  it.each([99, 100])(
    'keeps the verdict for limit %d when optional report writing fails',
    (limit) => {
      const fixtureDir = createTempDir()
      const distDir = path.join(fixtureDir, 'dist')
      mkdirSync(distDir)
      writeFileSync(path.join(distDir, 'app.js'), 'x'.repeat(100), 'utf8')
      const budgetPath = path.join(fixtureDir, 'budget.json')
      writeFileSync(budgetPath, JSON.stringify({ maxTotalJsBytes: limit }), 'utf8')

      const command = spawnSync(process.execPath, ['scripts/check-bundle-budget.mjs'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          BUNDLE_BUDGET_DIST_DIR: distDir,
          BUNDLE_BUDGET_FILE: budgetPath,
          BUNDLE_BUDGET_REPORT_FILE: fixtureDir,
        },
        encoding: 'utf8',
        timeout: 10000,
      })

      expect(command.error).toBeUndefined()
      expect(command.status).toBe(limit < 100 ? 1 : 0)
      expect(command.stderr).toBe('[bundle-budget] Failed to write optional structured report.\n')
    }
  )
})
