#!/usr/bin/env node

import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT_DIR = process.cwd()
const args = new Set(process.argv.slice(2))
const dryRun = args.has('--dry-run')

const STATIC_TARGETS = [
  'dist',
  'dist-ssr',
  '.vite',
  '.eslintcache',
  '.stylelintcache',
  '.prettiercache',
  path.join('.wrangler', 'tmp'),
  path.join('node_modules', '.vite'),
  '.tsbuildinfo',
]

async function resolveTarget(rootPath, relativePath) {
  const absolutePath = path.resolve(rootPath, relativePath)
  try {
    const resolvedPath = await fs.realpath(absolutePath)
    const relativeResolvedPath = path.relative(rootPath, resolvedPath)
    if (
      !relativeResolvedPath ||
      relativeResolvedPath === '..' ||
      relativeResolvedPath.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativeResolvedPath)
    ) {
      throw new Error(`Refusing to clean a target outside the project: ${relativePath}`)
    }
    return { relativePath, absolutePath }
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function collectTargets() {
  const rootPath = await fs.realpath(ROOT_DIR)
  const targets = []
  // Validate every target before removing any. Reports, local state and source
  // documents are deliberately excluded from this reproducible-cache whitelist.
  for (const relativePath of STATIC_TARGETS) {
    const target = await resolveTarget(rootPath, relativePath)
    if (target) targets.push(target)
  }

  return targets.sort((left, right) => left.relativePath.localeCompare(right.relativePath))
}

async function removeTargets(targets) {
  for (const { relativePath, absolutePath } of targets) {
    if (dryRun) {
      console.log(`would remove ${relativePath}`)
      continue
    }

    await fs.rm(absolutePath, { recursive: true, force: true })
    console.log(`removed ${relativePath}`)
  }
}

async function main() {
  const targets = await collectTargets()

  if (targets.length === 0) {
    console.log('no cleanup targets found')
    return
  }

  await removeTargets(targets)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
