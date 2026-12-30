import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createResizeObserver } from '@/utils/modernAPIs'
import ImageCropper from '../ImageCropper.vue'

enableAutoUnmount(afterEach)

vi.mock('@/utils/modernAPIs', () => ({ createResizeObserver: vi.fn(() => null) }))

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
        cropArea: 'Crop area',
        cropKeyboardHint: 'Move with arrow keys. Hold Shift to move faster. Resize with + or -.',
        cropPosition: 'Left {x}%, top {y}%, size {size}%',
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
      },
    },
  })
}

async function loadImage(
  wrapper: ReturnType<typeof createWrapper>,
  width = 640,
  height = 480,
  bounds = new DOMRect(0, 0, 320, 320)
) {
  const image = wrapper.get<HTMLImageElement>('img')
  Object.defineProperties(image.element, {
    naturalWidth: { value: width, configurable: true },
    naturalHeight: { value: height, configurable: true },
  })
  vi.spyOn(wrapper.get('.crop-container').element, 'getBoundingClientRect').mockReturnValue(bounds)
  await image.trigger('load')
}

function dispatchTouchEvent(
  target: EventTarget,
  type: string,
  touches: Array<{ clientX: number; clientY: number; identifier?: number }>,
  changed = touches[0] ?? { clientX: 0, clientY: 0 }
) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, { touches, changedTouches: [{ identifier: 0, ...changed }] })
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
  return { callbacks, toBlob, getContext, ...context }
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
    expect(wrapper.find('.crop-overlay').exists()).toBe(false)
    await confirm.trigger('click')
    expect(toBlob).not.toHaveBeenCalled()

    await wrapper.get('img').trigger('load')
    expect(confirm.element.disabled).toBe(true)

    await loadImage(wrapper)
    expect(confirm.element.disabled).toBe(false)

    await wrapper.setProps({ imageSrc: 'replacement.png' })
    expect(confirm.element.disabled).toBe(true)
    expect(wrapper.find('.crop-overlay').exists()).toBe(false)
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

  it.each(['.crop-overlay', '.resize-handle.se'])(
    'keeps the cropper open when a pointer starts on %s and ends on the backdrop',
    async (selector) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const backdrop = wrapper.get('.image-cropper-overlay')

      await wrapper.get(selector).trigger('pointerdown', { pointerId: 1 })
      await backdrop.trigger('pointerup', { pointerId: 1 })
      backdrop.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))

      expect(wrapper.emitted('cancel')).toBeUndefined()
      expect(wrapper.find('.crop-overlay').exists()).toBe(true)
      expect(
        wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child').element.disabled
      ).toBe(false)
    }
  )

  it('keeps the cropper open when a backdrop pointer ends inside the dialog', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const backdrop = wrapper.get('.image-cropper-overlay')

    await backdrop.trigger('pointerdown', { pointerId: 1 })
    await wrapper.get('.crop-overlay').trigger('pointerup', { pointerId: 1 })
    backdrop.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))

    expect(wrapper.emitted('cancel')).toBeUndefined()
    expect(wrapper.find('.crop-overlay').exists()).toBe(true)
  })

  it('dismisses only after the same pointer starts and ends on the backdrop', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const backdrop = wrapper.get('.image-cropper-overlay')

    await backdrop.trigger('pointerdown', { pointerId: 1 })
    await backdrop.trigger('pointerup', { pointerId: 2 })
    backdrop.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(wrapper.emitted('cancel')).toBeUndefined()

    await backdrop.trigger('pointerdown', { pointerId: 3 })
    await backdrop.trigger('pointerup', { pointerId: 3 })
    backdrop.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(wrapper.emitted('cancel')).toEqual([[]])
  })

  it('preserves direct backdrop dismissal without dismissing clicks inside the dialog', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)

    await wrapper.get('.crop-overlay').trigger('click')
    expect(wrapper.emitted('cancel')).toBeUndefined()
    await wrapper.get('.image-cropper-overlay').trigger('click')
    expect(wrapper.emitted('cancel')).toEqual([[]])
  })

  it('moves and resizes the focused crop area by keyboard and exports that region', async () => {
    const { translate, scale } = stubCanvas()
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    expect(box.element.tabIndex).toBe(0)
    expect(box.attributes('aria-label')).toBe('Crop area')
    const hint = document.getElementById(box.attributes('aria-describedby') ?? '')
    expect(hint?.textContent).toContain('arrow keys')
    box.element.focus()
    expect(document.activeElement).toBe(box.element)

    await box.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    await box.trigger('keydown', { key: 'ArrowDown' })
    await box.trigger('keydown', { key: '+' })
    expect(box.element.style.left).toBe('73px')
    expect(box.element.style.top).toBe('64px')
    expect(box.element.style.width).toBe('194px')
    expect(box.get('[role="status"]').text()).toBe('Left 23%, top 10%, size 81%')

    await wrapper.get('.cropper-footer button:last-child').trigger('click')
    expect(translate).toHaveBeenNthCalledWith(1, -73, -64)
    expect(scale).toHaveBeenNthCalledWith(1, 256 / 194, 256 / 194)
    expect(box.element.tabIndex).toBe(-1)
    await box.trigger('keydown', { key: 'ArrowLeft' })
    expect(box.element.style.left).toBe('73px')
  })

  it('keeps keyboard changes in bounds and leaves system shortcuts alone', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.parentElement
    })
    const wrapper = createWrapper()
    await loadImage(wrapper, 20, 10)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    box.element.focus()
    const keydown = (key: string, options: KeyboardEventInit = {}) =>
      box.element.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true, ...options }))

    expect(keydown('ArrowLeft', { altKey: true })).toBe(true)
    expect(keydown('+', { ctrlKey: true })).toBe(true)
    expect(keydown('Tab')).toBe(true)
    expect(keydown('ArrowUp', { shiftKey: true })).toBe(false)
    expect(keydown('ArrowLeft', { shiftKey: true })).toBe(false)
    await wrapper.vm.$nextTick()
    expect(box.element.style.top).toBe('155px')
    expect(box.element.style.left).toBe('150px')
    expect(box.element.style.width).toBe('8px')

    for (let i = 0; i < 3; i++) keydown('-')
    await wrapper.vm.$nextTick()
    expect(box.element.style.width).toBe('5px')
    for (let i = 0; i < 4; i++) keydown('+')
    await wrapper.vm.$nextTick()
    expect(box.element.style.width).toBe('10px')
    expect(box.element.style.top).toBe('155px')
    expect(box.element.style.left).toBe('150px')
  })

  it('keeps a quarter-turn crop on the photo when dragging, using keys, and exporting', async () => {
    const { translate, rotate } = stubCanvas()
    const wrapper = createWrapper()
    await loadImage(wrapper, 1280, 320)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    await wrapper.get('input[aria-label="Rotate"]').setValue('90')
    await box.trigger('mousedown', { clientX: 160, clientY: 160 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 32, clientY: 160 }))
    document.dispatchEvent(new MouseEvent('mouseup'))
    await box.trigger('keydown', { key: 'ArrowLeft' })
    await box.trigger('keydown', { key: 'ArrowUp', shiftKey: true })

    expect(parseFloat(box.element.style.left)).toBeCloseTo(120)
    expect(parseFloat(box.element.style.top)).toBeCloseTo(118)
    expect(box.get('[role="status"]').text()).toBe('Left 0%, top 37%, size 80%')
    await wrapper.get('.cropper-footer button:last-child').trigger('click')
    expect(translate).toHaveBeenNthCalledWith(1, expect.closeTo(-120), expect.closeTo(-118))
    expect(rotate).toHaveBeenCalledWith(Math.PI / 2)
  })

  it('fits the visible circle and then all square corners against a diagonal edge', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper, 640, 640)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    await wrapper.get('input[aria-label="Rotate"]').setValue('45')
    await box.trigger('mousedown', { clientX: 0, clientY: 0 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 100 }))
    document.dispatchEvent(new MouseEvent('mouseup'))
    await wrapper.vm.$nextTick()
    expect(parseFloat(box.element.style.left)).toBeCloseTo(102.43)
    expect(parseFloat(box.element.style.top)).toBeCloseTo(102.43)

    await wrapper.get('.shape-btn:last-child').trigger('click')
    expect(parseFloat(box.element.style.left)).toBeCloseTo(73.14)
    expect(parseFloat(box.element.style.top)).toBeCloseTo(73.14)
    expect(box.element.style.width).toBe('200px')
  })

  it.each([
    { zoom: '1.25', edge: 241.42 },
    { zoom: '1.5', edge: 260 },
  ])(
    'stops a rotated corner at the photo or container edge at $zoom zoom',
    async ({ zoom, edge }) => {
      const wrapper = createWrapper()
      await loadImage(wrapper, 640, 640)
      await wrapper.get('.shape-btn:last-child').trigger('click')
      await wrapper.get('input[aria-label="Rotate"]').setValue('45')
      await wrapper.get('input[aria-label="Zoom"]').setValue(zoom)
      await wrapper.get('.resize-handle.se').trigger('mousedown', { clientX: 0, clientY: 0 })
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 400, clientY: 400 }))
      document.dispatchEvent(new MouseEvent('mouseup'))
      await wrapper.vm.$nextTick()

      const box = wrapper.get<HTMLElement>('.crop-overlay').element
      expect(box.style.left).toBe('60px')
      expect(box.style.top).toBe('60px')
      expect(parseFloat(box.style.width)).toBeCloseTo(edge)
    }
  )

  it('refits the crop when resetting zoom and rotation or resizing the viewport', async () => {
    const wrapper = createWrapper()
    const bounds = new DOMRect(0, 0, 320, 320)
    await loadImage(wrapper, 1280, 320, bounds)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    await wrapper.get('input[aria-label="Rotate"]').setValue('-90')
    await wrapper.get('input[aria-label="Zoom"]').setValue('2')
    await box.trigger('mousedown', { clientX: 160, clientY: 160 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 0, clientY: 0 }))
    document.dispatchEvent(new MouseEvent('mouseup'))
    await wrapper.vm.$nextTick()
    expect(parseFloat(box.element.style.left)).toBeCloseTo(80)
    expect(parseFloat(box.element.style.top)).toBeCloseTo(0)

    bounds.height = 180
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(parseFloat(box.element.style.top)).toBeCloseTo(0)
    await wrapper.get('.ghost-btn').trigger('click')
    expect(parseFloat(box.element.style.top)).toBeCloseTo(50)
    expect(box.element.style.width).toBe('64px')
  })

  it('keeps the selected image region through a resize and exports the updated preview', async () => {
    const { scale, translate, drawImage } = stubCanvas()
    const observe = vi.fn()
    const disconnect = vi.fn()
    let resize: () => void = vi.fn()
    vi.mocked(createResizeObserver).mockImplementationOnce((callback) => {
      resize = () => callback([])
      return { observe, disconnect, unobserve: vi.fn() }
    })
    const wrapper = createWrapper()
    const bounds = new DOMRect(0, 0, 320, 320)
    await loadImage(wrapper, 640, 480, bounds)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    await box.trigger('mousedown', { clientX: 10, clientY: 10 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 20 }))
    await wrapper.vm.$nextTick()
    expect(box.element.style.left).toBe('84px')
    expect(box.element.style.top).toBe('74px')

    bounds.width = 160
    resize()
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 90, clientY: 40 }))
    await wrapper.vm.$nextTick()
    expect(box.element.style.left).toBe('42px')
    expect(box.element.style.top).toBe('117px')
    expect(box.element.style.width).toBe('96px')
    await wrapper.get('.cropper-footer button:last-child').trigger('click')
    expect(scale).toHaveBeenNthCalledWith(1, 256 / 96, 256 / 96)
    expect(translate).toHaveBeenNthCalledWith(1, -42, -117)
    expect(drawImage).toHaveBeenCalledWith(wrapper.get('img').element, -80, -60, 160, 120)
    expect(observe).toHaveBeenCalledWith(wrapper.get('.crop-container').element)
    wrapper.unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('keeps dragging on unchanged bounds and follows a recentered image at natural size', async () => {
    const wrapper = createWrapper()
    const bounds = new DOMRect(0, 0, 320, 320)
    await loadImage(wrapper, 160, 120, bounds)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    await box.trigger('mousedown', { clientX: 10, clientY: 10 })
    window.dispatchEvent(new Event('resize'))
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 25, clientY: 22 }))
    await wrapper.vm.$nextTick()
    expect(box.element.style.left).toBe('127px')

    bounds.width = 480
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(box.element.style.left).toBe('207px')
    expect(box.element.style.top).toBe('124px')
    expect(box.element.style.width).toBe('96px')
  })

  it('recovers from a hidden container and waits for each new image before measuring it', async () => {
    const wrapper = createWrapper()
    const bounds = new DOMRect(0, 0, 0, 0)
    await loadImage(wrapper, 640, 480, bounds)
    const confirm = wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child')
    expect(confirm.element.disabled).toBe(true)
    bounds.width = 320
    bounds.height = 320
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(confirm.element.disabled).toBe(false)
    expect(wrapper.get<HTMLElement>('.crop-overlay').element.style.width).toBe('192px')

    await wrapper.setProps({ imageSrc: 'another.png' })
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(confirm.element.disabled).toBe(true)
    expect(wrapper.find('.crop-overlay').exists()).toBe(false)
  })

  it('locks adjustments and shape selection until a failed export can be edited again', async () => {
    const { callbacks } = stubCanvas()
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const controls = wrapper.findAll<HTMLInputElement | HTMLButtonElement>(
      '.cropper-body input, .cropper-body button'
    )
    const square = wrapper.get<HTMLButtonElement>('.shape-btn:last-child')
    await wrapper.get('.cropper-footer button:last-child').trigger('click')

    expect(controls).toHaveLength(5)
    for (const control of controls) expect(control.element.disabled).toBe(true)
    square.element.click()
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.crop-overlay').classes()).toContain('circular')

    callbacks[0]?.(null)
    await wrapper.vm.$nextTick()
    for (const control of controls) expect(control.element.disabled).toBe(false)
    await square.trigger('click')
    expect(wrapper.get('.crop-overlay').classes()).not.toContain('circular')
  })

  it('resets adjustments for a replacement image and ignores events from the old image', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const oldImage = wrapper.get<HTMLImageElement>('img').element
    const [zoom, rotation] = wrapper.findAll<HTMLInputElement>('input[type=range]')
    await zoom!.setValue('2')
    await rotation!.setValue('45')

    await wrapper.setProps({ imageSrc: 'replacement.png' })
    expect(wrapper.get('img').element).not.toBe(oldImage)
    expect(zoom!.element.value).toBe('1')
    expect(rotation!.element.value).toBe('0')
    oldImage.dispatchEvent(new Event('load'))
    oldImage.dispatchEvent(new Event('error'))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(wrapper.find('.crop-overlay').exists()).toBe(false)

    await loadImage(wrapper)
    expect(
      wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child').element.disabled
    ).toBe(false)
  })

  it.each(['resize', 'output-size'] as const)(
    'invalidates the pending export after a %s change',
    async (change) => {
      const { callbacks, toBlob } = stubCanvas()
      const wrapper = createWrapper()
      const bounds = new DOMRect(0, 0, 320, 320)
      await loadImage(wrapper, 640, 480, bounds)
      const confirm = wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child')
      await confirm.trigger('click')

      if (change === 'resize') {
        bounds.width = 160
        window.dispatchEvent(new Event('resize'))
        await wrapper.vm.$nextTick()
      } else {
        await wrapper.setProps({ outputSize: 512 })
      }
      callbacks[0]!(new Blob(['old crop'], { type: 'image/png' }))
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('crop')).toBeUndefined()
      expect(confirm.element.disabled).toBe(false)

      await confirm.trigger('click')
      expect(toBlob).toHaveBeenCalledTimes(2)
      const blob = new Blob(['current crop'], { type: 'image/png' })
      callbacks[1]!(blob)
      expect(wrapper.emitted('crop')).toEqual([[blob]])
    }
  )

  it('stops active dragging and blocks new resizing while exporting', async () => {
    const { callbacks } = stubCanvas()
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const box = wrapper.get('.crop-overlay')
    const corner = wrapper.get('.resize-handle.se')
    const original = box.attributes('style')
    dispatchTouchEvent(box.element, 'touchstart', [{ clientX: 50, clientY: 50 }])
    await wrapper.get('.cropper-footer button:last-child').trigger('click')
    dispatchTouchEvent(document, 'touchmove', [{ clientX: 70, clientY: 70 }])
    dispatchTouchEvent(document, 'touchend', [])
    await wrapper.vm.$nextTick()
    expect(box.attributes('style')).toBe(original)

    const resize = async () => {
      await corner.trigger('mousedown', { clientX: 50, clientY: 50 })
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 60, clientY: 60 }))
      document.dispatchEvent(new MouseEvent('mouseup'))
      await wrapper.vm.$nextTick()
    }
    await resize()
    expect(box.attributes('style')).toBe(original)
    callbacks[0]?.(null)
    await wrapper.vm.$nextTick()
    await resize()
    expect(box.attributes('style')).not.toBe(original)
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

  it.each([
    ['nw', -400, -400, '40px', '40px'],
    ['ne', 400, -400, '64px', '40px'],
    ['sw', -400, 400, '40px', '64px'],
    ['se', 400, 400, '64px', '64px'],
  ] as const)(
    'keeps the opposite corner fixed when dragging %s past the edge',
    async (handle, x, y, left, top) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const box = wrapper.get<HTMLElement>('.crop-overlay').element
      await wrapper.get(`.resize-handle.${handle}`).trigger('mousedown', { clientX: 0, clientY: 0 })
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y }))
      await wrapper.vm.$nextTick()

      expect(box.style.left).toBe(left)
      expect(box.style.top).toBe(top)
      expect(box.style.width).toBe('216px')
      expect(box.style.height).toBe('216px')
    }
  )

  it('keeps the crop inside a tiny image when resizing and exporting', async () => {
    const { scale } = stubCanvas()
    const wrapper = createWrapper()
    await loadImage(wrapper, 32, 24)
    const box = wrapper.get<HTMLElement>('.crop-overlay').element
    const initialWidth = parseFloat(box.style.width)
    const handle = wrapper.get('.resize-handle.se').element
    dispatchTouchEvent(handle, 'touchstart', [{ clientX: 170, clientY: 170 }])
    dispatchTouchEvent(document, 'touchmove', [{ clientX: 160, clientY: 160 }])
    await wrapper.vm.$nextTick()
    expect(parseFloat(box.style.width)).toBeLessThanOrEqual(initialWidth)
    expect(parseFloat(box.style.width)).toBeGreaterThan(0)

    dispatchTouchEvent(document, 'touchmove', [{ clientX: 250, clientY: 250 }])
    dispatchTouchEvent(document, 'touchend', [])
    await wrapper.vm.$nextTick()
    expect(parseFloat(box.style.top) + parseFloat(box.style.height)).toBeCloseTo(172)
    expect(parseFloat(box.style.width)).toBeCloseTo(21.6)
    await wrapper.get('.cropper-footer button:last-child').trigger('click')
    expect(scale).toHaveBeenNthCalledWith(1, expect.closeTo(256 / 21.6), expect.closeTo(256 / 21.6))
  })

  it('shrinks when a corner is pulled inward with slight sideways drift', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const box = wrapper.get<HTMLElement>('.crop-overlay').element
    const initialWidth = parseFloat(box.style.width)
    await wrapper.get('.resize-handle.se').trigger('mousedown', { clientX: 250, clientY: 250 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 251, clientY: 210 }))
    await wrapper.vm.$nextTick()
    expect(parseFloat(box.style.width)).toBeLessThan(initialWidth)
  })

  it.each(['drag', 'resize'] as const)(
    'tracks only the finger that started the crop %s',
    async (gesture) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const box = wrapper.get<HTMLElement>('.crop-overlay').element
      const corner = wrapper.get('.resize-handle.se').element
      const moving = gesture === 'drag'
      const first = { identifier: 0, clientX: 100, clientY: 100 }
      const other = { identifier: 4, clientX: 230, clientY: 230 }
      const move = { ...first, clientX: 110, clientY: 110 }
      dispatchTouchEvent(moving ? box : corner, 'touchstart', [first])
      dispatchTouchEvent(moving ? corner : box, 'touchstart', [other, first])
      dispatchTouchEvent(document, 'touchmove', [other, move], move)
      await wrapper.vm.$nextTick()
      expect(box.style.left).toBe(moving ? '74px' : '64px')
      expect(box.style.width).toBe(moving ? '192px' : '202px')

      dispatchTouchEvent(document, 'touchend', [move], other)
      document.dispatchEvent(new MouseEvent('mouseup'))
      dispatchTouchEvent(document, 'touchmove', [{ ...first, clientX: 120, clientY: 120 }])
      await wrapper.vm.$nextTick()
      expect(box.style.left).toBe(moving ? '84px' : '64px')
      expect(box.style.width).toBe(moving ? '192px' : '212px')
    }
  )

  it('keeps dragging until the primary mouse button is released', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    await box.trigger('mousedown', { clientX: 0, buttons: 1 })
    document.dispatchEvent(new MouseEvent('mouseup', { button: 1, buttons: 1 }))
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, buttons: 1 }))
    await wrapper.vm.$nextTick()
    expect(box.element.style.left).toBe('84px')

    document.dispatchEvent(new MouseEvent('mouseup', { button: 0 }))
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 30 }))
    await wrapper.vm.$nextTick()
    expect(box.element.style.left).toBe('84px')
  })

  it('only drags with the primary mouse button and releases the box on window blur', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    const box = wrapper.get<HTMLElement>('.crop-overlay')
    const move = async (clientX: number) => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX }))
      await wrapper.vm.$nextTick()
    }
    await box.trigger('mousedown', { button: 2, clientX: 0 })
    await move(20)
    expect(box.element.style.left).toBe('64px')
    await box.trigger('mousedown', { clientX: 0 })
    dispatchTouchEvent(document, 'touchcancel', [])
    await move(10)
    expect(box.element.style.left).toBe('74px')
    window.dispatchEvent(new Event('blur'))
    await move(30)
    expect(box.element.style.left).toBe('74px')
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
