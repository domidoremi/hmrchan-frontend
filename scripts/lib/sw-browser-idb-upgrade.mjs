// These functions are serialized separately by page.evaluate; keep shared state on the page.
export function armMediaUpgradeBlocker({ id, watchdogMs = 30_000 }) {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new TypeError('Media upgrade blocker requires a nonempty id')
  }
  if (!Number.isInteger(watchdogMs) || watchdogMs <= 0 || watchdogMs > 2_147_483_647) {
    throw new TypeError('Media upgrade blocker watchdogMs must be a positive timer duration')
  }
  const key = '__hmrchanSwBrowserMediaUpgradeBlocker__'
  if (key in globalThis) {
    throw new Error('A media upgrade blocker was already armed in this document')
  }

  const armedAt = performance.now()
  const state = {
    id,
    document: globalThis.location.href,
    timeOrigin: performance.timeOrigin,
    armedAt,
    openedAt: null,
    version: null,
    stores: [],
    creation: null,
    versionChanges: [],
    held: false,
    disposed: false,
    firstRelease: null,
    watchdog: {
      timeoutMs: watchdogMs,
      deadline: armedAt + watchdogMs,
      firedAt: null,
      clearedAt: null,
    },
    abnormalClose: null,
    errors: [],
    lateOpenCleanup: [],
  }
  let database = null
  let observedDatabase = null
  let upgradeTransaction = null
  let watchdogTimer = null
  let rejectArm = null
  let armSettled = false

  const requireId = (requestedId) => {
    if (requestedId !== id) {
      throw new Error('Media upgrade blocker id does not match this document fixture')
    }
  }
  const recordError = (phase, error, details = {}) => {
    state.errors.push({
      phase,
      name: String(error?.name || 'Error'),
      message: String(error?.message ?? error),
      at: performance.now(),
      ...details,
    })
  }
  const snapshot = (requestedId) => {
    requireId(requestedId)
    return JSON.parse(JSON.stringify({ ...state, observedAt: performance.now() }))
  }
  const rejectOpening = (error) => {
    if (!armSettled) {
      armSettled = true
      rejectArm(error)
    }
  }
  const release = ({ id: requestedId, reason }) => {
    requireId(requestedId)
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new TypeError('Media upgrade blocker release requires a nonempty reason')
    }
    if (state.firstRelease) return snapshot(id)

    state.disposed = true
    state.held = false
    const firstRelease = { reason, at: performance.now(), closeReturned: false }
    state.firstRelease = firstRelease
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer)
      watchdogTimer = null
      state.watchdog.clearedAt = performance.now()
    }
    if (upgradeTransaction) {
      const cleanup = { phase: 'release', at: performance.now(), abortReturned: false }
      state.lateOpenCleanup.push(cleanup)
      try {
        upgradeTransaction.abort()
        cleanup.abortReturned = true
      } catch (error) {
        recordError('release-upgrade-abort', error)
      }
    }
    if (database) {
      try {
        database.close()
        firstRelease.closeReturned = true
      } catch (error) {
        recordError('release-close', error)
      }
    }
    Object.freeze(firstRelease)
    rejectOpening(new DOMException(`Media upgrade blocker released: ${reason}`, 'AbortError'))
    return snapshot(id)
  }
  const failOpening = (phase, error, reason, details) => {
    recordError(phase, error, details)
    rejectOpening(error)
    release({ id, reason })
  }
  const observeDatabase = (connection) => {
    if (observedDatabase === connection) return
    observedDatabase = connection
    connection.addEventListener('versionchange', (event) => {
      state.versionChanges.push({
        oldVersion: event.oldVersion,
        newVersion: event.newVersion,
        at: performance.now(),
        held: state.held,
        disposed: state.disposed,
      })
      if (event.oldVersion !== 4 || event.newVersion !== 5) {
        recordError('versionchange', new Error('Expected a media database upgrade from 4 to 5'), {
          oldVersion: event.oldVersion,
          newVersion: event.newVersion,
        })
      }
      // Keep the v4 connection open until release, allowing the native v5 open to wait.
    })
    connection.addEventListener('close', () => {
      const closed = { at: performance.now(), held: state.held, disposed: state.disposed }
      if (state.abnormalClose === null) state.abnormalClose = closed
      state.held = false
      failOpening('database-close', new Error('Media upgrade blocker closed abnormally'), 'close')
    })
  }

  // Install cleanup before opening: a Node-side timeout cannot cancel an IndexedDB request.
  Object.defineProperty(globalThis, key, {
    value: Object.freeze({ snapshot, release }),
    configurable: false,
    enumerable: false,
    writable: false,
  })

  return new Promise((resolve, reject) => {
    rejectArm = reject
    watchdogTimer = setTimeout(() => {
      state.watchdog.firedAt = performance.now()
      failOpening(
        'watchdog',
        new DOMException('Media upgrade blocker watchdog expired', 'TimeoutError'),
        'watchdog'
      )
    }, watchdogMs)

    let request
    try {
      request = indexedDB.open('hmrchan-cache', 4)
    } catch (error) {
      failOpening('open', error, 'open-error')
      return
    }
    request.onblocked = (event) => {
      failOpening(
        'open-blocked',
        new Error('The initial media database open was blocked'),
        'blocked',
        {
          oldVersion: event.oldVersion,
          newVersion: event.newVersion,
        }
      )
    }
    request.onerror = () => {
      failOpening(
        'open',
        request.error || new Error('Media upgrade blocker database open failed'),
        'open-error'
      )
    }
    request.onupgradeneeded = (event) => {
      database = request.result
      observeDatabase(database)
      upgradeTransaction = request.transaction
      const transaction = upgradeTransaction
      const clearTransaction = () => {
        if (upgradeTransaction === transaction) upgradeTransaction = null
      }
      transaction.addEventListener('complete', clearTransaction)
      transaction.addEventListener('abort', clearTransaction)
      state.creation = {
        oldVersion: event.oldVersion,
        newVersion: event.newVersion,
        at: performance.now(),
      }
      state.version = database.version
      state.stores = Array.from(database.objectStoreNames)

      if (state.disposed) {
        const cleanup = {
          phase: 'upgradeneeded',
          at: performance.now(),
          abortReturned: false,
          closeReturned: false,
        }
        state.lateOpenCleanup.push(cleanup)
        try {
          transaction.abort()
          cleanup.abortReturned = true
        } catch (error) {
          recordError('late-upgrade-abort', error)
        }
        try {
          database.close()
          cleanup.closeReturned = true
        } catch (error) {
          recordError('late-upgrade-close', error)
        }
        return
      }
      if (event.oldVersion !== 0 || event.newVersion !== 4) {
        failOpening(
          'creation',
          new Error('Media upgrade blocker requires a new empty v4 database'),
          'creation-mismatch'
        )
      }
    }
    request.onsuccess = () => {
      database = request.result
      observeDatabase(database)
      state.openedAt = performance.now()
      state.version = database.version
      state.stores = Array.from(database.objectStoreNames)
      if (state.disposed) {
        const cleanup = { phase: 'success', at: performance.now(), closeReturned: false }
        state.lateOpenCleanup.push(cleanup)
        try {
          database.close()
          cleanup.closeReturned = true
        } catch (error) {
          recordError('late-open-close', error)
        }
        return
      }
      if (
        state.creation?.oldVersion !== 0 ||
        state.creation?.newVersion !== 4 ||
        state.version !== 4 ||
        state.stores.length !== 0
      ) {
        failOpening(
          'opened-state',
          new Error('Media upgrade blocker did not open a newly created empty v4 database'),
          'opened-state-mismatch'
        )
        return
      }
      state.held = true
      armSettled = true
      resolve(snapshot(id))
    }
  })
}

export function snapshotMediaUpgradeBlocker(id) {
  const fixture = globalThis.__hmrchanSwBrowserMediaUpgradeBlocker__
  if (!fixture) throw new Error('No media upgrade blocker was armed in this document')
  return fixture.snapshot(id)
}

export function releaseMediaUpgradeBlocker({ id, reason }) {
  const fixture = globalThis.__hmrchanSwBrowserMediaUpgradeBlocker__
  if (!fixture) throw new Error('No media upgrade blocker was armed in this document')
  return fixture.release({ id, reason })
}
