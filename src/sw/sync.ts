import { sw } from './types'

function requestClientSync(client: WindowClient, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    const finish = (error?: Error) => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      channel.port1.onmessage = null
      channel.port1.close()
      channel.port2.close()
      if (error) reject(error)
      else resolve()
    }
    const cancel = () => finish(new Error('Another window acknowledged synchronization'))
    const timeout = setTimeout(() => finish(new Error('timeout')), 15000)
    signal.addEventListener('abort', cancel)

    channel.port1.onmessage = (event) => {
      const data: unknown = event.data
      if (data && typeof data === 'object' && 'ok' in data && data.ok === true) {
        finish()
        return
      }
      const error =
        data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : 'invalid synchronization acknowledgement'
      finish(new Error(error))
    }

    try {
      client.postMessage({ type: 'SYNC_OFFLINE_ACTIONS' }, [channel.port2])
    } catch (error) {
      finish(error instanceof Error ? error : new Error('client message delivery failed'))
    }
  })
}

export async function triggerClientSync(): Promise<void> {
  const clients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (!clients.length) {
    throw new Error('No window client is available to synchronize offline actions')
  }

  const controller = new AbortController()
  try {
    await Promise.any(clients.map((client) => requestClientSync(client, controller.signal)))
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error
    const cause: unknown = error.errors.find(
      (reason: unknown) => reason instanceof Error && reason.message
    )
    const message = cause instanceof Error ? cause.message : 'client sync failed'
    throw new Error(`Offline action synchronization was not acknowledged: ${message}`)
  } finally {
    // Stop listening for replies without cancelling the work already sent to other windows.
    controller.abort()
  }
}
