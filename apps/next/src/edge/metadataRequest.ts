import {
  buildInternalGatewayUrl,
  withInternalApiGatewayAuth,
  type InternalApiGatewayRuntimeEnv,
} from './internalApiGateway'
import { cancelUnusedResponseBody } from './proxyResponse'
import {
  resolveConfiguredApiBaseUrl,
  resolveVpcOriginForPath,
  type UpstreamRuntimeEnv,
} from './upstream'

export type EdgeMetadataEnv = UpstreamRuntimeEnv & InternalApiGatewayRuntimeEnv

const UPSTREAM_TIMEOUT_MS = 3500

async function readMetadata(env: EdgeMetadataEnv | undefined, path: string, signal: AbortSignal) {
  const headers = new Headers({
    Accept: 'application/json',
    'X-MomiChan-Edge-Metadata': 'true',
  })

  let response: Response
  if (env?.INTERNAL_API_GATEWAY) {
    response = await env.INTERNAL_API_GATEWAY.fetch(
      new Request(buildInternalGatewayUrl(path), {
        method: 'GET',
        headers: withInternalApiGatewayAuth(headers, env),
        signal,
      })
    )
  } else {
    const origin =
      resolveConfiguredApiBaseUrl(env) || resolveVpcOriginForPath(path.split('?')[0] ?? path, env)
    response = await fetch(`${origin}${path}`, { method: 'GET', headers, signal })
  }

  if (!response.ok || signal.aborted) {
    cancelUnusedResponseBody(response)
    return { status: response.status, ok: false as const }
  }

  const data: unknown = await response.json()
  return { status: response.status, ok: true as const, data }
}

export async function fetchEdgeMetadata(env: EdgeMetadataEnv | undefined, path: string) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // A gateway may ignore abort, so bound the wait for both headers and JSON independently of it.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('Edge metadata request timed out'))
    }, UPSTREAM_TIMEOUT_MS)
  })

  try {
    return await Promise.race([readMetadata(env, path, controller.signal), deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
