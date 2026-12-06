type ServerPayloadClassification = 'empty' | 'hmrchan-frontend' | 'foreign-vite' | 'unknown'

type HttpTextProbe =
  | {
      ok: true
      status: number
      text: string
      classification: ServerPayloadClassification
    }
  | {
      ok: false
      status: null
      text: ''
      classification: 'unreachable'
      error: string
    }

interface DevServerOptions {
  host: string
  port: number
  strictPort: boolean
}

export function classifyServerPayload(payload: unknown): ServerPayloadClassification
export function probeHttpText(
  url: Parameters<typeof fetch>[0],
  timeoutMs?: number
): Promise<HttpTextProbe>
export function parseDevServerArgs(argv: readonly string[]): DevServerOptions
export function assertDevOriginIsSafe(options?: {
  port?: number | undefined
  timeoutMs?: number | undefined
}): Promise<void>
export function buildViteArgs(
  argv: readonly string[],
  options?: { host?: string | undefined; strictPort?: boolean | undefined }
): string[]
