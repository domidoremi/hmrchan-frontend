import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import cssAudit from '../../../scripts/audit/css'

async function auditFixture(files: Record<string, string>) {
  const temporaryRoot = resolve(tmpdir())
  const projectRoot = resolve(mkdtempSync(join(temporaryRoot, 'css-audit-')))

  try {
    mkdirSync(join(projectRoot, 'src'))
    for (const [file, content] of Object.entries(files)) {
      writeFileSync(join(projectRoot, 'src', file), content, 'utf8')
    }

    return await cssAudit.run({ projectRoot, fix: false, verbose: false })
  } finally {
    const target = resolve(projectRoot)
    if (dirname(target) !== temporaryRoot || !basename(target).startsWith('css-audit-')) {
      throw new Error('Refusing to clean an unexpected CSS audit fixture directory')
    }
    rmSync(target, { recursive: true, force: true })
  }
}

function expectImportantResult(
  result: Awaited<ReturnType<typeof auditFixture>>,
  file: string,
  lineNumbers: readonly number[]
) {
  expect(result).toEqual({
    module: 'css',
    status: lineNumbers.length > 0 ? 'fail' : 'pass',
    issues: lineNumbers.map((line) => ({
      severity: 'error',
      message: '!important used outside approved exceptions',
      file: `src/${file}`,
      line,
      rule: 'no-important-outside-exceptions',
      suggestion:
        'Remove !important or confine it to reduced-motion, third-party overrides, or documented compatibility fallbacks',
    })),
    summary:
      lineNumbers.length > 0
        ? `Found ${lineNumbers.length} error(s), 0 warning(s), 0 info(s)`
        : 'CSS conforms to project standards',
    duration: expect.any(Number),
  })
}

describe('CSS audit', () => {
  it('keeps Vue source locations after an empty style block and blank CSS lines', async () => {
    const result = await auditFixture({
      'Inline.vue': [
        '<template><div /></template>',
        '<style scoped></style>',
        '<style scoped>.first { font-size: 12px; }',
        '',
        '.last { font-size: 14px; }',
        '</style>',
      ].join('\n'),
    })

    expect(result).toEqual({
      module: 'css',
      status: 'warn',
      issues: [
        {
          severity: 'warning',
          message: 'Font size using px instead of rem',
          file: 'src/Inline.vue',
          line: 3,
          rule: 'font-size-rem',
          suggestion: 'Use rem or clamp() for font sizes',
        },
        {
          severity: 'warning',
          message: 'Font size using px instead of rem',
          file: 'src/Inline.vue',
          line: 5,
          rule: 'font-size-rem',
          suggestion: 'Use rem or clamp() for font sizes',
        },
      ],
      summary: 'Found 0 error(s), 2 warning(s), 0 info(s)',
      duration: expect.any(Number),
    })
  })

  it('accepts an adjacent modern viewport fallback only for the same property', async () => {
    const result = await auditFixture({
      'viewport.css': [
        '.shell {',
        '  height: 100vh;',
        '  height: 100dvh;',
        '}',
        '.panel {',
        '  min-height: 100vh;',
        '  max-height: 100dvh;',
        '}',
      ].join('\n'),
    })

    expect(result).toEqual({
      module: 'css',
      status: 'warn',
      issues: [
        {
          severity: 'warning',
          message: 'Legacy vh unit detected',
          file: 'src/viewport.css',
          line: 6,
          rule: 'no-legacy-vh',
          suggestion: 'Use dvh/svh/lvh for better mobile support',
        },
      ],
      summary: 'Found 0 error(s), 1 warning(s), 0 info(s)',
      duration: expect.any(Number),
    })
  })

  it('limits important declarations to reduced motion and approved compatibility files', async () => {
    const result = await auditFixture({
      'standard.css': [
        '.ordinary { color: red !important; }',
        '@media (prefers-reduced-motion: reduce) {',
        '  .animated { animation: none !important; }',
        '}',
      ].join('\n'),
      'compat.css': '.widget { color: blue !important; }',
    })

    expect(result).toEqual({
      module: 'css',
      status: 'fail',
      issues: [
        {
          severity: 'error',
          message: '!important used outside approved exceptions',
          file: 'src/standard.css',
          line: 1,
          rule: 'no-important-outside-exceptions',
          suggestion:
            'Remove !important or confine it to reduced-motion, third-party overrides, or documented compatibility fallbacks',
        },
      ],
      summary: 'Found 1 error(s), 0 warning(s), 0 info(s)',
      duration: expect.any(Number),
    })
  })

  it('reports an ordinary important declaration after a reduced-motion block closes', async () => {
    const result = await auditFixture({
      'boundaries.css': [
        '@media (prefers-reduced-motion: reduce) {',
        '  .animated { background: none !important; }',
        '}',
        '.ordinary { color: red !important; }',
      ].join('\n'),
    })

    expectImportantResult(result, 'boundaries.css', [4])
  })

  it('inherits reduced motion only while its actual ancestor block is open', async () => {
    const result = await auditFixture({
      'nested.css': [
        '.outer {',
        '  @media (prefers-reduced-motion: reduce) {',
        '    @supports (display: grid) {',
        '      .animated { animation: none !important; }',
        '    }',
        '    @media (max-width: 48rem) { .nested { transition: none !important; } }',
        '    @media not (prefers-reduced-motion: reduce) { color: red !important; }',
        '    @layer motion { background: none !important; }',
        '  }',
        '  color: red !important;',
        '}',
        '@media (prefers-reduced-motion: no-preference) {',
        '  .ordinary { color: red !important; }',
        '}',
      ].join('\n'),
    })

    expectImportantResult(result, 'nested.css', [10, 13])
  })

  it.each([
    '@media (prefers-reduced-motion: reduce) { .safe { color: red !important; } } .ordinary { color: red !important; }',
    '.ordinary { color: red !important; } @media (prefers-reduced-motion: reduce) { .safe { color: red !important; } }',
    '.outer { @media (prefers-reduced-motion: reduce) { color: red !important; } color: red !important; background: none !important; }',
    '/* preceding comment */ .ordinary { color: red !important; }',
    '--ordinary: red !important;',
  ])('reports each offending source line once across inline boundaries: %s', async (css) => {
    const result = await auditFixture({ 'inline.css': css })

    expectImportantResult(result, 'inline.css', [1])
  })

  it.each([
    ['(prefers-reduced-motion: reduce)', true],
    ['screen and (prefers-reduced-motion: reduce)', true],
    ['((prefers-reduced-motion: reduce) and (width > 30rem))', true],
    ['(prefers-reduced-motion: reduce), screen and (prefers-reduced-motion: reduce)', true],
    ['(prefers-reduced-motion: reduce) or ((prefers-reduced-motion: reduce) and (color))', true],
    ['not (prefers-reduced-motion: reduce)', false],
    ['not screen and (prefers-reduced-motion: reduce)', false],
    ['(prefers-reduced-motion: no-preference)', false],
    ['(prefers-reduced-motion: reduce), screen', false],
    ['(prefers-reduced-motion: reduce) or (width > 30rem)', false],
    ['(prefers-reduced-motion: red/**/uce)', false],
    ['(prefers-reduced-motion: reduced)', false],
    ['(prefers-reduced-motion: reduce "x")', false],
    ['(prefers-reduced-motion: "reduce")', false],
  ])('requires every media alternative to guarantee reduced motion: %s', async (query, allowed) => {
    const result = await auditFixture({
      'conditions.css': `@media ${query} {\n  .animated { animation: none !important; }\n}`,
    })

    expectImportantResult(result, 'conditions.css', allowed ? [] : [2])
  })

  it('supports multiline case-insensitive media headers with separating comments', async () => {
    const result = await auditFixture({
      'multiline.css': [
        '@MeDiA',
        '  screen/**/and',
        '  (PREFERS-REDUCED-MOTION: ReDuCe) {',
        '  .animated { animation: none !IMPORTANT; }',
        '}',
      ].join('\n'),
    })

    expectImportantResult(result, 'multiline.css', [])
  })

  it('ignores literal and commented braces, priorities, and media headers', async () => {
    const result = await auditFixture({
      'literals.css': [
        '/* @media (prefers-reduced-motion: reduce) {',
        '   !important } */',
        '.quoted { content: "@media (prefers-reduced-motion: reduce) { !important }"; }',
        '.escaped\\{ { content: "escaped \\\" quote } !important"; }',
        '.identifier { color: red !importantish; }',
        '.image { background: url(data:image/svg+xml;{!important}); }',
        '@media (prefers-reduced-motion: reduce) {',
        '  /* } */',
        '  .safe[data-brace="}"] { content: "}"; background: url(data:image/svg+xml;{}); color: red !important; }',
        '  .escaped\\} { color: red !important; }',
        '}',
        '.ordinary { color: red !important; }',
      ].join('\n'),
    })

    expectImportantResult(result, 'literals.css', [12])
  })

  it('recognizes priority tokens with case, whitespace, and intervening comments', async () => {
    const result = await auditFixture({
      'priorities.css': [
        '.one { color: red !IMPORTANT; }',
        '.two { color: red ! important; }',
        '.three { color: red !/**/important; }',
        '.four { color: red ! /*',
        '  a multiline comment',
        '*/ important; }',
      ].join('\n'),
    })

    expectImportantResult(result, 'priorities.css', [1, 2, 3, 4])
  })

  it('does not erase string tokens between a bang and an important identifier', async () => {
    const result = await auditFixture({
      'string-tokens.css': [
        '.ordinary { color: red ! "x" important; }',
        '.empty { color: red ! "" important; }',
      ].join('\n'),
    })

    expectImportantResult(result, 'string-tokens.css', [])
  })

  it('retains Vue source locations across inline boundaries and separate style blocks', async () => {
    const result = await auditFixture({
      'Boundaries.vue': [
        '<template><div /></template>',
        '<style scoped>@media (prefers-reduced-motion: reduce) { .safe { color: red !important; } } .ordinary { color: red !important; }</style>',
        '<style scoped>',
        '@media',
        'screen and',
        '(prefers-reduced-motion: reduce) {',
        '  .animated { transition: none !important; }',
        '}',
        '.ordinary { color: red !important; }',
        '</style>',
      ].join('\n'),
    })

    expectImportantResult(result, 'Boundaries.vue', [2, 9])
  })
})
