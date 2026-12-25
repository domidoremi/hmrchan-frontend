// history.length also counts forward entries and pages outside this router.
export function hasKnownRouterBackEntry(): boolean {
  const state = window.history.state as { back?: unknown } | null
  return typeof state?.back === 'string' && state.back.startsWith('/')
}
