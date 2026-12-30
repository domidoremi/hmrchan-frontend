import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSubtitlePreviewStyle } from '@/components/ui/video-player/videoPlayerModel'

const SETTINGS_KEY = 'video-player-settings'
const BRIGHTNESS_KEY = 'video-player-brightness'

beforeEach(() => {
  vi.resetModules()
  localStorage.removeItem(SETTINGS_KEY)
  sessionStorage.removeItem(BRIGHTNESS_KEY)
})

afterEach(async () => {
  await nextTick()
  vi.restoreAllMocks()
  localStorage.removeItem(SETTINGS_KEY)
  sessionStorage.removeItem(BRIGHTNESS_KEY)
})

async function loadSettings() {
  const { useVideoSettings } = await import('../useVideoSettings')
  return useVideoSettings()
}

describe('useVideoSettings', () => {
  it.each([null, 42, true, {}, '', 'unsupported'])(
    'restores default subtitle choices for an invalid saved value %j',
    async (value) => {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ subtitleShadow: value, subtitleAlign: value, volume: 0.35 })
      )
      const { settings } = await loadSettings()

      expect(settings.value).toMatchObject({
        subtitleShadow: 'none',
        subtitleAlign: 'center',
        volume: 0.35,
      })
    }
  )

  it.each([
    { subtitleShadow: 'none', subtitleAlign: 'center' },
    { subtitleShadow: 'outline', subtitleAlign: 'left' },
    { subtitleShadow: 'drop-shadow', subtitleAlign: 'right' },
    { subtitleShadow: 'raised', subtitleAlign: 'center' },
  ])('preserves supported saved subtitle choices %j', async (stored) => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(stored))
    const { settings } = await loadSettings()

    expect(settings.value).toMatchObject(stored)
  })

  it.each([
    {
      stored: { subtitleShadow: 'unsupported', subtitleAlign: 'left' },
      expected: { subtitleShadow: 'none', subtitleAlign: 'left' },
    },
    {
      stored: { subtitleShadow: 'outline', subtitleAlign: 'unsupported' },
      expected: { subtitleShadow: 'outline', subtitleAlign: 'center' },
    },
  ])(
    'keeps the valid subtitle choice when the other is invalid (%j)',
    async ({ stored, expected }) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(stored))
      const { settings } = await loadSettings()

      expect(settings.value).toMatchObject(expected)
    }
  )

  it.each(['false', null, {}, 0, 1])(
    'does not enable mute or loop for invalid saved booleans %j',
    async (value) => {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ muted: value, loop: value, volume: 0.35 })
      )
      const { settings } = await loadSettings()
      const video = document.createElement('video')
      video.muted = settings.value.muted
      video.loop = settings.value.loop

      expect(settings.value).toMatchObject({ muted: false, loop: false, volume: 0.35 })
      expect(video.muted).toBe(false)
      expect(video.loop).toBe(false)
    }
  )

  it.each([false, true])('preserves saved mute and loop preferences %s', async (value) => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ muted: value, loop: value }))
    const { settings } = await loadSettings()
    const video = document.createElement('video')
    video.muted = settings.value.muted
    video.loop = settings.value.loop

    expect(settings.value).toMatchObject({ muted: value, loop: value })
    expect(video.muted).toBe(value)
    expect(video.loop).toBe(value)
  })

  it.each([null, 42, true, {}, '', '#zzzzzz', '#12345', '123456'])(
    'restores a renderable subtitle foreground for invalid saved color %j',
    async (subtitleColor) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ subtitleColor, volume: 0.35 }))
      const { settings } = await loadSettings()
      const value = settings.value

      expect(
        buildSubtitlePreviewStyle({
          color: value.subtitleColor,
          backgroundColor: value.subtitleBgColor,
          backgroundOpacity: value.subtitleBgOpacity,
          shadow: value.subtitleShadow,
        })['color']
      ).toBe('#ffffff')
      expect(value.volume).toBe(0.35)
    }
  )

  it.each(['#abc', '#Ab12EF', 'rgb(12, 34, 56)', 'rebeccapurple'])(
    'preserves a supported subtitle foreground %s',
    async (subtitleColor) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ subtitleColor }))
      const { settings } = await loadSettings()
      expect(settings.value.subtitleColor).toBe(subtitleColor)
    }
  )

  it('keeps the selected subtitle foreground when a new color is invalid', async () => {
    const { settings, setSubtitleColor } = await loadSettings()
    setSubtitleColor('#123456')
    setSubtitleColor('#zzzzzz')
    await nextTick()

    expect(settings.value.subtitleColor).toBe('#123456')
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
      subtitleColor: '#123456',
    })
  })

  it.each([null, 42, true, {}, '', '#zzzzzz', '#12345', 'black'])(
    'uses a renderable subtitle background for invalid saved color %j',
    async (subtitleBgColor) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ subtitleBgColor, volume: 0.35 }))
      const { settings } = await loadSettings()
      const value = settings.value

      expect(
        buildSubtitlePreviewStyle({
          color: value.subtitleColor,
          backgroundColor: value.subtitleBgColor,
          backgroundOpacity: value.subtitleBgOpacity,
          shadow: value.subtitleShadow,
        })['backgroundColor']
      ).toBe('rgba(0, 0, 0, 0.75)')
      expect(value.volume).toBe(0.35)
    }
  )

  it.each(['#abc', '#Ab12EF', '123456'])(
    'preserves a supported subtitle background %s',
    async (subtitleBgColor) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ subtitleBgColor }))
      const { settings } = await loadSettings()
      expect(settings.value.subtitleBgColor).toBe(subtitleBgColor)
    }
  )

  it('keeps the selected subtitle background when a new color is invalid', async () => {
    const { settings, setSubtitleBgColor } = await loadSettings()
    setSubtitleBgColor('#123456')
    setSubtitleBgColor('#zzzzzz')
    await nextTick()

    expect(settings.value.subtitleBgColor).toBe('#123456')
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
      subtitleBgColor: '#123456',
    })
  })

  it('uses defaults when no volume or brightness is stored', async () => {
    const { settings } = await loadSettings()

    expect(settings.value.volume).toBe(0.5)
    expect(settings.value.brightness).toBe(1)
  })

  it('preserves valid saved preferences and session brightness', async () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        volume: 0.35,
        muted: true,
        playbackRate: 1.5,
        loop: true,
        subtitleLanguage: 'zh-Hant-TW',
      })
    )
    sessionStorage.setItem(BRIGHTNESS_KEY, '0.65')
    const { settings } = await loadSettings()

    expect(settings.value).toMatchObject({
      volume: 0.35,
      muted: true,
      playbackRate: 1.5,
      loop: true,
      brightness: 0.65,
      subtitleLanguage: 'zh-Hant-TW',
    })
  })

  it('reads and saves session brightness when local storage is blocked', async () => {
    sessionStorage.setItem(BRIGHTNESS_KEY, '0.65')
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const { settings, setBrightness } = await loadSettings()
    expect.soft(settings.value.brightness).toBe(0.65)

    setBrightness(0.25)
    await nextTick()
    expect(sessionStorage.getItem(BRIGHTNESS_KEY)).toBe('0.25')
  })

  it('reads and saves local preferences when session storage is blocked', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ volume: 0.35, muted: true }))
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const { settings, setVolume } = await loadSettings()
    expect.soft(settings.value.volume).toBe(0.35)

    setVolume(0.25)
    await nextTick()
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
      volume: 0.25,
      muted: true,
    })
  })

  it.each([true, 1, { language: 'en' }, '  '])(
    'ignores an invalid saved subtitle language %j without losing other preferences',
    async (subtitleLanguage) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ subtitleLanguage, volume: 0.35 }))
      const { settings } = await loadSettings()

      expect(settings.value.subtitleLanguage).toBeNull()
      expect(settings.value.volume).toBe(0.35)
    }
  )

  it.each([
    [-0.25, 0.5],
    [1.25, 0.5],
    [0, 0],
    [1, 1],
  ] as const)('restores valid volume %s or uses its default %s', async (stored, expected) => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ volume: stored }))
    const { settings } = await loadSettings()
    const video = document.createElement('video')

    expect(() => {
      video.volume = settings.value.volume
    }).not.toThrow()
    expect(settings.value.volume).toBe(expected)
    expect(video.volume).toBe(expected)
  })

  it.each([null, '0.35', true])(
    'falls back to default volume for invalid stored value %s',
    async (volume) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ volume }))
      const { settings } = await loadSettings()

      expect(settings.value.volume).toBe(0.5)
    }
  )

  it.each([null, 'fast', true, 0, -1, 100])(
    'uses normal playback speed for an unsupported saved rate %s',
    async (playbackRate) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ playbackRate, volume: 0.35 }))
      const { settings } = await loadSettings()
      expect(settings.value.playbackRate).toBe(1)
      expect(settings.value.volume).toBe(0.35)
    }
  )

  it('keeps the last supported playback speed when an invalid rate is set', async () => {
    const { settings, setPlaybackRate } = await loadSettings()
    setPlaybackRate(0.25)
    setPlaybackRate(Number.NaN)
    expect(settings.value.playbackRate).toBe(0.25)
    setPlaybackRate(2)
    setPlaybackRate(0)
    await nextTick()
    expect(settings.value.playbackRate).toBe(2)
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({ playbackRate: 2 })
  })

  it.each([
    ['-0.25', 0],
    ['1.25', 1],
    ['0', 0],
    ['invalid', 1],
  ] as const)('restores session brightness %s within its range as %s', async (stored, expected) => {
    sessionStorage.setItem(BRIGHTNESS_KEY, stored)
    const { settings } = await loadSettings()

    expect(settings.value.brightness).toBe(expected)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'preserves valid volume and brightness when setters receive %s',
    async (value) => {
      const { settings, setVolume, setBrightness } = await loadSettings()
      setVolume(0.35)
      setBrightness(0.65)
      setVolume(value)
      setBrightness(value)
      await nextTick()

      expect(settings.value.volume).toBe(0.35)
      expect(settings.value.brightness).toBe(0.65)
      expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({ volume: 0.35 })
      expect(sessionStorage.getItem(BRIGHTNESS_KEY)).toBe('0.65')
    }
  )

  it('persists volume locally and keeps brightness in session storage', async () => {
    const { setVolume, setBrightness } = await loadSettings()
    setVolume(0.4)
    setBrightness(0.6)
    await nextTick()
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)!)

    expect(saved.volume).toBe(0.4)
    expect(saved).not.toHaveProperty('brightness')
    expect(sessionStorage.getItem(BRIGHTNESS_KEY)).toBe('0.6')
  })

  it.each([
    [{ subtitleOffset: -2, subtitleFontSize: -100, subtitleBgOpacity: -1 }, [0, 1, 0.75]],
    [{ subtitleOffset: 99, subtitleFontSize: 100, subtitleBgOpacity: 2 }, [0, 1, 0.75]],
    [{ subtitleOffset: 'late', subtitleFontSize: null, subtitleBgOpacity: true }, [0, 1, 0.75]],
    [{ subtitleOffset: 1.7, subtitleFontSize: 1.25, subtitleBgOpacity: 0.4 }, [0, 1.25, 0.4]],
  ])('restores valid subtitle numbers or their defaults (%j)', async (stored, expected) => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...stored, volume: 0.35 }))
    const { settings } = await loadSettings()

    expect([
      settings.value.subtitleOffset,
      settings.value.subtitleFontSize,
      settings.value.subtitleBgOpacity,
    ]).toEqual(expected)
    expect(settings.value.volume).toBe(0.35)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'keeps valid subtitle settings when setters receive %s',
    async (value) => {
      const { settings, setSubtitleOffset, setSubtitleFontSize, setSubtitleBgOpacity } =
        await loadSettings()
      setSubtitleOffset(2)
      setSubtitleFontSize(1.25)
      setSubtitleBgOpacity(0.4)
      setSubtitleOffset(value)
      setSubtitleFontSize(value)
      setSubtitleBgOpacity(value)
      await nextTick()

      const expected = { subtitleOffset: 2, subtitleFontSize: 1.25, subtitleBgOpacity: 0.4 }
      expect(settings.value).toMatchObject(expected)
      expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject(expected)
    }
  )
})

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
    ['subtitleColor', '#invalid', resetPreferences.subtitleColor],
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
    ['-0.2', 0],
    ['1.4', 1],
    ['', 0],
    ['  ', 0],
  ] as const)(
    'keeps finite session brightness within the supported range for %j',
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
