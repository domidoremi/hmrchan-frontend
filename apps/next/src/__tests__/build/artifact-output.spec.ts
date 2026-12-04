// @vitest-environment node

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { build, type Plugin } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import { serviceWorkerBuildPlugin } from '../../../build/vite/plugins/serviceWorkerBuild'
import { sriPlugin } from '../../../build/vite/plugins/sri'
import { staticPrerenderPlugin } from '../../../build/vite/plugins/staticPrerender'

const fixtures: string[] = []
const shell =
  '<!doctype html><html><head><title>Fixture</title></head><body><div id="app-root"></div><script type="module" src="/entry.js"></script></body></html>'

function createBuildFixture() {
  const root = mkdtempSync(join(tmpdir(), 'hmrchan-vite-artifacts-'))
  fixtures.push(root)
  mkdirSync(join(root, 'src', 'sw'), { recursive: true })
  writeFileSync(join(root, 'index.html'), shell)
  writeFileSync(join(root, 'entry.js'), 'console.log("app fixture")')
  writeFileSync(join(root, 'src', 'sw', 'index.ts'), 'self.addEventListener("install", () => {})')
  writeFileSync(join(root, 'package.json'), '{"version":"0.0.0"}')
  return root
}

function buildFixture(root: string, outDir: string, write: boolean, plugins: Plugin[]) {
  return build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'silent',
    plugins,
    build: { outDir, write },
  })
}

afterEach(() => {
  for (const root of fixtures.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('Vite build artifact plugins', () => {
  it('does not write a service worker during an in-memory build', async () => {
    const root = createBuildFixture()
    const outDir = join(root, 'output')

    await buildFixture(root, outDir, false, [serviceWorkerBuildPlugin()])

    expect(existsSync(outDir)).toBe(false)
  })

  it('leaves existing output HTML unchanged during an in-memory build', async () => {
    const root = createBuildFixture()
    const outDir = join(root, 'output')
    const existingHtml = '<script type="module" src="/assets/old.js"></script>'
    mkdirSync(join(outDir, 'assets'), { recursive: true })
    writeFileSync(join(outDir, 'assets', 'old.js'), 'console.log("previous build")')
    writeFileSync(join(outDir, 'index.html'), existingHtml)

    await buildFixture(root, outDir, false, [sriPlugin({ verbose: false })])

    expect(readFileSync(join(outDir, 'index.html'), 'utf8')).toBe(existingHtml)
  })

  it('writes the service worker, prerendered HTML, and SRI under the configured root', async () => {
    const root = createBuildFixture()
    const relativeOutput = basename(root)
    const outDir = join(root, relativeOutput)
    // If a plugin resolves the path against the caller directory, it must not find real output.
    expect(existsSync(resolve(relativeOutput))).toBe(false)

    await buildFixture(root, relativeOutput, true, [
      serviceWorkerBuildPlugin(),
      sriPlugin({ verbose: false }),
      staticPrerenderPlugin(),
    ])

    expect(readFileSync(join(outDir, 'sw.js'), 'utf8')).toContain('install')
    const index = readFileSync(join(outDir, 'index.html'), 'utf8')
    const asset = /src="(\/assets\/[^"]+\.js)"/.exec(index)?.[1]
    if (!asset) throw new Error('Vite did not emit an executable asset in the fixture HTML')
    const hash = createHash('sha384')
      .update(readFileSync(join(outDir, asset.slice(1))))
      .digest('base64')
    expect.soft(index).toContain(`integrity="sha384-${hash}"`)

    const explore = join(outDir, 'explore.html')
    expect.soft(existsSync(explore)).toBe(true)
    if (existsSync(explore)) {
      expect(readFileSync(explore, 'utf8')).toContain(`integrity="sha384-${hash}"`)
    }
    expect.soft(existsSync(join(outDir, '404', 'index.html'))).toBe(true)
  })
})
