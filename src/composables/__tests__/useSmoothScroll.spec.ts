import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

const wrappers: Array<{ unmount: () => void }> = []

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.resetModules()
  vi.doUnmock('lenis')
  vi.doUnmock('gsap')
  vi.doUnmock('gsap/ScrollTrigger')
  vi.doUnmock('@/utils/performance')
  vi.restoreAllMocks()
})

describe('smooth scroll bridge lifecycle', () => {
  it.each(['disable', 'replace'] as const)(
    'ignores a delayed bridge after the active instance changes: %s',
    async (change) => {
      vi.resetModules()
      const instances: Array<{ on: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }> =
        []
      vi.doMock('lenis', () => ({
        default: class {
          on = vi.fn()
          off = vi.fn()
          raf = vi.fn()
          destroy = vi.fn()
          constructor() {
            instances.push(this)
          }
        },
      }))
      let resolveGsap!: (value: unknown) => void
      const gsapReady = new Promise((resolve) => {
        resolveGsap = resolve
      })
      const ticker = { add: vi.fn(), remove: vi.fn(), lagSmoothing: vi.fn() }
      vi.doMock('gsap', () => gsapReady)
      vi.doMock('gsap/ScrollTrigger', () => ({ ScrollTrigger: { update: vi.fn() } }))
      vi.doMock('@/utils/performance', () => ({ prefersReducedMotion: () => false }))
      vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
      const { useSmoothScroll, ensureSmoothScrollTriggerBridge } =
        await import('../useSmoothScroll')
      const enabled = ref(true)
      const intensity = ref<'normal' | 'reduced'>('normal')
      const wrapper = mount(
        defineComponent({
          setup() {
            useSmoothScroll(enabled, intensity)
            return () => null
          },
        })
      )
      wrappers.push(wrapper)
      const bridge = ensureSmoothScrollTriggerBridge()
      await flushPromises()
      expect(instances).toHaveLength(1)
      if (change === 'disable') enabled.value = false
      else intensity.value = 'reduced'
      await nextTick()
      await flushPromises()
      expect(instances[0]!.destroy).toHaveBeenCalledOnce()
      resolveGsap({ default: { registerPlugin: vi.fn(), ticker } })
      await bridge
      expect(instances[0]!.on).not.toHaveBeenCalled()
      expect(ticker.add).not.toHaveBeenCalled()
      if (change === 'replace') {
        await ensureSmoothScrollTriggerBridge()
      }
      expect(ticker.add).toHaveBeenCalledTimes(change === 'replace' ? 1 : 0)
      expect(instances.at(-1)!.on).toHaveBeenCalledTimes(change === 'replace' ? 1 : 0)
    }
  )
})
