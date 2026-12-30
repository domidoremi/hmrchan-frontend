import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useFocusTrap } from '@/composables/useFocusTrap'

interface VideoPanelTarget {
  id: string
  trigger: Readonly<Ref<HTMLElement | null>>
}

interface VideoPanelsOptions {
  settings: VideoPanelTarget
  subtitles: VideoPanelTarget
  backdrop: Readonly<Ref<HTMLElement | null>>
  suspended: () => boolean
  fullscreen: () => boolean
}

export function useVideoPanels({
  settings,
  subtitles,
  backdrop,
  suspended,
  fullscreen,
}: VideoPanelsOptions) {
  const showSettings = ref(false)
  const showSubtitlePicker = ref(false)
  const compact = useMediaQuery('(max-width: 768px)')
  const isPanelModal = computed(() => compact.value && !fullscreen() && !suspended())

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

  function bindPanelFocus(panel: VideoPanelTarget, open: Ref<boolean>) {
    const element = () => document.getElementById(panel.id)
    useFocusTrap(element, () => open.value && isPanelModal.value, {
      initialFocus: '.vp__btn--close',
      restoreFocus: false,
      onEscape: closeAllPanels,
    })
    watch(
      open,
      (visible) => {
        if (!visible || suspended() || document.activeElement !== panel.trigger.value) return
        element()
          ?.querySelector<HTMLButtonElement>('.vp__btn--close')
          ?.focus({ preventScroll: true })
      },
      { flush: 'post' }
    )
  }

  bindPanelFocus(settings, showSettings)
  bindPanelFocus(subtitles, showSubtitlePicker)

  function onPanelFocusOut(event: FocusEvent) {
    const { currentTarget, relatedTarget } = event
    if (
      isPanelModal.value ||
      !(currentTarget instanceof HTMLElement) ||
      !(relatedTarget instanceof Node)
    )
      return
    const panel = showSettings.value ? settings : subtitles
    // A leaving panel can still emit focusout while its replacement opens.
    if (
      currentTarget.id !== panel.id ||
      currentTarget.contains(relatedTarget) ||
      relatedTarget === panel.trigger.value
    )
      return
    closeAllPanels()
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
    isPanelModal,
    onPanelFocusOut,
    showSettings,
    showSubtitlePicker,
    toggleSettingsPanel,
    toggleSubtitlePicker,
    closeAllPanels,
  }
}
