import {
  createSharedComposable,
  defaultDocument,
  defaultWindow,
  useEventListener,
} from '@vueuse/core'
import { onScopeDispose, ref } from 'vue'
import { journalPostTimeLabel } from './localizedPostTime'

const usePostTimeClock = createSharedComposable(() => {
  const now = ref(Date.now())
  let timer: ReturnType<typeof setTimeout> | undefined

  function refresh() {
    clearTimeout(timer)
    if (!defaultDocument || defaultDocument.hidden) return
    now.value = Date.now()
    timer = setTimeout(refresh, 60_000)
  }

  useEventListener(defaultDocument, 'visibilitychange', refresh)
  useEventListener(defaultWindow, ['focus', 'pageshow'], refresh)
  refresh()
  onScopeDispose(() => clearTimeout(timer))
  return now
})

export function useJournalPostTime() {
  const now = usePostTimeClock()
  function timeLabel(...args: Parameters<typeof journalPostTimeLabel>) {
    void now.value
    return journalPostTimeLabel(...args)
  }
  return { now, timeLabel }
}
