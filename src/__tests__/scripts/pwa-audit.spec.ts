import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import pwaAudit from '../../../scripts/audit/pwa'

const fs = vi.hoisted(() => ({
  readFile: vi.fn(),
  existsSync: vi.fn(),
  statSync: vi.fn(),
}))

vi.mock('fs/promises', () => ({ readFile: fs.readFile }))
vi.mock('fs', () => ({ existsSync: fs.existsSync, statSync: fs.statSync }))

const projectRoot = resolve('pwa-test')
const manifestFile = join(projectRoot, 'public/manifest.json')
const iconDirectory = join(projectRoot, 'public/icons')
const iconFile = join(projectRoot, 'public/icons/app.png')
const touchIconFile = join(projectRoot, 'public/icons/touch.png')
const previewFile = join(projectRoot, 'public/screenshots/home mobile.png')
const touchIconLink = '<link rel="apple-touch-icon" href="/icons/touch.png">'
const manifest = {
  name: 'App',
  short_name: 'App',
  start_url: '/',
  display: 'standalone',
  icons: [{ src: '/icons/app.png' }],
}

function audit(overrides: Record<string, unknown> = {}, touchIcon = touchIconLink) {
  const index = `<link rel="manifest"><meta name="theme-color">${touchIcon}`
  fs.readFile.mockImplementation((file: string) => {
    if (file === manifestFile) return JSON.stringify({ ...manifest, ...overrides })
    return file.endsWith('index.html') ? index : 'serviceWorkerBuildPlugin'
  })
  return pwaAudit.run({ projectRoot, fix: false, verbose: false })
}

describe('PWA installation assets', () => {
  beforeEach(() => {
    fs.existsSync.mockReturnValue(true)
    fs.statSync.mockImplementation((file: string) => {
      if (file === iconDirectory) return { isFile: () => false }
      if (file === previewFile || file === touchIconFile) return { isFile: () => true }
      return undefined
    })
  })

  it('warns about a missing local screenshot without flagging present or remote ones', async () => {
    const result = await audit({
      screenshots: [
        { src: 'screenshots/home%20mobile.png?rev=1' },
        { src: '/screenshots/missing.png' },
        { src: 'https://cdn.example.org/screenshot.png' },
      ],
    })

    expect(result.status).toBe('warn')
    expect(result.issues).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message: expect.stringContaining('/screenshots/missing.png'),
        rule: 'pwa-screenshots',
      }),
    ])
  })

  it('passes when optional screenshots are absent', async () => {
    await expect(audit()).resolves.toMatchObject({ status: 'pass', issues: [] })
  })

  it('still fails when a declared app icon is missing', async () => {
    fs.existsSync.mockImplementation((file: string) => file !== iconFile)

    await expect(audit()).resolves.toMatchObject({
      status: 'fail',
      issues: [{ severity: 'error', rule: 'pwa-icons' }],
    })
  })

  it('accepts a relative Apple touch icon URL with a revision query', async () => {
    await expect(
      audit({}, '<link HREF=icons/touch.png?rev=2 REL=APPLE-TOUCH-ICON>')
    ).resolves.toMatchObject({
      status: 'pass',
      issues: [],
    })
  })

  it('reports a missing second Apple touch icon even when the first one exists', async () => {
    const missingHref = '/icons/touch-152.png'
    const links = `${touchIconLink}<link rel="apple-touch-icon" sizes="152x152" href="${missingHref}">`

    await expect(audit({}, links)).resolves.toMatchObject({
      status: 'fail',
      issues: [
        {
          severity: 'error',
          rule: 'pwa-html',
          message: expect.stringContaining(missingHref),
        },
      ],
    })
  })

  it.each([
    ['commented-out link', `<!-- ${touchIconLink} -->`],
    ['link without an href', '<link rel="apple-touch-icon">'],
    ['blank href', '<link rel="apple-touch-icon" href=" ">'],
    ['missing file', '<link rel="apple-touch-icon" href="/icons/missing.png">'],
    ['directory', '<link rel="apple-touch-icon" href="/icons">'],
  ])('fails when the Apple touch icon has a %s', async (_, touchIcon) => {
    await expect(audit({}, touchIcon)).resolves.toMatchObject({
      status: 'fail',
      issues: [
        {
          severity: 'error',
          rule: 'pwa-html',
          message: expect.stringContaining('Apple touch icon'),
        },
      ],
    })
  })
})
