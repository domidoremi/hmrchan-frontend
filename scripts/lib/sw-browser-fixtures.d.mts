import type { Buffer } from 'node:buffer'

export interface SwBrowserFixtureRoute {
  bytes: Buffer
  contentType: string
  stream?: boolean
}

export interface SwBrowserFixtureRequest {
  id: number
  server: 'origin' | 'proxy'
  pathname: string
  headers: Record<string, string>
  startedAt: string
  finishedAt: string | null
  closedAt: string | null
  status: number
  bytesWritten: number
  chunks: { bytesWritten: number; at: string }[]
  aborted: boolean
}

export interface SwBrowserFixtureDenial {
  server: 'origin' | 'proxy'
  reason: string
  at: string
}

export interface SwBrowserFixtureError {
  server: 'origin' | 'proxy'
  phase: string
  code: string
  message: string
  at: string
}

export interface SwBrowserFixtureSnapshot {
  runId: string
  origin: string
  proxyOrigin: string
  state: 'starting' | 'open' | 'closing' | 'closed'
  requests: SwBrowserFixtureRequest[]
  denied: SwBrowserFixtureDenial[]
  errors: SwBrowserFixtureError[]
  resources: { listeningServers: number; sockets: number; upstreams: number; timers: number }
}

export interface SwBrowserFixtures {
  origin: string
  proxyOrigin: string
  requests: SwBrowserFixtureRequest[]
  denied: SwBrowserFixtureDenial[]
  errors: SwBrowserFixtureError[]
  close(): Promise<void>
  snapshot(): SwBrowserFixtureSnapshot
}

/** Assets use no-store; media use fixed public, max-age=0. Range requests receive full 200 responses. */
export function createSwBrowserFixtures(options: {
  assets: Map<string, SwBrowserFixtureRoute>
  media: Map<string, SwBrowserFixtureRoute>
  runId: string
}): Promise<SwBrowserFixtures>
