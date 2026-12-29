import { sw } from './types'

type SyncReply = { ok: true } | { ok: false; error: string }

function requestClientSync(client: WindowClient): Promise<SyncReply> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const finish = (reply: SyncReply) => {
      clearTimeout(timeout)
      port1.onmessage = null
      port1.onmessageerror = null
      port1.close()
      resolve(reply)
    }
    const timeout = setTimeout(() => finish({ ok: false, error: 'timeout' }), 15000)

    port1.onmessage = (event) => {
      const data: unknown = event.data
      if (data && typeof data === 'object' && 'ok' in data && data.ok === true) {
        finish({ ok: true })
        return
      }
      const error =
        data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : 'invalid synchronization acknowledgement'
      finish({ ok: false, error })
    }
    port1.onmessageerror = () =>
      finish({ ok: false, error: 'invalid synchronization acknowledgement' })

    try {
      client.postMessage({ type: 'SYNC_OFFLINE_ACTIONS' }, [port2])
    } catch {
      // A tab can close after matchAll(). Other tabs may still acknowledge the sync.
      port2.close()
      finish({ ok: false, error: 'client unavailable' })
    }
  })
}

export async function triggerClientSync(): Promise<void> {
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (!clients.length) {
    throw new Error('No window client is available to synchronize offline actions')
  }

  const results = await Promise.all(clients.map(requestClientSync))

  if (!results.some((result) => result.ok)) {
    const error = results.find((result) => !result.ok)?.error ?? 'client sync failed'
    throw new Error(`Offline action synchronization was not acknowledged: ${error}`)
  }
}
