import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { AnimationIntensity } from '@/stores/settings'
import {
  ensureSmoothScrollTriggerBridge,
  scrollWithSmoothScroll,
  useSmoothScroll,
} from '../useSmoothScroll'

const lenisMocks = vi.hoisted(() => ({
  scrollTo: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  destroy: vi.fn(),
}))

const gsapMocks = vi.hoisted(() => ({
  importReady: undefined as Promise<void> | undefined,
  registerPlugin: vi.fn(),
  tickerAdd: vi.fn(),
  tickerRemove: vi.fn(),
  lagSmoothing: vi.fn(),
}))

vi.mock('lenis', () => ({
  default: class {
    scrollTo = lenisMocks.scrollTo
    raf = vi.fn()
    on = lenisMocks.on
    off = lenisMocks.off
    destroy = lenisMocks.destroy
  },
}))

vi.mock('gsap', async () => {
  await gsapMocks.importReady
  return {
    default: {
      registerPlugin: gsapMocks.registerPlugin,
      ticker: {
        add: gsapMocks.tickerAdd,
        remove: gsapMocks.tickerRemove,
        lagSmoothing: gsapMocks.lagSmoothing,
      },
    },
  }
})

vi.mock('gsap/ScrollTrigger', () => ({
  ScrollTrigger: { update: vi.fn() },
}))

describe('programmatic smooth scrolling', () => {
  let reducedMotion = false

  beforeEach(() => {
    reducedMotion = false
    lenisMocks.scrollTo.mockClear()
    lenisMocks.on.mockClear()
    lenisMocks.off.mockClear()
    lenisMocks.destroy.mockClear()
    gsapMocks.tickerAdd.mockClear()
    gsapMocks.tickerRemove.mockClear()
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 1)
    )
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('matchMedia', (query: string): MediaQueryList => ({
      matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    }))
  })

  afterEach(() => vi.unstubAllGlobals())

  it('uses the current motion preference for native scrolling and keeps explicit immediacy', () => {
    const options = { offset: -16, immediate: false }
    scrollWithSmoothScroll(240, options)
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 224, behavior: 'smooth' })

    reducedMotion = true
    scrollWithSmoothScroll(240, options)
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 224, behavior: 'instant' })

    reducedMotion = false
    scrollWithSmoothScroll(240, options)
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 224, behavior: 'smooth' })

    scrollWithSmoothScroll(240, { ...options, immediate: true })
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 224, behavior: 'instant' })
    expect(lenisMocks.scrollTo).not.toHaveBeenCalled()
  })

  it('uses the current motion preference for active Lenis and preserves scrolling options', async () => {
    const wrapper = mount({
      setup() {
        useSmoothScroll(ref(true), ref<AnimationIntensity>('normal'))
        return () => null
      },
    })
    try {
      window.dispatchEvent(new Event('wheel'))
      await flushPromises()
      expect(document.documentElement.dataset['smoothScroll']).toBe('normal')
      const options = { offset: -16, immediate: false, lock: true }

      scrollWithSmoothScroll(240, options)
      expect(lenisMocks.scrollTo).toHaveBeenLastCalledWith(240, options)

      reducedMotion = true
      scrollWithSmoothScroll(240, options)
      expect(lenisMocks.scrollTo).toHaveBeenLastCalledWith(240, { ...options, immediate: true })

      reducedMotion = false
      scrollWithSmoothScroll(240, options)
      expect(lenisMocks.scrollTo).toHaveBeenLastCalledWith(240, options)

      scrollWithSmoothScroll(240, { ...options, immediate: true })
      expect(lenisMocks.scrollTo).toHaveBeenLastCalledWith(240, { ...options, immediate: true })
      expect(window.scrollTo).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps native scrolling when disabled before the first scroll intent', async () => {
    const enableAnimations = ref(true)
    const wrapper = mount({
      setup() {
        useSmoothScroll(enableAnimations, ref<AnimationIntensity>('normal'))
        return () => null
      },
    })
    try {
      enableAnimations.value = false
      await nextTick()
      window.dispatchEvent(new Event('wheel'))
      await flushPromises()

      expect(document.documentElement.dataset['smoothScroll']).toBeUndefined()
      scrollWithSmoothScroll(240)
      expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 240, behavior: 'smooth' })
      expect(lenisMocks.scrollTo).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('does not attach a late ScrollTrigger bridge after animations are disabled', async () => {
    const enableAnimations = ref(true)
    const wrapper = mount({
      setup() {
        useSmoothScroll(enableAnimations, ref<AnimationIntensity>('normal'))
        return () => null
      },
    })
    let releaseImport: () => void = () => undefined
    gsapMocks.importReady = new Promise<void>((resolve) => {
      releaseImport = resolve
    })
    let bridgePromise: Promise<void> | undefined
    try {
      window.dispatchEvent(new Event('wheel'))
      await flushPromises()
      expect(document.documentElement.dataset['smoothScroll']).toBe('normal')
      bridgePromise = ensureSmoothScrollTriggerBridge()

      enableAnimations.value = false
      await nextTick()
      releaseImport()
      await bridgePromise

      expect(document.documentElement.dataset['smoothScroll']).toBeUndefined()
      expect(lenisMocks.destroy).toHaveBeenCalledOnce()
      expect(lenisMocks.on).not.toHaveBeenCalled()
      expect(gsapMocks.tickerAdd).not.toHaveBeenCalled()

      enableAnimations.value = true
      await nextTick()
      window.dispatchEvent(new Event('wheel'))
      await flushPromises()
      await ensureSmoothScrollTriggerBridge()

      expect(document.documentElement.dataset['smoothScroll']).toBe('normal')
      expect(lenisMocks.on).toHaveBeenCalledOnce()
      expect(gsapMocks.tickerAdd).toHaveBeenCalledOnce()
    } finally {
      releaseImport()
      await bridgePromise
      wrapper.unmount()
      gsapMocks.importReady = undefined
    }
    expect(lenisMocks.off).toHaveBeenCalledWith('scroll', lenisMocks.on.mock.calls[0]?.[1])
    expect(gsapMocks.tickerRemove).toHaveBeenCalledWith(gsapMocks.tickerAdd.mock.calls[0]?.[0])
    expect(lenisMocks.destroy).toHaveBeenCalledTimes(2)
  })
})
