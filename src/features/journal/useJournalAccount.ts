import type { ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { useAuthStore } from '@/stores'
import type { JournalRuntime } from './runtime'
import { useJournalOperationScope } from './useJournalOperationScope'

export function useJournalAccount(
  runtime: ShallowRef<JournalRuntime | null>,
  surface: 'page' | 'dialog',
  onInvalidate?: () => void
) {
  const auth = useAuthStore()
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n({ useScope: 'global' })
  const { capture } = useJournalOperationScope(() => auth.user?.id, onInvalidate)
  let stopLoginGuard: (() => void) | undefined
  const unavailable = () =>
    runtime.value?.UI.toast(t('journal.toast.connectFailed'), undefined, { type: 'error' })

  async function requireAccount(
    available: () => boolean,
    login?: { redirect: string; canLeave: () => boolean }
  ) {
    const path = route.path
    // The first check can establish a session. Later checks must stay in the same one.
    const restoring = !auth.isInitialized && !auth.user?.id
    let session = restoring ? undefined : capture()
    const active = () => route.path === path && available() && (session?.() ?? true)
    try {
      await ensureAuthStoreLoaded({ initialize: true })
    } catch {
      if (active()) unavailable()
      return
    }
    if (!active()) return
    if (auth.isAuthenticated) return capture()
    if (!auth.isInitialized) {
      unavailable()
      return
    }
    session ??= capture()
    const redirect = login?.redirect ?? route.fullPath
    // Only guard this voluntary sign-in. Required account redirects must still work.
    let declined = false
    // A retry from a reopened dialog may have the same URL as a still pending push.
    stopLoginGuard?.()
    const removeGuard =
      login &&
      router.beforeResolve((to) => {
        if (to.name !== 'login' || to.query['redirect'] !== redirect) return true
        declined = !active() || !login.canLeave()
        return !declined
      })
    stopLoginGuard = removeGuard
    let failed: boolean
    try {
      const failure = await router.push({ path: '/login', query: { redirect } })
      failed = Boolean(failure)
    } catch {
      failed = true
    } finally {
      if (stopLoginGuard === removeGuard) {
        removeGuard?.()
        stopLoginGuard = undefined
      }
    }
    if (declined || !active()) return
    if (failed) unavailable()
    else if (surface === 'dialog') runtime.value?.UI.closeDialog(true)
    return undefined
  }
  return { capture, requireAccount, isGuest: () => auth.isInitialized && !auth.isAuthenticated }
}
