import { computed, nextTick, onActivated, onDeactivated, ref, watch, type Ref } from 'vue'
import { useRoute } from 'vue-router'

export function useScheduleCalendarRequest(
  year: Readonly<Ref<number>>,
  month: Readonly<Ref<number>>,
  load: (signal: AbortSignal) => Promise<void>,
  allowed?: Readonly<Ref<boolean>>
) {
  const route = useRoute()
  const active = ref(true)
  const retry = ref(0)
  const enabled = computed(() => active.value && (allowed?.value ?? route.name === 'schedule'))

  onActivated(() => {
    active.value = true
  })
  onDeactivated(() => {
    active.value = false
  })

  watch(
    [year, month, enabled, retry],
    async ([, , isEnabled], _, onCleanup) => {
      if (!isEnabled) return
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      // Route watchers run before KeepAlive marks the outgoing page inactive.
      await nextTick()
      if (controller.signal.aborted || !enabled.value) return
      await load(controller.signal)
    },
    { immediate: true, flush: 'sync' }
  )

  return () => {
    retry.value++
  }
}
