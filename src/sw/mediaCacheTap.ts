export type MediaCacheTapLimits = {
  maxBytes: number
  maxChunks: number
  collectTimeoutMs: number
}

type MediaCacheTapResult = {
  response: Response
  completion: Promise<void>
}

export function createMediaCacheTap(limits: MediaCacheTapLimits) {
  const { maxBytes, maxChunks, collectTimeoutMs } = limits
  for (const [name, value] of Object.entries({ maxBytes, maxChunks, collectTimeoutMs })) {
    if (!Number.isSafeInteger(value) || value < (name === 'maxBytes' ? 0 : 1)) {
      throw new RangeError(`Invalid ${name}`)
    }
  }

  let active: object | null = null

  function bypass(response: Response): MediaCacheTapResult {
    return { response, completion: Promise.resolve() }
  }

  function tryCache(
    response: Response,
    persist: (candidate: Response, size: number) => Promise<void>
  ): MediaCacheTapResult {
    // A busy tap never acquires a reader or retains another response.
    if (active) return bypass(response)
    if (
      response.status !== 200 ||
      !['default', 'basic', 'cors'].includes(response.type) ||
      !response.body ||
      response.bodyUsed ||
      response.body.locked
    ) {
      return bypass(response)
    }

    const announcedLength = response.headers.get('Content-Length')
    if (announcedLength !== null && /^(?:0|[1-9]\d*)$/.test(announcedLength)) {
      const length = Number(announcedLength)
      if (Number.isSafeInteger(length) && length > maxBytes) return bypass(response)
    }

    let responseInit: ResponseInit
    let reader: ReadableStreamDefaultReader<Uint8Array>
    try {
      responseInit = {
        status: response.status,
        statusText: response.statusText,
        headers: new Headers(response.headers),
      }
      reader = response.body.getReader()
    } catch {
      return bypass(response)
    }

    const job = {}
    let phase: 'collecting' | 'persisting' | 'finished' = 'collecting'
    let parts: ArrayBuffer[] = []
    let size = 0
    let clientCancelled = false
    let readerReleased = false
    let collectionTimer: ReturnType<typeof setTimeout> | undefined
    const deadline = performance.now() + collectTimeoutMs
    let resolveCompletion!: () => void
    const completion = new Promise<void>((resolve) => {
      resolveCompletion = resolve
    })

    function releaseReader() {
      if (readerReleased) return
      try {
        reader.releaseLock()
        readerReleased = true
      } catch {
        // An outstanding client read retains the lock until it settles.
      }
    }

    function clearCollection() {
      if (collectionTimer !== undefined) clearTimeout(collectionTimer)
      collectionTimer = undefined
      parts = []
    }

    function finish() {
      if (phase === 'finished') return
      clearCollection()
      phase = 'finished'
      // An abandoned wrapper may still be forwarding after a newer admission.
      if (active === job) active = null
      resolveCompletion()
    }

    function stopCollection() {
      if (phase === 'collecting') finish()
    }

    function deadlineExpired() {
      if (phase === 'collecting' && performance.now() >= deadline) stopCollection()
      return phase !== 'collecting'
    }

    function scheduleCollectionDeadline() {
      if (deadlineExpired()) return
      // Long valid deadlines must not overflow the platform's timer delay.
      const delay = Math.min(deadline - performance.now(), 2_147_483_647)
      collectionTimer = setTimeout(() => {
        collectionTimer = undefined
        if (!deadlineExpired()) scheduleCollectionDeadline()
      }, delay)
    }

    function collect(value: Uint8Array) {
      if (deadlineExpired()) return
      try {
        if (
          !(value instanceof Uint8Array) ||
          value.byteLength > maxBytes - size ||
          parts.length >= maxChunks
        ) {
          stopCollection()
          return
        }
        // Retain only an independent copy of this view's exact bytes.
        const copy = new Uint8Array(value.byteLength)
        copy.set(value)
        parts.push(copy.buffer)
        size += copy.byteLength
      } catch {
        stopCollection()
        return
      }
      deadlineExpired()
    }

    function persistAtEof() {
      if (deadlineExpired()) return
      let candidate: Response
      try {
        candidate = new Response(new Blob(parts), responseInit)
      } catch {
        stopCollection()
        return
      }
      if (deadlineExpired()) return
      clearCollection()
      phase = 'persisting'
      const operation = Promise.resolve().then(() => persist(candidate, size))
      // Handle storage failure immediately, and retain the slot until settlement.
      void operation.then(finish, finish)
    }

    active = job
    try {
      scheduleCollectionDeadline()
      const body = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            let entry: ReadableStreamReadResult<Uint8Array>
            try {
              entry = await reader.read()
            } catch (error) {
              stopCollection()
              releaseReader()
              if (!clientCancelled) controller.error(error)
              return
            }
            if (clientCancelled) return
            if (entry.done) {
              controller.close()
              releaseReader()
              persistAtEof()
              return
            }
            collect(entry.value)
            controller.enqueue(entry.value)
          },
          async cancel(reason) {
            clientCancelled = true
            stopCollection()
            try {
              await reader.cancel(reason)
            } finally {
              releaseReader()
            }
          },
        },
        // Only client demand may read from the original response.
        { highWaterMark: 0 }
      )
      return { response: new Response(body, responseInit), completion }
    } catch {
      // Construction has issued no read, so the original body can be restored.
      finish()
      releaseReader()
      return { response, completion }
    }
  }

  return { tryCache }
}
