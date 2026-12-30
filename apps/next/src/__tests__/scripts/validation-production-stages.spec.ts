import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { CommandRunError } from '../../../scripts/lib/command-runner.js'
import { buildVitestFailureSummary } from '../../../scripts/lib/vitest-failure-summary.js'

type StageRunnerName = 'runProductionPreflightStage' | 'runProductionRegressionStage'

interface StageFixture {
  artifactDir: string
  quiet: boolean
  startedAt: null
}

interface StageResult {
  status: string
  commands: { command: string; status: string; artifactDir: string }[]
}

function loadStageRunners(env: NodeJS.ProcessEnv = {}) {
  const source = readFileSync(path.join(process.cwd(), 'scripts/validate-release.mjs'), 'utf8')
  const extract = (start: string, end: string) => {
    const from = source.indexOf('\n' + start)
    const to = source.indexOf('\n' + end, from + 1)
    if (from < 0 || to <= from) throw new Error('Missing runner functions: ' + start)
    return source.slice(from, to)
  }
  const runCommand = vi
    .fn<
      (
        command: readonly string[],
        options: Record<string, unknown>
      ) => Promise<{ status: 'passed' }>
    >()
    .mockResolvedValue({ status: 'passed' })
  // Evaluate only the actual stage functions and helpers, never the CLI main or a real command.
  const runners = runInNewContext(
    [
      extract('function slugifyCommand(', 'function buildStageRecord('),
      extract('function finalizeStage(', 'async function runContractSelfCheckStage('),
      extract(
        'async function runProductionPreflightStage(',
        'async function writeValidationArtifacts('
      ),
      '({ runProductionPreflightStage, runProductionRegressionStage })',
    ].join('\n'),
    {
      path,
      process: { env },
      runCommand,
      CommandRunError,
      buildVitestFailureSummary,
      randomUUID: vi.fn(),
      readFile: vi.fn(),
      Error,
      console: { log: vi.fn() },
    },
    { timeout: 1000 }
  ) as Record<StageRunnerName, (stage: StageFixture, baseUrl: string) => Promise<StageResult>>
  return { runners, runCommand }
}

const stages = [
  {
    name: 'runProductionPreflightStage',
    command: ['bun', 'run', 'test:prod:regression', '--preflight'],
    artifactName: '01-bun-run-test-prod-regression---preflight',
  },
  {
    name: 'runProductionRegressionStage',
    command: ['node', 'scripts/prod-regression-runner.mjs'],
    artifactName: '01-node-scripts-prod-regression-runner.mjs',
  },
] as const

describe.each(stages)('$name command records', ({ name, command, artifactName }) => {
  const baseUrl = 'https://validation.example.test'
  const fixture = (quiet = true): StageFixture => ({
    artifactDir: path.join(process.cwd(), 'fixture-production-validation'),
    quiet,
    startedAt: null,
  })

  it.each([true, false])(
    'records success with quiet=%s and preserves command options',
    async (quiet) => {
      const { runners, runCommand } = loadStageRunners()
      const stage = fixture(quiet)
      const artifactDir = path.join(stage.artifactDir, 'commands', artifactName)

      const result = await runners[name](stage, baseUrl)

      expect(result).toMatchObject({
        status: 'passed',
        commands: [{ command: command.join(' '), status: 'passed', artifactDir }],
      })
      expect(runCommand).toHaveBeenCalledExactlyOnceWith(command, {
        env: {
          BASE_URL: baseUrl,
          ARTIFACT_DIR: stage.artifactDir,
          SECONDARY_EMAIL_MODE: 'user-assisted',
        },
        timeoutMs: undefined,
        artifactDir,
        stdio: quiet ? 'pipe' : 'inherit',
      })
    }
  )

  it.each([
    { status: 'failed', exitCode: 7, timedOut: false },
    { status: 'timed-out', exitCode: null, timedOut: true },
  ] as const)('retains $status command details for the outer stage handler', async (failure) => {
    const { runners, runCommand } = loadStageRunners()
    const stage = fixture()
    runCommand.mockRejectedValueOnce(new CommandRunError('Synthetic command failure', failure))
    const record = {
      command: command.join(' '),
      artifactDir: path.join(stage.artifactDir, 'commands', artifactName),
      ...failure,
      signal: null,
    }

    await expect(runners[name](stage, baseUrl)).rejects.toMatchObject({
      commandResult: record,
      commandResults: [record],
    })
    expect(runCommand).toHaveBeenCalledTimes(1)
  })
})

describe('production regression target selection', () => {
  it.each([
    { skip: undefined, existingUrl: 'https://configured.example.test', useSelected: false },
    { skip: 'false', existingUrl: 'https://configured.example.test', useSelected: false },
    { skip: 'TRUE', existingUrl: 'https://configured.example.test', useSelected: true },
    { skip: 'true', existingUrl: undefined, useSelected: true },
    { skip: undefined, existingUrl: undefined, useSelected: true },
  ])(
    'preserves BASE_URL with skip=$skip and existingUrl=$existingUrl',
    async ({ skip, existingUrl, useSelected }) => {
      const baseUrl = 'https://selected.example.test'
      const { runners, runCommand } = loadStageRunners({
        BASE_URL: existingUrl,
        PROD_REGRESSION_SKIP_LIGHTHOUSE: skip,
        SECONDARY_EMAIL_MODE: '  fixture-assisted  ',
      })
      await runners.runProductionRegressionStage(
        { artifactDir: '/fixture-validation', quiet: true, startedAt: null },
        baseUrl
      )
      expect(runCommand).toHaveBeenCalledWith(
        stages[1].command,
        expect.objectContaining({
          env: expect.objectContaining({
            BASE_URL: useSelected ? baseUrl : existingUrl,
            SECONDARY_EMAIL_MODE: 'fixture-assisted',
          }),
        })
      )
    }
  )
})
