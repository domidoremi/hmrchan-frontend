import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installDisplayPreferences } from '../displayPreferences'

const textKey = 'momichan-journal:text-size'
const densityKey = 'momichan-journal:archive-density'
let lifetime: AbortController
const changed = vi.fn()

beforeEach(() => {
  lifetime = new AbortController()
  localStorage.setItem(textKey, 'large')
  localStorage.setItem(densityKey, 'compact')
  installDisplayPreferences(lifetime.signal)
  document.addEventListener('journaldisplaychange', changed, { signal: lifetime.signal })
})

afterEach(() => {
  lifetime.abort()
  changed.mockClear()
  localStorage.removeItem(textKey)
  localStorage.removeItem(densityKey)
  delete document.body.dataset['textSize']
  delete document.body.dataset['archiveDensity']
  document.body.classList.remove('reading-large')
})

it('updates both preferences together when another tab clears local storage', () => {
  expect(document.body.classList.contains('reading-large')).toBe(true)
  expect(document.body.dataset['archiveDensity']).toBe('compact')
  localStorage.removeItem(textKey)
  localStorage.removeItem(densityKey)
  window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }))
  expect(document.body.classList.contains('reading-large')).toBe(false)
  expect(document.body.dataset['textSize']).toBe('standard')
  expect(document.body.dataset['archiveDensity']).toBe('standard')
  expect(changed).toHaveBeenCalledOnce()
  expect(localStorage.getItem(textKey)).toBeNull()
  expect(localStorage.getItem(densityKey)).toBeNull()
})

it('only applies the changed local preference while the shell is mounted', () => {
  localStorage.removeItem(textKey)
  localStorage.removeItem(densityKey)
  window.dispatchEvent(
    new StorageEvent('storage', { key: densityKey, storageArea: sessionStorage })
  )
  window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: sessionStorage }))
  window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated', storageArea: localStorage }))
  expect(changed).not.toHaveBeenCalled()
  window.dispatchEvent(new StorageEvent('storage', { key: densityKey, storageArea: localStorage }))
  expect(document.body.dataset['archiveDensity']).toBe('standard')
  expect(document.body.dataset['textSize']).toBe('large')
  expect(changed).toHaveBeenCalledOnce()
  lifetime.abort()
  window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }))
  expect(document.body.dataset['textSize']).toBe('large')
})
