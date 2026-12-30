import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import vClickOutside from '@/directives/clickOutside'
import Dialog from '../Dialog.vue'
import ConfirmDialog from '../ConfirmDialog.vue'
import MediaLightbox from '../MediaLightbox.vue'

vi.mock('@/utils/performance', () => ({
  warmDecodedImage: vi.fn(),
  prefersReducedMotion: () => false,
}))

const mounted = new Set<VueWrapper>()
const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: { common: { close: 'Close', confirm: 'Confirm', cancel: 'Cancel' } } },
})
const globalOptions = {
  plugins: [i18n],
  directives: { 'click-outside': vClickOutside },
  stubs: {
    transition: true,
    AnimatedIcon: { template: '<span aria-hidden="true" />' },
  },
}

function createDialog(props: Record<string, unknown> = {}, fieldName = 'dialog-field') {
  const wrapper = mount(Dialog, {
    attachTo: document.body,
    props: { isOpen: true, showClose: false, ...props },
    slots: { default: () => h('input', { 'aria-label': fieldName }) },
    global: globalOptions,
  })
  mounted.add(wrapper)
  return wrapper
}

async function createFailedLightbox() {
  const lightbox = mount(MediaLightbox, {
    attachTo: document.body,
    props: {
      isOpen: true,
      mediaList: [{ id: 'failed-image', file_type: 'image', stream_url: '/failed-image.jpg' }],
    },
    global: globalOptions,
  })
  mounted.add(lightbox)
  await flushFrame()
  const shell = document.querySelector<HTMLElement>('.lightbox-shell')
  const image = shell?.querySelector<HTMLImageElement>('img.lightbox-media')
  if (!shell || !image) throw new Error('The lightbox image did not render')
  image.dispatchEvent(new Event('error'))
  await nextTick()
  const retry = shell.querySelector<HTMLButtonElement>('.media-error-actions button')
  const close = shell.querySelector<HTMLButtonElement>('.lightbox-header-actions button')
  if (!retry || !close) throw new Error('The lightbox recovery controls did not render')
  return { shell, retry, close }
}

async function flushFrame() {
  await nextTick()
  await vi.advanceTimersByTimeAsync(16)
  await nextTick()
}

function pressKey(key: string) {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  )
}

describe('dialog focus and keyboard ownership', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.isConnected ? this.parentElement : null
    })
  })

  afterEach(async () => {
    for (const wrapper of [...mounted].reverse()) wrapper.unmount()
    mounted.clear()
    await flushFrame()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('closes only the top Dialog on Escape and returns to the unchanged lower form', async () => {
    const lower = createDialog({ title: 'Report comment' }, 'report-reason')
    await flushFrame()
    const reason = document.body.querySelector<HTMLInputElement>('[aria-label="report-reason"]')
    if (!reason) throw new Error('Report field was not rendered')
    reason.value = 'Saved draft'
    reason.focus()
    const upper = createDialog({ title: 'Verification' }, 'verification')
    await flushFrame()

    pressKey('Escape')

    expect(upper.emitted('close')).toHaveLength(1)
    expect(lower.emitted('close')).toBeUndefined()
    await upper.setProps({ isOpen: false })
    await flushFrame()
    expect(document.activeElement).toBe(reason)
    expect(reason.value).toBe('Saved draft')
    expect(document.body.style.position).toBe('fixed')
    pressKey('Escape')
    expect(lower.emitted('close')).toHaveLength(1)
  })

  it.each([
    { initial: true, enabled: false, closeCount: 0 },
    { initial: false, enabled: true, closeCount: 1 },
    { initial: false, enabled: false, closeCount: 0 },
  ])(
    'honors current closeOnEscape=$enabled (initially $initial) without leaking Escape',
    async ({ initial, enabled, closeCount }) => {
      const lower = createDialog({ title: 'Edit comment' })
      await flushFrame()
      const upper = createDialog({ title: 'Verification', closeOnEscape: initial })
      await flushFrame()
      const windowKeydown = vi.fn()
      window.addEventListener('keydown', windowKeydown)

      try {
        await upper.setProps({ closeOnEscape: enabled })
        pressKey('Escape')

        expect(upper.emitted('close') ?? []).toHaveLength(closeCount)
        expect(upper.emitted('update:isOpen') ?? []).toEqual(enabled ? [[false]] : [])
        expect(lower.emitted('close')).toBeUndefined()
        expect(windowKeydown).not.toHaveBeenCalled()
      } finally {
        window.removeEventListener('keydown', windowKeydown)
      }
    }
  )

  it('suspends lightbox shortcuts under a non-dismissible Dialog and resumes them after closing', async () => {
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    const lightbox = mount(MediaLightbox, {
      attachTo: document.body,
      props: {
        isOpen: true,
        mediaList: [
          { id: 'image-1', file_type: 'image', stream_url: 'https://cdn.example.com/image-1' },
          { id: 'image-2', file_type: 'image', stream_url: 'https://cdn.example.com/image-2' },
        ],
      },
      global: globalOptions,
    })
    mounted.add(lightbox)
    await flushFrame()
    const shell = document.body.querySelector('.lightbox-shell')
    expect(document.activeElement).toBe(shell)
    const upper = createDialog({ title: 'Verification', closeOnEscape: false })
    await flushFrame()

    for (const key of ['Escape', 'ArrowRight', '+']) pressKey(key)
    await nextTick()

    expect(document.body.querySelector('.lightbox-count')?.textContent).toBe('1 / 2')
    expect(document.body.querySelector('.zoom-indicator')?.textContent).toBe('100%')
    expect(lightbox.emitted('close')).toBeUndefined()
    expect(upper.emitted('close')).toBeUndefined()
    await upper.setProps({ isOpen: false })
    await flushFrame()
    expect(document.activeElement).toBe(shell)

    pressKey('ArrowRight')
    await nextTick()
    pressKey('+')
    await nextTick()
    expect(document.body.querySelector('.lightbox-count')?.textContent).toBe('2 / 2')
    expect(document.body.querySelector('.zoom-indicator')?.textContent).toBe('125%')
    pressKey('Escape')
    expect(lightbox.emitted('close')).toHaveLength(1)
    await lightbox.setProps({ isOpen: false })
    await flushFrame()
    expect(document.activeElement).toBe(trigger)
    expect(document.body.style.position).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('restores owned lightbox retry focus to the stable shell', async () => {
    const { shell, retry } = await createFailedLightbox()
    retry.focus()
    expect(document.activeElement).toBe(retry)

    // JSDOM does not turn Enter into a click; activate the genuinely focused control directly.
    retry.click()
    await flushFrame()

    expect(retry.isConnected).toBe(false)
    expect(shell.querySelector('.media-error')).toBeNull()
    expect(document.activeElement).toBe(shell)
  })

  it('does not steal lightbox retry focus from the header close control', async () => {
    const { retry, close } = await createFailedLightbox()
    close.focus()
    expect(document.activeElement).toBe(close)

    retry.click()
    await flushFrame()

    expect(retry.isConnected).toBe(false)
    expect(document.activeElement).toBe(close)
  })

  it('keeps focus moved to a stable control immediately after a lightbox retry', async () => {
    const { retry, close } = await createFailedLightbox()
    retry.focus()
    expect(document.activeElement).toBe(retry)

    retry.click()
    close.focus()
    await flushFrame()

    expect(retry.isConnected).toBe(false)
    expect(document.activeElement).toBe(close)
  })

  it('dismisses the active video panel and restores its trigger before closing the lightbox', async () => {
    const lightbox = mount(MediaLightbox, {
      attachTo: document.body,
      props: {
        isOpen: true,
        mediaList: [
          {
            id: 'video-1',
            file_type: 'video',
            stream_url: '/video.mp4',
            subtitles: [{ language: 'en', url: '/en.vtt' }],
          },
        ],
      },
      global: globalOptions,
    })
    mounted.add(lightbox)
    await flushFrame()

    for (const selector of ['[aria-label="video.settings"]', '.vp__btn--cc']) {
      const trigger = document.querySelector<HTMLButtonElement>(selector)
      if (!trigger) throw new Error('Missing video panel trigger')
      trigger.click()
      await nextTick()
      const control = document.querySelector<HTMLButtonElement>('.vp__panel button')
      if (!control) throw new Error('Missing video panel control')
      control.focus()
      pressKey('Escape')
      await flushFrame()

      expect(lightbox.emitted('close')).toBeUndefined()
      expect(lightbox.emitted('update:isOpen')).toBeUndefined()
      expect(document.querySelector('.vp__panel')).toBeNull()
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(trigger)
    }

    pressKey('Escape')
    expect(lightbox.emitted('close')).toHaveLength(1)
    expect(lightbox.emitted('update:isOpen')).toEqual([[false]])
  })

  it('keeps a loading confirmation and the lower Dialog open on Escape', async () => {
    const lower = createDialog({ title: 'Edit comment' })
    await flushFrame()
    const confirm = mount(ConfirmDialog, {
      attachTo: document.body,
      props: { isOpen: true, message: 'Delete comment?', loading: true },
      global: globalOptions,
    })
    mounted.add(confirm)
    await flushFrame()
    const focusedControl = document.activeElement

    pressKey('Escape')
    await nextTick()

    expect(confirm.emitted('cancel')).toBeUndefined()
    expect(confirm.emitted('confirm')).toBeUndefined()
    expect(confirm.emitted('update:isOpen')).toBeUndefined()
    expect(lower.emitted('close')).toBeUndefined()
    expect(document.activeElement).toBe(focusedControl)
    expect(document.body.style.position).toBe('fixed')

    await confirm.setProps({ isOpen: false })
    await flushFrame()
    pressKey('Escape')
    expect(lower.emitted('close')).toHaveLength(1)
  })

  it('disables only confirmation while leaving cancellation available', async () => {
    const confirm = mount(ConfirmDialog, {
      attachTo: document.body,
      props: { isOpen: true, message: 'Continue?', confirmDisabled: true },
      global: globalOptions,
    })
    mounted.add(confirm)
    await flushFrame()
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.confirm-dialog__btn'))
    expect(buttons[1]?.disabled).toBe(true)
    buttons[1]?.click()
    expect(confirm.emitted('confirm')).toBeUndefined()
    buttons[0]?.click()
    expect(confirm.emitted('cancel')).toHaveLength(1)
  })

  it('releases scroll locks and keyboard handling when the full stack unmounts', async () => {
    createDialog()
    await flushFrame()
    createDialog()
    await flushFrame()

    for (const wrapper of [...mounted].reverse()) wrapper.unmount()
    mounted.clear()
    await flushFrame()

    expect(document.body.style.position).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
    for (const key of ['Tab', 'Escape']) {
      const event = new KeyboardEvent('keydown', { key, cancelable: true })
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
  })
})
