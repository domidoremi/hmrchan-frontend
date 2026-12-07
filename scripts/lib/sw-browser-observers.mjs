/** Read native Cache Storage and optionally existing IDB without calling the worker. */
export async function readMediaState({ url, cacheName, cacheOnly = false }) {
  const observedAt = performance.now()
  const target = new URL(url, location.href).href
  if (typeof cacheName !== 'string' || !cacheName) {
    throw new TypeError('An exact media cache name is required')
  }

  let cache = null
  const cached = await caches.match(target, { cacheName })
  if (cached) {
    const body = await cached.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', body)
    cache = {
      status: cached.status,
      bytes: body.byteLength,
      sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
        ''
      ),
      cachedAt: cached.headers.get('X-Cached-At'),
    }
  }

  if (cacheOnly) return { observedAt, cache, database: null }

  const databaseName = 'hmrchan-cache'
  const existing = (await indexedDB.databases()).find((entry) => entry.name === databaseName)
  if (!existing) {
    return { observedAt, cache, database: { exists: false, version: null, meta: null } }
  }

  let connection = null
  try {
    connection = await new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName)
      let openFailure = null
      let opened = null

      request.onupgradeneeded = () => {
        openFailure = new Error('The observed database disappeared; database creation was aborted')
        opened = request.result
        try {
          request.transaction.abort()
        } catch (error) {
          openFailure = error
        } finally {
          opened.close()
        }
      }
      request.onerror = () => {
        if (opened) opened.close()
        reject(openFailure ?? request.error ?? new Error('Existing database open failed'))
      }
      request.onblocked = () => {
        openFailure = new Error('Existing database observation was blocked')
        if (opened) opened.close()
        reject(openFailure)
      }
      request.onsuccess = () => {
        opened = request.result
        if (openFailure) {
          opened.close()
          reject(openFailure)
          return
        }
        resolve(opened)
      }
    })

    const meta = await new Promise((resolve, reject) => {
      const transaction = connection.transaction('media-meta', 'readonly')
      let value = null
      let readFailure = null

      transaction.oncomplete = () => {
        if (readFailure) reject(readFailure)
        else resolve(value)
      }
      transaction.onabort = () => {
        reject(readFailure ?? transaction.error ?? new DOMException('Read aborted', 'AbortError'))
      }
      transaction.onerror = (event) => {
        readFailure ??=
          event.target?.error ?? transaction.error ?? new Error('Metadata read failed')
      }

      try {
        const request = transaction.objectStore('media-meta').get(target)
        request.onsuccess = () => {
          value = request.result ?? null
        }
        request.onerror = () => {
          readFailure ??= request.error ?? new Error('Metadata request failed')
        }
      } catch (error) {
        readFailure = error
        try {
          transaction.abort()
        } catch {
          // A terminal transaction still settles through its registered event handlers.
        }
      }
    })

    return { observedAt, cache, database: { exists: true, version: connection.version, meta } }
  } finally {
    if (connection) connection.close()
  }
}

/** Consume one fetch body once, preserving the page's monotonic timing and failures. */
export async function consumeResponse(url) {
  const result = {
    success: false,
    url,
    start: performance.now(),
    header: null,
    firstChunk: null,
    eof: null,
    status: null,
    contentLength: null,
    contentType: null,
    cachedAt: null,
    bytes: 0,
    sha256: null,
    chunkSizes: [],
    detail: null,
    controller: navigator.serviceWorker.controller?.scriptURL ?? null,
    document: location.href,
    visibility: document.visibilityState,
  }
  let reader = null
  const chunks = []
  try {
    result.url = new URL(url, location.href).href
    const response = await fetch(result.url, { cache: 'no-store' })
    result.header = performance.now()
    result.status = response.status
    result.contentLength = response.headers.get('Content-Length')
    result.contentType = response.headers.get('Content-Type')
    result.cachedAt = response.headers.get('X-Cached-At')

    if (response.body) {
      reader = response.body.getReader()
      while (true) {
        const entry = await reader.read()
        if (entry.done) {
          result.eof = performance.now()
          break
        }
        result.firstChunk ??= performance.now()
        result.chunkSizes.push(entry.value.byteLength)
        result.bytes += entry.value.byteLength
        chunks.push(entry.value)
      }
    } else {
      result.eof = performance.now()
    }

    const body = new Uint8Array(result.bytes)
    let offset = 0
    for (const chunk of chunks) {
      body.set(chunk, offset)
      offset += chunk.byteLength
    }
    const digest = await crypto.subtle.digest('SHA-256', body)
    result.sha256 = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')
    result.success = true
  } catch (error) {
    result.detail = {
      name: error?.name ?? 'Error',
      message: error?.message ?? String(error),
      stack: error?.stack ?? null,
    }
  } finally {
    if (reader) {
      try {
        reader.releaseLock()
      } catch (error) {
        result.success = false
        result.detail ??= {
          name: error?.name ?? 'Error',
          message: error?.message ?? String(error),
          stack: error?.stack ?? null,
        }
      }
    }
  }
  return result
}

/** Observe a visible native media element with a fixed ten-second deadline. */
export async function consumeElement({ kind, url, expectFailure = false }) {
  const start = performance.now()
  const result = {
    success: false,
    kind,
    url,
    expectFailure,
    start,
    deadline: start + 10_000,
    finishedAt: null,
    outcome: null,
    controller: navigator.serviceWorker.controller?.scriptURL ?? null,
    document: location.href,
    visibility: document.visibilityState,
    events: [],
    load: null,
    decode: { state: 'not-started', at: null, detail: null },
    play: { state: 'not-started', at: null, detail: null },
    ended: null,
    element: null,
    detail: null,
    cleanup: { removed: false, errors: [] },
  }
  let element = null
  let timer = null
  let settled = false
  const listeners = []

  const describeError = (error) => ({
    name: error?.name ?? 'Error',
    message: error?.message ?? String(error),
    stack: error?.stack ?? null,
  })
  const snapshot = () => {
    if (!element) return null
    const bounds = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      document: location.href,
      visibility: document.visibilityState,
      controller: navigator.serviceWorker.controller?.scriptURL ?? null,
      online: navigator.onLine,
      isConnected: element.isConnected,
      src: element.getAttribute('src'),
      currentSrc: element.currentSrc,
      display: style.display,
      cssVisibility: style.visibility,
      bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      ...(kind === 'image'
        ? { complete: element.complete, width: element.naturalWidth, height: element.naturalHeight }
        : {
            width: element.videoWidth,
            height: element.videoHeight,
            duration: Number.isFinite(element.duration) ? element.duration : null,
            readyState: element.readyState,
            networkState: element.networkState,
            currentTime: element.currentTime,
            paused: element.paused,
            ended: element.ended,
            mediaError: element.error
              ? { code: element.error.code, message: element.error.message }
              : null,
          }),
    }
  }
  const note = (name, extra = {}) => {
    const at = performance.now()
    result.events.push({ name, at, elapsed: at - start, ...extra })
    result.element = snapshot()
  }
  const listen = (name, handler) => {
    element.addEventListener(name, handler)
    listeners.push([name, handler])
  }

  try {
    if (kind !== 'image' && kind !== 'video') {
      throw new TypeError('Media kind must be image or video')
    }
    if (typeof expectFailure !== 'boolean') {
      throw new TypeError('expectFailure must be a boolean')
    }
    if (document.visibilityState !== 'visible') {
      throw new Error('The media consumer document must be visible')
    }
    if (!document.body) throw new Error('The media consumer document has no body')

    result.url = new URL(url, location.href).href
    element = document.createElement(kind === 'image' ? 'img' : 'video')
    if (kind === 'video') {
      element.muted = true
      element.playsInline = true
      element.preload = 'auto'
    }

    await new Promise((resolve) => {
      const finish = (outcome, success, detail = null) => {
        if (settled) return
        if (outcome !== 'timeout' && performance.now() >= result.deadline) {
          outcome = 'timeout'
          success = false
          detail = describeError(
            new DOMException('The media consumer exceeded 10000 ms', 'TimeoutError')
          )
        } else if (success && document.visibilityState !== 'visible') {
          outcome = 'document-hidden'
          success = false
          detail = describeError(new Error('The media consumer document stopped being visible'))
        }
        settled = true
        result.outcome = outcome
        result.success = success
        result.detail = detail
        result.finishedAt = performance.now()
        result.element = snapshot()
        clearTimeout(timer)
        resolve()
      }
      const fail = (outcome, error) => finish(outcome, false, describeError(error))
      let nativeError = null
      const completeMediaError = () => {
        if (nativeError && (kind === 'image' || result.play.state !== 'pending')) {
          finish('media-error', expectFailure, nativeError)
        }
      }
      const completeVideo = () => {
        if (settled || result.play.state !== 'fulfilled' || result.ended === null) return
        if (element.videoWidth !== 64 || element.videoHeight !== 64) {
          fail(
            'dimensions-mismatch',
            new Error('The decoded video must be exactly 64 by 64 pixels')
          )
          return
        }
        if (!Number.isFinite(element.duration) || element.duration <= 0) {
          fail(
            'duration-invalid',
            new Error('The decoded video must have a positive finite duration')
          )
          return
        }
        if (expectFailure) {
          fail('unexpected-success', new Error('The video played despite an expected media error'))
          return
        }
        finish('played', true)
      }

      timer = setTimeout(
        () => {
          note('deadline')
          fail('timeout', new DOMException('The media consumer exceeded 10000 ms', 'TimeoutError'))
        },
        Math.max(0, result.deadline - performance.now())
      )

      for (const name of [
        'loadstart',
        'progress',
        'suspend',
        'stalled',
        'waiting',
        'abort',
        'emptied',
        'loadedmetadata',
        'loadeddata',
        'canplay',
        'playing',
      ]) {
        listen(name, () => {
          if (!settled) note(name)
        })
      }

      listen('error', () => {
        if (settled) return
        const mediaError = element.error
          ? { code: element.error.code, message: element.error.message }
          : null
        note('error', { mediaError })
        nativeError = mediaError ?? {
          name: 'MediaError',
          message: 'The native image element emitted an error',
        }
        completeMediaError()
      })

      if (kind === 'image') {
        listen('load', () => {
          if (settled) return
          result.load = performance.now()
          note('load')
          result.decode = { state: 'pending', at: performance.now(), detail: null }
          note('decode-started')
          void (async () => {
            try {
              await element.decode()
              if (settled) return
              result.decode = { state: 'fulfilled', at: performance.now(), detail: null }
              note('decode-fulfilled')
              if (element.naturalWidth !== 2 || element.naturalHeight !== 2) {
                fail(
                  'dimensions-mismatch',
                  new Error('The decoded image must be exactly 2 by 2 pixels')
                )
                return
              }
              if (expectFailure) {
                fail(
                  'unexpected-success',
                  new Error('The image decoded despite an expected media error')
                )
                return
              }
              finish('decoded', true)
            } catch (error) {
              if (settled) return
              result.decode = {
                state: 'rejected',
                at: performance.now(),
                detail: describeError(error),
              }
              note('decode-rejected', { detail: result.decode.detail })
              fail('decode-rejected', error)
            }
          })()
        })
      } else {
        listen('ended', () => {
          if (settled) return
          result.ended = performance.now()
          note('ended')
          completeVideo()
        })
      }

      document.body.append(element)
      note('appended')
      const style = getComputedStyle(element)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse'
      ) {
        fail('element-hidden', new Error('The native media element must not be hidden'))
        return
      }
      element.src = result.url
      note('source-assigned')

      if (kind === 'video') {
        result.play = { state: 'pending', at: performance.now(), detail: null }
        note('play-started')
        let playback
        try {
          playback = element.play()
        } catch (error) {
          result.play = { state: 'rejected', at: performance.now(), detail: describeError(error) }
          note('play-rejected', { detail: result.play.detail })
          fail('play-rejected', error)
          return
        }
        void Promise.resolve(playback).then(
          () => {
            try {
              if (settled) return
              result.play = { state: 'fulfilled', at: performance.now(), detail: null }
              note('play-fulfilled')
              if (nativeError) completeMediaError()
              else completeVideo()
            } catch (error) {
              fail('play-observation-failed', error)
            }
          },
          (error) => {
            if (settled) return
            result.play = { state: 'rejected', at: performance.now(), detail: describeError(error) }
            note('play-rejected', { detail: result.play.detail })
            if (nativeError) completeMediaError()
            else if (!expectFailure) fail('play-rejected', error)
          }
        )
      }
    })
  } catch (error) {
    result.success = false
    result.outcome = 'observation-failed'
    result.detail = describeError(error)
    result.finishedAt = performance.now()
    result.element = snapshot()
  } finally {
    settled = true
    clearTimeout(timer)
    if (element) {
      for (const [name, handler] of listeners) element.removeEventListener(name, handler)
      const cleanups =
        kind === 'video'
          ? [
              () => element.pause(),
              () => element.removeAttribute('src'),
              () => element.load(),
              () => element.remove(),
            ]
          : [() => element.removeAttribute('src'), () => element.remove()]
      for (const cleanup of cleanups) {
        try {
          cleanup()
        } catch (error) {
          result.cleanup.errors.push(describeError(error))
        }
      }
      result.cleanup.removed = !element.isConnected
      if (result.cleanup.errors.length) {
        result.success = false
        result.detail ??= result.cleanup.errors[0]
      }
    }
  }
  return result
}
