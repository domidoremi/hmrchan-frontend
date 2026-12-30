import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { CommandRunError } from '../../../scripts/lib/command-runner.js'
import { buildVitestFailureSummary } from '../../../scripts/lib/vitest-failure-summary.js'

interface StageCommandResult {
  command: string
  status: string
  testFailureSummary?: { failedFileCount: number; totalFileCount: number; failedFiles: string[] }
}

type RunStageCommands = (
  stage: { artifactDir: string },
  commands: readonly (readonly string[])[],
  env: Record<string, string>,
  options: { quiet: boolean; timeoutMs?: number }
) => Promise<StageCommandResult[]>

function loadStageCommands() {
  const source = readFileSync(path.join(process.cwd(), 'scripts/validate-release.mjs'), 'utf8')
  const from = source.indexOf('\nfunction slugifyCommand(')
  const to = source.indexOf('\nfunction buildStageRecord(', from + 1)
  if (from < 0 || to <= from) throw new Error('Missing command runner functions')
  const runCommand = vi
    .fn<
      (
        command: readonly string[],
        options: Record<string, unknown>
      ) => Promise<{ status: 'passed' }>
    >()
    .mockResolvedValue({ status: 'passed' })
  const readFile = vi.fn<(file: string, encoding: string) => Promise<string>>()
  const randomUUID = vi.fn().mockReturnValue('fixture-report')
  const runStageCommands = runInNewContext(
    source.slice(from, to) + '\nrunStageCommands',
    {
      path,
      runCommand,
      readFile,
      randomUUID,
      buildVitestFailureSummary,
      CommandRunError,
      Error,
      console: { log: vi.fn() },
    },
    { timeout: 1000 }
  ) as RunStageCommands
  return { runStageCommands, runCommand, readFile, randomUUID }
}

const stage = { artifactDir: path.join(process.cwd(), 'fixture-unit-validation') }
const unitCommand = ['bun', 'run', 'test:unit'] as const
const reportPath = path.join(
  stage.artifactDir,
  'commands',
  '01-bun-run-test-unit',
  'vitest-fixture-report.json'
)
const failure = () =>
  new CommandRunError('Synthetic command failure', { status: 'failed', exitCode: 7 })
const report = (status = 'failed') => ({
  testResults: [
    {
      name: path.join(process.cwd(), 'src/__tests__/example.spec.ts'),
      status,
      message: 'Synthetic diagnostic detail',
      assertionResults: [{ title: 'Synthetic title', failureMessages: ['Synthetic assertion'] }],
    },
  ],
})

describe('quiet unit-test command summaries', () => {
  it('adds structured reporting only to the exact quiet unit command and preserves options', async () => {
    const harness = loadStageCommands()
    const env = { FIXTURE: 'unit-summary' }

    await expect(
      harness.runStageCommands(stage, [unitCommand], env, { quiet: true, timeoutMs: 1234 })
    ).resolves.toMatchObject([{ command: 'bun run test:unit', status: 'passed' }])

    expect(harness.runCommand).toHaveBeenCalledExactlyOnceWith(
      [...unitCommand, '--reporter=default', '--reporter=json', '--outputFile.json=' + reportPath],
      { env, timeoutMs: 1234, artifactDir: path.dirname(reportPath), stdio: 'pipe' }
    )
    expect(harness.readFile).not.toHaveBeenCalled()
  })

  it.each([
    { command: unitCommand, quiet: false },
    { command: [...unitCommand, 'src/__tests__/example.spec.ts'], quiet: true },
    { command: ['bun', 'run', 'type-check'], quiet: true },
  ])('leaves $command unchanged with quiet=$quiet', async ({ command, quiet }) => {
    const harness = loadStageCommands()
    harness.runCommand.mockRejectedValueOnce(failure())

    await expect(harness.runStageCommands(stage, [command], {}, { quiet })).rejects.toMatchObject({
      commandResult: { command: command.join(' '), exitCode: 7 },
    })

    expect(harness.runCommand).toHaveBeenCalledWith(
      command,
      expect.objectContaining({ stdio: quiet ? 'pipe' : 'inherit' })
    )
    expect(harness.randomUUID).not.toHaveBeenCalled()
    expect(harness.readFile).not.toHaveBeenCalled()
  })

  it('retains the original command failure, records only the projection, and stops later commands', async () => {
    const harness = loadStageCommands()
    harness.runCommand.mockRejectedValueOnce(failure())
    harness.readFile.mockResolvedValueOnce(JSON.stringify(report()))

    await expect(
      harness.runStageCommands(stage, [unitCommand, ['bun', 'run', 'build']], {}, { quiet: true })
    ).rejects.toMatchObject({
      message: 'Synthetic command failure',
      commandResult: {
        command: 'bun run test:unit',
        status: 'failed',
        exitCode: 7,
        timedOut: false,
        testFailureSummary: {
          failedFileCount: 1,
          totalFileCount: 1,
          failedFiles: ['src/__tests__/example.spec.ts'],
        },
      },
      commandResults: [expect.objectContaining({ command: 'bun run test:unit', exitCode: 7 })],
    })
    expect(harness.runCommand).toHaveBeenCalledTimes(1)
    expect(harness.readFile).toHaveBeenCalledExactlyOnceWith(reportPath, 'utf8')
  })

  it.each(['missing', 'malformed', 'no-failure'])(
    'falls back to the original failure for a %s report',
    async (kind) => {
      const harness = loadStageCommands()
      harness.runCommand.mockRejectedValueOnce(failure())
      if (kind === 'missing') harness.readFile.mockRejectedValueOnce(new Error('Missing report'))
      else
        harness.readFile.mockResolvedValueOnce(
          kind === 'malformed' ? '{' : JSON.stringify(report('passed'))
        )

      const result = harness.runStageCommands(stage, [unitCommand], {}, { quiet: true })
      await expect(result).rejects.toMatchObject({
        commandResult: { status: 'failed', exitCode: 7 },
      })
      await expect(result).rejects.not.toHaveProperty('commandResult.testFailureSummary')
    }
  )

  it.each([
    new CommandRunError('Timed out', { status: 'timed-out', timedOut: true }),
    new CommandRunError('Spawn failed', { status: 'error' }),
    new CommandRunError('Interrupted', { status: 'failed', signal: 'SIGTERM' }),
    new Error('Unexpected runner failure'),
  ])('does not read an incomplete report for $message', async (error) => {
    const harness = loadStageCommands()
    harness.runCommand.mockRejectedValueOnce(error)

    await expect(
      harness.runStageCommands(stage, [unitCommand], {}, { quiet: true })
    ).rejects.toMatchObject({ message: error.message })
    expect(harness.readFile).not.toHaveBeenCalled()
  })

  it('uses a fresh report path for each command attempt', async () => {
    const harness = loadStageCommands()
    harness.randomUUID.mockReturnValueOnce('first').mockReturnValueOnce('second')
    await harness.runStageCommands(stage, [unitCommand], {}, { quiet: true })
    await harness.runStageCommands(stage, [unitCommand], {}, { quiet: true })

    const commands = harness.runCommand.mock.calls.map(([command]) => command.at(-1))
    expect(commands).toEqual([
      '--outputFile.json=' + path.join(path.dirname(reportPath), 'vitest-first.json'),
      '--outputFile.json=' + path.join(path.dirname(reportPath), 'vitest-second.json'),
    ])
  })
})
