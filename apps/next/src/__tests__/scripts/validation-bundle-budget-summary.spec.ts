import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { buildBundleBudgetFailureSummary } from '../../../scripts/lib/bundle-budget.js'
import { CommandRunError } from '../../../scripts/lib/command-runner.js'
import { buildVitestFailureSummary } from '../../../scripts/lib/vitest-failure-summary.js'

interface StageCommandResult {
  command: string
  status: string
  bundleBudgetFailureSummary?: {
    violations: { metric: string; actual: number; limit: number; overBy: number }[]
  }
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
  const buildSummary = vi.fn(buildBundleBudgetFailureSummary)
  const runStageCommands = runInNewContext(
    source.slice(from, to) + '\nrunStageCommands',
    {
      path,
      runCommand,
      readFile,
      randomUUID,
      buildVitestFailureSummary,
      buildBundleBudgetFailureSummary: buildSummary,
      CommandRunError,
      Error,
      console: { log: vi.fn() },
    },
    { timeout: 1000 }
  ) as RunStageCommands
  return { runStageCommands, runCommand, readFile, randomUUID, buildSummary }
}

const stage = { artifactDir: path.join(process.cwd(), 'fixture-bundle-validation') }
const budgetCommand = ['bun', 'run', 'check:bundle-budget'] as const
const reportPath = path.join(
  stage.artifactDir,
  'commands',
  '01-bun-run-check-bundle-budget',
  'bundle-budget-fixture-report.json'
)
const failure = () =>
  new CommandRunError('Synthetic budget failure', { status: 'failed', exitCode: 7 })
const report = (status = 'failed') => ({
  status,
  distDir: '/synthetic/private-dist',
  diagnostic: 'Synthetic diagnostic detail',
  violations: [
    {
      metric: 'totalJsBytes',
      actual: 1955030,
      limit: 1955000,
      overBy: 30,
      reasonCode: 'total-js-budget-exceeded',
      path: '/synthetic/private-dist/assets/js/app.js',
    },
  ],
})

describe('quiet bundle-budget command summaries', () => {
  it('adds a fresh report env only to the quiet budget command without mutating the caller env', async () => {
    const harness = loadStageCommands()
    const env = Object.freeze({
      FIXTURE: 'bundle-summary',
      BUNDLE_BUDGET_REPORT_FILE: 'original-report.json',
    })

    await expect(
      harness.runStageCommands(stage, [budgetCommand], env, { quiet: true, timeoutMs: 1234 })
    ).resolves.toMatchObject([{ command: 'bun run check:bundle-budget', status: 'passed' }])

    expect(harness.runCommand).toHaveBeenCalledExactlyOnceWith(budgetCommand, {
      env: { ...env, BUNDLE_BUDGET_REPORT_FILE: reportPath },
      timeoutMs: 1234,
      artifactDir: path.dirname(reportPath),
      stdio: 'pipe',
    })
    expect(harness.runCommand.mock.calls[0]?.[1]['env']).not.toBe(env)
    expect(env).toEqual({
      FIXTURE: 'bundle-summary',
      BUNDLE_BUDGET_REPORT_FILE: 'original-report.json',
    })
    expect(harness.readFile).not.toHaveBeenCalled()
    expect(harness.buildSummary).not.toHaveBeenCalled()
  })

  it.each([
    { command: budgetCommand, quiet: false },
    { command: [...budgetCommand, '--extra'], quiet: true },
    { command: ['bun', 'run', 'type-check'], quiet: true },
  ])('leaves $command and its env unchanged with quiet=$quiet', async ({ command, quiet }) => {
    const harness = loadStageCommands()
    const env = { FIXTURE: 'unchanged', BUNDLE_BUDGET_REPORT_FILE: 'original-report.json' }
    harness.runCommand.mockRejectedValueOnce(failure())

    await expect(harness.runStageCommands(stage, [command], env, { quiet })).rejects.toMatchObject({
      commandResult: { command: command.join(' '), exitCode: 7 },
    })

    expect(harness.runCommand).toHaveBeenCalledExactlyOnceWith(
      command,
      expect.objectContaining({ env, stdio: quiet ? 'pipe' : 'inherit' })
    )
    expect(harness.runCommand.mock.calls[0]?.[1]['env']).toBe(env)
    expect(harness.randomUUID).not.toHaveBeenCalled()
    expect(harness.readFile).not.toHaveBeenCalled()
    expect(harness.buildSummary).not.toHaveBeenCalled()
  })

  it('preserves the command failure, attaches only projected violations, and stops later commands', async () => {
    const harness = loadStageCommands()
    harness.runCommand.mockRejectedValueOnce(failure())
    harness.readFile.mockResolvedValueOnce(JSON.stringify(report()))

    const result = harness.runStageCommands(
      stage,
      [budgetCommand, ['bun', 'run', 'type-check']],
      {},
      { quiet: true }
    )

    await expect(result).rejects.toMatchObject({
      message: 'Synthetic budget failure',
      commandResult: {
        command: 'bun run check:bundle-budget',
        status: 'failed',
        exitCode: 7,
        timedOut: false,
      },
      commandResults: [expect.objectContaining({ command: 'bun run check:bundle-budget' })],
    })
    await expect(result).rejects.toHaveProperty('commandResult.bundleBudgetFailureSummary', {
      violations: [{ metric: 'totalJsBytes', actual: 1955030, limit: 1955000, overBy: 30 }],
    })
    expect(harness.runCommand).toHaveBeenCalledTimes(1)
    expect(harness.readFile).toHaveBeenCalledExactlyOnceWith(reportPath, 'utf8')
    expect(harness.buildSummary).toHaveBeenCalledExactlyOnceWith(report())
  })

  it.each(['missing', 'malformed', 'no-failure', 'empty-violations'])(
    'falls back to the original command failure for a %s report',
    async (kind) => {
      const harness = loadStageCommands()
      harness.runCommand.mockRejectedValueOnce(failure())
      if (kind === 'missing') harness.readFile.mockRejectedValueOnce(new Error('Missing report'))
      else
        harness.readFile.mockResolvedValueOnce(
          kind === 'malformed'
            ? '{'
            : JSON.stringify(
                kind === 'no-failure' ? report('passed') : { status: 'failed', violations: [] }
              )
        )

      const result = harness.runStageCommands(stage, [budgetCommand], {}, { quiet: true })

      await expect(result).rejects.toMatchObject({
        message: 'Synthetic budget failure',
        commandResult: { status: 'failed', exitCode: 7 },
      })
      await expect(result).rejects.not.toHaveProperty('commandResult.bundleBudgetFailureSummary')
      expect(harness.readFile).toHaveBeenCalledExactlyOnceWith(reportPath, 'utf8')
    }
  )

  it.each([
    new CommandRunError('Timed out', {
      status: 'timed-out',
      exitCode: 7,
      timedOut: true,
    }),
    new CommandRunError('Spawn failed', { status: 'error' }),
    new CommandRunError('Interrupted', { status: 'failed', exitCode: 7, signal: 'SIGTERM' }),
    new CommandRunError('No exit code', { status: 'failed' }),
    new Error('Unexpected runner failure'),
  ])('does not read an incomplete report for $message', async (error) => {
    const harness = loadStageCommands()
    harness.runCommand.mockRejectedValueOnce(error)

    const result = harness.runStageCommands(stage, [budgetCommand], {}, { quiet: true })

    await expect(result).rejects.toMatchObject({ message: error.message })
    await expect(result).rejects.not.toHaveProperty('commandResult.bundleBudgetFailureSummary')
    expect(harness.readFile).not.toHaveBeenCalled()
    expect(harness.buildSummary).not.toHaveBeenCalled()
  })

  it('uses a fresh report path for each command attempt', async () => {
    const harness = loadStageCommands()
    harness.randomUUID.mockReturnValueOnce('first').mockReturnValueOnce('second')

    await harness.runStageCommands(stage, [budgetCommand], {}, { quiet: true })
    await harness.runStageCommands(stage, [budgetCommand], {}, { quiet: true })

    const reports = harness.runCommand.mock.calls.map(
      ([, options]) => (options['env'] as Record<string, string>)['BUNDLE_BUDGET_REPORT_FILE']
    )
    expect(reports).toEqual([
      path.join(path.dirname(reportPath), 'bundle-budget-first.json'),
      path.join(path.dirname(reportPath), 'bundle-budget-second.json'),
    ])
    expect(harness.readFile).not.toHaveBeenCalled()
  })
})
