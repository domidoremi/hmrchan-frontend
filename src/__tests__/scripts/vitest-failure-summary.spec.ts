import { dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { buildVitestFailureSummary } from '../../../scripts/lib/vitest-failure-summary.js'

const cwd = resolve('synthetic-project')
const testFile = (file: string) => join(cwd, ...file.split('/'))

describe('Vitest failure summary', () => {
  it('projects only safe file paths and counts without changing the report', () => {
    const report = {
      success: false,
      numTotalTestSuites: 500,
      numFailedTestSuites: 300,
      testResults: Object.freeze([
        Object.freeze({
          name: testFile('src/zeta.spec.ts'),
          status: 'failed',
          message: 'Internal diagnostic',
          console: ['Internal console output'],
          url: 'https://example.invalid/internal',
          stack: 'Internal stack',
          assertionResults: [
            {
              title: 'Internal title',
              fullName: 'Internal suite title',
              status: 'failed',
              failureMessages: ['Internal assertion detail'],
            },
          ],
        }),
        Object.freeze({ name: testFile('functions/alpha.test.js'), status: 'failed' }),
        Object.freeze({ name: testFile('src/passed.spec.tsx'), status: 'passed' }),
      ]),
    }
    const originalReport = structuredClone(report)

    expect(buildVitestFailureSummary(report, cwd)).toEqual({
      failedFileCount: 2,
      totalFileCount: 3,
      failedFiles: ['functions/alpha.test.js', 'src/zeta.spec.ts'],
    })
    expect(report).toEqual(originalReport)
  })

  it('includes file-level failures without assertions and ignores assertion-level text', () => {
    expect(
      buildVitestFailureSummary(
        {
          testResults: [
            { name: testFile('src/no-assertions.spec.ts'), status: 'failed' },
            {
              name: testFile('src/empty-assertions.spec.ts'),
              status: 'failed',
              assertionResults: [],
            },
            {
              name: testFile('src/passed.spec.ts'),
              status: 'passed',
              assertionResults: [{ status: 'failed', title: 'Not a file status' }],
            },
          ],
        },
        cwd
      )
    ).toEqual({
      failedFileCount: 2,
      totalFileCount: 3,
      failedFiles: ['src/empty-assertions.spec.ts', 'src/no-assertions.spec.ts'],
    })
  })

  it.each([
    ['passed', 'failed'],
    ['failed', 'passed'],
    ['failed', 'failed'],
  ])('deduplicates files with failure taking priority over %s then %s', (first, second) => {
    expect(
      buildVitestFailureSummary(
        {
          testResults: [
            { name: testFile('src/repeated.spec.ts'), status: first },
            { name: testFile('src/repeated.spec.ts'), status: second },
            { name: testFile('src/passed.spec.ts'), status: 'passed' },
            { name: testFile('src/passed.spec.ts'), status: 'passed' },
          ],
        },
        cwd
      )
    ).toEqual({
      failedFileCount: 1,
      totalFileCount: 2,
      failedFiles: ['src/repeated.spec.ts'],
    })
  })

  it('sorts and limits published paths while preserving the full unique counts', () => {
    const files = Array.from(
      { length: 12 },
      (_, index) => `src/case-${String(index + 1).padStart(2, '0')}.spec.ts`
    )
    const testResults = files
      .toReversed()
      .map((file) => ({ name: testFile(file), status: 'failed' }))
    testResults.push({ name: testFile('functions/passed.test.ts'), status: 'passed' })

    expect(buildVitestFailureSummary({ testResults }, cwd)).toEqual({
      failedFileCount: 12,
      totalFileCount: 13,
      failedFiles: files.slice(0, 10),
    })
  })

  it('accepts both allowed roots, test suffixes and ordinary ASCII path segments', () => {
    const files = [
      'functions/@fixtures/cache.test.js',
      'functions/cache.spec.jsx',
      'functions/cache.test.ts',
      'functions/cache.spec.tsx',
      'src/.fixtures/cache.test.jsx',
      'src/cache.spec.js',
      'src/sub_dir/cache-v2.test.tsx',
      'src/sub_dir/cache.spec.ts',
    ]

    expect(
      buildVitestFailureSummary(
        { testResults: files.map((file) => ({ name: testFile(file), status: 'failed' })) },
        cwd
      )
    ).toEqual({
      failedFileCount: files.length,
      totalFileCount: files.length,
      failedFiles: files.toSorted(),
    })
  })

  it.each([
    ['relative path', 'src/example.spec.ts'],
    ['outside the repository', join(dirname(cwd), 'other-project', 'src/example.spec.ts')],
    ['other-drive path', 'Z:/other-project/src/example.spec.ts'],
    ['disallowed root', testFile('scripts/example.spec.ts')],
    ['similar root prefix', testFile('src-other/example.spec.ts')],
    ['repository root file', testFile('example.spec.ts')],
    ['non-test file', testFile('src/example.ts')],
    ['unsupported extension', testFile('src/example.spec.mjs')],
    ['parent segment', `${cwd}${sep}src${sep}..${sep}src${sep}example.spec.ts`],
    ['space in filename', testFile('src/example name.spec.ts')],
    ['newline in filename', testFile('src/example\nname.spec.ts')],
    ['trailing newline', testFile('src/example.spec.ts\n')],
    ['tab in filename', testFile('src/example\tname.spec.ts')],
    ['control character in filename', testFile(`src/example${String.fromCharCode(127)}.spec.ts`)],
    ['non-ASCII filename', testFile('src/示例.spec.ts')],
    ['URL', 'https://example.invalid/src/example.spec.ts'],
    ['file URL', pathToFileURL(testFile('src/example.spec.ts')).href],
    ['query suffix', testFile('src/example.spec.ts?mode=quiet')],
    ['fragment suffix', testFile('src/example.spec.ts#example')],
    ['long relative path', testFile(`src/${'a'.repeat(520)}.spec.ts`)],
    ['long absolute path', testFile(`src/${'a'.repeat(4100)}.spec.ts`)],
  ])('does not count or publish a %s', (_description, name) => {
    expect(
      buildVitestFailureSummary(
        {
          testResults: [
            { name, status: 'failed' },
            { name: testFile('src/safe.spec.ts'), status: 'failed' },
          ],
        },
        cwd
      )
    ).toEqual({
      failedFileCount: 1,
      totalFileCount: 1,
      failedFiles: ['src/safe.spec.ts'],
    })
  })

  it('ignores malformed entries and unsupported file statuses', () => {
    expect(
      buildVitestFailureSummary(
        {
          testResults: [
            null,
            'src/not-an-entry.spec.ts',
            {},
            { name: null, status: 'failed' },
            { name: 42, status: 'failed' },
            { name: testFile('src/missing-status.spec.ts') },
            { name: testFile('src/pending.spec.ts'), status: 'pending' },
            { name: testFile('src/skipped.spec.ts'), status: 'skipped' },
            { name: testFile('src/unknown-status.spec.ts'), status: 'unknown' },
            { testFilePath: testFile('src/alternate-field.spec.ts'), status: 'failed' },
            { name: testFile('src/safe.spec.ts'), status: 'failed' },
          ],
        },
        cwd
      )
    ).toEqual({
      failedFileCount: 1,
      totalFileCount: 1,
      failedFiles: ['src/safe.spec.ts'],
    })
  })

  it.each([
    undefined,
    null,
    'report text',
    7,
    [],
    {},
    { testResults: null },
    { testResults: {} },
    { testResults: [] },
    { testResults: [{ name: testFile('src/passed.spec.ts'), status: 'passed' }] },
    { testResults: [{ name: testFile('scripts/outside.spec.ts'), status: 'failed' }] },
  ])('returns null without a safe file-level failure: %j', (report) => {
    expect(buildVitestFailureSummary(report, cwd)).toBeNull()
  })

  it('uses the current working directory by default', () => {
    expect(
      buildVitestFailureSummary({
        testResults: [{ name: resolve('src/default-cwd.spec.ts'), status: 'failed' }],
      })
    ).toEqual({
      failedFileCount: 1,
      totalFileCount: 1,
      failedFiles: ['src/default-cwd.spec.ts'],
    })
  })
})
