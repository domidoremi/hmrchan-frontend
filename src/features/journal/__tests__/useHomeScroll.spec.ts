import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { scrollHomeTo, useHomeScroll } from '../editions/useHomeScroll'
import HomeAtmosphere from '../editions/HomeAtmosphere.vue'
import { createJournalTestI18n } from './journalTestI18n'

vi.mock('../editions/useAtmosphereScroll', () => ({ useAtmosphereScroll: vi.fn() }))

const smooth = vi.hoisted(() => ({
  create: vi.fn(),
  destroy: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  reset: vi.fn(),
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
    reset = smooth.reset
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
  it.each<{ props: { smoothScroll?: boolean }; instances: number }>([
    { props: {}, instances: 1 },
    { props: { smoothScroll: false }, instances: 0 },
  ])(
    'starts $instances engine instances for the atmosphere settings',
    async ({ props, instances }) => {
      wrapper = mount(HomeAtmosphere, {
        props,
        global: { plugins: [createPinia()], stubs: { ThemeSceneArtwork: true } },
      })
      await flushPromises()
      expect(smooth.create).toHaveBeenCalledTimes(instances)
    }
  )

  it('smooths vertical wheels while preserving modified gestures, forms and nested dialogs', async () => {
    await render()
    const options = smooth.create.mock.calls[0]![0]
    expect(options.syncTouch).toBe(false)
    expect(options.virtualScroll({ event: {}, deltaX: 0, deltaY: 120 })).toBe(true)
    expect(
      options.virtualScroll({ event: { defaultPrevented: true }, deltaX: 0, deltaY: 120 })
    ).toBe(false)
    expect(options.virtualScroll({ event: { ctrlKey: true }, deltaX: 0, deltaY: 120 })).toBe(false)
    expect(options.virtualScroll({ event: {}, deltaX: 120, deltaY: 0 })).toBe(false)
    document.body.innerHTML = '<dialog><button>Nested</button></dialog><input><div></div>'
    expect(options.prevent(document.querySelector('button'))).toBe(true)
    expect(options.prevent(document.querySelector('input'))).toBe(true)
    expect(options.prevent(document.querySelector('div'))).toBe(false)
    scrollHomeTo(900, true)
    expect(smooth.scrollTo).toHaveBeenCalledWith(900, { immediate: false })
  })
  it('interrupts a chapter animation for history traversal without disabling future scrolls', async () => {
    await render()
    scrollHomeTo(3800, true)
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(smooth.reset).toHaveBeenCalledOnce()
    expect(smooth.stop).not.toHaveBeenCalled()
    scrollHomeTo(1700, true)
    expect(smooth.scrollTo).toHaveBeenLastCalledWith(1700, { immediate: false })

    wrapper!.unmount()
    wrapper = undefined
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(smooth.reset).toHaveBeenCalledOnce()
  })
  it('preserves native dialog scrolling while pausing and resuming document smoothing', async () => {
    await render()
    smooth.start.mockClear()
    const options = smooth.create.mock.calls[0]![0]
    const dialog = mount(Dialog, {
      attachTo: document.body,
      props: { isOpen: true },
      global: {
        plugins: [createJournalTestI18n()],
        stubs: {
          transition: false,
          AnimatedIcon: { template: '<span aria-hidden="true" />' },
        },
      },
    })
    try {
      await flushPromises()
      expect(options.prevent(document.querySelector('.ui-dialog__content'))).toBe(true)
      expect(options.prevent(document.querySelector('.ui-dialog-overlay'))).toBe(true)
      expect(smooth.stop).toHaveBeenCalledOnce()
      expect(smooth.start).not.toHaveBeenCalled()

      await dialog.setProps({ isOpen: false })
      await flushPromises()
      expect(smooth.start).toHaveBeenCalledOnce()
    } finally {
      dialog.unmount()
    }
  })
  it('preserves native confirmation scrolling while pausing and resuming document smoothing', async () => {
    await render()
    smooth.start.mockClear()
    const options = smooth.create.mock.calls[0]![0]
    const dialog = mount(ConfirmDialog, {
      attachTo: document.body,
      props: { isOpen: true, message: 'Confirm this action' },
      global: {
        plugins: [createJournalTestI18n()],
        stubs: {
          transition: false,
          AnimatedIcon: { template: '<span aria-hidden="true" />' },
        },
      },
    })
    try {
      await flushPromises()
      expect(options.prevent(document.querySelector('.confirm-dialog__content'))).toBe(true)
      expect(smooth.stop).toHaveBeenCalledOnce()
      expect(smooth.start).not.toHaveBeenCalled()

      await dialog.setProps({ isOpen: false })
      await flushPromises()
      expect(smooth.start).toHaveBeenCalledOnce()
    } finally {
      dialog.unmount()
    }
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
  it.each([false, true])(
    'ignores root animation style changes when body scroll is locked: %s',
    async (locked) => {
      if (locked) lockBodyScroll()
      await render()
      smooth.start.mockClear()
      smooth.stop.mockClear()
      document.documentElement.style.setProperty('--scene-progress', '0.5')
      await flushPromises()
      expect(smooth.stop).not.toHaveBeenCalled()
      expect(smooth.start).not.toHaveBeenCalled()
    }
  )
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
