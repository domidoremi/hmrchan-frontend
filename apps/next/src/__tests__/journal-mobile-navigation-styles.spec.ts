import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

function mobileRule(source: string, media: string, selector: string): string {
  const mobileStyles = source.slice(source.indexOf(media))
  const start = mobileStyles.indexOf(`${selector} {`)
  expect(start).toBeGreaterThanOrEqual(0)
  return mobileStyles.slice(start, mobileStyles.indexOf('}', start) + 1)
}

function layer(rule: string): number {
  expect(rule).toContain('position: fixed;')
  const value = Number(rule.match(/\bz-index:\s*(-?\d+)\s*;/)?.[1])
  expect(Number.isFinite(value)).toBe(true)
  return value
}

describe('journal mobile navigation styles', () => {
  it('keeps the preview dock below the more menu and primary navigation', () => {
    const archive = readFileSync(
      resolve(process.cwd(), 'src/features/journal/styles/archive.css'),
      'utf8'
    )
    const chrome = readFileSync(
      resolve(process.cwd(), 'src/features/journal/styles/idol-chrome.css'),
      'utf8'
    )
    const preview = mobileRule(
      archive,
      '@media (max-width: 580px)',
      '.site-body .journal-shell .archive-selection-dock'
    )
    const menu = mobileRule(chrome, '@media (max-width: 59rem)', '#app .edition-archive .idol-menu')
    const navigation = mobileRule(
      chrome,
      '@media (max-width: 59rem)',
      '#app .edition-archive .idol-dock'
    )

    expect(layer(preview)).toBeLessThan(layer(menu))
    expect(layer(menu)).toBeLessThan(layer(navigation))
  })
})
