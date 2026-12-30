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
    [-0.25, 0],
    [1.25, 1],
    [0, 0],
    [1, 1],
  ] as const)(
    'restores volume %s within the media element range as %s',
    async (stored, expected) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ volume: stored }))
      const { settings } = await loadSettings()
      const video = document.createElement('video')

      expect(() => {
        video.volume = settings.value.volume
      }).not.toThrow()
      expect(settings.value.volume).toBe(expected)
      expect(video.volume).toBe(expected)
    }
  )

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
    [{ subtitleOffset: -2, subtitleFontSize: -100, subtitleBgOpacity: -1 }, [0, 0.75, 0]],
    [{ subtitleOffset: 99, subtitleFontSize: 100, subtitleBgOpacity: 2 }, [5, 2, 1]],
    [{ subtitleOffset: 'late', subtitleFontSize: null, subtitleBgOpacity: true }, [0, 1, 0.75]],
    [{ subtitleOffset: 1.7, subtitleFontSize: 1.25, subtitleBgOpacity: 0.4 }, [2, 1.25, 0.4]],
  ])('restores subtitle numbers within their supported ranges (%j)', async (stored, expected) => {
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
