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

function isNumberWithinRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSubtitleShadowPreset(value: unknown): value is SubtitleShadowPreset {
  return value === 'none' || value === 'outline' || value === 'drop-shadow' || value === 'raised'
}

function isSubtitleAlign(value: unknown): value is SubtitleAlign {
  return value === 'left' || value === 'center' || value === 'right'
}

function loadSettings(): VideoSettings {
  try {
    const stored = optionalLocalStorage.getItem(STORAGE_KEY)
    const parsedValue = stored ? safeJsonParse<unknown>(stored) : null
    const parsed = isRecord(parsedValue) ? parsedValue : null
    const sessionBrightness = optionalSessionStorage.getItem(BRIGHTNESS_SESSION_KEY)
    const brightness = sessionBrightness !== null ? Number(sessionBrightness) : Number.NaN
    const volume = parsed?.['volume']
    const muted = parsed?.['muted']
    const playbackRate = parsed?.['playbackRate']
    const loop = parsed?.['loop']
    const subtitleLanguage = parsed?.['subtitleLanguage']
    const subtitleOffset = parsed?.['subtitleOffset']
    const subtitleFontSize = parsed?.['subtitleFontSize']
    const subtitleColor = parsed?.['subtitleColor']
    const subtitleBgColor = parsed?.['subtitleBgColor']
    const subtitleBgOpacity = parsed?.['subtitleBgOpacity']
    const subtitleShadow = parsed?.['subtitleShadow']
    const subtitleAlign = parsed?.['subtitleAlign']

    return {
      volume: isNumberWithinRange(volume, 0, 1) ? volume : defaultSettings.volume,
      muted: typeof muted === 'boolean' ? muted : defaultSettings.muted,
      playbackRate: isNumberWithinRange(playbackRate, 0.25, 2)
        ? playbackRate
        : defaultSettings.playbackRate,
      loop: typeof loop === 'boolean' ? loop : defaultSettings.loop,
      brightness: normalizeNumberSetting(brightness, defaultSettings.brightness),
      subtitleLanguage:
        typeof subtitleLanguage === 'string' ? subtitleLanguage.trim() || null : null,
      subtitleOffset:
        Number.isInteger(subtitleOffset) && isNumberWithinRange(subtitleOffset, 0, 5)
          ? subtitleOffset
          : defaultSettings.subtitleOffset,
      subtitleFontSize: isNumberWithinRange(subtitleFontSize, 0.75, 2)
        ? subtitleFontSize
        : defaultSettings.subtitleFontSize,
      subtitleColor: normalizeSubtitleColor(subtitleColor, defaultSettings.subtitleColor),
      subtitleBgColor: normalizeSubtitleBackgroundColor(
        subtitleBgColor,
        defaultSettings.subtitleBgColor
      ),
      subtitleBgOpacity: isNumberWithinRange(subtitleBgOpacity, 0, 1)
        ? subtitleBgOpacity
        : defaultSettings.subtitleBgOpacity,
      subtitleShadow: isSubtitleShadowPreset(subtitleShadow)
        ? subtitleShadow
        : defaultSettings.subtitleShadow,
      subtitleAlign: isSubtitleAlign(subtitleAlign) ? subtitleAlign : defaultSettings.subtitleAlign,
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
