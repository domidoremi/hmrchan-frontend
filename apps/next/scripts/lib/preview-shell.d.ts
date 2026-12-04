import type { ChildProcess, SpawnOptions, StdioOptions } from 'node:child_process'
import type { IncomingHttpHeaders } from 'node:http'

type CandidatePorts = readonly (number | string)[]

interface EnvOptions {
  env?: NodeJS.ProcessEnv
}

interface AuditRedisOptions {
  redisContainer?: string
  redisPassword?: string
  redisDb?: string | number
}

interface AuditTrustOptions extends AuditRedisOptions {
  ttlSeconds?: number
}

interface ExitProcess extends Pick<ChildProcess, 'exitCode' | 'killed'> {
  once(event: 'close' | 'error', listener: () => void): void
  unref?(): void
}

interface PreviewOutput {
  on(event: 'data', listener: (chunk: string | Buffer) => void): void
  destroy?(): void
}

interface PreviewProcess extends ExitProcess {
  pid?: number | undefined
  stdout?: PreviewOutput | null
  stderr?: PreviewOutput | null
  on(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): void
  on(event: 'error', listener: (error: Error) => void): void
}

interface LocalApiBridgeOptions extends EnvOptions {
  host?: string
  network?: string
  image?: string
  startupTimeoutMs?: number
}

interface BridgeDefinition {
  container: string
  envKey: string
  preferredPort: number
  targetPort?: number
}

interface Bridge {
  name: string
  container: string
  containerName: string
  envKey: string
  port: number
  baseUrl: string
}

interface ManagedBridge {
  readonly envPatch: NodeJS.ProcessEnv
  start(): Promise<unknown>
  stop(): Promise<void>
  formatDiagnosticsLines(): string[]
}

interface PreviewShellOptions extends EnvOptions {
  preferredPort?: number
  host?: string
  healthPath?: string
  startupTimeoutMs?: number
  maxOutputLines?: number
  logOutput?: boolean
  outDir?: string | undefined
  candidatePorts?: CandidatePorts
  allowRandomPortFallback?: boolean
  serverMode?: 'vite' | 'pages'
  localApiBridgeFactory?: (env: NodeJS.ProcessEnv) => ManagedBridge
  serverSpawner?: (
    command: string,
    args: readonly string[],
    options: SpawnOptions
  ) => PreviewProcess
}

type PreviewProbeResult =
  { ok: boolean; status: number; error: null } | { ok: false; status: null; error: string }

export function findAvailablePort(preferredPort?: number, host?: string): Promise<number>
export function findAvailablePortFromCandidates(
  candidatePorts?: CandidatePorts,
  options?: { allowRandomFallback?: boolean; host?: string }
): Promise<number>
export function runBunTask(
  task: string,
  options?: EnvOptions & { stdio?: StdioOptions }
): Promise<void>
export function runCommandCapture(
  command: string,
  args: readonly string[],
  options?: EnvOptions
): Promise<string>
export function clearLocalAuditRateLimitState(
  env?: NodeJS.ProcessEnv,
  options?: AuditRedisOptions & { patterns?: readonly string[] }
): Promise<number>
export function grantLocalAuditClientTrust(
  env?: NodeJS.ProcessEnv,
  options?: AuditTrustOptions & { attempts?: number; delayMs?: number }
): Promise<number>
export function grantLocalAuditTurnstileTrust(
  env?: NodeJS.ProcessEnv,
  requestHeaders?: IncomingHttpHeaders,
  options?: AuditTrustOptions
): Promise<number>
export function terminateProcessTree(pid?: number): Promise<void>
export function waitForProcessExit(child?: ExitProcess | null, timeoutMs?: number): Promise<void>

export class LocalApiBridgeManager {
  constructor(options?: LocalApiBridgeOptions)
  env: NodeJS.ProcessEnv
  host: string
  network: string
  image: string
  startupTimeoutMs: number
  bridges: Bridge[]
  get envPatch(): NodeJS.ProcessEnv
  formatDiagnosticsLines(): string[]
  waitForBridge(baseUrl: string): Promise<void>
  startBridge(name: string, definition: BridgeDefinition): Promise<Bridge>
  start(): Promise<this>
  stop(): Promise<void>
}

export class PreviewShellManager {
  constructor(options?: PreviewShellOptions)
  host: string
  effectiveEnv: NodeJS.ProcessEnv
  localApiBridge: ManagedBridge | null
  port: number | null
  child: PreviewProcess | null
  get baseUrl(): string | null
  ensurePort(): Promise<void>
  appendOutput(source: 'stdout' | 'stderr', chunk: string | Buffer): void
  probe(path?: string, timeoutMs?: number): Promise<PreviewProbeResult>
  isHealthy(path?: string): Promise<boolean>
  formatDiagnosticsLines(): string[]
  start(): Promise<this>
  stop(): Promise<void>
  restart(): Promise<this>
}
