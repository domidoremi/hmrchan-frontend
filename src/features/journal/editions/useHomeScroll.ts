import { onActivated, onBeforeUnmount, onDeactivated, onMounted } from 'vue'
import type Lenis from 'lenis'

let active: Lenis | undefined

export function scrollHomeTo(top: number, smooth = false) {
  if (active) active.scrollTo(top, { immediate: !smooth })
  else window.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' })
}

export function useHomeScroll() {
  let lifetime: AbortController | undefined
  let request = 0
  let instance: Lenis | undefined
  let observer: MutationObserver | undefined
  let mounted = false
  let bodyScrollLocked = false
  function destroy() {
    if (active === instance) active = undefined
    instance?.destroy()
    instance = undefined
  }
  function lock() {
    bodyScrollLocked = document.documentElement.style.overflow === 'hidden'
    if (document.hidden || bodyScrollLocked || document.querySelector('dialog[open]'))
      instance?.stop()
    else instance?.start()
  }
  async function sync() {
    const id = ++request
    if (document.body.dataset['motion'] !== 'full' || innerHeight < 500) {
      destroy()
      return
    }
    if (instance || typeof ResizeObserver === 'undefined') return
    try {
      const { default: SmoothScroll } = await import('lenis')
      if (!mounted || id !== request) return
      instance = new SmoothScroll({
        autoRaf: true,
        lerp: 0.13,
        syncTouch: false,
        respectReducedMotion: false,
        prevent: (node) =>
          Boolean(
            node.closest(
              'dialog, [aria-modal="true"], input, textarea, select, .mobile-directory, .idol-menu, [data-lenis-prevent]'
            )
          ),
        virtualScroll: ({ event, deltaX, deltaY }) =>
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey &&
          !event.metaKey &&
          Math.abs(deltaY) >= Math.abs(deltaX),
      })
      active = instance
      lock()
    } catch {
      // Native document scroll remains available if the optional smoothing chunk fails.
    }
  }
  function activate() {
    if (mounted) return
    mounted = true
    lifetime = new AbortController()
    const options = { passive: true, signal: lifetime.signal }
    document.addEventListener('journalmotionchange', sync, options)
    document.addEventListener('visibilitychange', lock, options)
    window.addEventListener('resize', sync, options)
    observer = new MutationObserver((records) => {
      if (
        records.some((record) => record.attributeName === 'open') ||
        bodyScrollLocked !== (document.documentElement.style.overflow === 'hidden')
      )
        lock()
    })
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    void sync()
  }
  function deactivate() {
    if (!mounted) return
    mounted = false
    request++
    lifetime?.abort()
    lifetime = undefined
    observer?.disconnect()
    observer = undefined
    destroy()
  }
  onMounted(activate)
  onActivated(activate)
  onDeactivated(deactivate)
  onBeforeUnmount(deactivate)
}
