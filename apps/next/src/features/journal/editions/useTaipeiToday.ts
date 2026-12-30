import { onMounted, onUnmounted, ref } from 'vue'

export function useTaipeiToday() {
  const taipeiDateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' })
  const taipeiToday = ref(taipeiDateFormatter.format(new Date()))
  let midnightTimer: ReturnType<typeof setTimeout> | undefined
  const clearMidnightTimer = () => {
    if (midnightTimer !== undefined) {
      clearTimeout(midnightTimer)
      midnightTimer = undefined
    }
  }
  const refreshToday = () => {
    taipeiToday.value = taipeiDateFormatter.format(new Date())
  }
  const scheduleMidnightRefresh = () => {
    clearMidnightTimer()
    if (document.visibilityState !== 'visible') return
    const nextMidnight =
      new Date(`${taipeiToday.value}T00:00:00+08:00`).getTime() + 24 * 60 * 60 * 1000
    midnightTimer = setTimeout(
      () => {
        midnightTimer = undefined
        refreshToday()
        scheduleMidnightRefresh()
      },
      Math.max(nextMidnight - Date.now(), 0)
    )
  }
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      refreshToday()
      scheduleMidnightRefresh()
    } else {
      clearMidnightTimer()
    }
  }
  const handlePageShow = () => {
    refreshToday()
    scheduleMidnightRefresh()
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pageshow', handlePageShow)
    refreshToday()
    scheduleMidnightRefresh()
  })
  onUnmounted(() => {
    clearMidnightTimer()
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    window.removeEventListener('pageshow', handlePageShow)
  })
  return taipeiToday
}
