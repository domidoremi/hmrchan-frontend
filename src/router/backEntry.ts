import type { Router } from 'vue-router'

export function backOrReplace(router: Router, fallback: string) {
  // history.length also counts forward entries and pages outside this router.
  const state = window.history.state as { back?: unknown } | null
  if (typeof state?.back === 'string' && state.back.startsWith('/')) {
    router.back()
  } else {
    void router.replace(fallback)
  }
}
