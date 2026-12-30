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
  it.each(['wheel', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ', 'Spacebar'])(
    'stays disabled before the first %j input and starts after being enabled again',
    async (input) => {
      const construct = vi.fn()
      vi.doMock('lenis', () => ({
        default: class {
          raf = vi.fn()
          destroy = vi.fn()
          constructor() {
            construct()
          }
        },
      }))
      vi.doMock('@/utils/performance', () => ({ prefersReducedMotion: () => false }))
      const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
      const { useSmoothScroll } = await import('../useSmoothScroll')
      const enabled = ref(true)
      const wrapper = mount(
        defineComponent({
          setup() {
            useSmoothScroll(enabled, ref('normal'))
            return () => null
          },
        })
      )
      wrappers.push(wrapper)
      const dispatchInput = () =>
        window.dispatchEvent(
          input === 'wheel' ? new Event('wheel') : new KeyboardEvent('keydown', { key: input })
        )
      expect(construct).not.toHaveBeenCalled()
      expect(requestFrame).not.toHaveBeenCalled()

      enabled.value = false
      await nextTick()
      dispatchInput()
      await flushPromises()
      expect.soft(construct).not.toHaveBeenCalled()
      expect.soft(requestFrame).not.toHaveBeenCalled()

      enabled.value = true
      await nextTick()
      dispatchInput()
      await flushPromises()
      expect(construct).toHaveBeenCalledOnce()
      expect(requestFrame).toHaveBeenCalledOnce()
    }
  )

  it.each(['Tab', 'ArrowDown'])('keeps waiting after a non-scroll key event: %s', async (key) => {
    const construct = vi.fn()
    vi.doMock('lenis', () => ({
      default: class {
        destroy = vi.fn()
        constructor() {
          construct()
        }
      },
    }))
    vi.doMock('@/utils/performance', () => ({ prefersReducedMotion: () => false }))
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const { useSmoothScroll } = await import('../useSmoothScroll')
    const wrapper = mount(
      defineComponent({
        setup() {
          useSmoothScroll(ref(true), ref('normal'))
          return () => null
        },
      })
    )
    wrappers.push(wrapper)
    const firstKey = new KeyboardEvent('keydown', { key, cancelable: true })
    if (key === 'ArrowDown') firstKey.preventDefault()
    window.dispatchEvent(firstKey)
    await flushPromises()
    expect(construct).not.toHaveBeenCalled()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }))
    await flushPromises()
    expect(construct).toHaveBeenCalledOnce()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }))
    await flushPromises()
    expect(construct).toHaveBeenCalledOnce()
  })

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
