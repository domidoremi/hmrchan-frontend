import { ref, watch } from 'vue'
import { PLAYBACK_SPEEDS } from '@/config/video'
import { optionalLocalStorage, optionalSessionStorage } from '@/utils/optionalStorage'
import { safeJsonParse } from '@/utils/security'

export type SubtitleShadowPreset = 'none' | 'outline' | 'drop-shadow' | 'raised'
export type SubtitleAlign = 'left' | 'center' | 'right'

export interface VideoSettings {
  volume: number

  muted: boolean

  playbackRate: number

  loop: boolean

  brightness: number

  subtitleLanguage: string | null

  subtitleOffset: number

  subtitleFontSize: number

  subtitleColor: string

  subtitleBgColor: string

  subtitleBgOpacity: number

  subtitleShadow: SubtitleShadowPreset

  subtitleAlign: SubtitleAlign
}

const STORAGE_KEY = 'video-player-settings'
const BRIGHTNESS_SESSION_KEY = 'video-player-brightness'

const defaultSettings: VideoSettings = {
  volume: 0.5,
  muted: false,
  playbackRate: 1,
  loop: false,
  brightness: 1,
  subtitleLanguage: null,
  subtitleOffset: 0,
  subtitleFontSize: 1,
  subtitleColor: '#ffffff',
  subtitleBgColor: '#000000',
  subtitleBgOpacity: 0.75,
  subtitleShadow: 'none',
  subtitleAlign: 'center',
}

function normalizeNumberSetting(value: unknown, fallback: number, min = 0, max = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, value))
}

function normalizePlaybackRate(value: unknown, fallback: number): number {
  return PLAYBACK_SPEEDS.find((speed) => speed === value) ?? fallback
}

function normalizeSubtitleColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && CSS.supports('color', value) ? value : fallback
}

function normalizeSubtitleBackgroundColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#?(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)
    ? value
    : fallback
}

function loadSettings(): VideoSettings {
  try {
    const stored = optionalLocalStorage.getItem(STORAGE_KEY)
    const parsed = stored ? safeJsonParse<Partial<VideoSettings>>(stored) : null
    const sessionBrightness = optionalSessionStorage.getItem(BRIGHTNESS_SESSION_KEY)
    const brightness = sessionBrightness !== null ? Number(sessionBrightness) : Number.NaN
    const language = parsed?.subtitleLanguage

    return {
      ...defaultSettings,
      ...parsed,
      volume: normalizeNumberSetting(parsed?.volume, defaultSettings.volume),
      muted: typeof parsed?.muted === 'boolean' ? parsed.muted : defaultSettings.muted,
      loop: typeof parsed?.loop === 'boolean' ? parsed.loop : defaultSettings.loop,
      playbackRate: normalizePlaybackRate(parsed?.playbackRate, defaultSettings.playbackRate),
      brightness: normalizeNumberSetting(brightness, defaultSettings.brightness),
      subtitleLanguage: typeof language === 'string' ? language.trim() || null : null,
      subtitleOffset: Math.round(
        normalizeNumberSetting(parsed?.subtitleOffset, defaultSettings.subtitleOffset, 0, 5)
      ),
      subtitleFontSize: normalizeNumberSetting(
        parsed?.subtitleFontSize,
        defaultSettings.subtitleFontSize,
        0.75,
        2
      ),
      subtitleColor: normalizeSubtitleColor(parsed?.subtitleColor, defaultSettings.subtitleColor),
      subtitleBgOpacity: normalizeNumberSetting(
        parsed?.subtitleBgOpacity,
        defaultSettings.subtitleBgOpacity
      ),
      subtitleBgColor: normalizeSubtitleBackgroundColor(
        parsed?.subtitleBgColor,
        defaultSettings.subtitleBgColor
      ),
      subtitleShadow:
        (['none', 'outline', 'drop-shadow', 'raised'] as const).find(
          (preset) => preset === parsed?.subtitleShadow
        ) ?? defaultSettings.subtitleShadow,
      subtitleAlign:
        (['left', 'center', 'right'] as const).find((align) => align === parsed?.subtitleAlign) ??
        defaultSettings.subtitleAlign,
    }
  } catch (error) {
    console.error('Failed to load video settings:', error)
    return { ...defaultSettings }
  }
}

function saveSettings(settings: VideoSettings) {
  try {
    const { brightness, ...rest } = settings
    optionalLocalStorage.setItem(STORAGE_KEY, JSON.stringify(rest))
    optionalSessionStorage.setItem(BRIGHTNESS_SESSION_KEY, String(brightness))
  } catch (error) {
    console.error('Failed to save video settings:', error)
  }
}

const settings = ref<VideoSettings>(loadSettings())

const stopSaveWatcher = watch(
  settings,
  (newSettings) => {
    saveSettings(newSettings)
  },
  { deep: true }
)

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopSaveWatcher()
  })
}

export function useVideoSettings() {
  function setVolume(volume: number) {
    settings.value.volume = normalizeNumberSetting(volume, settings.value.volume)
  }

  function setMuted(muted: boolean) {
    settings.value.muted = muted
  }

  function setPlaybackRate(rate: number) {
    settings.value.playbackRate = normalizePlaybackRate(rate, settings.value.playbackRate)
  }

  function setLoop(loop: boolean) {
    settings.value.loop = loop
  }

  function setBrightness(brightness: number) {
    settings.value.brightness = normalizeNumberSetting(brightness, settings.value.brightness)
  }

  function setSubtitleLanguage(language: string | null) {
    settings.value.subtitleLanguage = language
  }

  function setSubtitleOffset(offset: number) {
    settings.value.subtitleOffset = Math.round(
      normalizeNumberSetting(offset, settings.value.subtitleOffset, 0, 5)
    )
  }

  function setSubtitleFontSize(size: number) {
    settings.value.subtitleFontSize = normalizeNumberSetting(
      size,
      settings.value.subtitleFontSize,
      0.75,
      2
    )
  }

  function setSubtitleColor(color: string) {
    settings.value.subtitleColor = normalizeSubtitleColor(color, settings.value.subtitleColor)
  }

  function setSubtitleBgColor(color: string) {
    settings.value.subtitleBgColor = normalizeSubtitleBackgroundColor(
      color,
      settings.value.subtitleBgColor
    )
  }

  function setSubtitleBgOpacity(opacity: number) {
    settings.value.subtitleBgOpacity = normalizeNumberSetting(
      opacity,
      settings.value.subtitleBgOpacity
    )
  }

  function setSubtitleShadow(shadow: SubtitleShadowPreset) {
    settings.value.subtitleShadow = shadow
  }

  function setSubtitleAlign(align: SubtitleAlign) {
    settings.value.subtitleAlign = align
  }

  function resetSettings() {
    settings.value = { ...defaultSettings }
    optionalSessionStorage.removeItem(BRIGHTNESS_SESSION_KEY)
  }

  return {
    settings,
    setVolume,
    setMuted,
    setPlaybackRate,
    setLoop,
    setBrightness,
    setSubtitleLanguage,
    setSubtitleOffset,
    setSubtitleFontSize,
    setSubtitleColor,
    setSubtitleBgColor,
    setSubtitleBgOpacity,
    setSubtitleShadow,
    setSubtitleAlign,
    resetSettings,
  }
}
