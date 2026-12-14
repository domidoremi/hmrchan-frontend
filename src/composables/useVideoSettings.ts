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

function normalizeUnitSetting(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(1, value))
}

function normalizePlaybackRate(value: unknown, fallback: number): number {
  return PLAYBACK_SPEEDS.find((speed) => speed === value) ?? fallback
}

function loadSettings(): VideoSettings {
  const stored = optionalLocalStorage.getItem(STORAGE_KEY)
  const parsed = stored ? safeJsonParse<Partial<VideoSettings>>(stored) : null
  const sessionBrightness = optionalSessionStorage.getItem(BRIGHTNESS_SESSION_KEY)
  const brightness = sessionBrightness !== null ? Number(sessionBrightness) : Number.NaN
  const language = parsed?.subtitleLanguage

  return {
    ...defaultSettings,
    ...parsed,
    volume: normalizeUnitSetting(parsed?.volume, defaultSettings.volume),
    playbackRate: normalizePlaybackRate(parsed?.playbackRate, defaultSettings.playbackRate),
    brightness: normalizeUnitSetting(brightness, defaultSettings.brightness),
    subtitleLanguage: typeof language === 'string' ? language.trim() || null : null,
  }
}

function saveSettings(settings: VideoSettings) {
  const { brightness, ...rest } = settings
  optionalLocalStorage.setItem(STORAGE_KEY, JSON.stringify(rest))
  optionalSessionStorage.setItem(BRIGHTNESS_SESSION_KEY, String(brightness))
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
    settings.value.volume = normalizeUnitSetting(volume, settings.value.volume)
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
    settings.value.brightness = normalizeUnitSetting(brightness, settings.value.brightness)
  }

  function setSubtitleLanguage(language: string | null) {
    settings.value.subtitleLanguage = language
  }

  function setSubtitleOffset(offset: number) {
    settings.value.subtitleOffset = Math.max(0, Math.min(5, Math.round(offset)))
  }

  function setSubtitleFontSize(size: number) {
    settings.value.subtitleFontSize = Math.max(0.75, Math.min(2, size))
  }

  function setSubtitleColor(color: string) {
    settings.value.subtitleColor = color
  }

  function setSubtitleBgColor(color: string) {
    settings.value.subtitleBgColor = color
  }

  function setSubtitleBgOpacity(opacity: number) {
    settings.value.subtitleBgOpacity = Math.max(0, Math.min(1, opacity))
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
