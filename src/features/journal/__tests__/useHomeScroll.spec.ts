import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { scrollHomeTo, useHomeScroll } from '../editions/useHomeScroll'
import { useJournalDirectory } from '../useJournalDirectory'

const smooth = vi.hoisted(() => ({
  create: vi.fn(),
  destroy: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  scrollTo: vi.fn(),
}))
vi.mock('lenis', () => ({
  default: class {
    constructor(options: unknown) {
      smooth.create(options)
    }
    destroy = smooth.destroy
    start = smooth.start
    stop = smooth.stop
    scrollTo = smooth.scrollTo
  },
}))
let wrapper: VueWrapper | undefined
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('ResizeObserver', class {})
  vi.stubGlobal('innerHeight', 900)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  document.body.dataset['motion'] = 'full'
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  unlockBodyScroll()
  unlockBodyScroll()
  document.documentElement.style.removeProperty('--scene-progress')
  document.body.innerHTML = ''
  delete document.body.dataset['motion']
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
async function render() {
  wrapper = mount(
    defineComponent({
      setup() {
        useHomeScroll()
        return () => null
      },
    })
  )
  await flushPromises()
}
describe('homepage document smoothing', () => {
  it.each([false, true])(
    'releases cached-page resources and restores them on return (ready=%s)',
    async (ready) => {
      const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
      const visible = ref(true)
      const home = defineComponent({
        setup() {
          useHomeScroll()
          return () => h('section')
        },
      })
      const other = defineComponent({ render: () => h('p', 'Other page') })
      wrapper = mount(
        defineComponent({
          setup: () => () => h(KeepAlive, () => h(visible.value ? home : other)),
        })
      )
      if (ready) await flushPromises()
      expect(smooth.create).toHaveBeenCalledTimes(ready ? 1 : 0)

      visible.value = false
      await nextTick()
      await flushPromises()
      expect(smooth.destroy).toHaveBeenCalledTimes(ready ? 1 : 0)
      expect(disconnect).toHaveBeenCalledOnce()
      smooth.start.mockClear()
      scrollHomeTo(200)
      expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 200, behavior: 'instant' })
      expect(smooth.scrollTo).not.toHaveBeenCalled()

      window.dispatchEvent(new Event('resize'))
      document.dispatchEvent(new Event('journalmotionchange'))
      document.dispatchEvent(new Event('visibilitychange'))
      await flushPromises()
      expect(smooth.create).toHaveBeenCalledTimes(ready ? 1 : 0)
      expect(smooth.start).not.toHaveBeenCalled()

      lockBodyScroll()
      visible.value = true
      await nextTick()
      await flushPromises()
      expect(smooth.create).toHaveBeenCalledTimes(ready ? 2 : 1)
      expect(smooth.stop).toHaveBeenCalledOnce()
      expect(smooth.start).not.toHaveBeenCalled()
      unlockBodyScroll()
      await flushPromises()
      expect(smooth.start).toHaveBeenCalledOnce()
      scrollHomeTo(900, true)
      expect(smooth.scrollTo).toHaveBeenCalledWith(900, { immediate: false })

      wrapper.unmount()
      wrapper = undefined
      expect(smooth.destroy).toHaveBeenCalledTimes(ready ? 2 : 1)
      expect(disconnect).toHaveBeenCalledTimes(2)
      window.dispatchEvent(new Event('resize'))
      await flushPromises()
      expect(smooth.create).toHaveBeenCalledTimes(ready ? 2 : 1)
    }
  )

  it('smooths vertical wheels while preserving modified gestures, forms and nested dialogs', async () => {
    await render()
    const options = smooth.create.mock.calls[0]![0]
    expect(options.syncTouch).toBe(false)
    expect(options.virtualScroll({ event: {}, deltaX: 0, deltaY: 120 })).toBe(true)
    expect(options.virtualScroll({ event: { ctrlKey: true }, deltaX: 0, deltaY: 120 })).toBe(false)
    expect(options.virtualScroll({ event: {}, deltaX: 120, deltaY: 0 })).toBe(false)
    document.body.innerHTML =
      '<dialog><button>Nested</button></dialog><input><div></div><section role="dialog" aria-modal="true"><p>Modal content</p></section><nav class="mobile-directory"><a>Editorial directory</a></nav><nav class="idol-menu"><a>Archive directory</a></nav>'
    expect(options.prevent(document.querySelector('button'))).toBe(true)
    expect(options.prevent(document.querySelector('input'))).toBe(true)
    expect(options.prevent(document.querySelector('div'))).toBe(false)
    expect(options.prevent(document.querySelector('p'))).toBe(true)
    expect(options.prevent(document.querySelector('.mobile-directory a'))).toBe(true)
    expect(options.prevent(document.querySelector('.idol-menu a'))).toBe(true)
    scrollHomeTo(900, true)
    expect(smooth.scrollTo).toHaveBeenCalledWith(900, { immediate: false })
  })
  it('stops momentum for dialogs, restores native reduced motion and cleans up', async () => {
    await render()
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.open = true
    await flushPromises()
    expect(smooth.stop).toHaveBeenCalled()
    dialog.open = false
    await flushPromises()
    expect(smooth.start).toHaveBeenCalled()
    document.body.dataset['motion'] = 'reduced'
    document.dispatchEvent(new Event('journalmotionchange'))
    expect(smooth.destroy).toHaveBeenCalledOnce()
    scrollHomeTo(200)
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 200, behavior: 'instant' })
    wrapper!.unmount()
    wrapper = undefined
    document.body.dataset['motion'] = 'full'
    document.dispatchEvent(new Event('journalmotionchange'))
    await flushPromises()
    expect(smooth.create).toHaveBeenCalledOnce()
  })
  it('ignores root animation style changes that leave the scroll lock unchanged', async () => {
    await render()
    smooth.start.mockClear()
    document.documentElement.style.setProperty('--scene-progress', '0.5')
    await flushPromises()
    expect(smooth.stop).not.toHaveBeenCalled()
    expect(smooth.start).not.toHaveBeenCalled()
  })
  it('stops for body scroll locks until the final nested lock is released', async () => {
    await render()
    smooth.start.mockClear()
    lockBodyScroll()
    lockBodyScroll()
    await flushPromises()
    expect(smooth.stop).toHaveBeenCalledOnce()
    expect(smooth.start).not.toHaveBeenCalled()

    unlockBodyScroll()
    await flushPromises()
    expect(smooth.start).not.toHaveBeenCalled()
    unlockBodyScroll()
    await flushPromises()
    expect(smooth.start).toHaveBeenCalledOnce()
  })
  it('stops for the mobile directory until the menu closes', async () => {
    await render()
    smooth.start.mockClear()
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    let menu!: ReturnType<typeof useJournalDirectory>
    const directory = mount(
      defineComponent({
        setup() {
          menu = useJournalDirectory()
          return () => null
        },
      })
    )
    try {
      menu.menuOpen.value = true
      await flushPromises()
      expect(smooth.stop).toHaveBeenCalledOnce()
      expect(smooth.start).not.toHaveBeenCalled()

      menu.menuOpen.value = false
      await flushPromises()
      expect(smooth.start).toHaveBeenCalledOnce()
    } finally {
      directory.unmount()
    }
  })
  it('honors an existing body lock and keeps an open native dialog stopped after unlock', async () => {
    lockBodyScroll()
    await render()
    expect(smooth.stop).toHaveBeenCalledOnce()
    expect(smooth.start).not.toHaveBeenCalled()

    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.open = true
    await flushPromises()
    unlockBodyScroll()
    await flushPromises()
    expect(smooth.start).not.toHaveBeenCalled()

    dialog.open = false
    await flushPromises()
    expect(smooth.start).toHaveBeenCalledOnce()
  })
  it('does not install smoothing in reduced motion or on short screens', async () => {
    document.body.dataset['motion'] = 'reduced'
    await render()
    expect(smooth.create).not.toHaveBeenCalled()
    document.body.dataset['motion'] = 'full'
    vi.stubGlobal('innerHeight', 360)
    document.dispatchEvent(new Event('journalmotionchange'))
    await flushPromises()
    expect(smooth.create).not.toHaveBeenCalled()
  })
})
