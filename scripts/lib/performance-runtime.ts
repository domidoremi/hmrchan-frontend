import fs from 'node:fs/promises'
import type { BigIntStats } from 'node:fs'
import { createConnection } from 'node:net'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'

export interface PerformanceRuntimeSnapshot {
  chromePid?: number | null | undefined
  previewPid?: number | null | undefined
  previewPort?: number | null | undefined
  previewHost?: string | null | undefined
}

export interface PerformanceProcessProbe {
  state: 'running' | 'stopped' | 'unconfirmed'
  error?: string
}

export interface PerformancePortProbe {
  state: 'open' | 'closed' | 'unconfirmed'
  error?: string
}

export interface PerformanceRuntimeVerification {
  verified: boolean
  elapsedMs: number
  processes: (PerformanceProcessProbe & { runtime: 'chrome' | 'preview'; pid: number })[]
  previewPort?: PerformancePortProbe & { host: string; port: number }
  errors: string[]
}

interface VerificationOptions {
  timeoutMs?: number
  pollIntervalMs?: number
  probes?: {
    process?: (pid: number) => PerformanceProcessProbe | Promise<PerformanceProcessProbe>
    port?: (
      port: number,
      host: string,
      timeoutMs: number
    ) => PerformancePortProbe | Promise<PerformancePortProbe>
    now?: () => number
    sleep?: (ms: number) => Promise<unknown>
  }
}

export interface OwnedPerformanceDirectory {
  readonly path: string
}

export interface PerformanceDirectoryCleanup {
  path: string
  removed: boolean
  error?: string
}

interface DirectoryOwnership {
  parentPath: string
  parentIdentity: BigIntStats
  identity: BigIntStats
}

const ownedDirectories = new WeakMap<OwnedPerformanceDirectory, DirectoryOwnership>()
const successfulVerifications = new WeakSet<PerformanceRuntimeVerification>()

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
}

export function probePerformanceProcess(pid: number): PerformanceProcessProbe {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return { state: 'unconfirmed', error: `Invalid owned process PID: ${pid}` }
  }
  try {
    process.kill(pid, 0)
    return { state: 'running' }
  } catch (error) {
    if (errorCode(error) === 'ESRCH') return { state: 'stopped' }
    return { state: 'unconfirmed', error: errorMessage(error) }
  }
}

export function probePerformancePort(
  port: number,
  host: string,
  timeoutMs: number
): Promise<PerformancePortProbe> {
  if (!Number.isSafeInteger(port) || port <= 0 || port > 65_535 || !host) {
    return Promise.resolve({ state: 'unconfirmed', error: 'Invalid preview TCP endpoint' })
  }
  return new Promise((resolve) => {
    const socket = createConnection({ port, host })
    const finish = (result: PerformancePortProbe) => {
      socket.destroy()
      resolve(result)
    }
    socket.once('connect', () => finish({ state: 'open' }))
    socket.once('error', (error) =>
      finish(
        errorCode(error) === 'ECONNREFUSED'
          ? { state: 'closed' }
          : { state: 'unconfirmed', error: errorMessage(error) }
      )
    )
    socket.setTimeout(timeoutMs, () =>
      finish({ state: 'unconfirmed', error: 'Timed out probing preview TCP endpoint' })
    )
  })
}

export async function verifyPerformanceRuntimeStopped(
  snapshot: PerformanceRuntimeSnapshot,
  options: VerificationOptions = {}
): Promise<PerformanceRuntimeVerification> {
  const timeoutMs = options.timeoutMs ?? 2_000
  const pollIntervalMs = options.pollIntervalMs ?? 50
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw new Error('Invalid shutdown timeout')
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0) {
    throw new Error('Invalid shutdown polling interval')
  }

  const processProbe = options.probes?.process ?? probePerformanceProcess
  const portProbe = options.probes?.port ?? probePerformancePort
  const now = options.probes?.now ?? (() => performance.now())
  const wait = options.probes?.sleep ?? sleep
  const startedAt = now()
  const processTargets = [
    { runtime: 'chrome' as const, pid: snapshot.chromePid },
    { runtime: 'preview' as const, pid: snapshot.previewPid },
  ].filter((target): target is typeof target & { pid: number } => target.pid != null)

  while (true) {
    const processes = await Promise.all(
      processTargets.map(async ({ runtime, pid }) => {
        try {
          return { runtime, pid, ...(await processProbe(pid)) }
        } catch (error) {
          return { runtime, pid, state: 'unconfirmed' as const, error: errorMessage(error) }
        }
      })
    )
    let previewPort: PerformanceRuntimeVerification['previewPort']
    if (snapshot.previewPort != null) {
      const host = snapshot.previewHost ?? '127.0.0.1'
      const port = snapshot.previewPort
      try {
        const remainingMs = Math.max(1, Math.min(250, timeoutMs - (now() - startedAt)))
        previewPort = { host, port, ...(await portProbe(port, host, remainingMs)) }
      } catch (error) {
        previewPort = { host, port, state: 'unconfirmed', error: errorMessage(error) }
      }
    }

    const errors = processes.flatMap(({ runtime, pid, state, error }) =>
      state === 'stopped' ? [] : [`${runtime} PID ${pid}: ${error ?? state}`]
    )
    if (previewPort && previewPort.state !== 'closed') {
      errors.push(
        `Preview ${previewPort.host}:${previewPort.port}: ${previewPort.error ?? previewPort.state}`
      )
    }
    const result: PerformanceRuntimeVerification = {
      verified: errors.length === 0,
      elapsedMs: Math.max(0, now() - startedAt),
      processes,
      ...(previewPort ? { previewPort } : {}),
      errors,
    }
    if (result.verified) {
      successfulVerifications.add(result)
      return result
    }
    if (result.elapsedMs >= timeoutMs) return result
    await wait(Math.min(pollIntervalMs, timeoutMs - result.elapsedMs))
  }
}

function sameIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.birthtimeNs === right.birthtimeNs
}

function samePath(left: string, right: string): boolean {
  return path.relative(left, right) === ''
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}

async function inspectDirectoryAncestors(directory: string, allowMissing = false): Promise<void> {
  let current = directory
  while (true) {
    let info: BigIntStats | undefined
    try {
      info = await fs.lstat(current, { bigint: true })
    } catch (error) {
      if (!allowMissing || errorCode(error) !== 'ENOENT') throw error
    }
    if (!info) {
      const parent = path.dirname(current)
      if (samePath(parent, current))
        throw new Error(`Missing performance directory volume: ${current}`)
      current = parent
      continue
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(`Unsafe performance directory ancestor: ${current}`)
    }
    if (!samePath(current, await fs.realpath(current))) {
      throw new Error(`Performance directory ancestor changed destination: ${current}`)
    }
    const parent = path.dirname(current)
    if (samePath(parent, current)) return
    current = parent
  }
}

export async function createOwnedPerformanceDirectory(
  parentDirectory: string,
  prefix: string
): Promise<OwnedPerformanceDirectory> {
  if (!path.isAbsolute(parentDirectory))
    throw new Error('Performance directory parent must be absolute')
  if (!prefix || prefix === '.' || prefix === '..' || /[/\\:]/u.test(prefix)) {
    throw new Error('Performance directory prefix must be a single directory name')
  }
  const parentPath = path.resolve(parentDirectory)
  await inspectDirectoryAncestors(parentPath, true)
  await fs.mkdir(parentPath, { recursive: true })
  await inspectDirectoryAncestors(parentPath)
  const parentIdentity = await fs.lstat(parentPath, { bigint: true })
  const directoryPath = await fs.mkdtemp(path.join(parentPath, prefix))
  const directory: OwnedPerformanceDirectory = Object.freeze({ path: directoryPath })
  ownedDirectories.set(directory, {
    parentPath,
    parentIdentity,
    identity: await fs.lstat(directoryPath, { bigint: true }),
  })
  return directory
}

async function inspectOwnedTree(root: string, current = root): Promise<void> {
  const info = await fs.lstat(current, { bigint: true })
  if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) {
    throw new Error(`Unsafe entry in owned performance directory: ${current}`)
  }
  const resolved = await fs.realpath(current)
  if (!samePath(current, resolved) || (!samePath(root, resolved) && !isWithin(root, resolved))) {
    throw new Error(`Owned performance entry changed destination: ${current}`)
  }
  if (info.isDirectory()) {
    for (const entry of await fs.readdir(current)) {
      await inspectOwnedTree(root, path.join(current, entry))
    }
  }
}

export async function removeOwnedPerformanceDirectory(
  directory: OwnedPerformanceDirectory,
  verification: PerformanceRuntimeVerification
): Promise<PerformanceDirectoryCleanup> {
  const result: PerformanceDirectoryCleanup = { path: directory.path, removed: false }
  for (let attempt = 0; ; attempt += 1) {
    if (!verification.verified || !successfulVerifications.has(verification)) {
      return { ...result, error: 'Runtime shutdown has not been independently verified' }
    }
    const ownership = ownedDirectories.get(directory)
    if (
      !ownership ||
      !path.isAbsolute(directory.path) ||
      !isWithin(ownership.parentPath, directory.path)
    ) {
      return { ...result, error: 'Directory was not created by this performance run' }
    }

    let inspectingOwnedTree = false
    try {
      await inspectDirectoryAncestors(ownership.parentPath)
      if (
        !sameIdentity(
          ownership.parentIdentity,
          await fs.lstat(ownership.parentPath, { bigint: true })
        )
      ) {
        throw new Error('Owned performance directory parent was replaced')
      }
      let identity: BigIntStats
      try {
        identity = await fs.lstat(directory.path, { bigint: true })
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return { ...result, removed: true }
        throw error
      }
      if (!sameIdentity(ownership.identity, identity)) {
        throw new Error('Owned performance directory was replaced')
      }
      inspectingOwnedTree = true
      await inspectOwnedTree(directory.path)
      inspectingOwnedTree = false
      await inspectDirectoryAncestors(directory.path)
      if (!sameIdentity(ownership.identity, await fs.lstat(directory.path, { bigint: true }))) {
        throw new Error('Owned performance directory was replaced during inspection')
      }
      await fs.rm(directory.path, { recursive: true })
      try {
        await fs.lstat(directory.path)
        throw new Error('Owned performance directory still exists after removal')
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw error
      }
      return { ...result, removed: true }
    } catch (error) {
      const retryTreeInspection = inspectingOwnedTree && errorCode(error) === 'ENOENT'
      const retryBusy = process.platform === 'win32' && errorCode(error) === 'EBUSY'
      if ((!retryTreeInspection && !retryBusy) || attempt >= 5) {
        return { ...result, error: errorMessage(error) }
      }
      await sleep((attempt + 1) * 100)
    }
  }
}
