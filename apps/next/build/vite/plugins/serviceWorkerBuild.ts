import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { build, type Manifest, type Plugin, type ResolvedConfig } from 'vite'
import { getSwCacheVersion } from '../swCacheVersion.ts'

interface ServiceWorkerBuildPluginOptions {
  entry?: string
  outputFile?: string
  startupEntries?: readonly string[]
}

function readStartupAssets(config: ResolvedConfig, entries: readonly string[]): string[] {
  if (!config.build.manifest) {
    throw new Error('Service worker startup precache requires build.manifest')
  }

  const outDir = resolve(config.root, config.build.outDir)
  const manifestFile =
    typeof config.build.manifest === 'string' ? config.build.manifest : '.vite/manifest.json'
  const manifest = JSON.parse(readFileSync(resolve(outDir, manifestFile), 'utf8')) as Manifest
  const visited = new Set<string>()
  const assets = new Set<string>()

  function visit(entry: string): void {
    if (visited.has(entry)) return
    const chunk = manifest[entry]
    if (!chunk) throw new Error(`Startup manifest entry missing: ${entry}`)
    visited.add(entry)
    assets.add(chunk.file)
    for (const css of chunk.css ?? []) assets.add(css)
    for (const dependency of chunk.imports ?? []) visit(dependency)
  }

  for (const entry of entries) visit(entry)

  return [...assets]
    .map((asset) => {
      const absolutePath = resolve(outDir, asset)
      const outputPath = relative(outDir, absolutePath)
      if (outputPath === '..' || outputPath.startsWith(`..${sep}`) || isAbsolute(outputPath)) {
        throw new Error(`Startup asset outside output directory: ${asset}`)
      }
      if (!statSync(absolutePath, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`Startup asset missing: ${asset}`)
      }
      return `/${outputPath.split(sep).join('/')}`
    })
    .sort()
}

export function serviceWorkerBuildPlugin(options: ServiceWorkerBuildPluginOptions = {}): Plugin {
  let config: ResolvedConfig

  return {
    name: 'vite-plugin-service-worker-build',
    apply: 'build',
    configResolved(resolvedConfig) {
      config = resolvedConfig
    },
    async closeBundle() {
      if (!config.build.write) return

      const root = config.root
      const swEntry = resolve(root, options.entry ?? 'src/sw/index.ts')
      const outputFile = options.outputFile ?? 'sw.js'
      const swCacheVersion = getSwCacheVersion(root)
      const startupAssets = readStartupAssets(config, options.startupEntries ?? ['index.html'])

      await build({
        configFile: false,
        root,
        publicDir: false,
        ...(config.logLevel !== undefined ? { logLevel: config.logLevel } : {}),
        mode: config.mode,
        resolve: {
          alias: config.resolve.alias,
        },
        define: {
          __SW_CACHE_VERSION__: JSON.stringify(swCacheVersion),
          __SW_STARTUP_ASSETS__: JSON.stringify(startupAssets),
          __BUILD_HASH__: JSON.stringify(''),
          __BUILD_TIME__: JSON.stringify(''),
          __PROD__: true,
          __DEV__: false,
        },
        build: {
          target: config.build.target,
          outDir: config.build.outDir,
          emptyOutDir: false,
          sourcemap: config.build.sourcemap,
          minify: config.build.minify,
          cssCodeSplit: false,
          reportCompressedSize: false,
          lib: {
            entry: swEntry,
            name: 'HmrchanServiceWorker',
            formats: ['iife'],
            fileName: () => 'sw',
          },
          rollupOptions: {
            output: {
              entryFileNames: outputFile,
              extend: false,
            },
          },
        },
      })
      writeFileSync(
        resolve(root, config.build.outDir, 'sw-startup-assets.json'),
        `${JSON.stringify(startupAssets, null, 2)}\n`,
        'utf8'
      )
    },
  }
}
