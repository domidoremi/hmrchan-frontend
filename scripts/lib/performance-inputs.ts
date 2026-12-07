import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { arch, cpus, hostname, platform, release, totalmem } from 'node:os'
import { join, relative } from 'node:path'

const SOURCE_DIRECTORIES = ['src', 'public', 'build', 'scripts']
const BUILD_ENV_KEYS = [
  'NODE_ENV',
  'VITE_CLIENT_CONTRACT_VERSION',
  'VITE_API_ENDPOINT',
  'VITE_API_URL',
  'VITE_ENABLE_CLIENT_INIT',
  'VITE_ENABLE_SCHEDULE_API',
  'VITE_ENABLE_DATA_PREFETCH',
  'VITE_DISABLE_PREVIEW_PROXY',
  'LOCAL_AUDIT_AUTO_API_BRIDGE',
  'LOCAL_PERF_FIXTURES',
] as const
const TOOL_PACKAGES = [
  'lighthouse',
  'chrome-launcher',
  'puppeteer',
  'vite',
  'vue',
  '@vue/compiler-sfc',
]

export interface PerformanceFileInput {
  path: string
  bytes: number
  sha256: string
}

export interface PerformanceInputs {
  head: string
  branch: string
  dirtyTrackedEntries: string[]
  files: PerformanceFileInput[]
}

function digest(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

function collectFiles(directory: string): string[] {
  if (lstatSync(directory).isSymbolicLink() || realpathSync(directory) !== directory) {
    throw new Error(`Performance input is linked or redirected: ${directory}`)
  }
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name)
    if (entry.isSymbolicLink() || realpathSync(file) !== file) {
      throw new Error(`Performance input is linked or redirected: ${file}`)
    }
    if (entry.isDirectory()) return collectFiles(file)
    if (!entry.isFile()) throw new Error(`Unsupported performance input: ${file}`)
    return [file]
  })
}

function hashFiles(root: string, files: string[]): PerformanceFileInput[] {
  return files.sort().map((file) => {
    const contents = readFileSync(file)
    return {
      path: relative(root, file).replaceAll('\\', '/'),
      bytes: contents.byteLength,
      sha256: digest(contents),
    }
  })
}

export function capturePerformanceBuild(directory: string): PerformanceFileInput[] {
  const root = realpathSync(directory)
  return hashFiles(root, collectFiles(root))
}

export function capturePerformanceInputs(directory = process.cwd()): PerformanceInputs {
  const root = realpathSync(directory)
  const files = SOURCE_DIRECTORIES.flatMap((name) => collectFiles(join(root, name)))
  const rootFiles = readdirSync(root, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        (/^(?:package\.json|bun\.lock|index\.html|env\.d\.ts|\.env(?:\..+)?|tsconfig.*\.json)$/.test(
          entry.name
        ) ||
          /^(?:vite|vitest|postcss|tailwind)\.config\./.test(entry.name))
    )
    .map((entry) => join(root, entry.name))
  const git = (args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10_000,
    })
  return {
    head: git(['rev-parse', 'HEAD']).trim(),
    branch: git(['branch', '--show-current']).trim(),
    dirtyTrackedEntries: git(['status', '--porcelain=v1', '-z', '--untracked-files=no', '--', '.'])
      .split('\0')
      .filter(Boolean),
    files: hashFiles(root, [...files, ...rootFiles]),
  }
}

export function getPerformanceAttribution(env: NodeJS.ProcessEnv, directory = process.cwd()) {
  const root = realpathSync(directory)
  return {
    appDirectory: root,
    scope:
      'Selected source/public/build/scripts, root build configuration and env file hashes; not a complete installed dependency closure. Env file contents are never recorded.',
    machine: {
      idSha256: digest(hostname()),
      platform: platform(),
      release: release(),
      arch: arch(),
      cpuModel: cpus()[0]?.model ?? 'unknown',
      logicalCpus: cpus().length,
      totalMemoryBytes: totalmem(),
    },
    runtime: {
      runner: process.version,
      bun: process.versions['bun'] ?? null,
      node: execFileSync('node', ['--version'], {
        cwd: root,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10_000,
      }).trim(),
      tools: Object.fromEntries(
        TOOL_PACKAGES.map((name) => {
          const manifest = join(root, 'node_modules', name, 'package.json')
          if (!existsSync(manifest)) throw new Error(`Missing performance tool ${name}`)
          return [name, (JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }).version]
        })
      ),
    },
    buildEnv: Object.fromEntries(BUILD_ENV_KEYS.map((key) => [key, env[key] ?? null])),
    cachePolicy: 'Lighthouse resets all site storage and HTTP cache before each navigation.',
    fixturePolicy: 'Fixed local read-only fixtures, design search, no API proxy or external DNS.',
  }
}
