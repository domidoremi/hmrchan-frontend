import { onMounted, onScopeDispose, readonly, ref } from 'vue'

export function useResendCooldown() {
  const remainingSeconds = ref(0)
  let deadline: number | null = null
  let monotonicDeadline: number | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let disposed = false

  function stop() {
    if (timer !== null) clearInterval(timer)
    timer = null
    deadline = null
    monotonicDeadline = null
    remainingSeconds.value = 0
  }

  function refresh() {
    if (deadline === null || monotonicDeadline === null) return
    const remaining = Math.min(deadline - Date.now(), monotonicDeadline - performance.now())
    remainingSeconds.value = Math.max(0, Math.ceil(remaining / 1000))
    if (remainingSeconds.value === 0) stop()
  }

  function start() {
    if (disposed) return
    stop()
    deadline = Date.now() + 60_000
    monotonicDeadline = performance.now() + 60_000
    remainingSeconds.value = 60
    timer = setInterval(refresh, 1000)
  }

  onMounted(() => {
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
  })
  onScopeDispose(() => {
    disposed = true
    stop()
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', refresh)
  })

  return { remainingSeconds: readonly(remainingSeconds), start, stop }
}
