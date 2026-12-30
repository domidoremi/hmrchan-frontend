import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import type Lenis from 'lenis'
import type { AnimationIntensity } from '@/stores/settings'
import { getPreferredScrollBehavior, prefersReducedMotion } from '@/utils/performance'

type SmoothScrollMode = 'disabled' | 'reduced' | 'normal'

interface ScrollToOptions {
  offset?: number
  immediate?: boolean
  lock?: boolean
}

let lenis: Lenis | null = null
let rafHandle: number | null = null
let scrollTriggerCleanup: (() => void) | null = null
let scrollTriggerBridgePromise: Promise<void> | null = null
let lenisConstructorPromise: Promise<(typeof import('lenis'))['default']> | null = null
let lenisStartPromise: Promise<void> | null = null
let desiredMode: Exclude<SmoothScrollMode, 'disabled'> | null = null
let startRequestId = 0
let smoothScrollIntentBound = false
let smoothScrollIntentCleanup: (() => void) | null = null
let activeMode: SmoothScrollMode = 'disabled'

function isMotionDisabled(
  enableAnimations: boolean,
  animationIntensity: AnimationIntensity
): boolean {
  return !enableAnimations || animationIntensity === 'none' || prefersReducedMotion()
}

function resolveMode(
  enableAnimations: boolean,
  animationIntensity: AnimationIntensity
): SmoothScrollMode {
  if (isMotionDisabled(enableAnimations, animationIntensity)) return 'disabled'
  return animationIntensity === 'reduced' ? 'reduced' : 'normal'
}

function nativeScrollTo(target: number | string | HTMLElement, options: ScrollToOptions = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return

  const behavior: ScrollBehavior = options.immediate ? 'instant' : getPreferredScrollBehavior()
  const offset = options.offset ?? 0

  if (typeof target === 'number') {
    window.scrollTo({ top: Math.max(target + offset, 0), behavior })
    return
  }

  const element = typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target

  if (!element) return

  const top = element.getBoundingClientRect().top + window.scrollY + offset
  window.scrollTo({ top: Math.max(top, 0), behavior })
}

function loadLenisConstructor(): Promise<(typeof import('lenis'))['default']> {
  if (!lenisConstructorPromise) {
    lenisConstructorPromise = import('lenis').then((module) => module.default)
  }

  return lenisConstructorPromise
}

function cleanupSmoothScrollIntentListeners() {
  smoothScrollIntentCleanup?.()
  smoothScrollIntentCleanup = null
  smoothScrollIntentBound = false
}

function bindSmoothScrollIntentListeners() {
  if (typeof window === 'undefined' || smoothScrollIntentBound) return

  const onIntent = () => {
    const nextMode = desiredMode
    cleanupSmoothScrollIntentListeners()
    if (!nextMode) return
    void startLenis(nextMode)
  }

  const onKeydown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      (event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'PageDown' &&
        event.key !== 'PageUp' &&
        event.key !== 'Home' &&
        event.key !== 'End' &&
        event.key !== ' ' &&
        event.key !== 'Spacebar')
    ) {
      return
    }

    onIntent()
  }

  window.addEventListener('wheel', onIntent, { once: true, passive: true })
  window.addEventListener('touchstart', onIntent, { once: true, passive: true })
  window.addEventListener('pointerdown', onIntent, { once: true, passive: true })
  window.addEventListener('keydown', onKeydown)

  smoothScrollIntentCleanup = () => {
    window.removeEventListener('wheel', onIntent)
    window.removeEventListener('touchstart', onIntent)
    window.removeEventListener('pointerdown', onIntent)
    window.removeEventListener('keydown', onKeydown)
  }
  smoothScrollIntentBound = true
}

async function bindScrollTrigger(nextLenis: Lenis) {
  if (typeof window === 'undefined') return

  const [{ default: gsap }, { ScrollTrigger }] = await Promise.all([
    import('gsap'),
    import('gsap/ScrollTrigger'),
  ])

  if (lenis !== nextLenis) return

  gsap.registerPlugin(ScrollTrigger)

  const onScroll = () => ScrollTrigger.update()
  const onTick = (time: number) => {
    nextLenis.raf(time * 1000)
  }

  cancelRafLoop()
  nextLenis.on('scroll', onScroll)
  gsap.ticker.add(onTick)
  gsap.ticker.lagSmoothing(0)

  scrollTriggerCleanup = () => {
    nextLenis.off('scroll', onScroll)
    gsap.ticker.remove(onTick)
    scrollTriggerCleanup = null
  }
}

export async function ensureSmoothScrollTriggerBridge(): Promise<void> {
  if (typeof window === 'undefined' || scrollTriggerCleanup) return

  if (!lenis) {
    const ready = await ensureSmoothScrollReady()
    if (!ready || !lenis) return
  }

  if (!scrollTriggerBridgePromise) {
    const activeLenis = lenis
    const bridgePromise = bindScrollTrigger(activeLenis)
      .catch((error) => {
        if (lenis === activeLenis) startFallbackRafLoop(activeLenis)
        throw error
      })
      .finally(() => {
        if (scrollTriggerBridgePromise === bridgePromise) {
          scrollTriggerBridgePromise = null
        }
      })
    scrollTriggerBridgePromise = bridgePromise
  }

  await scrollTriggerBridgePromise
}

function startFallbackRafLoop(nextLenis: Lenis) {
  if (typeof window === 'undefined') return

  cancelRafLoop()

  const raf = (time: number) => {
    nextLenis.raf(time)
    rafHandle = window.requestAnimationFrame(raf)
  }

  rafHandle = window.requestAnimationFrame(raf)
}

function cancelRafLoop() {
  if (typeof window === 'undefined' || rafHandle === null) return
  window.cancelAnimationFrame(rafHandle)
  rafHandle = null
}

function destroyLenis(
  options: { preserveDesiredMode?: boolean; preserveRequestId?: boolean } = {}
) {
  if (!options.preserveRequestId) {
    startRequestId += 1
  }
  cancelRafLoop()
  cleanupSmoothScrollIntentListeners()
  scrollTriggerCleanup?.()
  scrollTriggerCleanup = null
  scrollTriggerBridgePromise = null
  lenisStartPromise = null
  if (!options.preserveDesiredMode) {
    desiredMode = null
  }
  lenis?.destroy()
  lenis = null
  activeMode = 'disabled'
  if (typeof document !== 'undefined') {
    document.documentElement.removeAttribute('data-smooth-scroll')
  }
}

async function startLenis(mode: Exclude<SmoothScrollMode, 'disabled'>) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return

  desiredMode = mode

  const requestId = ++startRequestId
  const pendingStart = (async () => {
    const LenisConstructor = await loadLenisConstructor()

    if (requestId !== startRequestId || desiredMode !== mode) return

    destroyLenis({ preserveDesiredMode: true, preserveRequestId: true })

    if (requestId !== startRequestId || desiredMode !== mode) return

    const nextLenis = new LenisConstructor({
      autoRaf: false,
      smoothWheel: true,
      syncTouch: false,
      lerp: mode === 'reduced' ? 0.18 : 0.16,
      duration: mode === 'reduced' ? 0.78 : 0.75,
      wheelMultiplier: mode === 'reduced' ? 0.68 : 0.8,
      touchMultiplier: 1,
      overscroll: false,
      prevent: (node) =>
        Boolean(
          node?.closest(
            '[data-lenis-prevent], [data-scrollable], .settings-dropdown, .user-dropdown, .settings-panel, .dialog-body, .modal-body, .dropdown-menu, .popover-content'
          )
        ),
    })

    lenis = nextLenis
    activeMode = mode
    document.documentElement.dataset['smoothScroll'] = mode
    startFallbackRafLoop(nextLenis)
  })()

  const startPromise = pendingStart.finally(() => {
    if (lenisStartPromise === startPromise) {
      lenisStartPromise = null
    }
  })

  lenisStartPromise = startPromise

  await startPromise
}

async function ensureSmoothScrollReady(): Promise<boolean> {
  if (lenis) return true

  const nextMode = desiredMode
  if (!nextMode) return false

  cleanupSmoothScrollIntentListeners()
  await (lenisStartPromise ?? startLenis(nextMode))
  return Boolean(lenis)
}

export function scrollWithSmoothScroll(
  target: number | string | HTMLElement,
  options: ScrollToOptions = {}
) {
  const immediate =
    options.immediate || prefersReducedMotion() || getPreferredScrollBehavior() === 'instant'
  if (!lenis || activeMode === 'disabled') {
    nativeScrollTo(target, { ...options, immediate })
    return
  }

  lenis.scrollTo(target, {
    offset: options.offset ?? 0,
    immediate,
    lock: options.lock ?? false,
  })
}

export function stopSmoothScroll() {
  lenis?.stop()
}

export function startSmoothScroll() {
  lenis?.start()
}

export function useSmoothScroll(
  enableAnimations: Ref<boolean>,
  animationIntensity: Ref<AnimationIntensity>
) {
  const sync = () => {
    const nextMode = resolveMode(enableAnimations.value, animationIntensity.value)

    if (nextMode === 'disabled') {
      destroyLenis()
      return
    }
    if (nextMode === activeMode) return

    desiredMode = nextMode

    if (lenis) {
      void startLenis(nextMode)
      return
    }

    bindSmoothScrollIntentListeners()
  }

  onMounted(sync)

  watch([enableAnimations, animationIntensity], sync, {
    immediate: true,
  })

  onBeforeUnmount(() => {
    destroyLenis()
  })

  return {
    scrollTo: scrollWithSmoothScroll,
    stop: stopSmoothScroll,
    start: startSmoothScroll,
  }
}
