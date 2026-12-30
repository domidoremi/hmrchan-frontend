import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  claimChunkReload,
  createChunkErrorRecovery,
  createChunkReloadGuard,
  installChunkRecovery,
} from '../chunkReloadGuard'
import { setUpdateBlockerActive } from '../app-update/updateBlockers'

let guard: ReturnType<typeof createChunkReloadGuard> | undefined
const elements: HTMLElement[] = []

describe('chunk preload recovery', () => {
  function dispatchPreloadError(
    error = new TypeError('Failed to fetch dynamically imported module')
  ) {
    const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), {
      payload: error,
    })
    window.dispatchEvent(event)
    return event
  }

  it('keeps a preload failure visible to the caller while a draft blocks reload', () => {
    const reload = vi.fn()
    const recovery = installChunkRecovery(window, reload)
    const blocker = 'chunk-preload-test:draft'
    setUpdateBlockerActive(blocker, true)
    try {
      expect(dispatchPreloadError().defaultPrevented).toBe(false)
      expect(reload).not.toHaveBeenCalled()
    } finally {
      setUpdateBlockerActive(blocker, false)
      recovery.dispose()
    }
  })

  it('consumes a preload error only when requesting the session reload', () => {
    const reload = vi.fn()
    const recovery = installChunkRecovery(window, reload)
    sessionStorage.removeItem('__chunk_reload_once__')
    try {
      expect(dispatchPreloadError(new Error('Invalid locale')).defaultPrevented).toBe(false)
      expect(dispatchPreloadError().defaultPrevented).toBe(true)
      expect(dispatchPreloadError().defaultPrevented).toBe(false)
      expect(reload).toHaveBeenCalledExactlyOnceWith(
        'vite:preloadError: Failed to fetch dynamically imported module'
      )
    } finally {
      recovery.dispose()
      sessionStorage.removeItem('__chunk_reload_once__')
    }
  })
})

afterEach(() => {
  guard?.dispose()
  guard = undefined
  setUpdateBlockerActive('discussion-composer:create', false)
  for (const element of elements.splice(0)) element.remove()
  vi.restoreAllMocks()
})

function clickLink(
  attributes: Record<string, string> = {},
  options: MouseEventInit = {},
  handled = false
) {
  const link = document.createElement('a')
  link.href = '/next-document'
  for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value)
  document.body.append(link)
  elements.push(link)
  if (handled) link.addEventListener('click', (event) => event.preventDefault())
  // Stop JSDOM's unsupported default navigation after the guard observes it.
  window.addEventListener('click', (event) => event.preventDefault(), { once: true })
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...options }))
}

function createStorage() {
  const values = new Map<string, string>()
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value)
    }),
  }
}

function failPreload(target: EventTarget, error: Error) {
  const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), {
    payload: error,
  })
  // Vite rethrows the original preload error unless its event is canceled.
  const result = Promise.reject(error).catch((reason: unknown) => {
    target.dispatchEvent(event)
    if (!event.defaultPrevented) throw reason
  })
  return { event, result }
}

describe('chunk reload navigation guard', () => {
  it('does not reload over an unsaved draft, even after focus leaves the editor', () => {
    guard = createChunkReloadGuard(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    elements.push(editor)
    editor.focus()
    const blocker = 'chunk-recovery-test:comment-draft'
    setUpdateBlockerActive(blocker, true)
    try {
      editor.blur()
      expect(guard.canReload()).toBe(false)
    } finally {
      setUpdateBlockerActive(blocker, false)
    }

    expect(guard.canReload()).toBe(true)
  })

  it('allows recovery while the current document is active', () => {
    guard = createChunkReloadGuard(window)

    window.dispatchEvent(new Event('blur'))
    document.dispatchEvent(new Event('visibilitychange'))

    expect(guard.canReload()).toBe(true)
  })

  it('blocks recovery while offline, including after document resume events', () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    guard = createChunkReloadGuard(window)
    expect(guard.canReload()).toBe(true)

    online.mockReturnValue(false)
    expect(guard.canReload()).toBe(false)
    for (const name of ['pageshow', 'pointerdown', 'keydown']) {
      window.dispatchEvent(new Event(name))
      expect(guard.canReload()).toBe(false)
    }
  })

  it('restores recovery when the active document returns online', () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    guard = createChunkReloadGuard(window)
    expect(guard.canReload()).toBe(false)

    online.mockReturnValue(true)

    expect(guard.canReload()).toBe(true)
  })

  it('keeps departure protected when the connection returns', () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    guard = createChunkReloadGuard(window)
    window.dispatchEvent(new Event('pagehide'))

    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    expect(guard.canReload()).toBe(false)

    window.dispatchEvent(new Event('pageshow'))
    expect(guard.canReload()).toBe(true)
  })

  it('keeps navigation protected while the initiating key finishes', () => {
    guard = createChunkReloadGuard(window)

    clickLink()
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }))
    window.dispatchEvent(new Event('focus'))

    expect(guard.canReload()).toBe(false)
  })

  it('protects an unfinished draft even after interaction moves outside the editor', () => {
    guard = createChunkReloadGuard(window)
    setUpdateBlockerActive('discussion-composer:create', true)
    const button = document.createElement('button')
    document.body.append(button)
    elements.push(button)
    button.focus()
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))

    expect(guard.canReload()).toBe(false)

    setUpdateBlockerActive('discussion-composer:create', false)
    expect(guard.canReload()).toBe(true)
  })

  it.each(['input', 'textarea', 'select'])(
    'protects focused %s input without a registered draft',
    (tag) => {
      guard = createChunkReloadGuard(window)
      const field = document.createElement(tag)
      field.tabIndex = 0
      document.body.append(field)
      elements.push(field)
      field.focus()

      expect(document.activeElement).toBe(field)
      expect(guard.canReload()).toBe(false)

      field.blur()
      expect(guard.canReload()).toBe(true)
    }
  )

  it('keeps recovery available for navigation handled by the application', () => {
    guard = createChunkReloadGuard(window)

    clickLink({}, {}, true)

    expect(guard.canReload()).toBe(true)
  })

  it.each([
    [{ target: '_blank' }, {}],
    [{ download: '' }, {}],
    [{ href: '#section' }, {}],
    [{}, { ctrlKey: true }],
    [{}, { button: 1 }],
  ] as const)(
    'keeps recovery available for a click that keeps this document active',
    (attrs, options) => {
      guard = createChunkReloadGuard(window)

      clickLink(attrs, options)

      expect(guard.canReload()).toBe(true)
    }
  )

  it('protects native form navigation but preserves handled submissions', () => {
    guard = createChunkReloadGuard(window)
    const form = document.createElement('form')
    document.body.append(form)
    elements.push(form)
    const handle = (event: Event) => event.preventDefault()
    form.addEventListener('submit', handle)

    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    expect(guard.canReload()).toBe(true)

    form.removeEventListener('submit', handle)
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    expect(guard.canReload()).toBe(false)
  })

  it('restores recovery when a cached document is shown again', () => {
    guard = createChunkReloadGuard(window)

    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    expect(guard.canReload()).toBe(false)

    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    expect(guard.canReload()).toBe(true)
  })

  it.each(['pointerdown', 'keydown'])(
    'restores recovery when %s resumes interaction after a cancelled departure',
    (name) => {
      guard = createChunkReloadGuard(window)

      clickLink()
      window.dispatchEvent(new Event(name))

      expect(guard.canReload()).toBe(true)
    }
  )

  it('removes lifecycle listeners when the entry is disposed', () => {
    guard = createChunkReloadGuard(window)
    guard.dispose()

    clickLink()
    window.dispatchEvent(new Event('pagehide'))

    expect(guard.canReload()).toBe(true)
  })
})

describe('chunk reload session marker', () => {
  it('persists the first reload and prevents another document from claiming it again', () => {
    const storage = createStorage()

    expect(claimChunkReload(() => storage)).toBe(true)
    expect(storage.getItem('__chunk_reload_once__')).toBe('1')
    expect(claimChunkReload(() => storage)).toBe(false)
    expect(storage.setItem).toHaveBeenCalledOnce()
  })

  it('preserves an existing marker without writing it again', () => {
    const storage = createStorage()
    storage.getItem.mockReturnValue('1')

    expect(claimChunkReload(() => storage)).toBe(false)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('keeps automatic reload disabled when accessing session storage fails', () => {
    expect(
      claimChunkReload(() => {
        throw new DOMException('Storage unavailable', 'SecurityError')
      })
    ).toBe(false)
  })

  it('keeps automatic reload disabled when reading the marker fails', () => {
    const storage = createStorage()
    storage.getItem.mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError')
    })

    expect(claimChunkReload(() => storage)).toBe(false)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('keeps automatic reload disabled when persisting the marker fails', () => {
    const storage = createStorage()
    storage.setItem.mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })

    expect(claimChunkReload(() => storage)).toBe(false)
    expect(storage.getItem('__chunk_reload_once__')).toBeNull()
  })
})

describe('chunk preload error recovery', () => {
  it('cancels the first recovered error and preserves the next failure', async () => {
    const storage = createStorage()
    const reload = vi.fn()
    const recovery = createChunkErrorRecovery({
      canReload: () => true,
      readStorage: () => storage,
      reload,
    })
    const target = new EventTarget()
    target.addEventListener('vite:preloadError', recovery.onPreloadError)
    const first = failPreload(target, new Error('Failed to fetch dynamically imported module'))

    await expect(first.result).resolves.toBeUndefined()
    expect(first.event.defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledExactlyOnceWith(
      'vite:preloadError: Failed to fetch dynamically imported module'
    )

    const error = new Error('ChunkLoadError')
    const next = failPreload(target, error)

    await expect(next.result).rejects.toBe(error)
    expect(next.event.defaultPrevented).toBe(false)
    expect(reload).toHaveBeenCalledOnce()
    expect(storage.setItem).toHaveBeenCalledOnce()
  })

  it('preserves failures while a draft blocks reload and allows recovery after it clears', async () => {
    guard = createChunkReloadGuard(window)
    const storage = createStorage()
    const reload = vi.fn()
    const recovery = createChunkErrorRecovery({
      canReload: guard.canReload,
      readStorage: () => storage,
      reload,
    })
    const target = new EventTarget()
    target.addEventListener('vite:preloadError', recovery.onPreloadError)
    setUpdateBlockerActive('discussion-composer:create', true)
    const error = new Error('Importing a module script failed')
    const blocked = failPreload(target, error)

    await expect(blocked.result).rejects.toBe(error)
    expect(blocked.event.defaultPrevented).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()

    setUpdateBlockerActive('discussion-composer:create', false)
    const retry = failPreload(target, error)

    await expect(retry.result).resolves.toBeUndefined()
    expect(retry.event.defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('preserves the preload rejection when session storage is unavailable', async () => {
    const reload = vi.fn()
    const recovery = createChunkErrorRecovery({
      canReload: () => true,
      readStorage: () => {
        throw new DOMException('Storage unavailable', 'SecurityError')
      },
      reload,
    })
    const target = new EventTarget()
    target.addEventListener('vite:preloadError', recovery.onPreloadError)
    const error = new Error('Loading chunk page failed')
    const failed = failPreload(target, error)

    await expect(failed.result).rejects.toBe(error)
    expect(failed.event.defaultPrevented).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('leaves unrelated errors and the reload allowance untouched', async () => {
    const readStorage = vi.fn(createStorage)
    const reload = vi.fn()
    const recovery = createChunkErrorRecovery({ canReload: () => true, readStorage, reload })
    const target = new EventTarget()
    target.addEventListener('vite:preloadError', recovery.onPreloadError)
    const error = new Error('Unable to load profile')
    const failed = failPreload(target, error)

    await expect(failed.result).rejects.toBe(error)
    expect(failed.event.defaultPrevented).toBe(false)
    expect(readStorage).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('shares the reload allowance with router and unhandled rejection recovery', () => {
    const storage = createStorage()
    const reload = vi.fn()
    const recovery = createChunkErrorRecovery({
      canReload: () => true,
      readStorage: () => storage,
      reload,
    })

    expect(recovery.recover('ChunkLoadError', 'router.onError')).toBe(true)
    expect(recovery.recover(new Error('ChunkLoadError'), 'unhandledrejection')).toBe(false)
    expect(reload).toHaveBeenCalledExactlyOnceWith('router.onError: ChunkLoadError')
  })
})
