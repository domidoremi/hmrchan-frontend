// @vitest-environment node

import fs from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createOwnedPerformanceDirectory,
  probePerformancePort,
  probePerformanceProcess,
  removeOwnedPerformanceDirectory,
  verifyPerformanceRuntimeStopped,
  type PerformancePortProbe,
  type PerformanceProcessProbe,
} from '../../../scripts/lib/performance-runtime.ts'

const roots: string[] = []
const fixtureParent = fileURLToPath(new URL('../../../.codex-temp/', import.meta.url))

async function fixture() {
  await fs.mkdir(fixtureParent, { recursive: true })
  const root = await fs.mkdtemp(path.join(fixtureParent, 'performance-runtime-'))
  roots.push(root)
  return root
}

function verificationOptions(processProbe: () => PerformanceProcessProbe) {
  let now = 0
  return {
    timeoutMs: 100,
    pollIntervalMs: 25,
    probes: {
      process: processProbe,
      port: vi.fn<() => PerformancePortProbe>(() => ({ state: 'closed' })),
      now: () => now,
      sleep: async (ms: number) => {
        now += ms
      },
    },
  }
}

async function safeVerification() {
  return verifyPerformanceRuntimeStopped(
    { chromePid: 101, previewPid: 102, previewPort: 4173 },
    verificationOptions(() => ({ state: 'stopped' }))
  )
}

afterEach(async () => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true })
})

describe('performance runtime shutdown verification', () => {
  it('permits cleanup after a build failure when no runtime was started', async () => {
    const processProbe = vi.fn(() => ({ state: 'running' as const }))
    const options = verificationOptions(processProbe)

    const verification = await verifyPerformanceRuntimeStopped(
      { chromePid: null, previewPid: undefined, previewPort: null },
      options
    )

    expect(verification.verified).toBe(true)
    expect(verification.processes).toEqual([])
    expect(verification.previewPort).toBeUndefined()
    expect(processProbe).not.toHaveBeenCalled()
    expect(options.probes.port).not.toHaveBeenCalled()
  })

  it('checks captured PIDs and preview TCP endpoint independently of stop return values', async () => {
    const stop = vi.fn().mockResolvedValue(undefined)
    await stop()
    const processProbe = vi.fn(() => ({ state: 'stopped' as const }))
    const options = verificationOptions(processProbe)
    const verification = await verifyPerformanceRuntimeStopped(
      { chromePid: 101, previewPid: 102, previewPort: 4173 },
      options
    )

    expect(verification.verified).toBe(true)
    expect(verification.processes).toEqual([
      { runtime: 'chrome', pid: 101, state: 'stopped' },
      { runtime: 'preview', pid: 102, state: 'stopped' },
    ])
    expect(processProbe.mock.calls).toEqual([[101], [102]])
    expect(options.probes.port).toHaveBeenCalledWith(4173, '127.0.0.1', 100)
  })

  it('waits for a process to exit within a bounded interval', async () => {
    const processProbe = vi
      .fn<() => PerformanceProcessProbe>()
      .mockReturnValueOnce({ state: 'running' })
      .mockReturnValue({ state: 'stopped' })
    const verification = await verifyPerformanceRuntimeStopped(
      { chromePid: 101 },
      verificationOptions(processProbe)
    )

    expect(verification.verified).toBe(true)
    expect(verification.elapsedMs).toBe(25)
    expect(processProbe).toHaveBeenCalledTimes(2)
  })

  it('reports a still-running process after the deadline', async () => {
    const processProbe = vi.fn(() => ({ state: 'running' as const }))
    const verification = await verifyPerformanceRuntimeStopped(
      { previewPid: 102 },
      verificationOptions(processProbe)
    )

    expect(verification.verified).toBe(false)
    expect(verification.elapsedMs).toBe(100)
    expect(verification.errors).toEqual(['preview PID 102: running'])
    expect(processProbe).toHaveBeenCalledTimes(5)
  })

  it('refuses success when the root PIDs exited but the preview port remains open', async () => {
    const options = verificationOptions(() => ({ state: 'stopped' }))
    options.probes.port.mockReturnValue({ state: 'open' })
    const verification = await verifyPerformanceRuntimeStopped(
      { previewPid: 102, previewPort: 4173 },
      options
    )

    expect(verification.verified).toBe(false)
    expect(verification.previewPort?.state).toBe('open')
    expect(verification.errors).toEqual(['Preview 127.0.0.1:4173: open'])
  })

  it('preserves an unconfirmed result when a probe fails', async () => {
    const verification = await verifyPerformanceRuntimeStopped(
      { chromePid: 101 },
      verificationOptions(() => {
        throw new Error('Probe unavailable')
      })
    )

    expect(verification.verified).toBe(false)
    expect(verification.processes[0]?.state).toBe('unconfirmed')
    expect(verification.errors).toEqual(['chrome PID 101: Probe unavailable'])
  })

  it('accepts only ESRCH as proof that a process is absent and never sends a termination signal', () => {
    const kill = vi.spyOn(process, 'kill')
    for (const code of ['EPERM', 'EACCES', 'UNKNOWN']) {
      kill.mockImplementationOnce(() => {
        throw Object.assign(new Error(code), { code })
      })
      expect(probePerformanceProcess(101)).toEqual({ state: 'unconfirmed', error: code })
    }
    kill.mockImplementationOnce(() => {
      throw Object.assign(new Error('missing'), { code: 'ESRCH' })
    })
    expect(probePerformanceProcess(101)).toEqual({ state: 'stopped' })
    expect(kill.mock.calls).toEqual(Array.from({ length: 4 }, () => [101, 0]))
  })

  it('does not probe invalid process identifiers', () => {
    const kill = vi.spyOn(process, 'kill')
    for (const pid of [0, -1, Number.NaN, 1.5]) {
      expect(probePerformanceProcess(pid).state).toBe('unconfirmed')
    }
    expect(kill).not.toHaveBeenCalled()
  })

  it('observes an actual preview TCP listener and confirms its closure', async () => {
    const server = createServer((socket) => socket.end())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing TCP fixture port')
    try {
      expect(await probePerformancePort(address.port, '127.0.0.1', 100)).toEqual({ state: 'open' })
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }

    expect(await probePerformancePort(address.port, '127.0.0.1', 100)).toEqual({ state: 'closed' })
  })
})

describe('owned performance directory cleanup', () => {
  it('removes a fresh owned directory including hidden entries after verified shutdown', async () => {
    const root = await fixture()
    const directory = await createOwnedPerformanceDirectory(root, 'profile-')
    await fs.mkdir(path.join(directory.path, '.cache'))
    await fs.writeFile(path.join(directory.path, '.cache', 'entry'), 'disposable', 'utf8')
    await fs.writeFile(path.join(root, 'retained.txt'), 'retained', 'utf8')

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result).toEqual({ path: directory.path, removed: true })
    await expect(fs.lstat(directory.path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(path.join(root, 'retained.txt'), 'utf8')).toBe('retained')
  })

  it.runIf(process.platform === 'win32')(
    'retries a Windows directory lock that is released after removal begins',
    async () => {
      const root = await fixture()
      const directory = await createOwnedPerformanceDirectory(root, 'profile-')
      await fs.writeFile(path.join(directory.path, 'entry'), 'disposable', 'utf8')
      await fs.writeFile(path.join(root, 'retained.txt'), 'retained', 'utf8')
      const holder = spawn(
        process.execPath,
        ['-e', 'process.stdout.write("ready"); process.stdin.resume()'],
        { cwd: directory.path, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      )
      const closed = new Promise<void>((resolve) => holder.once('close', () => resolve()))
      let readyTimer: ReturnType<typeof setTimeout> | undefined
      let releaseTimer: ReturnType<typeof setTimeout> | undefined
      try {
        await new Promise<void>((resolve, reject) => {
          holder.once('error', reject)
          holder.once('close', () => reject(new Error('Lock holder exited before readiness')))
          holder.stdout.once('data', () => resolve())
          readyTimer = setTimeout(() => reject(new Error('Lock holder startup timed out')), 2_000)
        })
        clearTimeout(readyTimer)
        const remove = fs.rm.bind(fs)
        let firstFailure: unknown
        const removeAttempt = vi.spyOn(fs, 'rm').mockImplementationOnce(async (target, options) => {
          try {
            await remove(target, options)
          } catch (error) {
            firstFailure = error
            holder.stdin.end()
            await Promise.race([
              closed,
              new Promise<never>((_, reject) => {
                releaseTimer = setTimeout(
                  () => reject(new Error('Lock holder exit timed out')),
                  2_000
                )
              }),
            ])
            clearTimeout(releaseTimer)
            throw error
          }
        })

        const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

        expect(firstFailure).toMatchObject({ code: 'EBUSY' })
        expect(removeAttempt).toHaveBeenCalledTimes(2)
        expect(result).toEqual({ path: directory.path, removed: true })
        await expect(fs.lstat(directory.path)).rejects.toMatchObject({ code: 'ENOENT' })
        expect(await fs.readFile(path.join(root, 'retained.txt'), 'utf8')).toBe('retained')
      } finally {
        clearTimeout(readyTimer)
        clearTimeout(releaseTimer)
        if (!holder.stdin.writableEnded) holder.stdin.end()
        if (holder.pid && holder.exitCode === null) holder.kill()
        await closed
      }
    }
  )

  it('retries a file disappearing between tree lstat and realpath', async () => {
    const root = await fixture()
    const directory = await createOwnedPerformanceDirectory(root, 'profile-')
    const lockfile = path.join(directory.path, 'lockfile')
    await fs.writeFile(lockfile, 'disposable', 'utf8')
    await fs.writeFile(path.join(root, 'retained.txt'), 'retained', 'utf8')
    const inspected = vi.spyOn(fs, 'lstat')
    const realpath = fs.realpath.bind(fs)
    let disappeared = false
    vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
      if (args[0] === lockfile) {
        expect(inspected).toHaveBeenCalledWith(lockfile, { bigint: true })
        await fs.unlink(lockfile)
        disappeared = true
      }
      return realpath(...args)
    })

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(disappeared).toBe(true)
    expect(result).toEqual({ path: directory.path, removed: true })
    await expect(fs.lstat(directory.path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(path.join(root, 'retained.txt'), 'utf8')).toBe('retained')
  })

  it('preserves a replacement introduced after a tree entry disappears', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    const lockfile = path.join(directory.path, 'lockfile')
    await fs.writeFile(lockfile, 'disposable', 'utf8')
    await fs.writeFile(path.join(directory.path, 'owned.txt'), 'owned', 'utf8')
    const realpath = fs.realpath.bind(fs)
    vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
      if (args[0] === lockfile) {
        await fs.unlink(lockfile)
        await fs.rename(directory.path, `${directory.path}-original`)
        await fs.mkdir(directory.path)
        await fs.writeFile(path.join(directory.path, 'retained.txt'), 'replacement', 'utf8')
      }
      return realpath(...args)
    })
    const remove = vi.spyOn(fs, 'rm')

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result.removed).toBe(false)
    expect(result.error).toContain('was replaced')
    expect(remove).not.toHaveBeenCalled()
    expect(await fs.readFile(path.join(directory.path, 'retained.txt'), 'utf8')).toBe('replacement')
    expect(await fs.readFile(path.join(`${directory.path}-original`, 'owned.txt'), 'utf8')).toBe(
      'owned'
    )
  })

  it('preserves a link introduced after a tree entry disappears', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    const outside = await fixture()
    const lockfile = path.join(directory.path, 'lockfile')
    await fs.writeFile(lockfile, 'disposable', 'utf8')
    await fs.writeFile(path.join(outside, 'retained.txt'), 'retained', 'utf8')
    await fs.writeFile(path.join(directory.path, 'owned.txt'), 'owned', 'utf8')
    const realpath = fs.realpath.bind(fs)
    vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
      if (args[0] === lockfile) {
        await fs.unlink(lockfile)
        await fs.symlink(
          outside,
          path.join(directory.path, '.linked-cache'),
          process.platform === 'win32' ? 'junction' : 'dir'
        )
      }
      return realpath(...args)
    })
    const remove = vi.spyOn(fs, 'rm')

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result.removed).toBe(false)
    expect(result.error).toContain('Unsafe entry')
    expect(remove).not.toHaveBeenCalled()
    expect(await fs.readFile(path.join(outside, 'retained.txt'), 'utf8')).toBe('retained')
    expect(await fs.readFile(path.join(directory.path, 'owned.txt'), 'utf8')).toBe('owned')
  })

  it('bounds retries when tree entries keep disappearing', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    const lockfile = path.join(directory.path, 'lockfile')
    await fs.writeFile(lockfile, 'disposable', 'utf8')
    const realpath = fs.realpath.bind(fs)
    let disappeared = 0
    vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
      if (args[0] !== lockfile) return realpath(...args)
      await fs.unlink(lockfile)
      disappeared += 1
      try {
        return await realpath(...args)
      } finally {
        await fs.writeFile(lockfile, 'disposable', 'utf8')
      }
    })
    const remove = vi.spyOn(fs, 'rm')

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result.removed).toBe(false)
    expect(result.error).toContain('ENOENT')
    expect(disappeared).toBe(6)
    expect(remove).not.toHaveBeenCalled()
    expect(await fs.readFile(lockfile, 'utf8')).toBe('disposable')
  })

  it('returns an ENOENT removal failure without retrying or claiming removal', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    const remove = vi
      .spyOn(fs, 'rm')
      .mockRejectedValue(
        Object.assign(new Error('unrelated entry disappeared'), { code: 'ENOENT' })
      )

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result).toEqual({
      path: directory.path,
      removed: false,
      error: 'unrelated entry disappeared',
    })
    expect(remove).toHaveBeenCalledOnce()
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })

  it('preserves the directory when a process or port remains unsafe', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'build-')
    const verification = await verifyPerformanceRuntimeStopped(
      { chromePid: 101 },
      { ...verificationOptions(() => ({ state: 'running' })), timeoutMs: 0 }
    )

    const result = await removeOwnedPerformanceDirectory(directory, verification)

    expect(result.removed).toBe(false)
    expect(result.error).toContain('shutdown has not been independently verified')
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })

  it('rejects arbitrary paths and reconstructed ownership handles', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'build-')

    const result = await removeOwnedPerformanceDirectory(
      { path: directory.path },
      await safeVerification()
    )

    expect(result.removed).toBe(false)
    expect(result.error).toContain('not created by this performance run')
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })

  it('rejects a reconstructed shutdown receipt even when its verified flag is true', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'build-')
    const verification = await safeVerification()

    const result = await removeOwnedPerformanceDirectory(directory, { ...verification })

    expect(result.removed).toBe(false)
    expect(result.error).toContain('shutdown has not been independently verified')
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })

  it('rejects a linked parent before creating directories outside the owned tree', async () => {
    const root = await fixture()
    const outside = await fixture()
    const linked = path.join(root, 'linked')
    await fs.symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir')

    await expect(
      createOwnedPerformanceDirectory(path.join(linked, 'must-not-create'), 'build-')
    ).rejects.toThrow('Unsafe performance directory ancestor')
    expect(await fs.readdir(outside)).toEqual([])
  })

  it('rejects hidden external junctions before removing any owned contents', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    const outside = await fixture()
    await fs.writeFile(path.join(outside, 'retained.txt'), 'retained', 'utf8')
    await fs.writeFile(path.join(directory.path, 'owned.txt'), 'owned', 'utf8')
    await fs.symlink(
      outside,
      path.join(directory.path, '.linked-cache'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result.removed).toBe(false)
    expect(result.error).toContain('Unsafe entry')
    expect(await fs.readFile(path.join(outside, 'retained.txt'), 'utf8')).toBe('retained')
    expect(await fs.readFile(path.join(directory.path, 'owned.txt'), 'utf8')).toBe('owned')
  })

  it('preserves a replacement at the owned directory path', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'build-')
    await fs.rename(directory.path, `${directory.path}-original`)
    await fs.mkdir(directory.path)
    await fs.writeFile(path.join(directory.path, 'retained.txt'), 'replacement', 'utf8')

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result.removed).toBe(false)
    expect(result.error).toContain('was replaced')
    expect(await fs.readFile(path.join(directory.path, 'retained.txt'), 'utf8')).toBe('replacement')
  })

  it('preserves a directory whose parent was redirected to a junction', async () => {
    const root = await fixture()
    const parent = path.join(root, 'parent')
    const directory = await createOwnedPerformanceDirectory(parent, 'build-')
    await fs.rename(parent, `${parent}-original`)
    await fs.symlink(
      `${parent}-original`,
      parent,
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result.removed).toBe(false)
    expect(result.error).toContain('Unsafe performance directory ancestor')
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })

  it('does not report success when removal returns but the directory still exists', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    vi.spyOn(fs, 'rm').mockResolvedValue(undefined)

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result.removed).toBe(false)
    expect(result.error).toContain('still exists after removal')
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })

  it.runIf(process.platform === 'win32')(
    'preserves a replacement introduced after a busy removal attempt',
    async () => {
      const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
      await fs.writeFile(path.join(directory.path, 'owned.txt'), 'owned', 'utf8')
      const remove = vi.spyOn(fs, 'rm').mockImplementationOnce(async () => {
        await fs.rename(directory.path, `${directory.path}-original`)
        await fs.mkdir(directory.path)
        await fs.writeFile(path.join(directory.path, 'retained.txt'), 'replacement', 'utf8')
        throw Object.assign(new Error('profile is busy'), { code: 'EBUSY' })
      })

      const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

      expect(result.removed).toBe(false)
      expect(result.error).toContain('was replaced')
      expect(remove).toHaveBeenCalledOnce()
      expect(await fs.readFile(path.join(directory.path, 'retained.txt'), 'utf8')).toBe(
        'replacement'
      )
      expect(await fs.readFile(path.join(`${directory.path}-original`, 'owned.txt'), 'utf8')).toBe(
        'owned'
      )
    }
  )

  it.runIf(process.platform === 'win32')(
    'preserves a link introduced after a busy removal attempt',
    async () => {
      const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
      const outside = await fixture()
      await fs.writeFile(path.join(outside, 'retained.txt'), 'retained', 'utf8')
      await fs.writeFile(path.join(directory.path, 'owned.txt'), 'owned', 'utf8')
      const remove = vi.spyOn(fs, 'rm').mockImplementationOnce(async () => {
        await fs.symlink(outside, path.join(directory.path, '.linked-cache'), 'junction')
        throw Object.assign(new Error('profile is busy'), { code: 'EBUSY' })
      })

      const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

      expect(result.removed).toBe(false)
      expect(result.error).toContain('Unsafe entry')
      expect(remove).toHaveBeenCalledOnce()
      expect(await fs.readFile(path.join(outside, 'retained.txt'), 'utf8')).toBe('retained')
      expect(await fs.readFile(path.join(directory.path, 'owned.txt'), 'utf8')).toBe('owned')
    }
  )

  it('returns a non-busy filesystem failure without retrying removal', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    const remove = vi
      .spyOn(fs, 'rm')
      .mockRejectedValue(Object.assign(new Error('access denied'), { code: 'EACCES' }))

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result).toEqual({ path: directory.path, removed: false, error: 'access denied' })
    expect(remove).toHaveBeenCalledOnce()
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })

  it('returns filesystem cleanup failures without claiming removal', async () => {
    const directory = await createOwnedPerformanceDirectory(await fixture(), 'profile-')
    vi.spyOn(fs, 'rm').mockRejectedValue(
      Object.assign(new Error('profile is busy'), { code: 'EBUSY' })
    )

    const result = await removeOwnedPerformanceDirectory(directory, await safeVerification())

    expect(result).toEqual({ path: directory.path, removed: false, error: 'profile is busy' })
    expect((await fs.lstat(directory.path)).isDirectory()).toBe(true)
  })
})
