export interface HistoryPostTarget {
  id: string
  latest: boolean
}

export type HistoryMutation =
  | { kind: 'track'; scope: 'browsing' | 'search' }
  | { kind: 'remove'; scope: 'browsing'; historyId: string; post: HistoryPostTarget | undefined }
  | { kind: 'clear'; scope: 'browsing' | 'search' | 'all' }

type PendingMutation = HistoryMutation & { completion: Promise<void> }
const pendingByOwner = new Map<string, Set<PendingMutation>>()

function waitForCompletion<T>(completion: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return completion
  signal.throwIfAborted()

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup()
      reject(signal.reason)
    }
    const cleanup = () => signal.removeEventListener('abort', onAbort)

    signal.addEventListener('abort', onAbort, { once: true })
    completion.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (error) => {
        cleanup()
        reject(error)
      }
    )
  })
}

export async function withHistoryMutation<T>(
  principalId: string,
  change: HistoryMutation,
  operation: () => Promise<T>,
  signal?: AbortSignal | null
): Promise<T> {
  signal?.throwIfAborted()
  const pending = pendingByOwner.get(principalId) ?? new Set<PendingMutation>()
  const blockers: Promise<void>[] = []
  for (const previous of pending) {
    if (previous.kind === 'track' && change.kind === 'track') continue
    if (previous.scope === change.scope || previous.scope === 'all' || change.scope === 'all') {
      blockers.push(previous.completion)
    }
  }

  // Reserve both histories for an all-clear before waiting on either one.
  const completion = Promise.withResolvers<void>()
  const current = { ...change, completion: completion.promise }
  pending.add(current)
  pendingByOwner.set(principalId, pending)
  try {
    if (blockers.length) await waitForCompletion(Promise.all(blockers), signal)
    signal?.throwIfAborted()
    return await operation()
  } finally {
    pending.delete(current)
    if (!pending.size) pendingByOwner.delete(principalId)
    completion.resolve()
  }
}

export function withHistoryViewTracking<T>(
  principalId: string,
  operation: () => Promise<T>
): Promise<T> {
  return withHistoryMutation(principalId, { kind: 'track', scope: 'browsing' }, operation)
}

export function withHistoryViewClear<T>(
  principalId: string,
  operation: () => Promise<T>,
  signal?: AbortSignal | null
): Promise<T> {
  return withHistoryMutation(principalId, { kind: 'clear', scope: 'browsing' }, operation, signal)
}
