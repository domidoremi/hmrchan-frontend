type FunctionalChainAccountRole = 'primary' | 'peer' | 'admin' | 'locked' | 'disabled'
type FunctionalChainCredentialKey =
  | `${Uppercase<FunctionalChainAccountRole>}_USERNAME`
  | `${Uppercase<FunctionalChainAccountRole>}_PASSWORD`

type FunctionalChainAccount = {
  [Role in FunctionalChainAccountRole]: {
    role: Role
    usernameKey: `${Uppercase<Role>}_USERNAME`
    passwordKey: `${Uppercase<Role>}_PASSWORD`
    required: Role extends 'primary' ? true : false
    username: string
    password: string
    configured: boolean
    missing: FunctionalChainCredentialKey[]
    skipReason: string | null
  }
}[FunctionalChainAccountRole]

type FunctionalChainCheckStatus = 'passed' | 'failed' | 'skipped' | 'environment-blocked'
type FunctionalChainFinalStatus = Exclude<FunctionalChainCheckStatus, 'skipped'>

interface FunctionalChainCheckInput {
  name: string
  status: FunctionalChainCheckStatus
  accountRole?: string | undefined
  detail?: string | null | undefined
  finishedAt?: string | null | undefined
}

interface FunctionalChainCheck extends Omit<FunctionalChainCheckInput, 'detail' | 'finishedAt'> {
  detail: string | null | undefined
  finishedAt: string
}

interface FunctionalChainAccountSummary {
  role: string
  usernamePresent: boolean
  passwordPresent: boolean
  configured: boolean
  required: boolean
}

interface FunctionalChainSummary {
  artifactDir: string
  baseUrl: string | null
  startedAt: string
  finishedAt: string | null
  status: 'running' | FunctionalChainFinalStatus
  lastFailedCheck: string | null
  checks: FunctionalChainCheck[]
  accounts: FunctionalChainAccountSummary[]
}

interface FunctionalChainSummaryOptions {
  artifactDir: string
  baseUrl?: string | null | undefined
  accounts?:
    | readonly {
        role: string
        username?: string | undefined
        password?: string | undefined
        configured?: boolean | undefined
        required?: boolean | undefined
      }[]
    | undefined
}

export function resolveFunctionalChainAccounts(env?: NodeJS.ProcessEnv): FunctionalChainAccount[]
export function validateFunctionalChainAccounts(
  accounts: readonly (Pick<FunctionalChainAccount, 'role' | 'configured'> & {
    skipReason?: string | null | undefined
  })[]
): string | null
export function createFunctionalChainSummary(
  options: FunctionalChainSummaryOptions
): FunctionalChainSummary
export function appendFunctionalChainCheck(
  summary: FunctionalChainSummary,
  check: FunctionalChainCheckInput
): void
export function finalizeFunctionalChainSummary<T extends FunctionalChainSummary>(
  summary: T
): Omit<T, 'finishedAt' | 'status'> & {
  finishedAt: string
  status: FunctionalChainFinalStatus
}
export function buildFunctionalChainMarkdownSummary(summary: FunctionalChainSummary): string
export function writeFunctionalChainArtifacts(summary: FunctionalChainSummary): Promise<void>
export function isUuidString(value: unknown): boolean
