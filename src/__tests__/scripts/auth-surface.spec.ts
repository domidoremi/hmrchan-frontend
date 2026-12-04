import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import authSurfaceAudit, { searchTrackedFiles } from '../../../scripts/audit/auth-surface'

const legacyCopy = ['统一', '登录'].join('')
const legacyHost = ['auth', '.momichan.com'].join('')
const legacyBrand = ['Auth', 'entik'].join('')

const hasRipgrep = spawnSync('rg', ['--version'], { stdio: 'ignore' }).status === 0

describe('auth-surface audit', () => {
  it.skipIf(!hasRipgrep)(
    'detects a violation through real ripgrep and the result parser',
    async () => {
      const temporaryRoot = resolve(tmpdir())
      const projectRoot = mkdtempSync(join(temporaryRoot, 'auth-surface-rg-'))
      try {
        mkdirSync(join(projectRoot, 'src'), { recursive: true })
        writeFileSync(join(projectRoot, 'src', 'copy.ts'), legacyHost, 'utf8')
        mkdirSync(join(projectRoot, 'dist'), { recursive: true })
        writeFileSync(join(projectRoot, 'dist', 'ignored.txt'), legacyBrand, 'utf8')

        const result = await authSurfaceAudit.run({ projectRoot, fix: false, verbose: false })

        expect(result.status).toBe('fail')
        expect(result.issues).toHaveLength(1)
        expect(result.issues[0]).toMatchObject({
          file: expect.stringMatching(/(?:^|[\\/])src[\\/]copy\.ts$/),
          line: 1,
          rule: 'legacy-auth-host',
          severity: 'error',
        })
      } finally {
        if (
          dirname(projectRoot) !== temporaryRoot ||
          !basename(projectRoot).startsWith('auth-surface-rg-')
        ) {
          throw new Error('Refusing to clean an unexpected fixture directory')
        }
        rmSync(projectRoot, { recursive: true, force: true })
      }
    }
  )

  it('falls back to node-based scanning when rg is unavailable', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'auth-surface-audit-'))
    mkdirSync(join(projectRoot, 'src'), { recursive: true })
    writeFileSync(
      join(projectRoot, 'src', 'copy.ts'),
      `export const legacy = "${legacyCopy}";\nexport const host = "${legacyHost}";\n`,
      'utf8'
    )
    mkdirSync(join(projectRoot, 'dist'), { recursive: true })
    writeFileSync(join(projectRoot, 'dist', 'ignored.txt'), legacyBrand, 'utf8')
    mkdirSync(join(projectRoot, 'docs'), { recursive: true })
    writeFileSync(join(projectRoot, 'docs', 'reference.md'), `- 已退役术语：${legacyBrand}`, 'utf8')

    const fallbackOutput = await searchTrackedFiles(
      projectRoot,
      [legacyCopy, legacyHost, legacyBrand],
      async () => {
        throw new Error('Executable not found in $PATH: "rg"')
      }
    )

    expect(fallbackOutput).toContain(`src/copy.ts:1:export const legacy = "${legacyCopy}";`)
    expect(fallbackOutput).toContain(`src/copy.ts:2:export const host = "${legacyHost}";`)
    expect(fallbackOutput).toContain(`docs/reference.md:1:- 已退役术语：${legacyBrand}`)
    expect(fallbackOutput).not.toContain('dist/ignored.txt')
  })
})
