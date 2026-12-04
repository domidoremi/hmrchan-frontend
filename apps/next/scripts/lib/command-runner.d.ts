import type { SpawnOptions } from 'node:child_process'

interface PlatformOptions {
  platform?: NodeJS.Platform
}

interface ExecutableOptions extends PlatformOptions {
  env?: NodeJS.ProcessEnv
}

type CommandFailureStatus = 'failed' | 'error' | 'timed-out'

interface CommandFailureDetails {
  command?: readonly string[]
  status?: CommandFailureStatus
  exitCode?: number | null
  signal?: NodeJS.Signals | null
  timedOut?: boolean
  artifactDir?: string | null
}

interface RunCommandOptions extends Pick<SpawnOptions, 'env' | 'cwd' | 'stdio'> {
  timeoutMs?: number
  artifactDir?: string | null
  timeoutSettleGraceMs?: number
}

interface CommandResult<Command extends readonly string[]> {
  command: Command
  artifactDir: string | null
  status: 'passed'
  exitCode: 0
  signal: null
}

export class CommandRunError extends Error {
  constructor(message: string, details?: CommandFailureDetails)
  name: 'CommandRunError'
  command: readonly string[]
  status: CommandFailureStatus
  exitCode: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  artifactDir: string | null
}

export function resolveExecutable(command: string, options?: ExecutableOptions): string
export function getBunExecutable(options?: ExecutableOptions): string
export function getBunExecutableFromEnvOnly(options?: ExecutableOptions): string
export function shouldUseShellForCommand(command: string, options?: PlatformOptions): boolean
export function buildSpawnCommand<Args extends readonly string[]>(
  command: string,
  args: Args,
  options?: PlatformOptions
): { command: string; args: Args | ['/d', '/s', '/c', string]; shell: false }
export function getBunRunArgs<T extends string[]>(...args: T): ['--no-env-file', 'run', ...T]
/** Child-process failures reject with CommandRunError. */
export function runCommand<Command extends readonly string[]>(
  command: Command,
  options?: RunCommandOptions
): Promise<CommandResult<Command>>
