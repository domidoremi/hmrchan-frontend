import { createApp, nextTick } from 'vue'
import { createPinia, defineStore } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { optionalLocalStorage, optionalSessionStorage } from '../optionalStorage'

describe('optional preference persistence', () => {
  afterEach(() => vi.restoreAllMocks())

  it('can import and clear fingerprint metadata when the storage getter throws', async () => {
    vi.resetModules()
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const { clearFingerprintCache } = await import('../fingerprint')
    expect(() => clearFingerprintCache()).not.toThrow()
  })

  it('keeps a persisted store usable when the storage getter throws', async () => {
    const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const pinia = createPinia().use(createPersistedState({ storage: optionalLocalStorage }))
    createApp({}).use(pinia)
    const store = defineStore('optional-storage-test', {
      state: () => ({ preference: 'light' }),
      persist: true,
    })(pinia)
    expect(store.preference).toBe('light')
    store.preference = 'dark'
    await nextTick()
    expect(store.preference).toBe('dark')
    expect(getter).toHaveBeenCalled()
    store.$dispose()
  })

  it('continues to read and persist preferences when storage works', () => {
    const storage = { getItem: vi.fn(() => 'saved'), setItem: vi.fn() }
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue(storage as unknown as Storage)
    expect(optionalLocalStorage.getItem('theme')).toBe('saved')
    optionalLocalStorage.setItem('theme', 'dark')
    expect(storage.setItem).toHaveBeenCalledWith('theme', 'dark')
  })

  it('treats denied storage access as optional when removing an item', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    expect(() => optionalLocalStorage.removeItem('search_history')).not.toThrow()
  })

  it('removes the requested item when storage is available', () => {
    const storage = { removeItem: vi.fn() }
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue(storage as unknown as Storage)
    optionalLocalStorage.removeItem('search_history')
    expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith('search_history')
  })

  it('reads, writes, and removes optional session data when storage is available', () => {
    const storage = { getItem: vi.fn(() => 'preview'), setItem: vi.fn(), removeItem: vi.fn() }
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(storage as unknown as Storage)
    expect(optionalSessionStorage.getItem('post-thumbnail-1')).toBe('preview')
    optionalSessionStorage.setItem('post-thumbnail-1', 'preview')
    optionalSessionStorage.removeItem('post-thumbnail-1')
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith('post-thumbnail-1', 'preview')
    expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith('post-thumbnail-1')
  })

  it('treats a denied session storage getter as a cache miss', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    expect(optionalSessionStorage.getItem('preview')).toBeNull()
    expect(() => optionalSessionStorage.setItem('preview', 'value')).not.toThrow()
    expect(() => optionalSessionStorage.removeItem('preview')).not.toThrow()
  })

  it('ignores failing session storage operations including exhausted quota', () => {
    const fail = () => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    }
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue({
      getItem: fail,
      setItem: fail,
      removeItem: fail,
    } as unknown as Storage)
    expect(optionalSessionStorage.getItem('preview')).toBeNull()
    expect(() => optionalSessionStorage.setItem('preview', 'value')).not.toThrow()
    expect(() => optionalSessionStorage.removeItem('preview')).not.toThrow()
  })
})

describe('optional session hints', () => {
  afterEach(() => vi.restoreAllMocks())

  it('treats a denied storage getter as an unavailable preview and permits cleanup', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })

    expect(optionalSessionStorage.getItem('preview')).toBeNull()
    expect(() => optionalSessionStorage.setItem('preview', 'image.webp')).not.toThrow()
    expect(() => optionalSessionStorage.removeItem('preview')).not.toThrow()
  })

  it('tolerates failed reads, quota exhaustion, and failed cleanup', () => {
    const storage = {
      getItem: vi.fn(() => {
        throw new Error('Read failed')
      }),
      setItem: vi.fn(() => {
        throw new DOMException('Quota exhausted', 'QuotaExceededError')
      }),
      removeItem: vi.fn(() => {
        throw new Error('Remove failed')
      }),
    }
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(storage as unknown as Storage)

    expect(optionalSessionStorage.getItem('preview')).toBeNull()
    expect(() => optionalSessionStorage.setItem('preview', 'image.webp')).not.toThrow()
    expect(() => optionalSessionStorage.removeItem('preview')).not.toThrow()
    expect(storage.setItem).toHaveBeenCalledWith('preview', 'image.webp')
    expect(storage.removeItem).toHaveBeenCalledWith('preview')
  })

  it('persists and removes hints when session storage is available', () => {
    optionalSessionStorage.setItem('preview', 'image.webp')
    expect(optionalSessionStorage.getItem('preview')).toBe('image.webp')
    optionalSessionStorage.removeItem('preview')
    expect(optionalSessionStorage.getItem('preview')).toBeNull()
  })
})
