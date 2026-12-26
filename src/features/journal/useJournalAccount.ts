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
  const unavailable = () =>
    runtime.value?.UI.toast(t('journal.toast.connectFailed'), undefined, { type: 'error' })

  async function requireAccount(available: () => boolean) {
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
    let failed: boolean
    try {
      const failure = await router.push({ path: '/login', query: { redirect: route.fullPath } })
      failed = Boolean(failure)
    } catch {
      failed = true
    }
    if (!active()) return
    if (failed) unavailable()
    else if (surface === 'dialog') runtime.value?.UI.closeDialog(true)
    return undefined
  }
  return { capture, requireAccount }
}
