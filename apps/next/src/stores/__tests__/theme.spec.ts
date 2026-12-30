import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import type { Theme } from '@/types'
import { optionalLocalStorage } from '@/utils/optionalStorage'
import { useThemeStore } from '../theme'

type SystemTheme = 'light' | 'dark'

describe('Theme Store persistence', () => {
  let pinia: ReturnType<typeof createPinia>
  let store: ReturnType<typeof useThemeStore> | undefined
  let previousColorMode: string | null
  const root = document.documentElement

  beforeEach(() => {
    previousColorMode = root.getAttribute('data-color-mode')
    localStorage.clear()
    pinia = createPinia()
    pinia.use(createPersistedState({ storage: optionalLocalStorage }))
    createApp({}).use(pinia)
  })

  afterEach(() => {
    store?.cleanup()
    store?.$dispose()
    store = undefined
    disposePinia(pinia)
    setActivePinia(undefined)
    localStorage.clear()
    if (previousColorMode === null) root.removeAttribute('data-color-mode')
    else root.setAttribute('data-color-mode', previousColorMode)
    vi.unstubAllGlobals()
  })

  async function restoreTheme(
    snapshot: { theme: Theme; systemTheme: SystemTheme },
    currentSystem: SystemTheme
  ) {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: currentSystem === 'dark',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => true),
      }))
    )
    localStorage.setItem('theme', JSON.stringify(snapshot))
    store = useThemeStore(pinia)
    await nextTick()
    return store
  }

  it.each([
    { storedSystem: 'dark', currentSystem: 'light' },
    { storedSystem: 'light', currentSystem: 'dark' },
  ] as const)(
    'restores automatic mode using the current $currentSystem system instead of saved $storedSystem',
    async ({ storedSystem, currentSystem }) => {
      const theme = await restoreTheme({ theme: 'auto', systemTheme: storedSystem }, currentSystem)

      expect(theme.theme).toBe('auto')
      expect(theme.systemTheme).toBe(currentSystem)
      expect(theme.resolvedColorMode).toBe(currentSystem)
      expect(root.getAttribute('data-color-mode')).toBe(currentSystem)
    }
  )

  it.each([
    { savedMode: 'light', currentSystem: 'dark' },
    { savedMode: 'dark', currentSystem: 'light' },
  ] as const)(
    'restores explicit $savedMode mode on a $currentSystem system',
    async ({ savedMode, currentSystem }) => {
      const theme = await restoreTheme(
        { theme: savedMode, systemTheme: currentSystem },
        currentSystem
      )

      expect(theme.theme).toBe(savedMode)
      expect(theme.systemTheme).toBe(currentSystem)
      expect(theme.resolvedColorMode).toBe(savedMode)
      expect(root.getAttribute('data-color-mode')).toBe(savedMode)
    }
  )

  it('persists only the selected mode after a preference change', async () => {
    const theme = await restoreTheme({ theme: 'light', systemTheme: 'light' }, 'light')

    theme.setColorMode('dark')
    await nextTick()

    expect(JSON.parse(localStorage.getItem('theme') ?? 'null')).toEqual({ theme: 'dark' })
  })
})
