const activeTracks = new Map<string, Set<Promise<void>>>()
const activeClears = new Map<string, Promise<void>>()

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

export async function withHistoryViewTracking<T>(
  principalId: string,
  operation: () => Promise<T>
): Promise<T> {
  while (activeClears.has(principalId)) {
    await activeClears.get(principalId)
  }

  let finishTrack!: () => void
  const trackCompletion = new Promise<void>((resolve) => {
    finishTrack = resolve
  })
  const ownerTracks = activeTracks.get(principalId) ?? new Set<Promise<void>>()
  ownerTracks.add(trackCompletion)
  activeTracks.set(principalId, ownerTracks)

  try {
    return await operation()
  } finally {
    ownerTracks.delete(trackCompletion)
    if (ownerTracks.size === 0 && activeTracks.get(principalId) === ownerTracks) {
      activeTracks.delete(principalId)
    }
    finishTrack()
  }
}

export async function withHistoryViewClear<T>(
  principalId: string,
  operation: () => Promise<T>,
  signal?: AbortSignal | null
): Promise<T> {
  let clearCompletion: Promise<void>
  let finishClear!: () => void

  while (true) {
    signal?.throwIfAborted()
    const activeClear = activeClears.get(principalId)
    if (activeClear) {
      await waitForCompletion(activeClear, signal)
      continue
    }

    clearCompletion = new Promise<void>((resolve) => {
      finishClear = resolve
    })
    activeClears.set(principalId, clearCompletion)
    break
  }

  try {
    const tracks = activeTracks.get(principalId)
    if (tracks?.size) {
      await waitForCompletion(Promise.allSettled([...tracks]), signal)
    }
    signal?.throwIfAborted()
    return await operation()
  } finally {
    if (activeClears.get(principalId) === clearCompletion) {
      activeClears.delete(principalId)
    }
    finishClear()
  }
}
