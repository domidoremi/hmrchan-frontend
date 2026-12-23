import { defaultDocument, defaultWindow, useEventListener } from '@vueuse/core'
import { onScopeDispose, ref } from 'vue'

const taipeiDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' })
const taipeiOffsetMs = 8 * 60 * 60 * 1000
const dayMs = 24 * 60 * 60 * 1000

export function useTaipeiToday() {
  const today = ref(taipeiDay.format(Date.now()))
  let timer: ReturnType<typeof setTimeout> | undefined

  function refresh() {
    clearTimeout(timer)
    if (!defaultDocument || defaultDocument.hidden) return
    const now = Date.now()
    today.value = taipeiDay.format(now)
    const elapsed = (now + taipeiOffsetMs) % dayMs
    timer = setTimeout(refresh, dayMs - elapsed)
  }

  useEventListener(defaultDocument, 'visibilitychange', refresh)
  useEventListener(defaultWindow, ['focus', 'pageshow'], refresh)
  refresh()
  onScopeDispose(() => clearTimeout(timer))
  return today
}
