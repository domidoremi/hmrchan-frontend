import { afterEach, describe, expect, it, vi } from 'vitest'
import { claimChunkReload, createChunkReloadGuard } from '../chunkReloadGuard'
import { setUpdateBlockerActive } from '../app-update/updateBlockers'

let guard: ReturnType<typeof createChunkReloadGuard> | undefined
const elements: HTMLElement[] = []

afterEach(() => {
  guard?.dispose()
  guard = undefined
  setUpdateBlockerActive('discussion-composer:create', false)
  for (const element of elements.splice(0)) element.remove()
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
  it('allows recovery while the current document is active', () => {
    guard = createChunkReloadGuard(window)

    window.dispatchEvent(new Event('blur'))
    document.dispatchEvent(new Event('visibilitychange'))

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
  function createStorage() {
    const values = new Map<string, string>()
    return {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        values.set(key, value)
      }),
    }
  }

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
