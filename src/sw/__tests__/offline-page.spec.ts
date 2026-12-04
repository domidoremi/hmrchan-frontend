import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const html = readFileSync(resolve(process.cwd(), 'public/offline.html'), 'utf8')

function openOfflinePage(online: boolean, historyLength = 2) {
  const page = new DOMParser().parseFromString(html, 'text/html')
  Object.defineProperty(page, 'hidden', { value: false })
  const script = page.querySelector('script')?.textContent
  const reloadButton = page.querySelector<HTMLButtonElement>('#reloadBtn')
  if (!script) throw new Error('Missing offline page script')
  if (!reloadButton) throw new Error('Missing offline page reload button')

  const events = new EventTarget()
  const navigator = { onLine: online }
  const location = {
    href: 'https://example.test/thread/fixture?sort=oldest#reply',
    reload: vi.fn(),
  }
  const history = { length: historyLength, back: vi.fn() }
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
  const browser = {
    document: page,
    navigator,
    location,
    history,
    fetch,
    setTimeout,
    clearTimeout,
    addEventListener: events.addEventListener.bind(events),
  }
  runInNewContext(script, { ...browser, window: browser })

  return {
    page,
    location,
    history,
    fetch,
    reloadButton,
    status: () => page.querySelector('#statusText')?.textContent,
    setOnline(value: boolean) {
      navigator.onLine = value
      events.dispatchEvent(new Event(value ? 'online' : 'offline'))
    },
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('standalone offline page', () => {
  it.each([true, false])(
    'does not fetch or reload automatically with initial online=%s',
    (online) => {
      const fixture = openOfflinePage(online)

      expect(fixture.status()).toBe(online ? '在线' : '离线')
      vi.advanceTimersByTime(5000)
      fixture.setOnline(false)
      expect(fixture.status()).toBe('离线')
      fixture.setOnline(true)
      fixture.page.dispatchEvent(new Event('visibilitychange'))
      expect(fixture.status()).toBe('在线')
      vi.advanceTimersByTime(5000)

      expect(fixture.location.reload).not.toHaveBeenCalled()
      expect(fixture.fetch).not.toHaveBeenCalled()
      expect(fixture.reloadButton.disabled).toBe(false)
    }
  )

  it.each([true, false])(
    'reloads the exact current address once on click with online=%s',
    (online) => {
      const fixture = openOfflinePage(online)
      const address = fixture.location.href

      fixture.reloadButton.click()

      expect(fixture.location.reload).toHaveBeenCalledExactlyOnceWith()
      expect(fixture.location.href).toBe(address)
      expect(fixture.fetch).not.toHaveBeenCalled()
    }
  )

  it('leaves browser shortcuts alone', () => {
    const fixture = openOfflinePage(true)
    const refresh = new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, cancelable: true })
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })

    fixture.page.dispatchEvent(refresh)
    fixture.page.dispatchEvent(escape)

    expect(refresh.defaultPrevented).toBe(false)
    expect(escape.defaultPrevented).toBe(false)
    expect(fixture.location.reload).not.toHaveBeenCalled()
    expect(fixture.history.back).not.toHaveBeenCalled()
  })

  it.each([2, 1])('goes back or falls back to home on click with history length %i', (length) => {
    const fixture = openOfflinePage(true, length)
    const address = fixture.location.href

    fixture.page.querySelector<HTMLButtonElement>('#backBtn')?.click()

    expect(fixture.history.back).toHaveBeenCalledTimes(length > 1 ? 1 : 0)
    expect(fixture.location.href).toBe(length > 1 ? address : '/')
    expect(fixture.location.reload).not.toHaveBeenCalled()
  })
})
