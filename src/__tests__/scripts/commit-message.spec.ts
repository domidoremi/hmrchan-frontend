// @vitest-environment node

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const hook = fileURLToPath(new URL('../../../.husky/commit-msg', import.meta.url))
const pages = '[CF-Pages-Skip] '

describe('commit message hook', () => {
  it.each([
    ['fix: restore playback', 0],
    [pages + 'fix(video): restore playback', 0],
    [pages + 'fix: short', 0],
    [pages + 'fix: tiny', 1],
    [pages + 'fix: ' + 'x'.repeat(101), 1],
    [pages + 'bad title' + String.fromCharCode(10) + 'fix: valid body', 1],
    ['[skip ci] fix: restore playback', 1],
  ] as const)('validates the first line of %s', (input, status) => {
    const result = spawnSync('sh', [hook, '-'], { input, encoding: 'utf8' })
    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr || result.stdout).toBe(status)
  })
})
