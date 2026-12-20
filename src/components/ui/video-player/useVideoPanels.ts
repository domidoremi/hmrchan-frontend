import { nextTick, ref, watch, type Ref } from 'vue'

interface VideoPanelTarget {
  id: string
  trigger: Readonly<Ref<HTMLElement | null>>
}

interface VideoPanelsOptions {
  settings: VideoPanelTarget
  subtitles: VideoPanelTarget
  backdrop: Readonly<Ref<HTMLElement | null>>
  suspended: () => boolean
}

export function useVideoPanels({ settings, subtitles, backdrop, suspended }: VideoPanelsOptions) {
  const showSettings = ref(false)
  const showSubtitlePicker = ref(false)

  function toggleSettingsPanel() {
    showSubtitlePicker.value = false
    showSettings.value = !showSettings.value
  }

  function toggleSubtitlePicker() {
    showSettings.value = false
    showSubtitlePicker.value = !showSubtitlePicker.value
  }

  function closeAllPanels() {
    showSettings.value = false
    showSubtitlePicker.value = false
  }

  watch(
    [showSettings, showSubtitlePicker],
    ([settingsOpen, subtitlesOpen], [hadSettings, hadSubtitles]) => {
      if (settingsOpen || subtitlesOpen || (!hadSettings && !hadSubtitles)) return
      const active = document.activeElement
      const panel = hadSettings ? settings : subtitles
      if (!document.getElementById(panel.id)?.contains(active) && !backdrop.value?.contains(active))
        return
      const trigger = panel.trigger.value
      void nextTick(() => {
        if (suspended() || showSettings.value || showSubtitlePicker.value || !trigger?.isConnected)
          return
        if (document.activeElement === active || document.activeElement === document.body) {
          trigger.focus({ preventScroll: true })
        }
      })
    }
  )

  return {
    showSettings,
    showSubtitlePicker,
    toggleSettingsPanel,
    toggleSubtitlePicker,
    closeAllPanels,
  }
}
