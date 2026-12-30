import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMotionPreference } from '../motion.js'

let media, lifetime
beforeEach(() => {
  media = new EventTarget()
  media.matches = true
  vi.stubGlobal('matchMedia', () => media)
  lifetime = new AbortController()
})
afterEach(() => {
  lifetime.abort()
  vi.unstubAllGlobals()
  delete document.body.dataset.motion
  delete document.body.dataset.motionPreference
})
describe('journal motion preferences', () => {
  it.each(['', null, undefined, 'invalid'])(
    'starts with full motion for an unset or invalid choice (%s)',
    (stored) => {
      const save = vi.fn()
      const preference = createMotionPreference({
        read: () => stored,
        save,
        changed: vi.fn(),
        signal: lifetime.signal,
      })
      expect(preference.get()).toBe('full')
      expect(preference.choice()).toBe('full')
      media.dispatchEvent(new Event('change'))
      expect(document.body.dataset.motion).toBe('full')
      expect(save).not.toHaveBeenCalled()
    }
  )
  it('follows system changes until the visitor makes an explicit choice', () => {
    const save = vi.fn(),
      changed = vi.fn()
    const preference = createMotionPreference({
      read: () => 'auto',
      save,
      changed,
      signal: lifetime.signal,
    })
    expect(preference.get()).toBe('reduced')
    expect(save).not.toHaveBeenCalled()
    media.matches = false
    media.dispatchEvent(new Event('change'))
    expect(document.body.dataset.motion).toBe('full')
    preference.set('reduced')
    media.dispatchEvent(new Event('change'))
    expect(preference.get()).toBe('reduced')
    expect(save).toHaveBeenCalledWith('presentation-motion', 'reduced')
  })
  it('restores an explicit full preference and removes listeners on disposal', () => {
    const changed = vi.fn()
    const preference = createMotionPreference({
      read: () => 'full',
      save: vi.fn(),
      changed,
      signal: lifetime.signal,
    })
    expect(preference.get()).toBe('full')
    lifetime.abort()
    document.dispatchEvent(new CustomEvent('journalmotionrequest', { detail: 'reduced' }))
    media.dispatchEvent(new Event('change'))
    expect(changed).toHaveBeenCalledTimes(1)
  })
  it.each(['momichan-journal:presentation-motion', null])(
    'resets reduced motion when another tab removes storage key %s',
    (key) => {
      const read = vi.fn().mockReturnValue('reduced')
      const save = vi.fn()
      const preference = createMotionPreference({
        read,
        save,
        changed: vi.fn(),
        signal: lifetime.signal,
      })
      expect(preference.get()).toBe('reduced')
      read.mockReturnValue('')
      window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }))
      expect(preference.get()).toBe('full')
      expect(save).not.toHaveBeenCalled()
    }
  )
  it('ignores session storage changes even for the same key or a full clear', () => {
    const read = vi.fn().mockReturnValue('reduced')
    const preference = createMotionPreference({
      read,
      save: vi.fn(),
      changed: vi.fn(),
      signal: lifetime.signal,
    })
    expect(preference.get()).toBe('reduced')
    read.mockReturnValue('')
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:presentation-motion',
        storageArea: sessionStorage,
      })
    )
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: sessionStorage }))
    expect(preference.get()).toBe('reduced')
  })
  it('restores the default when another tab clears local storage', () => {
    const read = vi.fn().mockReturnValue('reduced')
    const save = vi.fn()
    const preference = createMotionPreference({
      read,
      save,
      changed: vi.fn(),
      signal: lifetime.signal,
    })
    read.mockReturnValue('full')
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }))
    expect(preference.get()).toBe('full')
    expect(save).not.toHaveBeenCalled()
  })
  it.each(['momichan-journal:presentation-motion', null])(
    'ignores session storage changes for %s',
    (key) => {
      const read = vi.fn().mockReturnValue('reduced')
      const changed = vi.fn()
      const preference = createMotionPreference({
        read,
        save: vi.fn(),
        changed,
        signal: lifetime.signal,
      })
      read.mockReturnValue('full')
      window.dispatchEvent(new StorageEvent('storage', { key, storageArea: sessionStorage }))
      expect(preference.get()).toBe('reduced')
      expect(changed).toHaveBeenCalledTimes(1)
    }
  )
  it('follows the current system preference again after restoring automatic motion', () => {
    const save = vi.fn()
    const preference = createMotionPreference({
      read: () => 'full',
      save,
      changed: vi.fn(),
      signal: lifetime.signal,
    })
    expect(preference.get()).toBe('full')
    preference.set('auto')
    expect(preference.choice()).toBe('auto')
    expect(preference.get()).toBe('reduced')
    expect(save).toHaveBeenLastCalledWith('presentation-motion', 'auto')
    media.matches = false
    media.dispatchEvent(new Event('change'))
    expect(preference.get()).toBe('full')
  })
  it('applies another tab’s saved choice without writing it back', () => {
    const read = vi.fn().mockReturnValue('full')
    const save = vi.fn()
    const preference = createMotionPreference({
      read,
      save,
      changed: vi.fn(),
      signal: lifetime.signal,
    })
    read.mockReturnValue('reduced')
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:presentation-motion',
        newValue: 'reduced',
      })
    )
    expect(preference.get()).toBe('reduced')
    expect(save).not.toHaveBeenCalled()
    read.mockReturnValue('full')
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }))
    expect(preference.get()).toBe('reduced')
    lifetime.abort()
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'momichan-journal:presentation-motion' })
    )
    expect(preference.get()).toBe('reduced')
  })
})
