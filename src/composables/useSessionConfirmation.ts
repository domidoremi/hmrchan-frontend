import { ref, watchSyncEffect, type Ref } from 'vue'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'

/** A confirmation cannot survive a session transition or a loss of permission. */
export function useSessionConfirmation(allowed: Readonly<Ref<boolean>>) {
  const open = ref(false)
  const close = () => {
    open.value = false
  }
  watchSyncEffect((onCleanup) => {
    if (!open.value) return
    if (!allowed.value) return close()
    onCleanup(subscribeAuthSessionScope(close))
  })
  return open
}
