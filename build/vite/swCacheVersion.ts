import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { readGitMetadata } from './gitMetadata.ts'

function getGitHash(projectRoot: string): string {
  try {
    return readGitMetadata(['rev-parse', '--short', 'HEAD'], projectRoot)
  } catch {
    return Date.now().toString(36).slice(-7)
  }
}

function getGitCommitCount(projectRoot: string): string {
  try {
    return readGitMetadata(['rev-list', '--count', 'HEAD'], projectRoot)
  } catch {
    return '0'
  }
}

export function getSwCacheVersion(projectRoot = process.cwd()): string {
  const packageJsonPath = resolve(projectRoot, 'package.json')
  const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as {
    version?: string
  }

  const version = (pkg.version || '0.0.0').replace(/\./g, '-')
  const hash = getGitHash(projectRoot)
  const buildNum = getGitCommitCount(projectRoot)

  return `v${version}-${hash}-b${buildNum}`
}
