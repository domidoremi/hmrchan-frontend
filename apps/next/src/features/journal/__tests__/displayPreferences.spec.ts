import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDisplayPreferences, setDisplayPreference } from '../displayPreferences'

const textSizeKey = 'momichan-journal:text-size'
const densityKey = 'momichan-journal:archive-density'
let lifetime: AbortController

function storageChanged(key: string | null, storageArea = localStorage) {
  window.dispatchEvent(new StorageEvent('storage', { key, storageArea }))
}

beforeEach(() => {
  lifetime = new AbortController()
})

afterEach(() => {
  lifetime.abort()
  localStorage.removeItem(textSizeKey)
  localStorage.removeItem(densityKey)
  delete document.body.dataset['textSize']
  delete document.body.dataset['archiveDensity']
  document.body.classList.remove('reading-large')
})

describe('journal display preference storage updates', () => {
  it('restores both defaults when another tab clears local storage', () => {
    setDisplayPreference('textSize', 'large')
    setDisplayPreference('density', 'compact')
    installDisplayPreferences(lifetime.signal)
    const changed = vi.fn()
    document.addEventListener('journaldisplaychange', changed, { signal: lifetime.signal })
    expect(document.body.classList.contains('reading-large')).toBe(true)
    expect(document.body.dataset['archiveDensity']).toBe('compact')

    localStorage.clear()
    storageChanged(null)

    expect(document.body.dataset['textSize']).toBe('standard')
    expect(document.body.classList.contains('reading-large')).toBe(false)
    expect(document.body.dataset['archiveDensity']).toBe('standard')
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it.each([textSizeKey, densityKey, null])('ignores session storage events for %s', (key) => {
    installDisplayPreferences(lifetime.signal)
    localStorage.setItem(textSizeKey, 'large')
    localStorage.setItem(densityKey, 'compact')
    const changed = vi.fn()
    document.addEventListener('journaldisplaychange', changed, { signal: lifetime.signal })

    storageChanged(key, sessionStorage)

    expect(document.body.dataset['textSize']).toBe('standard')
    expect(document.body.classList.contains('reading-large')).toBe(false)
    expect(document.body.dataset['archiveDensity']).toBe('standard')
    expect(changed).not.toHaveBeenCalled()
  })

  it('syncs individual local storage updates and removals while ignoring unrelated keys', () => {
    installDisplayPreferences(lifetime.signal)
    const changed = vi.fn()
    document.addEventListener('journaldisplaychange', changed, { signal: lifetime.signal })

    localStorage.setItem(textSizeKey, 'large')
    storageChanged(textSizeKey)
    localStorage.setItem(densityKey, 'compact')
    storageChanged(densityKey)
    expect(document.body.classList.contains('reading-large')).toBe(true)
    expect(document.body.dataset['archiveDensity']).toBe('compact')

    localStorage.removeItem(textSizeKey)
    storageChanged(textSizeKey)
    expect(document.body.dataset['textSize']).toBe('standard')
    expect(document.body.classList.contains('reading-large')).toBe(false)
    expect(document.body.dataset['archiveDensity']).toBe('compact')
    expect(changed).toHaveBeenCalledTimes(3)
    storageChanged('unrelated-preference')
    expect(changed).toHaveBeenCalledTimes(3)
  })

  it('stops applying storage changes after the shell lifetime ends', () => {
    installDisplayPreferences(lifetime.signal)
    lifetime.abort()
    localStorage.setItem(textSizeKey, 'large')
    localStorage.setItem(densityKey, 'compact')

    storageChanged(textSizeKey)
    storageChanged(densityKey)
    storageChanged(null)

    expect(document.body.dataset['textSize']).toBe('standard')
    expect(document.body.classList.contains('reading-large')).toBe(false)
    expect(document.body.dataset['archiveDensity']).toBe('standard')
  })
})
