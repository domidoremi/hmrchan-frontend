import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SETTINGS_KEY = 'video-player-settings'
const BRIGHTNESS_KEY = 'video-player-brightness'
const localPreferences = {
  volume: 0.2,
  muted: true,
  playbackRate: 1.25,
  loop: true,
  subtitleLanguage: 'ja',
  subtitleOffset: 2,
  subtitleFontSize: 1.5,
  subtitleColor: '#aabbcc',
  subtitleBgColor: '#112233',
  subtitleBgOpacity: 0.3,
  subtitleShadow: 'outline',
  subtitleAlign: 'left',
}
const resetPreferences = {
  volume: 0.5,
  muted: false,
  playbackRate: 1,
  loop: false,
  subtitleLanguage: null,
  subtitleOffset: 0,
  subtitleFontSize: 1,
  subtitleColor: '#ffffff',
  subtitleBgColor: '#000000',
  subtitleBgOpacity: 0.75,
  subtitleShadow: 'none',
  subtitleAlign: 'center',
}

function createStorage() {
  const values = new Map<string, string>()
  const storage = {
    get length() {
      return values.size
    },
    clear: vi.fn(() => values.clear()),
    key: vi.fn((index: number) => [...values.keys()][index] ?? null),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value)
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key)
    }),
  } satisfies Storage
  return { values, storage }
}

function denyGetter(kind: 'localStorage' | 'sessionStorage') {
  vi.spyOn(window, kind, 'get').mockImplementation(() => {
    throw new DOMException('Storage denied', 'SecurityError')
  })
}

function quotaExceeded() {
  throw new DOMException('Quota exhausted', 'QuotaExceededError')
}

async function loadVideoSettings() {
  const { useVideoSettings } = await import('../useVideoSettings')
  return useVideoSettings()
}

describe('video settings optional persistence', () => {
  let local: ReturnType<typeof createStorage>
  let session: ReturnType<typeof createStorage>

  beforeEach(() => {
    vi.resetModules()
    local = createStorage()
    session = createStorage()
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue(local.storage)
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(session.storage)
  })

  afterEach(async () => {
    await nextTick()
    vi.restoreAllMocks()
  })

  it.each([-0.1, 1.1, null, '0.4', false])(
    'restores default volume for an invalid persisted value %j without discarding other preferences',
    async (volume) => {
      local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, volume }))
      session.values.set(BRIGHTNESS_KEY, '0.35')

      const state = await loadVideoSettings()

      expect(state.settings.value).toEqual({
        ...localPreferences,
        volume: resetPreferences.volume,
        brightness: 0.35,
      })
      const video = document.createElement('video')
      expect(() => {
        video.volume = state.settings.value.volume
      }).not.toThrow()
    }
  )

  it.each([0, -1, 16, null, '1.25', false])(
    'restores default playback rate for an invalid persisted value %j without discarding other preferences',
    async (playbackRate) => {
      local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, playbackRate }))
      session.values.set(BRIGHTNESS_KEY, '0.35')

      const state = await loadVideoSettings()

      expect(state.settings.value).toEqual({
        ...localPreferences,
        playbackRate: resetPreferences.playbackRate,
        brightness: 0.35,
      })
    }
  )

  it.each([
    ['subtitleOffset', -1],
    ['subtitleOffset', 5.1],
    ['subtitleOffset', 1.5],
    ['subtitleFontSize', 0.5],
    ['subtitleFontSize', 2.1],
    ['subtitleFontSize', '1.25'],
    ['subtitleBgOpacity', -0.1],
    ['subtitleBgOpacity', 1.1],
    ['subtitleBgOpacity', null],
  ] as const)(
    'restores the default %s for invalid persisted value %j without discarding other preferences',
    async (field, value) => {
      local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, [field]: value }))

      const state = await loadVideoSettings()
      const expectedValue = {
        subtitleOffset: resetPreferences.subtitleOffset,
        subtitleFontSize: resetPreferences.subtitleFontSize,
        subtitleBgOpacity: resetPreferences.subtitleBgOpacity,
      }[field]

      expect(state.settings.value[field]).toBe(expectedValue)
      expect(state.settings.value.volume).toBe(localPreferences.volume)
      expect(state.settings.value.subtitleLanguage).toBe(localPreferences.subtitleLanguage)
      expect(state.settings.value.subtitleColor).toBe(localPreferences.subtitleColor)
    }
  )

  it.each([
    ['muted', 'true', resetPreferences.muted],
    ['loop', 1, resetPreferences.loop],
    ['subtitleLanguage', 3, resetPreferences.subtitleLanguage],
    ['subtitleColor', 'red', resetPreferences.subtitleColor],
    ['subtitleBgColor', '#12xz00', resetPreferences.subtitleBgColor],
    ['subtitleShadow', 'glow', resetPreferences.subtitleShadow],
    ['subtitleAlign', 'justify', resetPreferences.subtitleAlign],
  ] as const)(
    'restores the default %s for an invalid persisted value %j',
    async (field, value, expected) => {
      local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, [field]: value }))

      const state = await loadVideoSettings()

      expect(state.settings.value[field]).toBe(expected)
      expect(state.settings.value.volume).toBe(localPreferences.volume)
      expect(state.settings.value.subtitleOffset).toBe(localPreferences.subtitleOffset)
    }
  )

  it.each(['null', '[]', '"invalid"', '7'])(
    'uses defaults when persisted settings are not an object: %s',
    async (value) => {
      local.values.set(SETTINGS_KEY, value)

      const state = await loadVideoSettings()

      expect(state.settings.value).toEqual({ ...resetPreferences, brightness: 1 })
    }
  )

  it.each([
    {
      volume: 0,
      playbackRate: 0.25,
      subtitleOffset: 0,
      subtitleFontSize: 0.75,
      subtitleBgOpacity: 0,
      subtitleColor: '#AbC',
      subtitleShadow: 'drop-shadow',
    },
    {
      volume: 1,
      muted: false,
      playbackRate: 2,
      loop: false,
      subtitleLanguage: null,
      subtitleOffset: 5,
      subtitleFontSize: 2,
      subtitleBgColor: '#AbCdEf',
      subtitleBgOpacity: 1,
      subtitleShadow: 'raised',
      subtitleAlign: 'right',
    },
  ])('preserves valid persisted media and subtitle settings %j', async (preferences) => {
    local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, ...preferences }))

    const state = await loadVideoSettings()

    expect(state.settings.value).toEqual({ ...localPreferences, ...preferences, brightness: 1 })
  })

  it.each(['getter', 'read'] as const)(
    'preserves local preferences and later edits when the session %s fails',
    async (failure) => {
      local.values.set(SETTINGS_KEY, JSON.stringify(localPreferences))
      if (failure === 'getter') {
        denyGetter('sessionStorage')
      } else {
        session.storage.getItem.mockImplementation(() => {
          throw new Error('Session read failed')
        })
      }

      const state = await loadVideoSettings()
      expect(state.settings.value).toEqual({ ...localPreferences, brightness: 1 })
      state.setSubtitleLanguage('en')
      await nextTick()

      const saved = JSON.parse(local.values.get(SETTINGS_KEY) ?? 'null')
      expect(saved).toEqual({ ...localPreferences, subtitleLanguage: 'en' })
      expect(saved).not.toHaveProperty('brightness')
    }
  )

  it.each(['getter', 'read', 'missing'] as const)(
    'restores session brightness when local storage is unavailable through %s',
    async (failure) => {
      session.values.set(BRIGHTNESS_KEY, '0.35')
      if (failure === 'getter') {
        denyGetter('localStorage')
      } else if (failure === 'read') {
        local.storage.getItem.mockImplementation(() => {
          throw new Error('Local read failed')
        })
      } else {
        vi.spyOn(window, 'localStorage', 'get').mockReturnValue(undefined as unknown as Storage)
      }

      const state = await loadVideoSettings()
      expect(state.settings.value).toEqual({ ...resetPreferences, brightness: 0.35 })
      expect(session.storage.getItem).toHaveBeenCalledWith(BRIGHTNESS_KEY)
    }
  )

  it.each(['getter', 'quota'] as const)(
    'saves session brightness and keeps memory edits when the local %s fails',
    async (failure) => {
      local.values.set(SETTINGS_KEY, JSON.stringify(localPreferences))
      const state = await loadVideoSettings()
      if (failure === 'getter') {
        denyGetter('localStorage')
      } else {
        local.storage.setItem.mockImplementation(quotaExceeded)
      }

      state.setBrightness(0.42)
      state.setVolume(0.23)
      await nextTick()

      expect(state.settings.value).toEqual({ ...localPreferences, volume: 0.23, brightness: 0.42 })
      expect(session.values.get(BRIGHTNESS_KEY)).toBe('0.42')
      expect(session.storage.setItem).toHaveBeenCalledWith(BRIGHTNESS_KEY, '0.42')
      expect(JSON.parse(local.values.get(SETTINGS_KEY) ?? 'null')).toEqual(localPreferences)
    }
  )

  it.each(['getter', 'quota'] as const)(
    'saves local preferences when the session %s fails',
    async (failure) => {
      session.values.set(BRIGHTNESS_KEY, '0.4')
      const state = await loadVideoSettings()
      if (failure === 'getter') {
        denyGetter('sessionStorage')
      } else {
        session.storage.setItem.mockImplementation(quotaExceeded)
      }

      state.setVolume(0.23)
      state.setBrightness(0.42)
      await nextTick()

      const saved = JSON.parse(local.values.get(SETTINGS_KEY) ?? 'null')
      expect(saved).toEqual({ ...resetPreferences, volume: 0.23 })
      expect(saved).not.toHaveProperty('brightness')
      expect(state.settings.value).toEqual({ ...resetPreferences, volume: 0.23, brightness: 0.42 })
      expect(session.values.get(BRIGHTNESS_KEY)).toBe('0.4')
    }
  )

  it.each([
    ['0.4', 0.4],
    ['-0.2', -0.2],
    ['1.4', 1.4],
    ['', 0],
    ['  ', 0],
  ] as const)(
    'keeps the existing finite session brightness conversion for %j',
    async (raw, expected) => {
      local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, brightness: 0.8 }))
      session.values.set(BRIGHTNESS_KEY, raw)

      const state = await loadVideoSettings()
      expect(state.settings.value).toEqual({ ...localPreferences, brightness: expected })
    }
  )

  it.each([null, 'invalid', 'NaN', 'Infinity', '-Infinity'])(
    'uses default brightness instead of legacy local brightness for session value %j',
    async (raw) => {
      local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, brightness: 0.8 }))
      if (raw !== null) session.values.set(BRIGHTNESS_KEY, raw)

      const state = await loadVideoSettings()
      expect(state.settings.value).toEqual({ ...localPreferences, brightness: 1 })
    }
  )

  it('restores session brightness even when persisted local JSON is malformed', async () => {
    local.values.set(SETTINGS_KEY, '{')
    session.values.set(BRIGHTNESS_KEY, '0.35')

    const state = await loadVideoSettings()
    expect(state.settings.value).toEqual({ ...resetPreferences, brightness: 0.35 })
  })

  it('uses the existing defaults when neither store has saved preferences', async () => {
    const state = await loadVideoSettings()
    expect(state.settings.value).toEqual({ ...resetPreferences, brightness: 1 })
    expect(local.storage.getItem).toHaveBeenCalledWith(SETTINGS_KEY)
    expect(session.storage.getItem).toHaveBeenCalledWith(BRIGHTNESS_KEY)
  })

  it('keeps local preferences and default brightness when session storage is missing', async () => {
    local.values.set(SETTINGS_KEY, JSON.stringify({ ...localPreferences, brightness: 0.8 }))
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(undefined as unknown as Storage)

    const state = await loadVideoSettings()
    expect(state.settings.value).toEqual({ ...localPreferences, brightness: 1 })
  })

  it.each(['available', 'getter', 'remove'] as const)(
    'resets the shared settings when session cleanup is %s',
    async (failure) => {
      local.values.set(SETTINGS_KEY, JSON.stringify(localPreferences))
      session.values.set(BRIGHTNESS_KEY, '0.35')
      const state = await loadVideoSettings()
      const other = await loadVideoSettings()
      expect(other.settings).toBe(state.settings)
      if (failure === 'getter') {
        denyGetter('sessionStorage')
      } else if (failure === 'remove') {
        session.storage.removeItem.mockImplementation(() => {
          throw new Error('Session cleanup failed')
        })
      }

      expect(() => state.resetSettings()).not.toThrow()
      expect(other.settings.value).toEqual({ ...resetPreferences, brightness: 1 })
      expect(session.storage.removeItem.mock.calls).toEqual(
        failure === 'getter' ? [] : [[BRIGHTNESS_KEY]]
      )
      expect(session.values.get(BRIGHTNESS_KEY)).toBe(failure === 'available' ? undefined : '0.35')
      await nextTick()

      const saved = JSON.parse(local.values.get(SETTINGS_KEY) ?? 'null')
      expect(saved).toEqual(resetPreferences)
      expect(saved).not.toHaveProperty('brightness')
      expect(session.values.get(BRIGHTNESS_KEY)).toBe(failure === 'getter' ? '0.35' : '1')
    }
  )

  it.each(['getter', 'quota'] as const)(
    'persists reset session brightness when the local %s fails',
    async (failure) => {
      local.values.set(SETTINGS_KEY, JSON.stringify(localPreferences))
      session.values.set(BRIGHTNESS_KEY, '0.35')
      const state = await loadVideoSettings()
      if (failure === 'getter') {
        denyGetter('localStorage')
      } else {
        local.storage.setItem.mockImplementation(quotaExceeded)
      }

      expect(() => state.resetSettings()).not.toThrow()
      expect(state.settings.value).toEqual({ ...resetPreferences, brightness: 1 })
      expect(session.values.has(BRIGHTNESS_KEY)).toBe(false)
      await nextTick()

      expect(session.values.get(BRIGHTNESS_KEY)).toBe('1')
      expect(JSON.parse(local.values.get(SETTINGS_KEY) ?? 'null')).toEqual(localPreferences)
    }
  )
})
