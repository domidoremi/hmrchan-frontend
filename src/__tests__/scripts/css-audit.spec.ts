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
})
