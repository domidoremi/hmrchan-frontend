import type { VitestFailureSummary } from './vitest-failure-summary.js'
import type { BundleBudgetFailureSummary } from './bundle-budget.js'

export const VALIDATION_MODES: readonly [
  'hook',
  'prepush',
  'prepush-full',
  'local',
  'candidate',
  'production',
]

export type ValidationMode = (typeof VALIDATION_MODES)[number]

type ValidationStageId =
  | 'stage-0-contract-self-check'
  | 'stage-1-hook-static'
  | 'stage-1-local-static'
  | 'stage-2-local-browser'
  | 'stage-3-controlled-site'
  | 'stage-4-production-preflight'
  | 'stage-5-production-regression'

interface ValidationStageDefinition {
  id: ValidationStageId
  order: number
  name: string
  requiredModes: readonly ValidationMode[]
}

interface ValidationStagePlan extends ValidationStageDefinition {
  selected: boolean
  skippedByMode: boolean
}

interface ValidationStageRecord extends Pick<ValidationStageDefinition, 'id' | 'order' | 'name'> {
  selected: boolean
  status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped'
  reason?: string | null
  target?: string | null
  artifactDir?: string | null
}

type ChangeFocusId = 'route-ui' | 'auth-data-flow' | 'edge-infra' | 'validation-contract'

interface ValidationChanges {
  changedFiles: string[]
  changedFileCount: number
  focusAreas: {
    id: ChangeFocusId
    label: string
    description: string
    matchedPaths: string[]
    matchedCount: number
  }[]
  labels: ChangeFocusId[]
  hasValidationContractChanges: boolean
  hasEdgeChanges: boolean
  hasAuthDataFlowChanges: boolean
  hasRouteUiChanges: boolean
}

interface ValidationSummaryInput<Stage extends ValidationStageRecord> {
  mode: ValidationMode
  artifactDir: string
  git: {
    branch?: string | null
    commitSha?: string | null
    diffRange?: string | null
  }
  targets: {
    baseUrl?: string | null
    controlledBaseUrl?: string | null
  }
  changeSummary: ValidationChanges
  stages: readonly Stage[]
}

type ReportedValidationStage<Stage extends ValidationStageRecord> =
  Stage extends ValidationStageRecord
    ? Omit<Stage, 'target'> & Pick<ValidationStageRecord, 'target'>
    : never

interface ValidationSummary<
  Stage extends ValidationStageRecord = ValidationStageRecord,
> extends Omit<ValidationSummaryInput<Stage>, 'stages'> {
  kind: 'release-validation'
  generatedAt: string
  status: 'incomplete' | 'passed' | 'failed'
  stageCount: number
  selectedStageCount: number
  completedStageCount: number
  blockingStageId: ValidationStageId | null
  blockingReason: string | null
  stages: readonly ReportedValidationStage<Stage>[]
}

export function isValidationMode(value: unknown): value is ValidationMode
export function getValidationStageDefinitions(): ValidationStageDefinition[]
export function getValidationStagePlan(mode: ValidationMode): ValidationStagePlan[]
export function resolveValidationArtifactDir(options: {
  artifactDir?: string | null | undefined
  timestamp: string
}): string
export function buildValidationStageArtifactDir(rootArtifactDir: string, stageId: string): string
export function buildValidationFailureAnnotation(stage: {
  id: ValidationStageId
  commands?: readonly {
    command: string
    status: string
    exitCode?: number | null
    timedOut?: boolean
    testFailureSummary?: VitestFailureSummary
    bundleBudgetFailureSummary?: BundleBudgetFailureSummary
  }[]
}): string
export function classifyValidationChanges(
  changedFiles?: readonly string[] | null
): ValidationChanges
export function getReportTargetOrigin(value?: string | null): string | null
export function buildValidationSummary<Stage extends ValidationStageRecord>(
  input: ValidationSummaryInput<Stage>
): ValidationSummary<Stage>
export function buildValidationMarkdownSummary(summary: ValidationSummary): string
