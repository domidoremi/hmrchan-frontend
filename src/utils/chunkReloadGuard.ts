import { hasActiveUpdateBlockers } from './app-update/updateBlockers'

const CHUNK_ERROR_RE =
  /chunkloaderror|loading chunk [\w-]+ failed|failed to fetch dynamically imported module|importing a module script failed|dynamically imported module/i
const CHUNK_RELOAD_ONCE_KEY = '__chunk_reload_once__'

export function createChunkReloadGuard(target: Window) {
  let leaving = false
  const onLeaving = () => {
    leaving = true
  }
  const onResume = () => {
    leaving = false
  }
  const resumeEvents = ['pageshow', 'pointerdown', 'keydown'] as const

  function usesCurrentContext(element: HTMLAnchorElement | HTMLFormElement) {
    const context =
      element.target || target.document.querySelector<HTMLBaseElement>('base[target]')?.target
    return !context || context.toLowerCase() === '_self'
  }
  function onLinkClick(event: MouseEvent) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    const link = event
      .composedPath()
      .find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement)
    if (!link || !link.hasAttribute('href') || link.hasAttribute('download')) return
    if (!usesCurrentContext(link)) return
    const destination = new URL(link.href, target.location.href)
    if (!['http:', 'https:'].includes(destination.protocol)) return
    const current = new URL(target.location.href)
    if (
      destination.hash &&
      destination.origin === current.origin &&
      destination.pathname === current.pathname &&
      destination.search === current.search
    )
      return
    onLeaving()
  }
  function onSubmit(event: SubmitEvent) {
    if (event.defaultPrevented) return
    const form = event.target
    if (!(form instanceof HTMLFormElement) || !usesCurrentContext(form)) return
    if (form.method.toLowerCase() === 'dialog') return
    onLeaving()
  }

  // Observe default navigation after the application's handlers have run.
  target.addEventListener('click', onLinkClick)
  target.addEventListener('submit', onSubmit)
  target.addEventListener('pagehide', onLeaving)
  for (const name of resumeEvents) target.addEventListener(name, onResume, true)

  return {
    canReload: () => !leaving && target.navigator.onLine !== false && !hasActiveUpdateBlockers(),
    dispose() {
      target.removeEventListener('click', onLinkClick)
      target.removeEventListener('submit', onSubmit)
      target.removeEventListener('pagehide', onLeaving)
      for (const name of resumeEvents) target.removeEventListener(name, onResume, true)
    },
  }
}

export function installChunkRecovery(target: Window, reload: (reason: string) => void) {
  const guard = createChunkReloadGuard(target)

  function recover(source: string, error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error ?? '')
    if (!CHUNK_ERROR_RE.test(message) || !guard.canReload()) return false

    const reason = `${source}: ${message}`
    // Recover stale chunk URLs once per session rather than creating a reload loop.
    try {
      if (target.sessionStorage.getItem(CHUNK_RELOAD_ONCE_KEY) === '1') {
        if (import.meta.env.DEV) {
          console.warn('[Chunk Recovery] Skip repeated reload:', reason)
        }
        return false
      }
      target.sessionStorage.setItem(CHUNK_RELOAD_ONCE_KEY, '1')
    } catch {
      // Keep existing recovery behavior when session storage is unavailable.
    }

    reload(reason)
    return true
  }

  function onPreloadError(event: Event): void {
    const { payload } = event as Event & { payload?: unknown }
    // Vite throws the original import error unless this event is canceled.
    if (recover('vite:preloadError', payload)) event.preventDefault()
  }

  function onUnhandledRejection(event: PromiseRejectionEvent): void {
    recover('unhandledrejection', event.reason)
  }

  target.addEventListener('vite:preloadError', onPreloadError)
  target.addEventListener('unhandledrejection', onUnhandledRejection)
  return {
    recover,
    dispose() {
      target.removeEventListener('vite:preloadError', onPreloadError)
      target.removeEventListener('unhandledrejection', onUnhandledRejection)
      guard.dispose()
    },
  }
}
