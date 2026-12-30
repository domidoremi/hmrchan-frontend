// @vitest-environment node

import { setImmediate } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMediaCacheTap } from '../mediaCacheTap'
import type { MediaCacheTapLimits } from '../mediaCacheTap'

type Observation<T> = {
  status: 'pending' | 'fulfilled' | 'rejected'
  value?: T
  reason?: unknown
}

function observe<T>(promise: PromiseLike<T>): Observation<T> {
  const state: Observation<T> = { status: 'pending' }
  void Promise.resolve(promise).then(
    (value) => {
      state.status = 'fulfilled'
      state.value = value
    },
    (reason: unknown) => {
      state.status = 'rejected'
      state.reason = reason
    }
  )
  return state
}

async function nextTurn(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await setImmediate()
}

function makeTap(overrides: Partial<MediaCacheTapLimits> = {}) {
  return createMediaCacheTap({
    maxBytes: 8,
    maxChunks: 4,
    collectTimeoutMs: 60_000,
    ...overrides,
  })
}

function chunkSource(chunks: Uint8Array[], init: ResponseInit = {}) {
  let index = 0
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    const chunk = chunks[index++]
    if (chunk === undefined) controller.close()
    else controller.enqueue(chunk)
  })
  const cancel = vi.fn<(reason: unknown) => void>()
  const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 })
  return { response: new Response(body, init), body, pull, cancel }
}

function manualSource(onCancel: (reason: unknown) => void | PromiseLike<void> = () => {}) {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const pulled = Promise.withResolvers<void>()
  const pull = vi.fn(() => {
    pulled.resolve()
  })
  const cancel = vi.fn(onCancel)
  const body = new ReadableStream<Uint8Array>(
    {
      start(value) {
        controller = value
      },
      pull,
      cancel,
    },
    { highWaterMark: 0 }
  )
  return { response: new Response(body), body, controller, pulled: pulled.promise, pull, cancel }
}

function makePersist() {
  return vi
    .fn<(_candidate: Response, _size: number) => Promise<void>>()
    .mockResolvedValue(undefined)
}

async function bytes(response: Response): Promise<number[]> {
  return Array.from(new Uint8Array(await response.arrayBuffer()))
}

async function expectAdmission(tap: ReturnType<typeof createMediaCacheTap>): Promise<void> {
  const source = chunkSource([Uint8Array.of(7)])
  const persist = makePersist()
  const result = tap.tryCache(source.response, persist)
  expect(result.response).not.toBe(source.response)
  expect(await bytes(result.response)).toEqual([7])
  await result.completion
  expect(persist).toHaveBeenCalledTimes(1)
}

function fakeCollectionClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  return {
    set(value: number) {
      now = value
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('media cache response tap', () => {
  it('delivers synchronously without pre-reading and persists exact snapshots only after client EOF', async () => {
    const backing = Uint8Array.from([99, 1, 2, 3, 99])
    const view = backing.subarray(1, 4)
    const source = chunkSource([view, Uint8Array.of(4, 5)], {
      status: 200,
      statusText: 'Media ready',
      headers: {
        'Content-Type': 'image/webp',
        'Cache-Control': 'public, max-age=60',
        'X-Media-Test': 'preserved',
      },
    })
    const persist = makePersist()
    const result = makeTap().tryCache(source.response, persist)
    const completion = observe(result.completion)

    expect(result.response).not.toBe(source.response)
    expect(result.response.status).toBe(200)
    expect(result.response.statusText).toBe('Media ready')
    expect(Array.from(result.response.headers)).toEqual(Array.from(source.response.headers))
    await nextTurn()
    expect(source.pull).not.toHaveBeenCalled()
    expect(completion.status).toBe('pending')

    const reader = result.response.body!.getReader()
    const first = await reader.read()
    expect(Array.from(first.value!)).toEqual([1, 2, 3])
    expect(source.pull).toHaveBeenCalledTimes(1)
    view.fill(8)
    await nextTurn()
    expect(source.pull).toHaveBeenCalledTimes(1)
    expect(persist).not.toHaveBeenCalled()

    expect(Array.from((await reader.read()).value!)).toEqual([4, 5])
    await nextTurn()
    expect(source.pull).toHaveBeenCalledTimes(2)
    expect(persist).not.toHaveBeenCalled()
    expect(await reader.read()).toEqual({ value: undefined, done: true })
    await result.completion

    expect(persist).toHaveBeenCalledTimes(1)
    const [candidate, size] = persist.mock.calls[0]!
    expect(size).toBe(5)
    expect(await bytes(candidate)).toEqual([1, 2, 3, 4, 5])
    expect(candidate.status).toBe(200)
    expect(candidate.statusText).toBe('Media ready')
    expect(Array.from(candidate.headers)).toEqual(Array.from(source.response.headers))
    expect(source.body.locked).toBe(false)
  })

  it('persists a normally closed empty stream with size zero', async () => {
    const source = chunkSource([])
    const persist = makePersist()
    const result = makeTap({ maxBytes: 0 }).tryCache(source.response, persist)
    expect(await bytes(result.response)).toEqual([])
    await result.completion
    const [candidate, size] = persist.mock.calls[0]!
    expect(size).toBe(0)
    expect(await bytes(candidate)).toEqual([])
  })

  it.each(['basic', 'cors'] as const)('admits a %s response', async (type) => {
    const source = chunkSource([Uint8Array.of(1)])
    Object.defineProperty(source.response, 'type', { value: type })
    const persist = makePersist()
    const result = makeTap().tryCache(source.response, persist)
    expect(result.response).not.toBe(source.response)
    expect(await bytes(result.response)).toEqual([1])
    await result.completion
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, '01', '9007199254740992'])(
    'measures actual bytes when Content-Length is %s',
    async (length) => {
      const source = chunkSource(
        [Uint8Array.of(1, 2), Uint8Array.of(3, 4)],
        length === undefined ? {} : { headers: { 'Content-Length': length } }
      )
      const persist = makePersist()
      const result = makeTap({ maxBytes: 4 }).tryCache(source.response, persist)
      expect(result.response).not.toBe(source.response)
      expect(await bytes(result.response)).toEqual([1, 2, 3, 4])
      await result.completion
      expect(persist.mock.calls[0]?.[1]).toBe(4)
      expect(await bytes(persist.mock.calls[0]![0])).toEqual([1, 2, 3, 4])
    }
  )

  it('abandons a falsely small Content-Length without losing or caching partial bytes', async () => {
    const source = chunkSource([Uint8Array.of(1, 2), Uint8Array.of(3, 4)], {
      headers: { 'Content-Length': '1' },
    })
    const persist = makePersist()
    const tap = makeTap({ maxBytes: 3 })
    const result = tap.tryCache(source.response, persist)
    expect(await bytes(result.response)).toEqual([1, 2, 3, 4])
    await result.completion
    expect(persist).not.toHaveBeenCalled()
    await expectAdmission(tap)
  })

  it('bypasses an announced safe length above budget without acquiring a reader or cloning', async () => {
    const source = chunkSource([Uint8Array.of(1)], { headers: { 'Content-Length': '9' } })
    const getReader = vi.spyOn(source.body, 'getReader')
    const clone = vi.spyOn(source.response, 'clone')
    const persist = makePersist()
    const result = makeTap().tryCache(source.response, persist)
    expect(result.response).toBe(source.response)
    await result.completion
    expect(getReader).not.toHaveBeenCalled()
    expect(clone).not.toHaveBeenCalled()
    expect(persist).not.toHaveBeenCalled()
    expect(await bytes(result.response)).toEqual([1])
  })

  it.each([
    { length: 3, cached: true },
    { length: 4, cached: false },
  ])('forwards all $length bytes at a three-byte budget', async ({ length, cached }) => {
    const expected = Array.from({ length }, (_, index) => index + 1)
    const source = chunkSource([Uint8Array.from(expected)])
    const persist = makePersist()
    const result = makeTap({ maxBytes: 3 }).tryCache(source.response, persist)
    expect(await bytes(result.response)).toEqual(expected)
    await result.completion
    expect(persist).toHaveBeenCalledTimes(cached ? 1 : 0)
    const candidates = await Promise.all(
      persist.mock.calls.map(async ([candidate, size]) => ({ size, bytes: await bytes(candidate) }))
    )
    expect(candidates).toEqual(cached ? [{ size: 3, bytes: expected }] : [])
  })

  it.each([
    { count: 2, cached: true },
    { count: 3, cached: false },
  ])(
    'counts zero-byte chunks toward the two-chunk budget: $count chunks',
    async ({ count, cached }) => {
      const source = chunkSource([
        Uint8Array.of(1),
        ...Array.from({ length: count - 1 }, () => new Uint8Array(0)),
      ])
      const persist = makePersist()
      const result = makeTap({ maxChunks: 2 }).tryCache(source.response, persist)
      expect(await bytes(result.response)).toEqual([1])
      await result.completion
      expect(persist).toHaveBeenCalledTimes(cached ? 1 : 0)
      const candidates = await Promise.all(
        persist.mock.calls.map(async ([candidate, size]) => ({
          size,
          bytes: await bytes(candidate),
        }))
      )
      expect(candidates).toEqual(cached ? [{ size: 1, bytes: [1] }] : [])
    }
  )

  it('expires collection without client consumption, releases admission, and leaves the response readable', async () => {
    const clock = fakeCollectionClock()
    const source = chunkSource([Uint8Array.of(1, 2)])
    const persist = makePersist()
    const tap = makeTap({ collectTimeoutMs: 10 })
    const result = tap.tryCache(source.response, persist)
    const completion = observe(result.completion)
    await nextTurn()
    expect(source.pull).not.toHaveBeenCalled()
    expect(completion.status).toBe('pending')

    clock.set(10)
    await vi.advanceTimersByTimeAsync(10)
    expect(completion.status).toBe('fulfilled')
    expect(source.pull).not.toHaveBeenCalled()
    expect(source.cancel).not.toHaveBeenCalled()
    await expectAdmission(tap)
    expect(await bytes(result.response)).toEqual([1, 2])
    expect(persist).not.toHaveBeenCalled()
  })

  it.each(['EOF', 'cancel'] as const)(
    'does not release a newer persisting job when an abandoned wrapper reaches %s',
    async (finishOld) => {
      const tap = makeTap({ maxBytes: 1 })
      const old = chunkSource([Uint8Array.of(1, 2), Uint8Array.of(3)])
      const oldPersist = makePersist()
      const oldResult = tap.tryCache(old.response, oldPersist)
      const oldReader = oldResult.response.body!.getReader()
      expect(Array.from((await oldReader.read()).value!)).toEqual([1, 2])
      await oldResult.completion

      const gate = Promise.withResolvers<void>()
      const started = Promise.withResolvers<void>()
      const current = chunkSource([Uint8Array.of(4)])
      const currentPersist = vi.fn(() => {
        started.resolve()
        return gate.promise
      })
      const currentResult = tap.tryCache(current.response, currentPersist)
      expect(await bytes(currentResult.response)).toEqual([4])
      await started.promise

      const oldReads: ReadableStreamReadResult<Uint8Array>[] = []
      if (finishOld === 'EOF') {
        oldReads.push(await oldReader.read(), await oldReader.read())
      } else {
        await oldReader.cancel('old response no longer needed')
      }
      const expectedOldReads = {
        EOF: [
          { value: Uint8Array.of(3), done: false },
          { value: undefined, done: true },
        ],
        cancel: [],
      }
      expect(oldReads).toEqual(expectedOldReads[finishOld])
      const waiting = chunkSource([Uint8Array.of(5)])
      const getReader = vi.spyOn(waiting.body, 'getReader')
      const skippedPersist = makePersist()
      const skipped = tap.tryCache(waiting.response, skippedPersist)
      expect(skipped.response).toBe(waiting.response)
      expect(getReader).not.toHaveBeenCalled()
      expect(oldPersist).not.toHaveBeenCalled()

      gate.resolve()
      await currentResult.completion
      await skipped.completion
      expect(await bytes(skipped.response)).toEqual([5])
      expect(skippedPersist).not.toHaveBeenCalled()
      await expectAdmission(tap)
    }
  )

  it.each(['chunk', 'EOF'] as const)(
    'checks the absolute deadline at %s before a delayed timer callback can run',
    async (at) => {
      const clock = fakeCollectionClock()
      const source = manualSource()
      const persist = makePersist()
      const tap = makeTap({ collectTimeoutMs: 10 })
      const result = tap.tryCache(source.response, persist)
      const reader = result.response.body!.getReader()
      const first = reader.read()
      await source.pulled
      if (at === 'chunk') clock.set(10)
      source.controller.enqueue(Uint8Array.of(1))
      expect(Array.from((await first).value!)).toEqual([1])

      const eof = reader.read()
      if (at === 'EOF') clock.set(10)
      source.controller.close()
      expect((await eof).done).toBe(true)
      await result.completion
      expect(persist).not.toHaveBeenCalled()
      expect(source.body.locked).toBe(false)
      await expectAdmission(tap)
    }
  )

  it('bypasses busy responses without a reader, clone, wrapper construction, or later queue', async () => {
    const tap = makeTap()
    const active = manualSource()
    const activePersist = makePersist()
    const current = tap.tryCache(active.response, activePersist)
    const waiting = chunkSource([Uint8Array.of(2)])
    const getReader = vi.spyOn(waiting.body, 'getReader')
    const clone = vi.spyOn(waiting.response, 'clone')
    const persist = makePersist()
    const nativeResponse = Response
    const constructor = vi.fn(function () {
      throw new Error('a busy tap must not construct a Response')
    })
    const skipped = (() => {
      vi.stubGlobal('Response', constructor)
      try {
        return tap.tryCache(waiting.response, persist)
      } finally {
        vi.stubGlobal('Response', nativeResponse)
      }
    })()
    expect(skipped.response).toBe(waiting.response)
    await skipped.completion
    expect(getReader).not.toHaveBeenCalled()
    expect(clone).not.toHaveBeenCalled()
    expect(constructor).not.toHaveBeenCalled()

    active.controller.close()
    expect(await bytes(current.response)).toEqual([])
    await current.completion
    await nextTurn()
    expect(getReader).not.toHaveBeenCalled()
    expect(waiting.pull).not.toHaveBeenCalled()
    expect(persist).not.toHaveBeenCalled()
    expect(await bytes(skipped.response)).toEqual([2])
    expect(persist).not.toHaveBeenCalled()
    await expectAdmission(tap)
  })

  it('delivers client EOF before storage settles and stays busy through the real storage settlement', async () => {
    const clock = fakeCollectionClock()
    const gate = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const persist = vi.fn(() => {
      started.resolve()
      return gate.promise
    })
    const tap = makeTap({ collectTimeoutMs: 10 })
    const source = chunkSource([Uint8Array.of(1)])
    const result = tap.tryCache(source.response, persist)
    const completion = observe(result.completion)
    expect(await bytes(result.response)).toEqual([1])
    await started.promise
    expect(completion.status).toBe('pending')
    expect(source.body.locked).toBe(false)

    clock.set(100)
    await vi.advanceTimersByTimeAsync(100)
    const waiting = chunkSource([Uint8Array.of(2)])
    const getReader = vi.spyOn(waiting.body, 'getReader')
    const skippedPersist = makePersist()
    const skipped = tap.tryCache(waiting.response, skippedPersist)
    expect(skipped.response).toBe(waiting.response)
    expect(getReader).not.toHaveBeenCalled()
    expect(completion.status).toBe('pending')

    gate.resolve()
    await result.completion
    expect(await bytes(skipped.response)).toEqual([2])
    await skipped.completion
    expect(skippedPersist).not.toHaveBeenCalled()
    await expectAdmission(tap)
  })

  it.each(['synchronous throw', 'immediate rejection', 'late rejection'] as const)(
    'contains persistence failure without an unhandled rejection: %s',
    async (mode) => {
      const failure = new Error(mode)
      const gate = Promise.withResolvers<void>()
      const started = Promise.withResolvers<void>()
      const unhandled: unknown[] = []
      const onUnhandled = (reason: unknown) => {
        unhandled.push(reason)
      }
      process.on('unhandledRejection', onUnhandled)
      const persist = vi.fn((): Promise<void> => {
        started.resolve()
        if (mode === 'synchronous throw') throw failure
        if (mode === 'immediate rejection') return Promise.reject(failure)
        return gate.promise
      })
      try {
        const tap = makeTap()
        const source = chunkSource([Uint8Array.of(1, 2)])
        const result = tap.tryCache(source.response, persist)
        const completion = observe(result.completion)
        expect(await bytes(result.response)).toEqual([1, 2])
        await started.promise
        const pendingSnapshots: Observation<void>['status'][] = []
        if (mode === 'late rejection') {
          pendingSnapshots.push(completion.status)
          gate.reject(failure)
        }
        expect(pendingSnapshots).toEqual(mode === 'late rejection' ? ['pending'] : [])
        await result.completion
        await nextTurn()
        expect(unhandled).toEqual([])
        expect(persist).toHaveBeenCalledTimes(1)
        await expectAdmission(tap)
      } finally {
        gate.resolve()
        process.removeListener('unhandledRejection', onUnhandled)
      }
    }
  )

  it.each(['before bytes', 'after bytes'] as const)(
    'propagates a source read error %s without persisting partial data',
    async (when) => {
      const source = manualSource()
      const persist = makePersist()
      const tap = makeTap()
      const result = tap.tryCache(source.response, persist)
      const reader = result.response.body!.getReader()
      let pending = reader.read()
      await source.pulled
      const consumed: number[][] = []
      if (when === 'after bytes') {
        source.controller.enqueue(Uint8Array.of(1))
        consumed.push(Array.from((await pending).value!))
        pending = reader.read()
      }
      expect(consumed).toEqual(when === 'after bytes' ? [[1]] : [])
      const failure = new Error('source read failed')
      const observed = observe(pending)
      source.controller.error(failure)
      await expect(pending).rejects.toBe(failure)
      await result.completion
      expect(observed.reason).toBe(failure)
      expect(persist).not.toHaveBeenCalled()
      expect(source.body.locked).toBe(false)
      await expectAdmission(tap)
    }
  )

  it('forwards cancellation before consumption without issuing a source read', async () => {
    const source = manualSource()
    const persist = makePersist()
    const tap = makeTap()
    const result = tap.tryCache(source.response, persist)
    const reason = { message: 'client left' }
    await result.response.body!.cancel(reason)
    await result.completion
    expect(source.pull).not.toHaveBeenCalled()
    expect(source.cancel).toHaveBeenCalledExactlyOnceWith(reason)
    expect(source.body.locked).toBe(false)
    expect(persist).not.toHaveBeenCalled()
    await expectAdmission(tap)
  })

  it('settles a pending client read, frees admission, and preserves a delayed source cancellation rejection', async () => {
    const cancelGate = Promise.withResolvers<void>()
    const cancelStarted = Promise.withResolvers<void>()
    const source = manualSource(() => {
      cancelStarted.resolve()
      return cancelGate.promise
    })
    const tap = makeTap()
    const persist = makePersist()
    const result = tap.tryCache(source.response, persist)
    const reader = result.response.body!.getReader()
    const pendingRead = observe(reader.read())
    await source.pulled
    const reason = { message: 'cancel pending read' }
    const cancellation = reader.cancel(reason)
    const cancelled = observe(cancellation)
    await cancelStarted.promise
    await result.completion
    await nextTurn()
    expect(pendingRead.status).toBe('fulfilled')
    expect(pendingRead.value).toEqual({ value: undefined, done: true })
    expect(cancelled.status).toBe('pending')
    expect(source.cancel).toHaveBeenCalledExactlyOnceWith(reason)
    expect(persist).not.toHaveBeenCalled()
    await expectAdmission(tap)

    const failure = new Error('source cancellation failed')
    cancelGate.reject(failure)
    await expect(cancellation).rejects.toBe(failure)
    await nextTurn()
    expect(source.body.locked).toBe(false)
  })

  it.each(['ReadableStream', 'Response'] as const)(
    'recovers the original unlocked response when %s construction fails',
    async (name) => {
      const source = chunkSource([Uint8Array.of(1, 2)])
      const tap = makeTap()
      const persist = makePersist()
      const constructor = vi.fn(function () {
        throw new Error(`${name} construction failed`)
      })
      const result = (() => {
        vi.stubGlobal(name, constructor)
        try {
          return tap.tryCache(source.response, persist)
        } finally {
          vi.unstubAllGlobals()
        }
      })()
      expect(result.response).toBe(source.response)
      await result.completion
      expect(constructor).toHaveBeenCalledTimes(1)
      expect(source.pull).not.toHaveBeenCalled()
      expect(source.cancel).not.toHaveBeenCalled()
      expect(source.body.locked).toBe(false)
      expect(source.response.bodyUsed).toBe(false)
      expect(await bytes(result.response)).toEqual([1, 2])
      expect(persist).not.toHaveBeenCalled()
      await expectAdmission(tap)
    }
  )

  it.each(['null body', 'locked body', 'used body', 'non-200 status', 'opaque type'] as const)(
    'bypasses %s without a reader or clone and keeps admission available',
    async (kind) => {
      const source = chunkSource(
        [Uint8Array.of(1)],
        kind === 'non-200 status' ? { status: 206 } : {}
      )
      const response = kind === 'null body' ? new Response(null) : source.response
      let heldReader: ReadableStreamDefaultReader<Uint8Array> | undefined
      if (kind === 'locked body') heldReader = source.body.getReader()
      const consumed: number[][] = []
      if (kind === 'used body') consumed.push(await bytes(response))
      expect(consumed).toEqual(kind === 'used body' ? [[1]] : [])
      if (kind === 'opaque type') Object.defineProperty(response, 'type', { value: 'opaque' })
      const getReader = response.body ? vi.spyOn(response.body, 'getReader') : undefined
      const clone = vi.spyOn(response, 'clone')
      const persist = makePersist()
      const tap = makeTap()
      const result = tap.tryCache(response, persist)
      expect(result.response).toBe(response)
      await result.completion
      expect(getReader?.mock.calls.length ?? 0).toBe(0)
      expect(clone).not.toHaveBeenCalled()
      expect(persist).not.toHaveBeenCalled()
      heldReader?.releaseLock()
      const remainingBytes = response.bodyUsed ? undefined : await bytes(response)
      const expectedBytes = {
        'null body': [],
        'locked body': [1],
        'used body': undefined,
        'non-200 status': [1],
        'opaque type': [1],
      }
      expect(remainingBytes).toEqual(expectedBytes[kind])
      await expectAdmission(tap)
    }
  )
})
