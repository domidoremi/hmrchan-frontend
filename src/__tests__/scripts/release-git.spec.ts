// @vitest-environment node

import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { resolveChangedGitFiles } from '../../../scripts/lib/release-git.js'

describe('release Git evidence', () => {
  it('collects app-relative committed, staged, unstaged, and untracked paths', () => {
    const repositoryDir = mkdtempSync(path.join(os.tmpdir(), 'release-git-'))
    const appDir = path.join(repositoryDir, 'apps', 'next')
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: repositoryDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    const write = (relativePath: string, content: string) => {
      const filePath = path.join(repositoryDir, relativePath)
      mkdirSync(path.dirname(filePath), { recursive: true })
      writeFileSync(filePath, content, 'utf8')
    }

    try {
      git('init', '--initial-branch=main')
      appendFileSync(
        path.join(repositoryDir, '.git', 'config'),
        [
          '',
          '[user]',
          '  name = Release fixture',
          '  email = release-fixture@example.invalid',
          '[commit]',
          '  gpgsign = false',
          '[core]',
          '  longpaths = true',
          '  autocrlf = false',
          `  hooksPath = ${JSON.stringify(path.join(repositoryDir, 'fixture-hooks'))}`,
          '',
        ].join('\n'),
        'utf8'
      )
      for (const filePath of [
        'src/views/MainPage.vue',
        'apps/next/src/views/NextPage.vue',
        'apps/next/src/api/profile.ts',
        'apps/next/src/stores/session.ts',
      ]) {
        write(filePath, 'baseline\n')
      }
      git('add', '.')
      git('commit', '-m', 'fixture baseline')

      write('src/views/MainPage.vue', 'committed main change\n')
      write('apps/next/src/views/NextPage.vue', 'committed next change\n')
      git('add', '.')
      git('commit', '-m', 'fixture changes')

      write('src/api/main.ts', 'staged main change\n')
      write('apps/next/src/api/profile.ts', 'staged next change\n')
      git('add', '.')
      write('apps/next/src/stores/session.ts', 'unstaged next change\n')
      write('src/views/MainUntracked.vue', 'untracked main change\n')
      write('apps/next/src/views/图层 0.vue', 'untracked next change\n')

      expect(
        resolveChangedGitFiles({ cwd: appDir, diffRange: 'HEAD~1..HEAD', requireValidRange: true })
      ).toEqual([
        'src/api/profile.ts',
        'src/stores/session.ts',
        'src/views/NextPage.vue',
        'src/views/图层 0.vue',
      ])
    } finally {
      rmSync(repositoryDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    }
  })
})
