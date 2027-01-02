import { computed, onScopeDispose, ref, watch, type ComputedRef } from 'vue'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useToastStore } from '@/stores'
import { searchTab, type SearchTabId } from '@/utils/searchTarget'

export function useSearchTab(query: ComputedRef<string | null>) {
  const route = useRoute()
  const router = useRouter()
  const toast = useToastStore()
  const { t } = useI18n()
  const requested = computed(() => (query.value ? searchTab(route.query['tab']) : undefined))
  const active = ref<SearchTabId>(requested.value ?? 'posts')
  let revision = 0
  let confirmed: SearchTabId | undefined
  let stopFollowing: (() => void) | undefined
  const invalidate = () => {
    revision += 1
    confirmed = undefined
    stopFollowing?.()
    stopFollowing = undefined
  }
  watch([query, requested], invalidate, { flush: 'sync' })
  onScopeDispose(invalidate)

  function rollback() {
    if (confirmed) active.value = confirmed
    invalidate()
  }

  // A different search can cancel replace() before the new query arrives. Carry
  // the selection into that query, but not if the router stays on the old URL.
  function followLegacyNavigation() {
    // The other navigation may finish before or after replace() reports cancellation.
    let settled = false
    let cancelled = false
    const finish = () => {
      settled = true
      if (cancelled) rollback()
    }
    const stopAfter = router.afterEach((_to, _from, failure) => {
      if (!isNavigationFailure(failure, NavigationFailureType.cancelled)) finish()
    })
    const stopError = router.onError(finish)
    stopFollowing = () => {
      stopAfter()
      stopError()
    }
    return () => {
      cancelled = true
      if (settled) rollback()
    }
  }

  // Update the visible list immediately. Only the latest click can undo a refused change.
  async function choose(tab: SearchTabId) {
    if (!query.value || active.value === tab) return
    const token = ++revision
    confirmed ??= requested.value ?? active.value
    stopFollowing?.()
    const onCancelled = requested.value ? undefined : followLegacyNavigation()
    active.value = tab
    try {
      const failure = await router.replace({
        name: 'search',
        query: { ...route.query, tab },
        hash: route.hash,
      })
      if (token !== revision) return
      if (!failure) return invalidate()
      if (onCancelled && isNavigationFailure(failure, NavigationFailureType.cancelled))
        return onCancelled()
    } catch {
      if (token === revision)
        toast.error(t('toast.actionFailed'), undefined, { title: t('common.search') })
    }
    if (token === revision) rollback()
  }

  const selection = computed({
    get: () => active.value,
    set: (tab: SearchTabId) => {
      void choose(tab)
    },
  })
  return { active, requested, selection }
}
