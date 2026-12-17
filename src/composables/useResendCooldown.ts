import { onScopeDispose, ref } from 'vue'

const cooldownSeconds = 60

export function useResendCooldown() {
  const resendCooldown = ref(0)
  let deadline = 0
  let monotonicDeadline = 0
  let timer: ReturnType<typeof setInterval> | null = null

  function stopCooldown() {
    if (timer === null) return
    clearInterval(timer)
    timer = null
    document.removeEventListener('visibilitychange', refresh)
    resendCooldown.value = 0
  }

  function refresh() {
    // The wall clock covers device sleep; the monotonic clock bounds clock rollbacks.
    const remaining = Math.min(deadline - Date.now(), monotonicDeadline - performance.now())
    if (remaining <= 0) stopCooldown()
    else resendCooldown.value = Math.ceil(remaining / 1000)
  }

  function startCooldown() {
    stopCooldown()
    deadline = Date.now() + cooldownSeconds * 1000
    monotonicDeadline = performance.now() + cooldownSeconds * 1000
    resendCooldown.value = cooldownSeconds
    timer = setInterval(refresh, 1000)
    document.addEventListener('visibilitychange', refresh)
  }

  onScopeDispose(stopCooldown)
  return { resendCooldown, startCooldown, stopCooldown }
}
