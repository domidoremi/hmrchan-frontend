import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

export function readGitMetadata(args: string[], projectRoot: string): string {
  return execFileSync('git', args, {
    cwd: resolve(projectRoot),
    encoding: 'utf8',
    timeout: 2_000,
    maxBuffer: 16 * 1024,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
}

export function getBuildHash(projectRoot = process.cwd()): string {
  try {
    return readGitMetadata(['rev-parse', '--short', 'HEAD'], projectRoot)
  } catch {
    return 'unknown'
  }
}
