import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChunkReloadGuard, installChunkRecovery } from '../chunkReloadGuard'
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
