import { sw } from './types'

interface ClientSyncResult {
  status: 'success' | 'failed' | 'unavailable'
  error?: string
}

export async function triggerClientSync(): Promise<void> {
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (!clients.length) {
    throw new Error('No window client is available to synchronize offline actions')
  }

  const results = await Promise.all(
    clients.map(async (client) => {
      const channel = new MessageChannel()
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        return await new Promise<ClientSyncResult>((resolve) => {
          timeout = setTimeout(() => resolve({ status: 'unavailable', error: 'timeout' }), 15000)

          channel.port1.onmessage = (event) => {
            const data: unknown = event.data
            if (!data || typeof data !== 'object') {
              resolve({ status: 'unavailable', error: 'invalid synchronization acknowledgement' })
              return
            }
            const response = data as {
              ok?: unknown
              error?: unknown
              result?: { failed?: unknown; retryAt?: unknown }
            }
            const failed = response.result?.failed
            if (response.ok === false && typeof response.error === 'string') {
              resolve({ status: 'failed', error: response.error })
            } else if (
              (typeof failed === 'number' && failed > 0) ||
              typeof response.result?.retryAt === 'number'
            ) {
              resolve({ status: 'failed' })
            } else {
              resolve({ status: response.ok === true ? 'success' : 'unavailable' })
            }
          }

          try {
            client.postMessage({ type: 'SYNC_OFFLINE_ACTIONS' }, [channel.port2])
          } catch (error) {
            // A window can disappear after matchAll, before taking ownership of the port.
            channel.port2.close()
            resolve({
              status: 'unavailable',
              error:
                error instanceof Error || error instanceof DOMException
                  ? error.message
                  : 'window unavailable',
            })
          }
        })
      } finally {
        clearTimeout(timeout)
        channel.port1.onmessage = null
        channel.port1.close()
      }
    })
  )

  const failures = results.filter((result) => result.status === 'failed')
  if (failures.length || !results.some((result) => result.status === 'success')) {
    const sources = failures.length ? failures : results
    const error = sources.find((result) => result.error)?.error ?? 'client sync failed'
    throw new Error(`Offline action synchronization was not acknowledged: ${error}`)
  }
}
