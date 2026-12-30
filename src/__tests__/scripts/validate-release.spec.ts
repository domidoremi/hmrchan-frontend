import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  buildAuthBootstrapProbeReport,
  findFatalAuthBootstrapProbe,
  formatFatalAuthBootstrapProbe,
} from '../../../scripts/lib/auth-bootstrap.js'
import {
  buildValidationFailureAnnotation,
  buildValidationMarkdownSummary,
  buildValidationSummary,
  classifyValidationChanges,
  getValidationStagePlan,
  resolveValidationArtifactDir,
  type ValidationMode,
} from '../../../scripts/lib/validate-release.js'
import {
  ARTIFACT_PRESENT_VALUE,
  ARTIFACT_REDACTED_VALUE,
  sanitizeValidationArtifact,
} from '../../../scripts/lib/validation-artifact-sanitizer.js'

const offlineGitPreflight = String.raw`
import fsPromises from 'node:fs/promises'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'

fsPromises.mkdir = async () => {}
syncBuiltinESMExports()
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context)
    if (specifier !== './lib/validate-release.js') return resolved
    const stub = 'export * from ' + JSON.stringify(resolved.url) + '\n' +
      'export function getValidationStagePlan() { process.exit(0) }'
    return { url: 'data:text/javascript,' + encodeURIComponent(stub), shortCircuit: true }
  },
})

const script = process.argv[1]
process.argv = [process.execPath, script, '--mode', 'hook']
await import(pathToFileURL(script).href)
`

function runValidationGitPreflight(range: string) {
  return spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      offlineGitPreflight,
      '--',
      path.resolve('scripts/validate-release.mjs'),
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, VALIDATION_GIT_RANGE: range },
      timeout: 5000,
    }
  )
}

describe('validate release helpers', () => {
  it('rejects an invalid explicit Git range before running validation stages', () => {
    const result = runValidationGitPreflight('missing-release-fixture-ref..HEAD')

    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('VALIDATION_GIT_RANGE')
    expect(result.stderr).toContain('missing-release-fixture-ref..HEAD')
  })

  it('accepts a valid explicit Git range with no committed changes', () => {
    const result = runValidationGitPreflight('HEAD..HEAD')

    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
  })

  it('annotates the failed validation command without including earlier successful commands', () => {
    const annotation = buildValidationFailureAnnotation({
      id: 'stage-1-local-static',
      commands: [
        { command: 'bun run format:check', status: 'passed' },
        { command: 'bun run test:unit', status: 'failed', exitCode: 1 },
      ],
    })

    expect(annotation).toBe(
      '::error title=Release validation failed::Validation failed in stage-1-local-static. Failed command: bun run test:unit. Exit code: 1. See validation artifacts for details.'
    )
  })

  it('identifies a command timeout without inventing an exit code', () => {
    const annotation = buildValidationFailureAnnotation({
      id: 'stage-1-hook-static',
      commands: [
        { command: 'bun run type-check', status: 'timed-out', exitCode: null, timedOut: true },
      ],
    })

    expect(annotation).toContain('Failed command: bun run type-check.')
    expect(annotation).toContain('Command timed out.')
    expect(annotation).not.toContain('Exit code:')
  })

  it('reports a failed stage without exposing its diagnostic details', () => {
    const stage = {
      id: 'stage-0-contract-self-check' as const,
      reason: 'Detailed diagnostic output',
      target: 'https://example.test/private-target',
      artifactDir: '/tmp/private-validation-artifacts',
    }

    expect(buildValidationFailureAnnotation(stage)).toBe(
      '::error title=Release validation failed::Validation failed in stage-0-contract-self-check. See validation artifacts for details.'
    )
  })

  it('includes the projected unit-test file summary without diagnostic text', () => {
    const stage = {
      id: 'stage-1-local-static' as const,
      reason: 'Synthetic diagnostic detail',
      commands: [
        {
          command: 'bun run test:unit',
          status: 'failed',
          exitCode: 1,
          reason: 'Synthetic assertion detail',
          testFailureSummary: {
            failedFileCount: 1,
            totalFileCount: 12,
            failedFiles: ['src/__tests__/example.spec.ts'],
          },
        },
      ],
    }

    const annotation = buildValidationFailureAnnotation(stage)

    expect(annotation).toContain('Failed command: bun run test:unit. Exit code: 1.')
    expect(annotation).toContain('Failed test files (1/12): src/__tests__/example.spec.ts.')
    expect(annotation).not.toContain('Synthetic')
  })

  it('indicates when the safe unit-test file list was capped', () => {
    const annotation = buildValidationFailureAnnotation({
      id: 'stage-1-local-static',
      commands: [
        {
          command: 'bun run test:unit',
          status: 'failed',
          testFailureSummary: {
            failedFileCount: 12,
            totalFileCount: 20,
            failedFiles: ['src/__tests__/example.spec.ts'],
          },
        },
      ],
    })

    expect(annotation).toContain(
      'Failed test files (12/20): src/__tests__/example.spec.ts; 11 more.'
    )
  })

  it('escapes percent signs and line breaks in annotation messages', () => {
    const annotation = buildValidationFailureAnnotation({
      id: 'stage-1-local-static',
      commands: [{ command: 'check 10%\r\nnext line', status: 'error' }],
    })

    expect(annotation).toContain('Failed command: check 10%25%0D%0Anext line.')
    expect(annotation).not.toMatch(/[\r\n]/)
  })

  it('includes exact bundle budget values in the parent failure annotation', () => {
    const annotation = buildValidationFailureAnnotation({
      id: 'stage-1-local-static',
      commands: [
        {
          command: 'bun run check:bundle-budget',
          status: 'failed',
          exitCode: 1,
          bundleBudgetFailureSummary: {
            violations: [
              { metric: 'totalJsBytes', actual: 1955001, limit: 1955000, overBy: 1 },
              { metric: 'homeInitialAssetCount', actual: 9, limit: 8, overBy: 1 },
            ],
          },
        },
      ],
    })

    expect(annotation).toContain('Failed command: bun run check:bundle-budget. Exit code: 1.')
    expect(annotation).toContain(
      'Bundle budget: totalJsBytes actual=1955001 B, limit=1955000 B, overBy=1 B; homeInitialAssetCount actual=9, limit=8, overBy=1.'
    )
    expect(annotation).not.toContain('MiB')
  })

  it('runs maintainability, text style, and frontend pattern checks in release static gates', () => {
    const script = readFileSync(path.join(process.cwd(), 'scripts/validate-release.mjs'), 'utf8')
    const packageJson = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'))
    const localStaticStage = script.match(
      /async function runStaticGateStage[\s\S]*?const commandResults/
    )?.[0]
    const hookStaticStage = script.match(
      /async function runHookStaticGateStage[\s\S]*?const commandResults/
    )?.[0]
    const complexityCommand = "['bun', 'run', 'check:complexity-budget']"
    const textStyleCommand = "['bun', 'run', 'audit:repo', '--only=text-style']"
    const frontendPatternCommand = "['bun', 'run', 'audit:repo', '--only=frontend-patterns']"

    expect(packageJson.scripts['test:unit']).not.toContain('--passWithNoTests')
    expect(packageJson.scripts['test:unit']).toContain('--maxWorkers=1')
    expect(localStaticStage).toContain(complexityCommand)
    expect(localStaticStage).toContain(textStyleCommand)
    expect(localStaticStage).toContain(frontendPatternCommand)
    expect(hookStaticStage).toContain(complexityCommand)
    expect(hookStaticStage).toContain(textStyleCommand)
    expect(hookStaticStage).toContain(frontendPatternCommand)
    expect(localStaticStage?.indexOf("['bun', 'run', 'test:unit']")).toBeLessThan(
      localStaticStage?.indexOf(complexityCommand) ?? -1
    )
    expect(localStaticStage?.indexOf(complexityCommand)).toBeLessThan(
      localStaticStage?.indexOf(textStyleCommand) ?? -1
    )
    expect(localStaticStage?.indexOf(textStyleCommand)).toBeLessThan(
      localStaticStage?.indexOf(frontendPatternCommand) ?? -1
    )
    expect(localStaticStage?.indexOf(frontendPatternCommand)).toBeLessThan(
      localStaticStage?.indexOf("['bun', 'run', 'build']") ?? -1
    )
  })

  it('includes worktree files in release change evidence', () => {
    const script = readFileSync(path.join(process.cwd(), 'scripts/validate-release.mjs'), 'utf8')
    const resolver = script.match(/function resolveChangedFiles[\s\S]*?^}/m)?.[0]

    expect(resolver).toContain("['diff', '--name-only', '--end-of-options', diffRange, '--']")
    expect(resolver).toContain("readGitOutput(['diff', '--name-only', '--staged'])")
    expect(resolver).toContain("readGitOutput(['diff', '--name-only'])")
    expect(resolver).toContain("readGitOutput(['ls-files', '--others', '--exclude-standard'])")
    expect(resolver).toContain('new Set')
  })

  it('builds the expected stage plan for each validation mode', () => {
    const hookPlan = getValidationStagePlan('hook')
    const prepushPlan = getValidationStagePlan('prepush')
    const prepushFullPlan = getValidationStagePlan('prepush-full')
    const localPlan = getValidationStagePlan('local')
    const candidatePlan = getValidationStagePlan('candidate')
    const productionPlan = getValidationStagePlan('production')

    expect(hookPlan.filter((stage) => stage.selected).map((stage) => stage.id)).toEqual([
      'stage-0-contract-self-check',
      'stage-1-hook-static',
    ])
    expect(prepushPlan.filter((stage) => stage.selected).map((stage) => stage.id)).toEqual([
      'stage-0-contract-self-check',
      'stage-1-hook-static',
    ])
    expect(prepushFullPlan.filter((stage) => stage.selected).map((stage) => stage.id)).toEqual([
      'stage-0-contract-self-check',
      'stage-1-local-static',
    ])
    expect(localPlan.filter((stage) => stage.selected).map((stage) => stage.id)).toEqual([
      'stage-0-contract-self-check',
      'stage-1-local-static',
      'stage-2-local-browser',
    ])
    expect(candidatePlan.filter((stage) => stage.selected).map((stage) => stage.id)).toEqual([
      'stage-0-contract-self-check',
      'stage-1-local-static',
      'stage-2-local-browser',
      'stage-3-controlled-site',
      'stage-4-production-preflight',
    ])
    expect(productionPlan.filter((stage) => stage.selected).map((stage) => stage.id)).toEqual([
      'stage-0-contract-self-check',
      'stage-1-local-static',
      'stage-2-local-browser',
      'stage-3-controlled-site',
      'stage-4-production-preflight',
      'stage-5-production-regression',
    ])
  })

  it('classifies changed files into release focus areas', () => {
    const summary = classifyValidationChanges([
      'src/views/HomePage.vue',
      'src/api/authService.ts',
      'workers/internal-api/index.ts',
      'scripts/lib/release-route-contract.js',
      'docs/zh-CN/validation.md',
      'docs/en/validation.md',
    ])

    expect(summary.labels).toEqual(
      expect.arrayContaining(['route-ui', 'auth-data-flow', 'edge-infra', 'validation-contract'])
    )
    expect(summary.hasRouteUiChanges).toBe(true)
    expect(summary.hasAuthDataFlowChanges).toBe(true)
    expect(summary.hasEdgeChanges).toBe(true)
    expect(summary.hasValidationContractChanges).toBe(true)
  })

  it('marks hook, prepush-full, and production validation as passed when selected stages pass', () => {
    const completedPlan = (mode: ValidationMode) =>
      getValidationStagePlan(mode).map(
        (stage) => ({ ...stage, status: stage.selected ? 'passed' : 'skipped' }) as const
      )

    const hookSummary = buildValidationSummary({
      mode: 'hook',
      artifactDir: '/tmp/validation-hook',
      git: {
        branch: 'feature/demo',
        commitSha: 'abc123',
        diffRange: 'origin/main...HEAD',
      },
      targets: {
        baseUrl: 'https://momichan.com',
        controlledBaseUrl: null,
      },
      changeSummary: classifyValidationChanges([]),
      stages: completedPlan('hook'),
    })
    const prepushFullSummary = buildValidationSummary({
      mode: 'prepush-full',
      artifactDir: '/tmp/validation-prepush-full',
      git: {
        branch: 'feature/demo',
        commitSha: 'abc123',
        diffRange: 'origin/main...HEAD',
      },
      targets: {
        baseUrl: 'https://momichan.com',
        controlledBaseUrl: null,
      },
      changeSummary: classifyValidationChanges([]),
      stages: completedPlan('prepush-full'),
    })
    const candidateSummary = buildValidationSummary({
      mode: 'candidate',
      artifactDir: '/tmp/validation-candidate',
      git: {
        branch: 'feature/demo',
        commitSha: 'abc123',
        diffRange: 'origin/main...HEAD',
      },
      targets: {
        baseUrl: 'https://momichan.com',
        controlledBaseUrl: 'https://controlled.example.com',
      },
      changeSummary: classifyValidationChanges([]),
      stages: completedPlan('candidate'),
    })
    const productionSummary = buildValidationSummary({
      mode: 'production',
      artifactDir: '/tmp/validation-production',
      git: {
        branch: 'main',
        commitSha: 'def456',
        diffRange: 'HEAD~1..HEAD',
      },
      targets: {
        baseUrl: 'https://momichan.com',
        controlledBaseUrl: 'https://controlled.example.com',
      },
      changeSummary: classifyValidationChanges([]),
      stages: completedPlan('production'),
    })

    expect(hookSummary.status).toBe('passed')
    expect(hookSummary.blockingReason).toBeNull()
    expect(prepushFullSummary.status).toBe('passed')
    expect(prepushFullSummary.blockingReason).toBeNull()
    expect(candidateSummary.status).toBe('incomplete')
    expect(candidateSummary.blockingReason).toContain('Production deep regression')
    expect(productionSummary.status).toBe('passed')
    expect(productionSummary.blockingReason).toBeNull()
    expect(productionSummary.selectedStageCount).toBe(6)
    expect(productionSummary.completedStageCount).toBe(6)
  })

  it('fails validation when a selected stage fails', () => {
    const failedSummary = buildValidationSummary({
      mode: 'production',
      artifactDir: '/tmp/validation',
      git: { branch: 'main', commitSha: 'sha', diffRange: 'HEAD~1..HEAD' },
      targets: {
        baseUrl: 'https://momichan.com',
        controlledBaseUrl: 'https://controlled.example.com',
      },
      changeSummary: classifyValidationChanges([]),
      stages: [
        {
          id: 'stage-3-controlled-site',
          order: 3,
          name: '受控站点门禁',
          selected: true,
          status: 'failed',
          reason: 'controlled site failed',
        },
      ],
    })

    expect(failedSummary.status).toBe('failed')
    expect(failedSummary.blockingStageId).toBe('stage-3-controlled-site')
  })

  it('blocks production validation when a selected stage is skipped unexpectedly', () => {
    const mode = 'production'
    const skippedId = 'stage-5-production-regression'
    const summary = buildValidationSummary({
      mode,
      artifactDir: '/tmp/validation',
      git: { branch: 'main', commitSha: 'sha', diffRange: 'HEAD~1..HEAD' },
      targets: { baseUrl: 'https://momichan.com', controlledBaseUrl: null },
      changeSummary: classifyValidationChanges([]),
      stages: getValidationStagePlan(mode).map(
        (stage) =>
          ({
            ...stage,
            status: !stage.selected || stage.id === skippedId ? 'skipped' : 'passed',
          }) as const
      ),
    })

    expect(summary.status).toBe('failed')
    expect(summary.blockingStageId).toBe(skippedId)
    expect(summary.blockingReason).toBe('Selected release stage was skipped unexpectedly.')
    expect(summary.selectedStageCount).toBe(6)
    expect(summary.completedStageCount).toBe(5)
  })

  it('resolves the default artifact directory under output/validation', () => {
    const artifactDir = resolveValidationArtifactDir({
      artifactDir: '',
      timestamp: '20260420-010203',
    })

    expect(artifactDir.replace(/\\/g, '/')).toContain('/output/validation/20260420-010203')
  })

  it('marks unresolved running stages as blocking failures', () => {
    const summary = buildValidationSummary({
      mode: 'local',
      artifactDir: '/tmp/validation',
      git: { branch: 'main', commitSha: 'sha', diffRange: 'HEAD~1..HEAD' },
      targets: {
        baseUrl: 'https://momichan.com',
        controlledBaseUrl: null,
      },
      changeSummary: classifyValidationChanges([]),
      stages: [
        {
          id: 'stage-2-local-browser',
          order: 2,
          name: '本地浏览器门禁',
          selected: true,
          status: 'running',
          reason: null,
        },
      ],
    })

    expect(summary.status).toBe('failed')
    expect(summary.blockingStageId).toBe('stage-2-local-browser')
    expect(summary.blockingReason).toContain('did not complete')
  })

  it('reports only the origins of configured and per-stage targets', () => {
    const primary = new URL(
      'https://release.invalid/private-path?grant=fixture-url-query#fixture-url-fragment'
    )
    primary.username = 'fixture-url-identity'
    primary.password = 'fixture-url-opaque'
    const baseUrl = primary.href
    const controlledBaseUrl = 'http://[::1]:4181/staging?nonce=fixture-url-control'
    const targets = { baseUrl, controlledBaseUrl }
    const stage = {
      id: 'stage-3-controlled-site',
      order: 4,
      name: 'Controlled site',
      selected: true,
      status: 'failed',
      reason: 'Synthetic stage failed.',
      target: controlledBaseUrl,
    } as const
    const summary = buildValidationSummary({
      mode: 'candidate',
      artifactDir: '/tmp/validation',
      git: {},
      targets,
      changeSummary: classifyValidationChanges([]),
      stages: [
        stage,
        { ...stage, id: 'stage-4-production-preflight', target: 'invalid fixture-url-raw' },
        { ...stage, id: 'stage-5-production-regression', target: 'file:///fixture-url-file' },
      ],
    })
    const json = JSON.stringify(sanitizeValidationArtifact(summary))
    const markdown = buildValidationMarkdownSummary(summary)

    expect(JSON.parse(json)).toMatchObject({
      targets: { baseUrl: 'https://release.invalid', controlledBaseUrl: 'http://[::1]:4181' },
      stages: [{ target: 'http://[::1]:4181' }, { target: null }, { target: null }],
    })
    expect(markdown).toContain('- BASE_URL: https://release.invalid')
    expect(markdown).toContain('- CONTROLLED_BASE_URL: http://[::1]:4181')
    expect(markdown).toContain('| failed | http://[::1]:4181 | Synthetic stage failed. |')
    expect(`${json}\n${markdown}`).not.toMatch(/fixture-url-|private-path|\/staging/)
    expect(targets).toEqual({ baseUrl, controlledBaseUrl })
    expect(stage.target).toBe(controlledBaseUrl)
    expect(summary.blockingStageId).toBe(stage.id)
    expect(summary.blockingReason).toBe(stage.reason)
  })

  it('reports auth bootstrap failures without publishing raw probe values', () => {
    const probes = [
      {
        method: 'POST',
        path: '/api/v1/client/init',
        status: 200,
        ok: true,
        code: null,
        message: null,
        body: { data: { client_token: 'fixture-client-token', client_secret: 'fixture-secret' } },
      },
      {
        method: 'POST',
        path: '/api/v1/auth/session:resolve',
        status: 403,
        ok: false,
        code: 'FIXTURE_PRIVATE_CODE',
        message: 'fixture-raw-session-message',
        body: 'fixture-raw-session-body',
      },
      {
        method: 'POST',
        path: '/api/v1/auth/login',
        status: 426,
        ok: false,
        code: 'CLIENT_CONTRACT_MISMATCH',
        message: 'fixture-raw-login-message',
        body: { detail: 'fixture-raw-login-body' },
      },
    ]
    const fatalProbe = findFatalAuthBootstrapProbe(probes)
    if (!fatalProbe) throw new Error('Expected the synthetic contract mismatch to block release')

    const stageId = 'stage-3-controlled-site'
    const reason = formatFatalAuthBootstrapProbe(fatalProbe)
    const details = {
      probes: probes.map(buildAuthBootstrapProbeReport),
      fatalProbe: buildAuthBootstrapProbeReport(fatalProbe),
    }
    for (const report of [...details.probes, details.fatalProbe]) {
      expect(report).not.toHaveProperty('body')
      expect(report).not.toHaveProperty('message')
    }
    const summary = buildValidationSummary({
      mode: 'production',
      artifactDir: '/tmp/validation',
      git: { branch: 'main', commitSha: 'sha', diffRange: 'HEAD~1..HEAD' },
      targets: {
        baseUrl: 'https://release.invalid',
        controlledBaseUrl: 'https://controlled.invalid',
      },
      changeSummary: classifyValidationChanges([]),
      stages: [
        {
          id: stageId,
          order: 3,
          name: 'Controlled site',
          selected: true,
          status: 'failed',
          reason,
          details,
        },
      ],
    })
    const json = JSON.stringify(sanitizeValidationArtifact(summary))
    const markdown = buildValidationMarkdownSummary(summary)
    const diagnostic = 'POST /api/v1/auth/login -> HTTP 426 CLIENT_CONTRACT_MISMATCH'
    expect(reason).toBe(`Auth bootstrap blocked by client contract mismatch (${diagnostic}).`)
    expect(JSON.parse(json)).toMatchObject({
      status: 'failed',
      blockingStageId: stageId,
      blockingReason: reason,
      stages: [
        {
          reason,
          details: {
            probes: [
              { status: 200, ok: true, code: null, kind: null },
              { status: 403, ok: false, code: null, kind: null },
              { status: 426, code: 'CLIENT_CONTRACT_MISMATCH', kind: 'client-contract-mismatch' },
            ],
            fatalProbe: { code: 'CLIENT_CONTRACT_MISMATCH', summary: diagnostic },
          },
        },
      ],
    })
    expect(markdown).toContain(`- Blocking Reason: ${reason}`)
    for (const output of [json, markdown]) {
      expect(output).not.toMatch(/FIXTURE_PRIVATE_CODE|fixture-(?:client-token|secret|raw-)/)
    }
  })

  it('redacts sensitive values from release validation artifacts', () => {
    const summary = buildValidationSummary({
      mode: 'hook',
      artifactDir: '/tmp/validation',
      git: { branch: 'main', commitSha: 'sha', diffRange: 'HEAD~1..HEAD' },
      targets: {
        baseUrl: 'https://momichan.com',
        controlledBaseUrl: null,
      },
      changeSummary: classifyValidationChanges([]),
      stages: [
        {
          id: 'stage-0-contract-self-check',
          order: 0,
          name: '合同自检',
          selected: true,
          status: 'passed',
          reason: null,
          details: {
            productionContractPreview: {
              env: {
                VITE_PUBLIC_LABEL: 'visible-public-value',
                API_TOKEN: 'real-token-value',
                primary_password: 'real-password-value',
                COOKIE: 'real-cookie-value',
              },
              nested: {
                apiKey: 'real-api-key',
                children: [{ refreshToken: 'real-refresh-token' }],
              },
            },
          },
        },
      ],
    })

    const sanitized = sanitizeValidationArtifact(summary)
    const serialized = JSON.stringify(sanitized)

    expect(serialized).not.toContain('real-token-value')
    expect(serialized).not.toContain('real-password-value')
    expect(serialized).not.toContain('real-cookie-value')
    expect(serialized).not.toContain('real-api-key')
    expect(serialized).not.toContain('real-refresh-token')
    expect(sanitized).toMatchObject({
      stages: [
        {
          details: {
            productionContractPreview: {
              env: {
                VITE_PUBLIC_LABEL: {
                  present: true,
                  sensitive: false,
                  value: ARTIFACT_PRESENT_VALUE,
                },
                API_TOKEN: {
                  present: true,
                  sensitive: true,
                  value: ARTIFACT_REDACTED_VALUE,
                },
              },
              nested: {
                apiKey: ARTIFACT_REDACTED_VALUE,
                children: [{ refreshToken: ARTIFACT_REDACTED_VALUE }],
              },
            },
          },
        },
      ],
    })
  })
})
