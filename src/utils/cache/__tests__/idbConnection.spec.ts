import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_DB_NAME, CACHE_DB_VERSION } from '../idbSchema'

let openCacheDatabase: typeof import('../idbConnection').openCacheDatabase

const mocks = vi.hoisted(() => ({
  upgrade: vi.fn(),
  recordBrowsing: vi.fn<() => Promise<void>>(),
  clearHistory: vi.fn<() => Promise<void>>(),
}))

vi.mock('../idbSchema', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../idbSchema')>()),
  upgradeCacheDatabase: mocks.upgrade,
}))
vi.mock('@/api', () => ({ historyService: { recordBrowsing: mocks.recordBrowsing } }))
vi.mock('@/api/client', () => ({ apiClient: { delete: mocks.clearHistory } }))

function makeDatabase() {
  return {
    version: CACHE_DB_VERSION,
    objectStoreNames: { contains: () => true },
    transaction: vi.fn(() => ({
      objectStore: () => ({ indexNames: { contains: () => true } }),
    })),
    close: vi.fn(),
    onversionchange: null as (() => void) | null,
  }
}

function makeRequest() {
  return {
    result: undefined as ReturnType<typeof makeDatabase> | undefined,
    error: null as DOMException | null,
    transaction: null as {
      abort: ReturnType<typeof vi.fn>
      db: ReturnType<typeof makeDatabase>
    } | null,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onblocked: null as (() => void) | null,
    onupgradeneeded: null as ((event: { oldVersion: number }) => void) | null,
  }
}

function observeOpening() {
  const resolved = vi.fn()
  const rejected = vi.fn()
  const completion = openCacheDatabase().then(resolved, rejected)
  return { completion, resolved, rejected }
}

const requests: ReturnType<typeof makeRequest>[] = []
let open: ReturnType<typeof vi.fn>

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  requests.length = 0
  open = vi.fn(() => {
    const request = makeRequest()
    requests.push(request)
    return request
  })
  vi.stubGlobal('indexedDB', { open })
  mocks.recordBrowsing.mockResolvedValue(undefined)
  mocks.clearHistory.mockResolvedValue(undefined)
  ;({ openCacheDatabase } = await import('../idbConnection'))
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('bounded IndexedDB connection opening', () => {
  it('times out even when an open request receives no events', async () => {
    const opening = observeOpening()
    await vi.advanceTimersByTimeAsync(4999)
    expect(opening.rejected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(opening.rejected).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'TimeoutError' })
    )
    expect(opening.resolved).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['blocked', 'timeout'] as const)(
    'rejects another open immediately until the %s request terminates',
    async (failure) => {
      const abandoned = observeOpening()
      if (failure === 'blocked') requests[0]!.onblocked?.()
      else await vi.advanceTimersByTimeAsync(5000)
      await vi.advanceTimersByTimeAsync(0)
      expect(abandoned.rejected).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)

      const queued = observeOpening()
      await queued.completion
      expect(queued.rejected).toHaveBeenCalledExactlyOnceWith(abandoned.rejected.mock.calls[0]![0])
      expect(open).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)

      requests[0]!.error = new DOMException('Abandoned request terminated', 'AbortError')
      requests[0]!.onerror?.()
      const retry = observeOpening()
      const database = makeDatabase()
      requests[1]!.result = database
      requests[1]!.onsuccess?.()
      await retry.completion
      expect(retry.resolved).toHaveBeenCalledExactlyOnceWith(database)
      expect(open).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('closes a connection that succeeds after the open timed out', async () => {
    const opening = observeOpening()
    await vi.advanceTimersByTimeAsync(5000)
    const database = makeDatabase()
    requests[0]!.result = database
    requests[0]!.onsuccess?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(database.close).toHaveBeenCalledOnce()
    expect(opening.rejected).toHaveBeenCalledOnce()
    expect(opening.resolved).not.toHaveBeenCalled()
  })

  it.each(['blocked', 'timeout'] as const)(
    'aborts a late upgrade after %s without running its schema migration',
    async (failure) => {
      const opening = observeOpening()
      if (failure === 'blocked') requests[0]!.onblocked?.()
      else await vi.advanceTimersByTimeAsync(5000)
      await vi.advanceTimersByTimeAsync(0)
      expect(opening.rejected).toHaveBeenCalledOnce()

      const database = makeDatabase()
      const transaction = { abort: vi.fn(), db: database }
      requests[0]!.result = database
      requests[0]!.transaction = transaction
      requests[0]!.onupgradeneeded?.({ oldVersion: 4 })
      expect(transaction.abort).toHaveBeenCalledOnce()
      expect(database.close).toHaveBeenCalledOnce()
      expect(mocks.upgrade).not.toHaveBeenCalled()
      requests[0]!.error = new DOMException('Late upgrade aborted', 'AbortError')
      requests[0]!.onerror?.()
      expect(opening.rejected).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('aborts an unfinished upgrade when opening reaches its time limit', async () => {
    const opening = observeOpening()
    const database = makeDatabase()
    const transaction = { abort: vi.fn(), db: database }
    requests[0]!.result = database
    requests[0]!.transaction = transaction
    requests[0]!.onupgradeneeded?.({ oldVersion: 4 })
    expect(mocks.upgrade).toHaveBeenCalledExactlyOnceWith(database, transaction, 4)
    await vi.advanceTimersByTimeAsync(5000)
    expect(opening.rejected).toHaveBeenCalledOnce()
    expect(transaction.abort).toHaveBeenCalledOnce()
    expect(database.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the timer on success and retains version-change connection cleanup', async () => {
    const opening = observeOpening()
    const database = makeDatabase()
    requests[0]!.result = database
    requests[0]!.onsuccess?.()
    await opening.completion
    expect(open).toHaveBeenCalledExactlyOnceWith(CACHE_DB_NAME, CACHE_DB_VERSION)
    expect(opening.resolved).toHaveBeenCalledExactlyOnceWith(database)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(database.close).not.toHaveBeenCalled()
    database.onversionchange?.()
    expect(database.close).toHaveBeenCalledOnce()
  })

  it('clears the timer on failure and allows a later connection attempt', async () => {
    const opening = observeOpening()
    const failure = new DOMException('Storage unavailable', 'UnknownError')
    requests[0]!.error = failure
    requests[0]!.onerror?.()
    await opening.completion
    expect(opening.rejected).toHaveBeenCalledExactlyOnceWith(failure)
    expect(vi.getTimerCount()).toBe(0)

    const retry = observeOpening()
    const database = makeDatabase()
    requests[1]!.result = database
    requests[1]!.onsuccess?.()
    await retry.completion
    expect(retry.resolved).toHaveBeenCalledExactlyOnceWith(database)
    expect(open).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('view tracking with a blocked cache connection', () => {
  it('finishes tracking and releases the history-clear barrier when queued opens stay pending', async () => {
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    const { trackPostView } = await import('@/composables/useViewTracking')
    const { historyService } = await import('@/api/historyService')
    transitionAuthSessionScope('user-a')
    const tracked = vi.fn()
    const cleared = vi.fn()
    void trackPostView('post-1', true).then(tracked)
    await vi.advanceTimersByTimeAsync(0)
    expect(open).toHaveBeenCalledOnce()
    const clearing = historyService.clearBrowsingHistory().then(cleared)
    requests[0]!.onblocked?.()
    await vi.advanceTimersByTimeAsync(15000)
    expect(tracked).toHaveBeenCalledOnce()
    expect(mocks.recordBrowsing).toHaveBeenCalledOnce()
    expect(mocks.clearHistory).toHaveBeenCalledOnce()
    expect(cleared).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    await clearing
    transitionAuthSessionScope(null)
  })
})
