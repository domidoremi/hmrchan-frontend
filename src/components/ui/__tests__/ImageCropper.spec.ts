import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import ImageCropper from '../ImageCropper.vue'

enableAutoUnmount(afterEach)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: {
        cancel: 'Cancel',
        close: 'Close',
        confirm: 'Confirm',
        cropPreview: 'Crop preview',
        reset: 'Reset',
        retry: 'Retry',
      },
      profile: {
        circleShape: 'Circle',
        cropAvatar: 'Crop avatar',
        avatarLoadFailed: 'Choose another image.',
        avatarCropFailed: 'Could not crop the image. Try again.',
        rotate: 'Rotate',
        squareShape: 'Square',
        zoom: 'Zoom',
      },
    },
  },
})

function createWrapper() {
  return mount(ImageCropper, {
    attachTo: document.body,
    props: { imageSrc: 'data:image/png;base64,AA==' },
    global: {
      plugins: [i18n],
      stubs: {
        AnimatedIcon: { template: '<span aria-hidden="true" />' },
        ControlButton: { template: '<button><slot name="start" /><slot /></button>' },
      },
    },
  })
}

async function loadImage(wrapper: ReturnType<typeof createWrapper>) {
  const image = wrapper.get<HTMLImageElement>('img')
  Object.defineProperties(image.element, {
    naturalWidth: { value: 640, configurable: true },
    naturalHeight: { value: 480, configurable: true },
  })
  vi.spyOn(wrapper.get('.crop-container').element, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 320, 320)
  )
  await image.trigger('load')
}

function dispatchTouchEvent(
  target: EventTarget,
  type: string,
  touches: Array<{ clientX: number; clientY: number }>
) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', { value: touches })
  target.dispatchEvent(event)
}

function stubCanvas() {
  const context = {
    beginPath: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    save: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
    restore: vi.fn(),
  }
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(context as unknown as CanvasRenderingContext2D)
  const callbacks: BlobCallback[] = []
  const toBlob = vi
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((callback) => callbacks.push(callback))
  return { callbacks, toBlob, getContext, drawImage: context.drawImage }
}

describe('ImageCropper', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      return window.setTimeout(() => callback(performance.now()), 16)
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    vi.stubGlobal('scrollTo', vi.fn())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('traps focus, labels the dialog, closes on Escape, and restores body scrolling', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = createWrapper()

    await vi.runAllTimersAsync()

    const dialog = wrapper.find('[role="dialog"]')
    expect(dialog.attributes('aria-labelledby')).toBeTruthy()
    expect(document.activeElement).toBe(wrapper.find('.close-btn').element)
    expect(document.body.style.position).toBe('fixed')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('cancel')).toBeTruthy()

    wrapper.unmount()
    await vi.runAllTimersAsync()
    expect(document.body.style.position).toBe('')
    expect(document.activeElement).toBe(trigger)
  })

  it('enables confirmation only after the current image has usable crop bounds', async () => {
    const { toBlob } = stubCanvas()
    const wrapper = createWrapper()
    const confirm = wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child')

    expect(confirm.element.disabled).toBe(true)
    await confirm.trigger('click')
    expect(toBlob).not.toHaveBeenCalled()

    await wrapper.get('img').trigger('load')
    expect(confirm.element.disabled).toBe(true)

    await loadImage(wrapper)
    expect(confirm.element.disabled).toBe(false)

    await wrapper.setProps({ imageSrc: 'replacement.png' })
    expect(confirm.element.disabled).toBe(true)
    await loadImage(wrapper)
    expect(confirm.element.disabled).toBe(false)

    await wrapper.get('img').trigger('error')
    expect(confirm.element.disabled).toBe(true)
    expect(wrapper.get('[role="alert"]').text()).toBe('Choose another image.')
    expect(wrapper.get('.cropper-body').isVisible()).toBe(false)
    expect(
      wrapper.get<HTMLButtonElement>('.cropper-footer button:first-child').element.disabled
    ).toBe(false)

    await wrapper.setProps({ imageSrc: 'valid.png' })
    await loadImage(wrapper)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('.cropper-body').isVisible()).toBe(true)
    expect(confirm.element.disabled).toBe(false)
  })

  it('allows only one export at a time and makes a null Blob retryable', async () => {
    const { callbacks, toBlob } = stubCanvas()
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const confirm = wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child')

    confirm.element.click()
    confirm.element.click()
    await wrapper.vm.$nextTick()
    expect(toBlob).toHaveBeenCalledTimes(1)
    expect(confirm.element.disabled).toBe(true)
    expect(confirm.attributes('aria-busy')).toBe('true')

    callbacks[0]!(null)
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('crop')).toBeUndefined()
    expect(confirm.element.disabled).toBe(false)
    expect(confirm.attributes('aria-busy')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toBe('Could not crop the image. Try again.')
    expect(confirm.text()).toBe('Retry')

    await confirm.trigger('click')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    const blob = new Blob(['avatar'], { type: 'image/png' })
    callbacks[1]!(blob)
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('crop')).toEqual([[blob]])
    expect(confirm.element.disabled).toBe(false)
  })

  it.each(['missing context', 'drawing exception', 'encoding exception'])(
    'allows retry after a canvas %s',
    async (failure) => {
      const { callbacks, getContext, drawImage, toBlob } = stubCanvas()
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const fail = () => {
        throw new Error('Canvas unavailable')
      }
      if (failure === 'missing context') getContext.mockReturnValueOnce(null)
      if (failure === 'drawing exception') drawImage.mockImplementationOnce(fail)
      if (failure === 'encoding exception') toBlob.mockImplementationOnce(fail)
      const confirm = wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child')
      await confirm.trigger('click')
      expect(wrapper.emitted('crop')).toBeUndefined()
      expect(wrapper.get('[role="alert"]').text()).toBe('Could not crop the image. Try again.')
      expect(confirm.element.disabled).toBe(false)
      expect(confirm.attributes('aria-busy')).toBeUndefined()
      await confirm.trigger('click')
      const blob = new Blob(['avatar'], { type: 'image/png' })
      callbacks[0]?.(blob)
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('crop')).toEqual([[blob]])
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    }
  )

  it.each(['cancel', 'replacement'])('ignores the pending export after %s', async (action) => {
    const { callbacks } = stubCanvas()
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await wrapper.get('.cropper-footer button:last-child').trigger('click')

    if (action === 'cancel') {
      await wrapper.get('.cropper-footer button:first-child').trigger('click')
    } else {
      await wrapper.setProps({ imageSrc: 'replacement.png' })
    }
    expect(wrapper.emitted('cancel')?.length ?? 0).toBe(action === 'cancel' ? 1 : 0)
    callbacks[0]!(new Blob(['old avatar'], { type: 'image/png' }))
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('crop')).toBeUndefined()
  })

  it.each(['drag', 'resize'] as const)(
    'stops the crop %s when its touch is cancelled',
    async (gesture) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const cropBox = wrapper.get('.crop-overlay')
      const gestureTarget =
        gesture === 'drag' ? cropBox.element : wrapper.get('.resize-handle.se').element
      const initialStyle = cropBox.attributes('style')

      dispatchTouchEvent(gestureTarget, 'touchstart', [{ clientX: 50, clientY: 50 }])
      dispatchTouchEvent(document, 'touchmove', [{ clientX: 70, clientY: 70 }])
      await wrapper.vm.$nextTick()
      const movedStyle = cropBox.attributes('style')
      expect(movedStyle).not.toBe(initialStyle)

      dispatchTouchEvent(document, 'touchcancel', [])
      dispatchTouchEvent(document, 'touchmove', [{ clientX: 90, clientY: 90 }])
      await wrapper.vm.$nextTick()

      expect(cropBox.attributes('style')).toBe(movedStyle)
    }
  )
})
