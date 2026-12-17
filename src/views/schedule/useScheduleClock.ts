import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { computed, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue'

export function useScheduleClock() {
  const now = shallowRef(new Date())
  const todayStart = computed(() => {
    const date = now.value
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  })
  const today = computed(() => new Date(todayStart.value))
  const active = ref(true)
  const visibility = useDocumentVisibility()
  const { pause, resume } = useIntervalFn(
    () => {
      now.value = new Date()
    },
    60_000,
    { immediate: false, immediateCallback: true }
  )

  watch(
    [active, visibility],
    ([isActive, state]) => {
      if (isActive && state === 'visible') resume()
      else pause()
    },
    { immediate: true, flush: 'sync' }
  )

  onActivated(() => {
    active.value = true
  })
  onDeactivated(() => {
    active.value = false
  })

  return { now, today }
}
