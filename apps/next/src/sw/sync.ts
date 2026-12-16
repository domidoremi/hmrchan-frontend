import { sw } from './types'

interface ClientSyncResult {
  ok: boolean
  error?: string
  failed?: number
}

export async function triggerClientSync(): Promise<void> {
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (!clients.length) {
    throw new Error('No window client is available to synchronize offline actions')
  }

  const results = await Promise.all(
    clients.map((client) => {
      return new Promise<ClientSyncResult>((resolve) => {
        const channel = new MessageChannel()
        const timeout = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 15000)

        channel.port1.onmessage = (event) => {
          clearTimeout(timeout)
          const data: unknown = event.data
          if (!data || typeof data !== 'object') {
            resolve({ ok: false, error: 'invalid synchronization acknowledgement' })
            return
          }
          const response = data as {
            ok?: unknown
            error?: unknown
            result?: { failed?: unknown }
          }
          resolve({
            ok: response.ok === true,
            ...(typeof response.error === 'string' ? { error: response.error } : {}),
            ...(typeof response.result?.failed === 'number'
              ? { failed: response.result.failed }
              : {}),
          })
        }

        client.postMessage({ type: 'SYNC_OFFLINE_ACTIONS' }, [channel.port2])
      })
    })
  )

  if (results.some((result) => (result.failed ?? 0) > 0)) {
    const error = results.map((result) => result.error).find(Boolean) ?? 'client sync failed'
    throw new Error('Offline action synchronization was not acknowledged: ' + error)
  }

  if (!results.some((result) => result.ok)) {
    const error = results.map((result) => result.error).find(Boolean) ?? 'client sync failed'
    throw new Error(`Offline action synchronization was not acknowledged: ${error}`)
  }
}
