import { sw } from './types'

export async function triggerClientSync(): Promise<void> {
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (!clients.length) {
    throw new Error('No window client is available to synchronize offline actions')
  }

  const results = await Promise.all(
    clients.map((client) => {
      return new Promise<{ ok: boolean; error?: string }>((resolve) => {
        const channel = new MessageChannel()
        const finish = (result: { ok: boolean; error?: string }) => {
          clearTimeout(timeout)
          channel.port1.onmessage = null
          channel.port1.close()
          channel.port2.close()
          resolve(result)
        }
        const timeout = setTimeout(() => finish({ ok: false, error: 'timeout' }), 15000)

        channel.port1.onmessage = (event) => {
          const data: unknown = event.data
          if (data && typeof data === 'object' && 'ok' in data && data.ok === true) {
            finish({ ok: true })
          } else {
            const error =
              data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
                ? data.error
                : 'invalid synchronization acknowledgement'
            finish({ ok: false, error })
          }
        }

        try {
          client.postMessage({ type: 'SYNC_OFFLINE_ACTIONS' }, [channel.port2])
        } catch (error) {
          finish({
            ok: false,
            error: error instanceof Error ? error.message : 'client message delivery failed',
          })
        }
      })
    })
  )

  if (!results.some((result) => result.ok)) {
    const error = results.map((result) => result.error).find(Boolean) ?? 'client sync failed'
    throw new Error(`Offline action synchronization was not acknowledged: ${error}`)
  }
}
