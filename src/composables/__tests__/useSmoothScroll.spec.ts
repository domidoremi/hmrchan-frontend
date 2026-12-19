import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { AnimationIntensity } from '@/stores/settings'
import { scrollWithSmoothScroll, useSmoothScroll } from '../useSmoothScroll'

const lenisMocks = vi.hoisted(() => ({
  scrollTo: vi.fn(),
}))

vi.mock('lenis', () => ({
  default: class {
    scrollTo = lenisMocks.scrollTo
    raf = vi.fn()
    destroy = vi.fn()
  },
}))

describe('programmatic smooth scrolling', () => {
  let reducedMotion = false

  beforeEach(() => {
    reducedMotion = false
    lenisMocks.scrollTo.mockClear()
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
})
