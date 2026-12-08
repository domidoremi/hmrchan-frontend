// @vitest-environment node

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build, type Manifest, type Plugin } from 'vite'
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
  writeFileSync(
    join(root, 'src', 'sw', 'index.ts'),
    'self.startupAssets = __SW_STARTUP_ASSETS__; self.addEventListener("install", () => {})'
  )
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
    build: { outDir, write, manifest: true },
  })
}

function readManifest(outDir: string): Manifest {
  return JSON.parse(readFileSync(join(outDir, '.vite', 'manifest.json'), 'utf8')) as Manifest
}

function mutateManifest(outDir: string, mutate: (manifest: Manifest) => void): Plugin {
  return {
    name: 'fixture-startup-manifest',
    writeBundle() {
      const manifest = readManifest(outDir)
      mutate(manifest)
      writeFileSync(join(outDir, '.vite', 'manifest.json'), JSON.stringify(manifest))
    },
  }
}

function readStartupAssets(outDir: string): string[] {
  const assets = JSON.parse(
    readFileSync(join(outDir, 'sw-startup-assets.json'), 'utf8')
  ) as string[]
  const worker = { startupAssets: [], addEventListener() {} }
  runInNewContext(readFileSync(join(outDir, 'sw.js'), 'utf8'), { self: worker })
  expect(worker.startupAssets).toEqual(assets)
  return assets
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
    expect(readStartupAssets(outDir)).toEqual([asset])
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

  it('includes selected dynamic roots and shared CSS once without following other dynamic imports', async () => {
    const root = createBuildFixture()
    const outDir = join(root, 'output')
    writeFileSync(
      join(root, 'entry.js'),
      'window.selected = () => import("./selected.js"); window.alsoSelected = () => import("./also-selected.js"); window.unselected = () => import("./unselected.js")'
    )
    writeFileSync(
      join(root, 'shared.js'),
      'import "./shared.css"; export const shared = { value: "shared" }'
    )
    writeFileSync(join(root, 'shared.css'), '.shared { color: blue }')
    writeFileSync(
      join(root, 'selected.js'),
      'import { shared } from "./shared.js"; import "./selected.css"; export const selected = shared'
    )
    writeFileSync(join(root, 'selected.css'), '.selected { color: green }')
    writeFileSync(
      join(root, 'also-selected.js'),
      'import { shared } from "./shared.js"; export const alsoSelected = shared'
    )
    writeFileSync(
      join(root, 'unselected.js'),
      'import "./unselected.css"; export default "unselected"'
    )
    writeFileSync(join(root, 'unselected.css'), '.unselected { color: red }')

    await buildFixture(root, outDir, true, [
      serviceWorkerBuildPlugin({
        startupEntries: ['selected.js', 'index.html', 'also-selected.js', 'selected.js'],
      }),
    ])

    const manifest = readManifest(outDir)
    const entry = manifest['index.html']!
    const selected = manifest['selected.js']!
    const alsoSelected = manifest['also-selected.js']!
    const unselected = manifest['unselected.js']!
    const sharedKey = selected.imports?.find((key) => alsoSelected.imports?.includes(key))
    expect(sharedKey).toBeDefined()
    const shared = manifest[sharedKey!]!
    expect(shared.css).toHaveLength(1)
    const assets = readStartupAssets(outDir)
    const expected = [entry, selected, alsoSelected, shared].flatMap((chunk) => [
      chunk.file,
      ...(chunk.css ?? []),
    ])
    expect(assets).toEqual([...new Set(expected.map((file) => `/${file}`))].sort())
    expect(assets.filter((file) => file === `/${shared.css![0]}`)).toHaveLength(1)
    for (const file of [unselected.file, ...(unselected.css ?? [])]) {
      expect(assets).not.toContain(`/${file}`)
    }
  })

  it('fails when a declared startup root is absent from the manifest', async () => {
    const root = createBuildFixture()
    await expect(
      buildFixture(root, join(root, 'output'), true, [
        serviceWorkerBuildPlugin({ startupEntries: ['missing-root.js'] }),
      ])
    ).rejects.toThrow('Startup manifest entry missing: missing-root.js')
  })

  it('fails when a static startup dependency is absent from the manifest', async () => {
    const root = createBuildFixture()
    const outDir = join(root, 'output')
    await expect(
      buildFixture(root, outDir, true, [
        serviceWorkerBuildPlugin(),
        mutateManifest(outDir, (manifest) => {
          manifest['index.html']!.imports = ['missing-dependency.js']
        }),
      ])
    ).rejects.toThrow('Startup manifest entry missing: missing-dependency.js')
  })

  it.each(['chunk', 'CSS'] as const)('fails when a startup %s output is absent', async (kind) => {
    const root = createBuildFixture()
    const outDir = join(root, 'output')
    const missingFile = kind === 'chunk' ? 'assets/missing.js' : 'assets/missing.css'
    await expect(
      buildFixture(root, outDir, true, [
        serviceWorkerBuildPlugin(),
        mutateManifest(outDir, (manifest) => {
          if (kind === 'chunk') manifest['index.html']!.file = missingFile
          else manifest['index.html']!.css = [missingFile]
        }),
      ])
    ).rejects.toThrow(`Startup asset missing: ${missingFile}`)
  })
})
