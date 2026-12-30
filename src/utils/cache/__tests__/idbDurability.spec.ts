import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_TTL } from '../config'
import { STORES } from '../idbSchema'

function makeRequest<T>() {
  return {
    result: undefined as T | undefined,
    error: null as DOMException | null,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
  }
}

function makeDatabase(missingStores: string[] = [], version = 5) {
  const missing = new Set(missingStores)
  const request = makeRequest<string>()
  const store = {
    add: vi.fn(() => request),
    put: vi.fn(() => request),
    clear: vi.fn(),
    createIndex: vi.fn(),
    indexNames: { contains: () => true },
  }
  const tx = {
    objectStore: vi.fn(() => store),
    error: null as DOMException | null,
    oncomplete: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onabort: null as (() => void) | null,
    abort: vi.fn(),
  }
  const schemaTransaction = {
    objectStore: vi.fn(() => ({ indexNames: { contains: () => true } })),
  }
  const db = {
    version,
    objectStoreNames: { contains: (name: string) => !missing.has(name) },
    close: vi.fn(),
    onversionchange: null as (() => void) | null,
    onclose: null as (() => void) | null,
    transaction: vi.fn((_store?: string, mode?: string) =>
      mode === undefined ? schemaTransaction : tx
    ),
    createObjectStore: vi.fn((name: string) => {
      missing.delete(name)
      return store
    }),
  }
  return { db, tx: Object.assign(tx, { db }), store, request }
}

function installIndexedDB() {
  const requests: Array<ReturnType<typeof makeOpenRequest>> = []
  function makeOpenRequest() {
    return {
      ...makeRequest<ReturnType<typeof makeDatabase>['db']>(),
      transaction: null as ReturnType<typeof makeDatabase>['tx'] | null,
      onupgradeneeded: null as ((event: { oldVersion: number }) => void) | null,
      onblocked: null as (() => void) | null,
    }
  }
  const open = vi.fn(() => {
    const request = makeOpenRequest()
    requests.push(request)
    return request
  })
  const deleteDatabase = vi.fn()
  vi.stubGlobal('indexedDB', { open, deleteDatabase })
  return { requests, open, deleteDatabase }
}

describe('durable IndexedDB enqueue and non-destructive recovery', () => {
  beforeEach(() => vi.resetModules())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function beginWrite() {
    const idb = installIndexedDB()
    const { idbAddDurable } = await import('../idb')
    const database = makeDatabase()
    const write = idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'action-1' })
    const opening = idb.requests[0]!
    opening.result = database.db
    opening.onsuccess?.()
    await vi.waitFor(() => expect(database.store.add).toHaveBeenCalled())
    return { ...idb, ...database, write }
  }

  it('lets the page retry a favorite check when another tab blocks the database', async () => {
    installIndexedDB()
    const { getQueuedFavoriteChange } = await import('../offlineQueue')
    vi.useFakeTimers()
    try {
      const onFailure = vi.fn()
      const result = getQueuedFavoriteChange('user-a', 'post').catch(onFailure)
      await vi.advanceTimersByTimeAsync(4999)
      expect(onFailure).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ name: 'TimeoutError' }))
      await result
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not resume an abandoned logout deletion after a blocked open succeeds', async () => {
    const { requests } = installIndexedDB()
    const { clearOfflineActions } = await import('../offlineQueue')
    const { db } = makeDatabase()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers()
    try {
      const onFailure = vi.fn()
      const cleanup = clearOfflineActions('user-a').catch(onFailure)
      const opening = requests[0]!
      opening.onblocked?.()
      await vi.advanceTimersByTimeAsync(5000)
      expect(onFailure).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ message: expect.stringContaining('schema upgrade blocked') })
      )
      await cleanup

      opening.result = db
      opening.onsuccess?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(db.close).toHaveBeenCalledOnce()
      expect(db.transaction).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  async function beginRead(strict = true) {
    const idb = installIndexedDB()
    const { idbGetAll } = await import('../idb')
    const database = makeDatabase()
    const readRequest = makeRequest<Array<{ id: string }>>()
    const getAll = vi.fn(() => readRequest)
    Object.assign(database.store, { getAll })
    const read = strict
      ? idbGetAll<{ id: string }>(STORES.OFFLINE_QUEUE, { throwOnError: true })
      : idbGetAll<{ id: string }>(STORES.OFFLINE_QUEUE)
    const opening = idb.requests[0]!
    opening.result = database.db
    opening.onsuccess?.()
    await vi.waitFor(() => expect(getAll).toHaveBeenCalledOnce())
    return { ...idb, ...database, readRequest, read }
  }

  async function beginPrune(indexed: number, hasIndex = true) {
    const { requests } = installIndexedDB()
    const { idbPruneByIndex } = await import('../idb')
    const { db, store, tx } = makeDatabase()
    const count = makeRequest<number>()
    const keys = makeRequest<{ primaryKey: string; continue: () => void }>()
    const index = { count: vi.fn(() => count), openKeyCursor: vi.fn(() => keys) }
    const remove = vi.fn()
    const countAll = vi.fn()
    Object.assign(store, {
      indexNames: { contains: () => hasIndex },
      index: () => index,
      delete: remove,
      count: countAll,
    })

    const prune = idbPruneByIndex(STORES.META, 'cached_at', 300)
    const opening = requests[0]!
    opening.result = db
    opening.onsuccess?.()
    await vi.waitFor(() => expect(tx.objectStore).toHaveBeenCalledWith(STORES.META))
    expect(db.transaction.mock.calls.filter(([, mode]) => mode !== undefined)).toEqual([
      [STORES.META, 'readwrite'],
    ])
    expect(countAll).not.toHaveBeenCalled()
    if (hasIndex) {
      expect(index.count).toHaveBeenCalledOnce()
      count.result = indexed
      count.onsuccess?.()
    }
    return { tx, prune, index, keys, remove }
  }

  it.each([true, false])(
    'handles denied storage when reading the queue (strict: %s)',
    async (strict) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { requests, deleteDatabase } = installIndexedDB()
      const { idbGetAll } = await import('../idb')
      const failure = new DOMException('Storage denied', 'SecurityError')
      const read = strict
        ? idbGetAll(STORES.OFFLINE_QUEUE, { throwOnError: true })
        : idbGetAll(STORES.OFFLINE_QUEUE)
      requests[0]!.error = failure
      requests[0]!.onerror?.()
      const result = await read.then(
        (value) => ({ value, error: undefined }),
        (error: unknown) => ({ value: undefined, error })
      )
      expect(result.value).toEqual(strict ? undefined : [])
      expect(result.error).toBe(strict ? failure : undefined)
      expect(deleteDatabase).not.toHaveBeenCalled()
    }
  )

  it('propagates queue read request failures in strict mode', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { read, readRequest } = await beginRead()
    const failure = new DOMException('Read failed', 'UnknownError')
    readRequest.error = failure
    readRequest.onerror?.()
    await expect(read).rejects.toBe(failure)
  })

  it('waits for the read transaction to complete before confirming strict results', async () => {
    const { db, read, readRequest, tx } = await beginRead()
    const settled = vi.fn()
    void read.then(settled, settled)
    const rows = [{ id: 'queued-action' }]
    readRequest.result = rows
    readRequest.onsuccess?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(settled).not.toHaveBeenCalled()
    expect(db.transaction.mock.calls.filter(([, mode]) => mode !== undefined)).toEqual([
      [STORES.OFFLINE_QUEUE, 'readonly'],
    ])
    tx.oncomplete?.()
    await expect(read).resolves.toEqual(rows)
    expect(settled).toHaveBeenCalledOnce()
  })

  it('keeps ordinary cache reads resolved at request success', async () => {
    const { read, readRequest } = await beginRead(false)
    const rows = [{ id: 'cached-action' }]
    readRequest.result = rows
    readRequest.onsuccess?.()
    await expect(read).resolves.toEqual(rows)
  })

  it.each(['onerror', 'onabort'] as const)(
    'rejects a strict read after request success when its transaction fires %s',
    async (eventName) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { read, readRequest, tx } = await beginRead()
      readRequest.result = [{ id: 'unconfirmed-action' }]
      readRequest.onsuccess?.()
      const failure = new DOMException('Read transaction failed', 'AbortError')
      tx.error = failure
      expect(tx[eventName]).toBeTypeOf('function')
      tx[eventName]?.()
      await expect(read).rejects.toBe(failure)
    }
  )

  it('rejects an explicitly aborted strict read even when the transaction has no error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { read, tx } = await beginRead()
    expect(tx.error).toBeNull()
    expect(tx.onabort).toBeTypeOf('function')
    tx.onabort?.()
    await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  })

  it.each(['success', 'failure'] as const)(
    'retries a missing queue store only once and preserves strict read semantics (%s)',
    async (outcome) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { read, readRequest, db, open, requests, deleteDatabase } = await beginRead()
      readRequest.error = new DOMException('Store is missing', 'NotFoundError')
      readRequest.onerror?.()
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
      expect(db.close).toHaveBeenCalledOnce()

      const recovered = makeDatabase()
      const retryRequest = makeRequest<Array<{ id: string }>>()
      const getAll = vi.fn(() => retryRequest)
      Object.assign(recovered.store, { getAll })
      requests[1]!.result = recovered.db
      requests[1]!.onsuccess?.()
      await vi.waitFor(() => expect(getAll).toHaveBeenCalledOnce())

      const rows = [{ id: 'preserved-action' }]
      const failure = new DOMException('Store is still missing', 'NotFoundError')
      if (outcome === 'success') {
        retryRequest.result = rows
        retryRequest.onsuccess?.()
        recovered.tx.oncomplete?.()
      } else {
        retryRequest.error = failure
        retryRequest.onerror?.()
      }
      const result = await read.then(
        (value) => ({ value, error: undefined }),
        (error: unknown) => ({ value: undefined, error })
      )
      expect(result.value).toEqual(outcome === 'success' ? rows : undefined)
      expect(result.error).toBe(outcome === 'failure' ? failure : undefined)
      expect(open).toHaveBeenCalledTimes(2)
      expect(deleteDatabase).not.toHaveBeenCalled()
    }
  )

  it('keeps indexed cache entries at capacity even when the store contains view markers', async () => {
    const { tx, prune, index, remove } = await beginPrune(300)
    tx.oncomplete?.()
    await expect(prune).resolves.toBe(0)
    expect(index.openKeyCursor).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it('deletes just the oldest excess keys and reports their count after commit', async () => {
    const { tx, prune, keys, remove } = await beginPrune(302)
    const next = vi.fn()
    for (const primaryKey of ['author:old', 'snapshot:old']) {
      keys.result = { primaryKey, continue: next }
      keys.onsuccess?.()
    }
    expect(remove.mock.calls).toEqual([['author:old'], ['snapshot:old']])
    expect(next).toHaveBeenCalledOnce()
    tx.oncomplete?.()
    await expect(prune).resolves.toBe(2)
  })

  it('skips pruning when the index is missing', async () => {
    const { tx, prune, index, remove } = await beginPrune(301, false)
    tx.oncomplete?.()
    await expect(prune).resolves.toBe(0)
    expect(index.count).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it('does not count rolled-back deletions when pruning aborts', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { tx, prune, keys, remove } = await beginPrune(301)
    keys.result = { primaryKey: 'author:old', continue: vi.fn() }
    keys.onsuccess?.()
    expect(remove).toHaveBeenCalledWith('author:old')
    tx.error = new DOMException('Rolled back', 'AbortError')
    tx.onabort?.()
    await expect(prune).resolves.toBe(0)
  })

  it.each(['commit', 'abort'])(
    'cleans just the current expired view markers in one transaction (%s)',
    async (outcome) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const week = 7 * 24 * 60 * 60 * 1000
      vi.spyOn(Date, 'now').mockReturnValue(week + 1)
      vi.stubGlobal('IDBKeyRange', { lowerBound: (lower: string) => ({ lower }) })
      const { requests } = installIndexedDB()
      const { idbDeleteExpired } = await import('../idb')
      const { db, tx, store } = makeDatabase()
      const entries = new Map([
        ['author:a', 0],
        ['viewed:a:gone', 0],
        ['viewed:a:new', 0],
        ['viewed:b:edge', 1],
        ['viewed:b:old', 0],
        ['viewed:old', 0],
        ['viewed;other', 0],
      ])
      const cursor = makeRequest<{
        primaryKey: string
        value: { viewedAt: number }
        continue: () => void
      }>()
      const openCursor = vi.fn(() => cursor)
      const remove = vi.fn()
      Object.assign(store, { indexNames: { contains: () => false }, openCursor, delete: remove })
      const cleanup = idbDeleteExpired(STORES.META, 'viewedAt', week, 'viewed:', 'exclusive')
      const settled = vi.fn()
      void cleanup.then(settled, settled)
      // A different transaction refreshed one marker and cleared another before this one ran.
      entries.set('viewed:a:new', Date.now())
      entries.delete('viewed:a:gone')
      const opening = requests[0]!
      opening.result = db
      opening.onsuccess?.()
      await vi.waitFor(() => expect(openCursor).toHaveBeenCalledOnce())
      expect(db.transaction.mock.calls.filter(([, mode]) => mode !== undefined)).toEqual([
        [STORES.META, 'readwrite'],
      ])
      expect(openCursor).toHaveBeenCalledWith({ lower: 'viewed:' })
      for (const [primaryKey, viewedAt] of entries) {
        if (primaryKey < 'viewed:') continue
        const advance = vi.fn()
        cursor.result = { primaryKey, value: { viewedAt }, continue: advance }
        cursor.onsuccess?.()
        expect(advance).toHaveBeenCalledTimes(primaryKey.startsWith('viewed:') ? 1 : 0)
      }
      expect(remove.mock.calls).toEqual([['viewed:b:old'], ['viewed:old']])
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(settled).not.toHaveBeenCalled()
      if (outcome === 'commit') tx.oncomplete?.()
      else tx.onabort?.()
      await expect(cleanup).resolves.toBe(outcome === 'commit' ? 2 : 0)
    }
  )

  it.each([true, false])(
    'expires only the matching metadata at its own deadline (with index: %s)',
    async (hasIndex) => {
      const now = 2 * CACHE_TTL.PUBLIC_SNAPSHOT
      vi.spyOn(Date, 'now').mockReturnValue(now)
      vi.stubGlobal('IDBKeyRange', {
        upperBound: (upper: number, open: boolean) => ({ upper, open }),
        lowerBound: (lower: string) => ({ lower }),
      })
      const { requests } = installIndexedDB()
      const { authorCache } = await import('../authorCache')
      const { cleanupPublicSnapshots } = await import('../publicSnapshotCache')
      const { memoryCache } = await import('../memoryCache')
      memoryCache.stopCleanupTimer()
      const { db } = makeDatabase()
      const entries = new Map<string, number>([
        ['author:old', now - CACHE_TTL.AUTHOR_DETAIL],
        ['author:new', now - CACHE_TTL.AUTHOR_DETAIL + 1],
        ['author_list:old', now - CACHE_TTL.AUTHOR_LIST],
        ['author_list:new', now - CACHE_TTL.AUTHOR_LIST + 1],
        ['public_snapshot:old', now - CACHE_TTL.PUBLIC_SNAPSHOT],
        ['public_snapshot:new', now - CACHE_TTL.PUBLIC_SNAPSHOT + 1],
        ['other:old', 0],
      ])
      const schemaTransaction = db.transaction(STORES.OFFLINE_QUEUE)
      db.transaction.mockImplementation((_store, mode) => {
        if (mode === undefined) return schemaTransaction
        const { tx, store } = makeDatabase()
        function openCursor(range?: { upper: number; open: boolean } | { lower: string }) {
          const rows = [...entries].filter(([key, at]) => {
            if (!range) return true
            if ('lower' in range) return key >= range.lower
            return range.open ? at < range.upper : at <= range.upper
          })
          const request = makeRequest<{
            primaryKey: string
            key: string | number
            value: { cached_at: number }
            continue: () => void
          }>()
          function next() {
            const row = rows.shift()
            let continued = false
            request.result = row
              ? {
                  primaryKey: row[0],
                  key: hasIndex ? row[1] : row[0],
                  value: { cached_at: row[1] },
                  continue: () => {
                    continued = true
                    queueMicrotask(next)
                  },
                }
              : undefined
            request.onsuccess?.()
            if (!continued) tx.oncomplete?.()
          }
          queueMicrotask(next)
          return request
        }
        Object.assign(store, {
          indexNames: { contains: () => hasIndex },
          index: () => ({ openKeyCursor: openCursor }),
          openCursor,
          delete: (key: string) => entries.delete(key),
        })
        return tx
      })

      const authors = authorCache.cleanup()
      const opening = requests[0]!
      opening.result = db
      opening.onsuccess?.()
      await expect(authors).resolves.toBe(2)
      expect(entries.has('public_snapshot:old')).toBe(true)
      await expect(cleanupPublicSnapshots()).resolves.toBe(1)
      expect([...entries.keys()]).toEqual([
        'author:new',
        'author_list:new',
        'public_snapshot:new',
        'other:old',
      ])
    }
  )

  it('waits for transaction commit, not request success, with strict durability', async () => {
    const { db, tx, request, write } = await beginWrite()
    const success = vi.fn()
    void write.then(success)
    request.onsuccess?.()
    await Promise.resolve()
    expect(success).not.toHaveBeenCalled()
    expect(db.transaction).toHaveBeenCalledWith(STORES.OFFLINE_QUEUE, 'readwrite', {
      durability: 'strict',
    })
    tx.oncomplete?.()
    await expect(write).resolves.toBeUndefined()
    expect(success).toHaveBeenCalledOnce()
  })

  it.each([undefined, 'timestamp'])(
    'updates the first matching cursor atomically and returns after commit (index: %s)',
    async (indexName) => {
      const { requests } = installIndexedDB()
      const { idbUpdateFirst } = await import('../idb')
      const { db, store, tx } = makeDatabase()
      type Record = { id: string; status: string }
      const request = makeRequest<{
        value: Record
        continue: () => void
        update: (value: Record) => void
      }>()
      const index = { openCursor: vi.fn(() => request) }
      const cursors = {
        index: vi.fn(() => index),
        openCursor: vi.fn(() => request),
      }
      Object.assign(store, cursors)
      const update = idbUpdateFirst<Record>(
        STORES.OFFLINE_QUEUE,
        (value) => value.status === 'pending',
        (value) => ({ ...value, status: 'syncing' }),
        indexName
      )
      const opening = requests[0]!
      opening.result = db
      opening.onsuccess?.()
      await vi.waitFor(() => expect(db.transaction).toHaveBeenCalled())

      expect(db.transaction.mock.calls.filter(([, mode]) => mode !== undefined)).toEqual([
        [STORES.OFFLINE_QUEUE, 'readwrite'],
      ])
      expect(tx.objectStore).toHaveBeenCalledExactlyOnceWith(STORES.OFFLINE_QUEUE)
      expect(cursors.index.mock.calls).toEqual(indexName === undefined ? [] : [[indexName]])
      expect(index.openCursor).toHaveBeenCalledTimes(indexName === undefined ? 0 : 1)
      expect(cursors.openCursor).toHaveBeenCalledTimes(indexName === undefined ? 1 : 0)

      const skipped = {
        value: { id: 'claimed', status: 'syncing' },
        continue: vi.fn(),
        update: vi.fn(),
      }
      request.result = skipped
      request.onsuccess?.()
      expect(skipped.continue).toHaveBeenCalledOnce()
      expect(skipped.update).not.toHaveBeenCalled()

      const selected = {
        value: { id: 'pending', status: 'pending' },
        continue: vi.fn(),
        update: vi.fn(),
      }
      request.result = selected
      request.onsuccess?.()
      expect(selected.update).toHaveBeenCalledExactlyOnceWith({ id: 'pending', status: 'syncing' })
      expect(selected.continue).not.toHaveBeenCalled()
      const success = vi.fn()
      void update.then(success)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(success).not.toHaveBeenCalled()
      tx.oncomplete?.()
      await expect(update).resolves.toEqual({ id: 'pending', status: 'syncing' })
      expect(success).toHaveBeenCalledOnce()
    }
  )

  it('rejects an explicit abort even after the insertion request succeeds', async () => {
    const { tx, request, write } = await beginWrite()
    request.onsuccess?.()
    tx.onabort?.()
    await expect(write).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('propagates quota failures from the transaction', async () => {
    const { tx, write } = await beginWrite()
    const quota = new DOMException('Storage full', 'QuotaExceededError')
    tx.error = quota
    tx.onabort?.()
    await expect(write).rejects.toBe(quota)
  })

  it('propagates request failures and never treats them as a committed enqueue', async () => {
    const { request, tx, write } = await beginWrite()
    const failure = new DOMException('Insertion failed', 'ConstraintError')
    request.error = failure
    request.onerror?.()
    tx.oncomplete?.()
    await expect(write).rejects.toBe(failure)
  })

  it('rejects denied storage, keeps ordinary cache writes best-effort, and retries opening later', async () => {
    const { open, requests, deleteDatabase } = installIndexedDB()
    const { idbAddDurable, idbSet } = await import('../idb')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failure = new DOMException('Storage denied', 'SecurityError')
    const first = idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'action-1' })
    requests[0]!.error = failure
    requests[0]!.onerror?.()
    await expect(first).rejects.toBe(failure)

    const cache = idbSet(STORES.META, { key: 'optional-cache' })
    requests[1]!.error = failure
    requests[1]!.onerror?.()
    await expect(cache).resolves.toBeUndefined()

    const database = makeDatabase()
    const recovered = idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'action-2' })
    requests[2]!.result = database.db
    requests[2]!.onsuccess?.()
    await vi.waitFor(() => expect(database.store.add).toHaveBeenCalled())
    database.tx.oncomplete?.()
    await expect(recovered).resolves.toBeUndefined()
    expect(open).toHaveBeenCalledTimes(3)
    expect(deleteDatabase).not.toHaveBeenCalled()
  })

  it.each(['cache', 'durable', 'strict'] as const)(
    'settles a blocked %s operation and allows a later connection to recover',
    async (mode) => {
      const { open, requests, deleteDatabase } = installIndexedDB()
      const { idbAddDurable, idbGetAll, idbSet } = await import('../idb')
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const operation =
        mode === 'cache'
          ? idbSet(STORES.META, { key: 'optional-cache' })
          : mode === 'durable'
            ? idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'action-1' })
            : idbGetAll(STORES.OFFLINE_QUEUE, { throwOnError: true })
      const settled = vi.fn()
      const result = operation.then(
        (value) => ({ value, error: undefined }),
        (error: unknown) => ({ value: undefined, error })
      )
      void result.then(settled)

      requests[0]!.onblocked?.()
      await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce(), { timeout: 200 })
      const outcome = await result
      expect(outcome.value).toBeUndefined()
      expect(outcome.error).toEqual(
        mode === 'cache'
          ? undefined
          : new DOMException(
              'IndexedDB schema upgrade blocked; close older tabs to continue',
              'InvalidStateError'
            )
      )

      await expect(idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'still-blocked' })).rejects.toThrow(
        'IndexedDB schema upgrade blocked'
      )
      expect(open).toHaveBeenCalledOnce()
      requests[0]!.error = new DOMException('Abandoned upgrade aborted', 'AbortError')
      requests[0]!.onerror?.()

      const database = makeDatabase()
      const recovered = idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'action-2' })
      requests[1]!.result = database.db
      requests[1]!.onsuccess?.()
      await vi.waitFor(() => expect(database.store.add).toHaveBeenCalledOnce())
      database.tx.oncomplete?.()
      await expect(recovered).resolves.toBeUndefined()
      expect(open).toHaveBeenCalledTimes(2)
      expect(deleteDatabase).not.toHaveBeenCalled()
    }
  )

  it.each(['upgrade', 'success'] as const)(
    'cleans up a late %s after a blocked open was rejected',
    async (completion) => {
      const { requests, deleteDatabase } = installIndexedDB()
      const { openCacheDatabase } = await import('../idbConnection')
      const outcome = openCacheDatabase().catch((error: unknown) => error)
      const request = requests[0]!
      request.onblocked?.()
      await expect(outcome).resolves.toEqual(
        new DOMException(
          'IndexedDB schema upgrade blocked; close older tabs to continue',
          'InvalidStateError'
        )
      )

      const database = makeDatabase([STORES.POSTS], 6)
      request.result = database.db
      if (completion === 'upgrade') {
        request.transaction = database.tx
        request.onupgradeneeded?.({ oldVersion: 5 })
        request.onerror?.()
      } else {
        request.onsuccess?.()
      }
      expect(database.tx.abort).toHaveBeenCalledTimes(completion === 'upgrade' ? 1 : 0)
      expect(database.db.createObjectStore).not.toHaveBeenCalled()
      expect(database.db.close).toHaveBeenCalledOnce()
      expect(database.db.onversionchange).toBeNull()
      expect(deleteDatabase).not.toHaveBeenCalled()

      const recovered = openCacheDatabase()
      const fresh = makeDatabase()
      requests[1]!.result = fresh.db
      requests[1]!.onsuccess?.()
      await expect(recovered).resolves.toBe(fresh.db)
    }
  )

  it('bounds a queued open that emits no events and closes its late connection', async () => {
    vi.useFakeTimers()
    const { requests, open } = installIndexedDB()
    const { openCacheDatabase } = await import('../idbConnection')
    const outcome = openCacheDatabase().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await outcome).toEqual(new DOMException('IndexedDB open timed out', 'TimeoutError'))
    await expect(openCacheDatabase()).rejects.toThrow('IndexedDB open timed out')
    expect(open).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)

    const late = makeDatabase()
    requests[0]!.result = late.db
    requests[0]!.onsuccess?.()
    expect(late.db.close).toHaveBeenCalledOnce()

    const recovered = openCacheDatabase()
    const fresh = makeDatabase()
    requests[1]!.result = fresh.db
    requests[1]!.onsuccess?.()
    await expect(recovered).resolves.toBe(fresh.db)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(fresh.db.close).not.toHaveBeenCalled()
  })

  it('returns live posts when blocked persistence cannot cache the network result', async () => {
    vi.useFakeTimers()
    const { requests, open, deleteDatabase } = installIndexedDB()
    const { getPublicPostList } = await import('../publicContentCache')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const post = { id: 'live-post', title: 'Live post' }
    const fetcher = vi.fn().mockResolvedValue({ items: [post], next_cursor: null, has_more: false })
    const settled = vi.fn()
    const load = getPublicPostList({ limit: 24 }, fetcher)
    void load.then(settled, settled)
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
    requests[0]!.onblocked?.()
    await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce(), { timeout: 200 })
    await expect(load).resolves.toMatchObject({ data: [post], source: 'network', stale: false })
    expect(fetcher).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledOnce()
    expect(deleteDatabase).not.toHaveBeenCalled()
  })

  it.each([4, 5])(
    'repairs a missing cache store after version %i without repeating ownership migration',
    async (oldVersion) => {
      const { open, requests, deleteDatabase } = installIndexedDB()
      const { openCacheDatabase } = await import('../idbConnection')
      const database = makeDatabase([STORES.POSTS], oldVersion)
      const opened = openCacheDatabase()
      requests[0]!.result = database.db
      requests[0]!.onsuccess?.()
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
      const nextVersion = Math.max(5, oldVersion + 1)
      expect(open).toHaveBeenLastCalledWith('hmrchan-cache', nextVersion)
      expect(database.db.close).toHaveBeenCalledOnce()

      const repaired = makeDatabase([STORES.POSTS], nextVersion)
      requests[1]!.result = repaired.db
      requests[1]!.transaction = repaired.tx
      requests[1]!.onupgradeneeded?.({ oldVersion })
      // Pre-v5 unowned actions are intentionally discarded once; v5 owned actions survive repair.
      expect(repaired.store.clear).toHaveBeenCalledTimes(oldVersion < 5 ? 1 : 0)
      expect(repaired.db.createObjectStore).toHaveBeenCalledWith(STORES.POSTS, { keyPath: 'uuid' })
      requests[1]!.onsuccess?.()
      await expect(opened).resolves.toBe(repaired.db)
      expect(deleteDatabase).not.toHaveBeenCalled()
    }
  )

  it('accepts a newer repair version and reopens after another tab changes version', async () => {
    const { open, requests } = installIndexedDB()
    const { idbAddDurable } = await import('../idb')
    const database = makeDatabase([], 6)
    const write = idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'action-1' })
    requests[0]!.error = new DOMException('Newer schema', 'VersionError')
    requests[0]!.onerror?.()
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
    expect(open).toHaveBeenLastCalledWith('hmrchan-cache')
    requests[1]!.result = database.db
    requests[1]!.onsuccess?.()
    await vi.waitFor(() => expect(database.store.add).toHaveBeenCalled())
    database.tx.oncomplete?.()
    await write
    database.db.onversionchange?.()
    expect(database.db.close).toHaveBeenCalledOnce()
    const next = idbAddDurable(STORES.OFFLINE_QUEUE, { id: 'action-2' })
    requests[2]!.result = database.db
    requests[2]!.onsuccess?.()
    await vi.waitFor(() => expect(database.store.add).toHaveBeenCalledTimes(2))
    database.tx.oncomplete?.()
    await next
  })
})
