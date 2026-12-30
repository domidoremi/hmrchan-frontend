import { createApp, nextTick } from 'vue'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { optionalLocalStorage } from '@/utils/optionalStorage'
import { useThemeStore } from '../theme'

let pinia: Pinia
let store: ReturnType<typeof useThemeStore> | undefined
let systemDark: boolean
let listeners: Set<(event: MediaQueryListEvent) => void>

function changeSystemTheme(dark: boolean) {
  systemDark = dark
  for (const listener of listeners) {
    listener({ matches: dark } as MediaQueryListEvent)
  }
}

beforeEach(() => {
  store = undefined
  systemDark = false
  listeners = new Set()
  localStorage.removeItem('theme')
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({
      media,
      get matches() {
        return systemDark
      },
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener)
      },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener)
      },
    }))
  )
  pinia = createPinia()
  pinia.use(createPersistedState({ storage: optionalLocalStorage }))
  createApp({}).use(pinia)
  setActivePinia(pinia)
})

afterEach(async () => {
  await nextTick()
  store?.cleanup()
  disposePinia(pinia)
  setActivePinia(undefined)
  localStorage.removeItem('theme')
  document.documentElement.removeAttribute('data-color-mode')
  vi.unstubAllGlobals()
})

describe('theme persistence', () => {
  it.each([
    { cached: 'light', current: 'dark', dark: true },
    { cached: 'dark', current: 'light', dark: false },
  ])(
    'uses the current $current system theme instead of the cached $cached value',
    async ({ cached, current, dark }) => {
      localStorage.setItem('theme', JSON.stringify({ theme: 'auto', systemTheme: cached }))
      systemDark = dark

      store = useThemeStore()
      await nextTick()

      expect(store.theme).toBe('auto')
      expect(store.systemTheme).toBe(current)
      expect(store.resolvedTheme).toBe(current)
      expect(document.documentElement.getAttribute('data-color-mode')).toBe(current)

      changeSystemTheme(!dark)
      await nextTick()
      expect(store.resolvedTheme).toBe(cached)
      expect(document.documentElement.getAttribute('data-color-mode')).toBe(cached)
    }
  )

  it.each(['light', 'dark'] as const)(
    'preserves an explicit %s theme across hydration',
    async (theme) => {
      localStorage.setItem('theme', JSON.stringify({ theme, systemTheme: theme }))
      systemDark = theme === 'light'

      store = useThemeStore()
      await nextTick()

      expect(store.theme).toBe(theme)
      expect(store.resolvedTheme).toBe(theme)
      changeSystemTheme(!systemDark)
      await nextTick()
      expect(store.resolvedTheme).toBe(theme)
    }
  )

  it('stores only the selected mode when preferences or the system theme change', async () => {
    store = useThemeStore()
    store.setTheme('auto')
    changeSystemTheme(true)
    await nextTick()

    expect(JSON.parse(localStorage.getItem('theme') ?? 'null')).toEqual({ theme: 'auto' })
    store.setTheme('light')
    await nextTick()
    expect(JSON.parse(localStorage.getItem('theme') ?? 'null')).toEqual({ theme: 'light' })
  })
})
