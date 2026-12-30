// @vitest-environment node

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const fixtureSource = `
const { createInterface } = require('node:readline')
const bytes = Buffer.from(process.argv[1], 'base64')
const input = createInterface({ input: process.stdin })
let offset = 0
process.exitCode = 1

input.on('line', (command) => {
  if (command === 'next' && offset < bytes.length) {
    const byte = bytes.subarray(offset, ++offset)
    process.stdout.write(byte)
    process.stderr.write(byte)
  } else {
    process.exitCode = command === 'ack' && offset === bytes.length ? 0 : 2
    input.close()
    process.stdin.destroy()
  }
})
`

describe('lint-staged process output', () => {
  it('preserves UTF-8 and NUL bytes split across stdout and stderr chunks', async () => {
    const testRequire = createRequire(import.meta.url)
    const lintStagedRequire = createRequire(testRequire.resolve('lint-staged'))
    const dependencyUrl = pathToFileURL(lintStagedRequire.resolve('tinyexec')).href
    const { exec } = (await import(/* @vite-ignore */ dependencyUrl)) as typeof import('tinyexec')
    const expected = '中文😀\0跨块🚀\n'
    const expectedBytes = Buffer.from(expected)
    const execution = exec(
      process.execPath,
      ['--eval', fixtureSource, expectedBytes.toString('base64')],
      {
        throwOnError: true,
        nodePath: false,
        nodeOptions: { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
      }
    )
    const outputPromise = execution.then((output) => output)
    const settled = outputPromise.then(
      () => undefined,
      () => undefined
    )
    const child = execution.process
    if (!child?.stdin || !child.stdout || !child.stderr) {
      execution.kill('SIGKILL')
      throw new Error('The UTF-8 fixture requires piped stdin, stdout, and stderr')
    }

    const { stdin, stdout, stderr } = child
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    const cleanup: (() => void)[] = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let sentBytes = 0

    function advance() {
      if (stdoutBytes !== sentBytes || stderrBytes !== sentBytes) return
      if (sentBytes === expectedBytes.length) {
        stdin.end('ack\n')
      } else {
        sentBytes += 1
        stdin.write('next\n')
      }
    }

    const onStdout = (chunk: Buffer) => {
      stdoutChunks.push(Buffer.from(chunk))
      stdoutBytes += chunk.length
      advance()
    }
    const onStderr = (chunk: Buffer) => {
      stderrChunks.push(Buffer.from(chunk))
      stderrBytes += chunk.length
      advance()
    }

    try {
      const output = await new Promise<Awaited<typeof outputPromise>>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('The UTF-8 fixture did not finish its byte handshake')),
          4_000
        )
        const onStdinError = (error: Error) => reject(error)
        stdin.on('error', onStdinError)
        stdout.on('data', onStdout)
        stderr.on('data', onStderr)
        cleanup.push(
          () => clearTimeout(timeout),
          () => stdin.off('error', onStdinError)
        )
        void outputPromise.then(resolve, reject)
        advance()
      })

      const expectedChunkLengths = Array.from(expectedBytes, () => 1)
      expect(output.exitCode).toBe(0)
      expect(stdoutChunks.map((chunk) => chunk.length)).toEqual(expectedChunkLengths)
      expect(stderrChunks.map((chunk) => chunk.length)).toEqual(expectedChunkLengths)
      expect(Buffer.concat(stdoutChunks)).toEqual(expectedBytes)
      expect(Buffer.concat(stderrChunks)).toEqual(expectedBytes)
      expect({ stdout: output.stdout, stderr: output.stderr }).toEqual({
        stdout: expected,
        stderr: expected,
      })
    } finally {
      stdout.off('data', onStdout)
      stderr.off('data', onStderr)
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 1_000)
        void settled.then(() => {
          clearTimeout(timeout)
          resolve()
        })
      })
      for (const dispose of cleanup) dispose()
    }
  }, 6_000)
})
