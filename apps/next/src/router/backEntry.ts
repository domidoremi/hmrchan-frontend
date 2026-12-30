import type { Router } from 'vue-router'

// history.length also counts forward entries and pages outside this router.
export function hasKnownRouterBackEntry(): boolean {
  const state = window.history.state as { back?: unknown } | null
  return typeof state?.back === 'string' && state.back.startsWith('/')
}

export function backOrReplace(router: Router, fallback: string) {
  if (hasKnownRouterBackEntry()) {
    router.back()
  } else {
    void router.replace(fallback)
  }
}
