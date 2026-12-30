import { onMounted, onUnmounted, watch } from 'vue'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { useAuthStore } from '@/stores'

export function useProfileSettingsSession(options: {
  cancelReads: () => void
  clearState: () => void
  refreshData: () => Promise<void>
}) {
  const authStore = useAuthStore()
  let generation = 0
  let disposed = false

  function isCurrent(userId: string | undefined, expectedGeneration: number): boolean {
    return (
      !disposed &&
      Boolean(userId) &&
      !authStore.isLoggingOut &&
      authStore.user?.id === userId &&
      generation === expectedGeneration
    )
  }

  function reset() {
    generation += 1
    options.cancelReads()
    options.clearState()
  }

  const unsubscribeSession = subscribeAuthSessionScope((session) => {
    reset()
    if (authStore.user?.id === session.principalId && !authStore.isLoggingOut) {
      void options.refreshData()
    }
  })

  watch(
    () => authStore.user?.id,
    (userId, previousUserId) => {
      if (userId === previousUserId) return
      reset()
      if (userId) void options.refreshData()
    },
    { flush: 'sync' }
  )

  onMounted(() => {
    void options.refreshData()
  })

  onUnmounted(() => {
    disposed = true
    unsubscribeSession()
    reset()
  })

  return {
    captureGeneration: () => generation,
    isCurrent,
  }
}
