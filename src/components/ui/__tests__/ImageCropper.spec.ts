import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import ImageCropper from '../ImageCropper.vue'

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
        error: 'Something went wrong',
        loading: 'Loading...',
      },
      error: {
        mediaLoadFailed: 'Image failed to load',
      },
      profile: {
        circleShape: 'Circle',
        cropAvatar: 'Crop avatar',
        cropFailed: 'Could not crop. Try again.',
        cropHorizontalPosition: 'Horizontal position',
        cropVerticalPosition: 'Vertical position',
        cropSize: 'Crop size',
        rotate: 'Rotate',
        squareShape: 'Square',
        zoom: 'Zoom',
      },
    },
  },
})

const imageA = 'data:image/png;base64,AA=='
const imageB = 'data:image/png;base64,AQ=='

const observe = vi.fn()
const disconnect = vi.fn()
let notifyResize: (() => void) | undefined
vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver(callback: () => void) {
    notifyResize = callback
    return { observe, disconnect }
  },
}))

const canvasContext = {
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
const toBlob = vi.fn<(callback: BlobCallback, type?: string, quality?: number) => void>()
const pendingBlobs: BlobCallback[] = []
const wrappers: ReturnType<typeof createWrapper>[] = []

function createWrapper(): VueWrapper<InstanceType<typeof ImageCropper>> {
  const wrapper = mount(ImageCropper, {
    attachTo: document.body,
    props: { imageSrc: imageA },
    global: {
      plugins: [i18n],
      stubs: {
        AnimatedIcon: { template: '<span aria-hidden="true" />' },
        ControlButton: { template: '<button><slot name="start" /><slot /></button>' },
      },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function confirmButton(wrapper: ReturnType<typeof createWrapper>) {
  return wrapper.get<HTMLButtonElement>('.cropper-footer button:last-child')
}

async function loadImage(
  wrapper: ReturnType<typeof createWrapper>,
  { width = 800, height = 600, containerWidth = 400, containerHeight = 300 } = {}
) {
  const image = wrapper.get<HTMLImageElement>('img')
  Object.defineProperties(image.element, {
    naturalWidth: { configurable: true, value: width },
    naturalHeight: { configurable: true, value: height },
    complete: { configurable: true, value: true },
  })
  vi.spyOn(wrapper.get('.crop-container').element, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, containerWidth, containerHeight)
  )
  await image.trigger('load')
  return image.element
}

const cropChanges = [
  'shape',
  'zoom',
  'rotation',
  'reset',
  'drag',
  'resize',
  'output size',
  'horizontal position',
  'vertical position',
  'crop size',
] as const

async function changeCrop(
  wrapper: ReturnType<typeof createWrapper>,
  change: (typeof cropChanges)[number]
) {
  if (change === 'shape') {
    await wrapper.get('.shape-selector button:last-child').trigger('click')
  } else if (change === 'zoom') {
    await wrapper.get('input[aria-label="Zoom"]').setValue('2')
  } else if (change === 'rotation') {
    await wrapper.get('input[aria-label="Rotate"]').setValue('30')
  } else if (change === 'reset') {
    await wrapper.get('.control-actions button').trigger('click')
  } else if (change === 'output size') {
    await wrapper.setProps({ outputSize: 128 })
  } else if (change === 'horizontal position') {
    await wrapper.get('input[aria-label="Horizontal position"]').setValue('75')
  } else if (change === 'vertical position') {
    await wrapper.get('input[aria-label="Vertical position"]').setValue('75')
  } else if (change === 'crop size') {
    await wrapper.get('input[aria-label="Crop size"]').setValue('75')
  } else {
    const target = change === 'drag' ? '.crop-overlay' : '.resize-handle.se'
    await wrapper.get(target).trigger('mousedown', { clientX: 200, clientY: 150 })
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 220, clientY: 170 }))
    document.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()
  }
}

describe('ImageCropper', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    notifyResize = undefined
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      return window.setTimeout(() => callback(performance.now()), 16)
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    vi.stubGlobal('scrollTo', vi.fn())
    pendingBlobs.length = 0
    toBlob.mockImplementation((callback) => {
      pendingBlobs.push(callback)
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      canvasContext as unknown as CanvasRenderingContext2D
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(toBlob)
  })

  afterEach(async () => {
    for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
    await vi.runAllTimersAsync()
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

  it('disables confirmation until the initial image has loaded', async () => {
    const wrapper = createWrapper()

    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await confirmButton(wrapper).trigger('click')

    expect(canvasContext.drawImage).not.toHaveBeenCalled()
    expect(toBlob).not.toHaveBeenCalled()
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
      expect(confirmButton(wrapper).element.disabled).toBe(false)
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

  describe('native crop adjustment controls', () => {
    const labels = ['Horizontal position', 'Vertical position', 'Crop size'] as const

    it('labels native sliders and disables them until an image is ready', async () => {
      const wrapper = createWrapper()
      for (const label of labels) {
        const input = wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`)
        expect(input.attributes()).toMatchObject({ type: 'range', min: '0', max: '100', step: '1' })
        expect(input.element.labels?.[0]?.textContent).toContain(label)
        expect(input.element.disabled).toBe(true)
      }

      await loadImage(wrapper)
      for (const label of labels) {
        expect(wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`).element.disabled).toBe(
          false
        )
      }
      expect(
        wrapper.get<HTMLInputElement>('input[aria-label="Horizontal position"]').element.value
      ).toBe('50')
      expect(
        wrapper.get<HTMLInputElement>('input[aria-label="Vertical position"]').element.value
      ).toBe('50')
      expect(wrapper.get<HTMLInputElement>('input[aria-label="Crop size"]').element.value).toBe(
        '60'
      )
      expect(wrapper.get('input[aria-label="Crop size"]').attributes('aria-valuetext')).toBe('67%')
    })

    it.each([
      { x: '0', y: '0', left: 0, top: 0 },
      { x: '100', y: '100', left: 200, top: 100 },
      { x: '25', y: '75', left: 50, top: 75 },
    ])('selects and exports the region at ($x%, $y%)', async ({ x, y, left, top }) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await wrapper.get('input[aria-label="Horizontal position"]').setValue(x)
      await wrapper.get('input[aria-label="Vertical position"]').setValue(y)

      const overlay = wrapper.get<HTMLElement>('.crop-overlay').element
      expect(overlay.style.left).toBe(`${left}px`)
      expect(overlay.style.top).toBe(`${top}px`)
      await confirmButton(wrapper).trigger('click')
      expect(canvasContext.translate).toHaveBeenNthCalledWith(1, -left, -top)
    })

    it('uses the same minimum and maximum crop size as dragging and clamps the position', async () => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await wrapper.get('input[aria-label="Crop size"]').setValue('0')
      const overlay = wrapper.get<HTMLElement>('.crop-overlay').element
      expect(overlay.style.width).toBe('50px')
      await wrapper.get('input[aria-label="Horizontal position"]').setValue('100')
      await wrapper.get('input[aria-label="Vertical position"]').setValue('100')
      await wrapper.get('input[aria-label="Crop size"]').setValue('100')

      expect(overlay.style.width).toBe('300px')
      expect(overlay.style.left).toBe('100px')
      expect(overlay.style.top).toBe('0px')
      expect(
        wrapper.get<HTMLInputElement>('input[aria-label="Vertical position"]').element.disabled
      ).toBe(true)
      await confirmButton(wrapper).trigger('click')
      expect(canvasContext.scale).toHaveBeenNthCalledWith(1, 256 / 300, 256 / 300)
      expect(canvasContext.translate).toHaveBeenNthCalledWith(1, -100, -0)
    })

    it('updates all three slider values after dragging and resizing the crop', async () => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await changeCrop(wrapper, 'drag')
      expect(
        wrapper.get<HTMLInputElement>('input[aria-label="Horizontal position"]').element.value
      ).toBe('60')
      expect(
        wrapper.get<HTMLInputElement>('input[aria-label="Vertical position"]').element.value
      ).toBe('70')
      await wrapper.get('.resize-handle.se').trigger('mousedown', { clientX: 200, clientY: 150 })
      document.dispatchEvent(
        new MouseEvent('mousemove', { buttons: 1, clientX: 150, clientY: 150 })
      )
      document.dispatchEvent(new MouseEvent('mouseup'))
      await nextTick()

      expect(wrapper.get<HTMLInputElement>('input[aria-label="Crop size"]').element.value).toBe(
        '40'
      )
      expect(
        Number(
          wrapper.get<HTMLInputElement>('input[aria-label="Horizontal position"]').element.value
        )
      ).toBeCloseTo(48)
      expect(
        Number(wrapper.get<HTMLInputElement>('input[aria-label="Vertical position"]').element.value)
      ).toBeCloseTo((70 / 150) * 100)
    })

    it('keeps the same selectable image region when a smaller viewport scales the crop', async () => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await wrapper.get('input[aria-label="Crop size"]').setValue('0')
      await wrapper.get('input[aria-label="Horizontal position"]').setValue('100')
      await wrapper.get('input[aria-label="Vertical position"]').setValue('100')
      vi.spyOn(wrapper.get('.crop-container').element, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 200, 150)
      )
      notifyResize?.()
      await nextTick()

      const overlay = wrapper.get<HTMLElement>('.crop-overlay').element
      expect(overlay.style.width).toBe('25px')
      expect(wrapper.get<HTMLInputElement>('input[aria-label="Crop size"]').element.value).toBe('0')
      await wrapper.get('input[aria-label="Crop size"]').setValue('50')
      await wrapper.get('input[aria-label="Crop size"]').setValue('0')
      expect(overlay.style.width).toBe('25px')
      await wrapper.get('.resize-handle.se').trigger('mousedown', { clientX: 100, clientY: 100 })
      document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 0, clientY: 0 }))
      document.dispatchEvent(new MouseEvent('mouseup'))
      await nextTick()
      expect(overlay.style.width).toBe('25px')
      await confirmButton(wrapper).trigger('click')
      expect(canvasContext.scale).toHaveBeenNthCalledWith(1, 256 / 25, 256 / 25)
    })

    it.each([
      { width: 32, height: 24, size: 24 },
      { width: 24, height: 32, size: 24 },
      { width: 80, height: 60, size: 50 },
    ])(
      'starts a $width by $height image within the existing size bounds',
      async ({ width, height, size }) => {
        const wrapper = createWrapper()
        await loadImage(wrapper, { width, height })
        const overlay = wrapper.get<HTMLElement>('.crop-overlay').element
        expect(overlay.style.width).toBe(`${size}px`)
        expect(
          wrapper.get<HTMLInputElement>('input[aria-label="Crop size"]').element.disabled
        ).toBe(Math.min(width, height) <= 50)
        await wrapper.get('input[aria-label="Horizontal position"]').setValue('100')
        await wrapper.get('input[aria-label="Vertical position"]').setValue('100')
        const left = (400 - width) / 2 + width - size
        const top = (300 - height) / 2 + height - size
        expect(overlay.style.left).toBe(`${left}px`)
        expect(overlay.style.top).toBe(`${top}px`)
        await confirmButton(wrapper).trigger('click')
        expect(canvasContext.translate).toHaveBeenNthCalledWith(1, -left, -top)
      }
    )

    it('disables adjustment after a source change or error and resets values for the new image', async () => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await wrapper.get('input[aria-label="Horizontal position"]').setValue('100')
      await wrapper.setProps({ imageSrc: imageB })
      for (const label of labels) {
        expect(wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`).element.disabled).toBe(
          true
        )
      }
      await loadImage(wrapper)
      expect(
        wrapper.get<HTMLInputElement>('input[aria-label="Horizontal position"]').element.value
      ).toBe('50')
      await wrapper.get('img').trigger('error')
      for (const label of labels) {
        expect(wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`).element.disabled).toBe(
          true
        )
      }
    })

    it.each(labels)('ends an old pointer gesture when changing %s', async (label) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await wrapper.get('.crop-overlay').trigger('mousedown', { clientX: 200, clientY: 150 })
      await wrapper.get(`input[aria-label="${label}"]`).setValue('75')
      const selected = wrapper.get('.crop-overlay').attributes('style')
      document.dispatchEvent(
        new MouseEvent('mousemove', { buttons: 1, clientX: 220, clientY: 170 })
      )
      await nextTick()
      expect(wrapper.get('.crop-overlay').attributes('style')).toBe(selected)
    })
  })

  it('waits for the replacement image to load before exporting its current dimensions', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    expect(confirmButton(wrapper).element.disabled).toBe(false)

    await wrapper.setProps({ imageSrc: imageB })

    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await confirmButton(wrapper).trigger('click')
    expect(toBlob).not.toHaveBeenCalled()

    const image = await loadImage(wrapper, { width: 200, height: 100 })
    await confirmButton(wrapper).trigger('click')

    expect(canvasContext.drawImage).toHaveBeenCalledExactlyOnceWith(image, -100, -50, 200, 100)
    expect(toBlob).toHaveBeenCalledOnce()
  })

  it('does not mark a replacement image ready when the previous image fires a late load', async () => {
    const wrapper = createWrapper()
    const previousImage = await loadImage(wrapper)

    await wrapper.setProps({ imageSrc: imageB })
    previousImage.dispatchEvent(new Event('load'))
    await nextTick()

    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await confirmButton(wrapper).trigger('click')
    expect(toBlob).not.toHaveBeenCalled()

    await loadImage(wrapper, { width: 200, height: 100 })
    expect(confirmButton(wrapper).element.disabled).toBe(false)
  })

  it.each([
    { name: 'natural width', width: 0 },
    { name: 'natural height', height: 0 },
    { name: 'container width', containerWidth: 0 },
    { name: 'container height', containerHeight: 0 },
  ])('does not export when $name is zero', async (dimensions) => {
    const wrapper = createWrapper()
    await loadImage(wrapper, dimensions)

    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await confirmButton(wrapper).trigger('click')

    expect(canvasContext.drawImage).not.toHaveBeenCalled()
    expect(toBlob).not.toHaveBeenCalled()
  })

  it('keeps the selected image region through container resizing and stops the old drag', async () => {
    const wrapper = createWrapper()
    const image = await loadImage(wrapper)
    const container = wrapper.get('.crop-container').element
    const overlay = wrapper.get<HTMLElement>('.crop-overlay')
    await overlay.trigger('mousedown', { clientX: 100, clientY: 50 })
    notifyResize?.()
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 140, clientY: 70 }))
    vi.mocked(container.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 200, 300))
    notifyResize?.()
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 200, clientY: 100 }))
    await nextTick()

    expect(overlay.element.style.left).toBe('70px')
    expect(overlay.element.style.top).toBe('110px')
    expect(overlay.element.style.width).toBe('100px')
    await confirmButton(wrapper).trigger('click')
    expect(canvasContext.scale).toHaveBeenNthCalledWith(1, 2.56, 2.56)
    expect(canvasContext.translate).toHaveBeenNthCalledWith(1, -70, -110)
    expect(canvasContext.translate).toHaveBeenNthCalledWith(2, 100, 150)
    expect(canvasContext.drawImage).toHaveBeenCalledExactlyOnceWith(image, -100, -75, 200, 150)
    expect(observe).toHaveBeenCalledWith(container)
    wrapper.unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('waits for a visible container and never restores an unloaded or failed image on resize', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper, { containerWidth: 0 })
    const container = wrapper.get('.crop-container').element
    vi.mocked(container.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 400, 300))
    notifyResize?.()
    await nextTick()
    expect(confirmButton(wrapper).element.disabled).toBe(false)

    await wrapper.setProps({ imageSrc: imageB })
    notifyResize?.()
    await nextTick()
    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await loadImage(wrapper)
    await wrapper.get('img').trigger('error')
    notifyResize?.()
    await nextTick()
    expect(confirmButton(wrapper).element.disabled).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('invalidates a pending export when its container becomes hidden and allows a visible retry', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await confirmButton(wrapper).trigger('click')
    const measure = vi.mocked(wrapper.get('.crop-container').element.getBoundingClientRect)

    measure.mockReturnValue(new DOMRect(0, 0, 0, 0))
    notifyResize?.()
    pendingBlobs[0]?.(new Blob(['hidden crop'], { type: 'image/png' }))
    await nextTick()
    expect(wrapper.emitted('crop')).toBeUndefined()
    expect(confirmButton(wrapper).element.disabled).toBe(true)

    measure.mockReturnValue(new DOMRect(0, 0, 400, 300))
    notifyResize?.()
    await nextTick()
    expect(confirmButton(wrapper).element.disabled).toBe(false)
    await confirmButton(wrapper).trigger('click')
    const current = new Blob(['visible crop'], { type: 'image/png' })
    pendingBlobs[1]?.(current)
    await nextTick()
    expect(wrapper.emitted('crop')).toEqual([[current]])
  })

  it('exports a loaded image at the requested output size and emits the encoded PNG', async () => {
    const wrapper = createWrapper()
    await wrapper.setProps({ outputSize: 128 })
    const image = await loadImage(wrapper)

    await confirmButton(wrapper).trigger('click')

    expect(canvasContext.drawImage).toHaveBeenCalledExactlyOnceWith(image, -200, -150, 400, 300)
    expect(toBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 'image/png', 0.95)
    const canvas = vi.mocked(HTMLCanvasElement.prototype.toBlob).mock.contexts[0]
    expect(canvas).toMatchObject({ width: 128, height: 128 })
    expect(wrapper.emitted('crop')).toBeUndefined()

    const blob = new Blob(['cropped image'], { type: 'image/png' })
    pendingBlobs[0]?.(blob)
    await nextTick()

    expect(wrapper.emitted('crop')).toEqual([[blob]])
  })

  describe.each(['mouse', 'touch'] as const)('%s corner resizing', (input) => {
    it.each([
      { handle: 'se', dx: -40, dy: 1, left: 100, top: 50, size: 160 },
      { handle: 'sw', dx: 40, dy: 1, left: 140, top: 50, size: 160 },
      { handle: 'ne', dx: -40, dy: -1, left: 100, top: 90, size: 160 },
      { handle: 'nw', dx: 40, dy: -1, left: 140, top: 90, size: 160 },
      { handle: 'se', dx: 1, dy: -40, left: 100, top: 50, size: 160 },
      { handle: 'sw', dx: -1, dy: -40, left: 140, top: 50, size: 160 },
      { handle: 'ne', dx: 1, dy: 40, left: 100, top: 90, size: 160 },
      { handle: 'nw', dx: -1, dy: 40, left: 140, top: 90, size: 160 },
      { handle: 'se', dx: 40, dy: -1, left: 100, top: 50, size: 240 },
      { handle: 'se', dx: -1, dy: 40, left: 100, top: 50, size: 240 },
      { handle: 'se', dx: 40, dy: -40, left: 100, top: 50, size: 240 },
      { handle: 'se', dx: -40, dy: 40, left: 100, top: 50, size: 240 },
      { handle: 'nw', dx: -400, dy: 1, left: 0, top: 0, size: 300 },
      { handle: 'se', dx: 1, dy: -400, left: 100, top: 50, size: 50 },
    ])(
      'resizes $handle by ($dx, $dy) to $size pixels and exports the selected region',
      async ({ handle, dx, dy, left, top, size }) => {
        const wrapper = createWrapper()
        await loadImage(wrapper)
        const corner = wrapper.get(`.resize-handle.${handle}`)
        const start = { clientX: 200, clientY: 150 }
        const end = { clientX: start.clientX + dx, clientY: start.clientY + dy }

        if (input === 'mouse') {
          await corner.trigger('mousedown', start)
          document.dispatchEvent(new MouseEvent('mousemove', { ...end, buttons: 1 }))
          document.dispatchEvent(new MouseEvent('mouseup'))
        } else {
          const container = wrapper.get('.crop-container')
          await corner.trigger('touchstart', { touches: [{ identifier: 1, ...start }] })
          await container.trigger('touchmove', { touches: [{ identifier: 1, ...end }] })
          await container.trigger('touchend', { touches: [] })
        }
        await nextTick()

        const overlay = wrapper.get<HTMLElement>('.crop-overlay').element
        expect(overlay.style.left).toBe(`${left}px`)
        expect(overlay.style.top).toBe(`${top}px`)
        expect(overlay.style.width).toBe(`${size}px`)
        expect(overlay.style.height).toBe(`${size}px`)
        await confirmButton(wrapper).trigger('click')
        expect(canvasContext.scale).toHaveBeenNthCalledWith(1, 256 / size, 256 / size)
        expect(canvasContext.translate).toHaveBeenNthCalledWith(1, -left, -top)
      }
    )
  })

  it.each([
    { width: 32, height: 32 },
    { width: 64, height: 24 },
    { width: 24, height: 64 },
  ])('keeps a resized crop inside a $width by $height image', async ({ width, height }) => {
    const wrapper = createWrapper()
    const image = await loadImage(wrapper, { width, height })
    await wrapper.get('.resize-handle.se').trigger('mousedown', { clientX: 100, clientY: 100 })
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 101, clientY: 101 }))
    document.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()

    const overlay = wrapper.get<HTMLElement>('.crop-overlay').element
    const cropSize = Math.min(width, height)
    const offsetX = (400 - width) / 2
    const offsetY = (300 - height) / 2
    const left = Number.parseFloat(overlay.style.left)
    const top = Number.parseFloat(overlay.style.top)
    expect(Number.parseFloat(overlay.style.width)).toBe(cropSize)
    expect(Number.parseFloat(overlay.style.height)).toBe(cropSize)
    expect(left).toBeGreaterThanOrEqual(offsetX)
    expect(top).toBeGreaterThanOrEqual(offsetY)
    expect(left + cropSize).toBeLessThanOrEqual(offsetX + width)
    expect(top + cropSize).toBeLessThanOrEqual(offsetY + height)

    await confirmButton(wrapper).trigger('click')

    expect(canvasContext.scale).toHaveBeenNthCalledWith(1, 256 / cropSize, 256 / cropSize)
    expect(canvasContext.drawImage).toHaveBeenCalledExactlyOnceWith(
      image,
      -width / 2,
      -height / 2,
      width,
      height
    )
  })

  it('keeps the minimum crop size at 50 pixels for a larger image', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await wrapper.get('.resize-handle.se').trigger('mousedown', { clientX: 300, clientY: 300 })
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()

    const overlay = wrapper.get<HTMLElement>('.crop-overlay').element
    expect(overlay.style.width).toBe('50px')
    expect(overlay.style.height).toBe('50px')
  })

  describe.each([
    { gesture: 'dragging', selector: '.crop-overlay' },
    { gesture: 'resizing', selector: '.resize-handle.se' },
  ])('interrupted $gesture', ({ selector }) => {
    it.each([
      { button: 1, buttons: 4 },
      { button: 2, buttons: 2 },
    ])(
      'does not start with mouse button $button and accepts a later primary press',
      async ({ button, buttons }) => {
        const wrapper = createWrapper()
        await loadImage(wrapper)
        const overlay = wrapper.get<HTMLElement>('.crop-overlay')
        const initialStyle = overlay.attributes('style')
        await wrapper
          .get(selector)
          .trigger('mousedown', { button, buttons, clientX: 200, clientY: 150 })
        document.dispatchEvent(new MouseEvent('mousemove', { buttons, clientX: 220, clientY: 160 }))
        await nextTick()

        expect(overlay.attributes('style')).toBe(initialStyle)
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 1, clientX: 230, clientY: 170 })
        )
        await nextTick()
        expect(overlay.attributes('style')).toBe(initialStyle)

        await wrapper
          .get(selector)
          .trigger('mousedown', { button: 0, buttons: 1, clientX: 200, clientY: 150 })
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 3, clientX: 210, clientY: 155 })
        )
        await nextTick()
        const isDrag = selector === '.crop-overlay'
        expect(overlay.element.style.left).toBe(isDrag ? '110px' : '100px')
        expect(overlay.element.style.top).toBe(isDrag ? '55px' : '50px')
        expect(overlay.element.style.width).toBe(isDrag ? '200px' : '210px')
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 5, clientX: 220, clientY: 160 })
        )
        await nextTick()
        expect(overlay.element.style.left).toBe(isDrag ? '120px' : '100px')
        expect(overlay.element.style.top).toBe(isDrag ? '60px' : '50px')
        expect(overlay.element.style.width).toBe(isDrag ? '200px' : '220px')
        document.dispatchEvent(new MouseEvent('mouseup', { button: 0 }))
      }
    )

    it.each([0, 2, 4])(
      'stops when mouse buttons are %i until a new primary press',
      async (buttons) => {
        const wrapper = createWrapper()
        await loadImage(wrapper)
        const overlay = wrapper.get<HTMLElement>('.crop-overlay')
        const initialStyle = overlay.attributes('style')
        await wrapper
          .get(selector)
          .trigger('mousedown', { button: 0, buttons: 1, clientX: 200, clientY: 150 })
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 1, clientX: 210, clientY: 155 })
        )
        await nextTick()
        const lastValidStyle = overlay.attributes('style')
        expect(lastValidStyle).not.toBe(initialStyle)

        document.dispatchEvent(new MouseEvent('mousemove', { buttons, clientX: 225, clientY: 165 }))
        await nextTick()
        expect(overlay.attributes('style')).toBe(lastValidStyle)
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 1, clientX: 230, clientY: 170 })
        )
        await nextTick()
        expect(overlay.attributes('style')).toBe(lastValidStyle)

        await wrapper
          .get(selector)
          .trigger('mousedown', { button: 0, buttons: 1, clientX: 200, clientY: 150 })
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 3, clientX: 205, clientY: 153 })
        )
        await nextTick()
        const isDrag = selector === '.crop-overlay'
        expect(overlay.element.style.left).toBe(isDrag ? '115px' : '100px')
        expect(overlay.element.style.top).toBe(isDrag ? '58px' : '50px')
        expect(overlay.element.style.width).toBe(isDrag ? '200px' : '215px')
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 5, clientX: 210, clientY: 156 })
        )
        await nextTick()
        expect(overlay.element.style.left).toBe(isDrag ? '120px' : '100px')
        expect(overlay.element.style.top).toBe(isDrag ? '61px' : '50px')
        expect(overlay.element.style.width).toBe(isDrag ? '200px' : '220px')
        document.dispatchEvent(new MouseEvent('mouseup', { button: 0 }))
      }
    )

    it.each(['touchend', 'touchcancel'])('ignores a second touch through %s', async (end) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const container = wrapper.get('.crop-container')
      const overlay = wrapper.get('.crop-overlay')
      const first = { identifier: 0, clientX: 100, clientY: 100 }
      const second = { identifier: 4, clientX: 180, clientY: 180 }
      await wrapper.get(selector).trigger('touchstart', { touches: [first] })
      const initial = overlay.attributes('style')
      await wrapper.get(selector).trigger('touchstart', { touches: [first, second] })
      await container.trigger('touchmove', { touches: [second, first] })
      expect(overlay.attributes('style')).toBe(initial)

      await container.trigger(end, { touches: [first], changedTouches: [second] })
      await container.trigger('touchmove', { touches: [{ ...first, clientX: 120 }] })
      expect(overlay.attributes('style')).not.toBe(initial)
    })

    it('stops when the initiating finger lifts even with another touch remaining', async () => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const container = wrapper.get('.crop-container')
      const overlay = wrapper.get('.crop-overlay')
      const first = { identifier: 1, clientX: 100, clientY: 100 }
      const second = { identifier: 2, clientX: 150, clientY: 150 }
      await wrapper.get(selector).trigger('touchstart', { touches: [first] })
      const initial = overlay.attributes('style')
      await container.trigger('touchend', { touches: [second], changedTouches: [first] })
      await container.trigger('touchmove', { touches: [second] })
      expect(overlay.attributes('style')).toBe(initial)
    })

    it('stops after touch cancellation and accepts a new touch gesture', async () => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const container = wrapper.get('.crop-container')
      const overlay = wrapper.get('.crop-overlay')

      await wrapper.get(selector).trigger('touchstart', {
        touches: [{ identifier: 1, clientX: 100, clientY: 100 }],
      })
      const initialStyle = overlay.attributes('style')
      await container.trigger('touchmove', {
        touches: [{ identifier: 1, clientX: 120, clientY: 120 }],
      })
      const interruptedStyle = overlay.attributes('style')
      expect(interruptedStyle).not.toBe(initialStyle)

      await container.trigger('touchcancel', { touches: [] })
      await container.trigger('touchmove', {
        touches: [{ identifier: 1, clientX: 160, clientY: 160 }],
      })
      expect(overlay.attributes('style')).toBe(interruptedStyle)

      await wrapper.get(selector).trigger('touchstart', {
        touches: [{ identifier: 2, clientX: 100, clientY: 100 }],
      })
      await container.trigger('touchmove', {
        touches: [{ identifier: 2, clientX: 110, clientY: 110 }],
      })
      await container.trigger('touchend', { touches: [] })
      expect(overlay.attributes('style')).not.toBe(interruptedStyle)
    })

    it('stops after the window loses focus and accepts a new mouse gesture', async () => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const container = wrapper.get('.crop-container')
      const overlay = wrapper.get('.crop-overlay')

      await wrapper.get(selector).trigger('mousedown', { clientX: 100, clientY: 100 })
      const initialStyle = overlay.attributes('style')
      await container.trigger('mousemove', { buttons: 1, clientX: 120, clientY: 120 })
      const interruptedStyle = overlay.attributes('style')
      expect(interruptedStyle).not.toBe(initialStyle)

      window.dispatchEvent(new Event('blur'))
      await container.trigger('mousemove', { buttons: 1, clientX: 160, clientY: 160 })
      expect(overlay.attributes('style')).toBe(interruptedStyle)

      await wrapper.get(selector).trigger('mousedown', { clientX: 100, clientY: 100 })
      await container.trigger('mousemove', { buttons: 1, clientX: 110, clientY: 110 })
      await container.trigger('mouseup')
      expect(overlay.attributes('style')).not.toBe(interruptedStyle)
    })
  })

  it('shows a visible load error and prevents exporting the failed image', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await wrapper.get('img').trigger('error')

    const error = wrapper.get('[role="alert"]')
    expect(error.isVisible()).toBe(true)
    expect(error.text().trim()).not.toBe('')
    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await confirmButton(wrapper).trigger('click')
    expect(toBlob).not.toHaveBeenCalled()
  })

  it('ignores a previous image result without ending the replacement image export', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await confirmButton(wrapper).trigger('click')

    await wrapper.setProps({ imageSrc: imageB })
    await loadImage(wrapper, { width: 200, height: 100 })
    expect(confirmButton(wrapper).element.disabled).toBe(false)
    await confirmButton(wrapper).trigger('click')
    expect(toBlob).toHaveBeenCalledTimes(2)
    expect(confirmButton(wrapper).element.disabled).toBe(true)

    pendingBlobs[0]?.(new Blob(['old image'], { type: 'image/png' }))
    await nextTick()

    expect(wrapper.emitted('crop')).toBeUndefined()
    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await confirmButton(wrapper).trigger('click')
    expect(toBlob).toHaveBeenCalledTimes(2)

    const currentBlob = new Blob(['new image'], { type: 'image/png' })
    pendingBlobs[1]?.(currentBlob)
    await nextTick()

    expect(wrapper.emitted('crop')).toEqual([[currentBlob]])
  })

  it('invalidates an encoding result when canceled before the parent unmounts it', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await confirmButton(wrapper).trigger('click')
    await wrapper.get('.cropper-footer button:first-child').trigger('click')

    expect(wrapper.emitted('cancel')).toHaveLength(1)
    pendingBlobs[0]?.(new Blob(['canceled image'], { type: 'image/png' }))
    await nextTick()

    expect(wrapper.emitted('crop')).toBeUndefined()
  })

  it.each(cropChanges)(
    'invalidates an encoded result after a %s change and accepts a new crop',
    async (change) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      if (change === 'reset') {
        await wrapper.get('input[aria-label="Zoom"]').setValue('2')
        await wrapper.get('input[aria-label="Rotate"]').setValue('30')
      }
      await confirmButton(wrapper).trigger('click')
      expect(confirmButton(wrapper).element.disabled).toBe(true)

      await changeCrop(wrapper, change)

      expect(confirmButton(wrapper).element.disabled).toBe(false)
      pendingBlobs[0]?.(new Blob(['obsolete crop'], { type: 'image/png' }))
      await nextTick()
      expect(wrapper.emitted('crop')).toBeUndefined()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)

      await confirmButton(wrapper).trigger('click')
      expect(toBlob).toHaveBeenCalledTimes(2)
      expect(confirmButton(wrapper).element.disabled).toBe(true)
      const expectedOutputSize = change === 'output size' ? 128 : 256
      expect(vi.mocked(HTMLCanvasElement.prototype.toBlob).mock.contexts[1]).toMatchObject({
        width: expectedOutputSize,
        height: expectedOutputSize,
      })
      const currentBlob = new Blob(['updated crop'], { type: 'image/png' })
      pendingBlobs[1]?.(currentBlob)
      await nextTick()

      expect(wrapper.emitted('crop')).toEqual([[currentBlob]])
      expect(confirmButton(wrapper).element.disabled).toBe(false)
    }
  )

  it.each(['success', 'empty result'])(
    'keeps a newer crop pending when the obsolete crop returns %s',
    async (result) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await confirmButton(wrapper).trigger('click')
      await changeCrop(wrapper, 'zoom')
      await confirmButton(wrapper).trigger('click')
      expect(toBlob).toHaveBeenCalledTimes(2)

      pendingBlobs[0]?.(
        result === 'success' ? new Blob(['obsolete crop'], { type: 'image/png' }) : null
      )
      await nextTick()

      expect(wrapper.emitted('crop')).toBeUndefined()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(confirmButton(wrapper).element.disabled).toBe(true)
      await confirmButton(wrapper).trigger('click')
      expect(toBlob).toHaveBeenCalledTimes(2)

      const currentBlob = new Blob(['current crop'], { type: 'image/png' })
      pendingBlobs[1]?.(currentBlob)
      await nextTick()

      expect(wrapper.emitted('crop')).toEqual([[currentBlob]])
      expect(confirmButton(wrapper).element.disabled).toBe(false)
    }
  )

  it('invalidates the pending result in the same turn as a shape click before the DOM updates', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await confirmButton(wrapper).trigger('click')

    wrapper.get<HTMLButtonElement>('.shape-selector button:last-child').element.click()
    pendingBlobs[0]?.(new Blob(['obsolete circular crop'], { type: 'image/png' }))
    expect(wrapper.emitted('crop')).toBeUndefined()
    await nextTick()

    expect(wrapper.get('.crop-overlay').classes()).not.toContain('circular')
    expect(confirmButton(wrapper).element.disabled).toBe(false)
    await confirmButton(wrapper).trigger('click')
    const currentBlob = new Blob(['square crop'], { type: 'image/png' })
    pendingBlobs[1]?.(currentBlob)
    await nextTick()
    expect(wrapper.emitted('crop')).toEqual([[currentBlob]])
  })

  it.each(['shape', 'zoom', 'reset', 'resize'])(
    'keeps the current encoding when a %s interaction changes no value',
    async (change) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      await confirmButton(wrapper).trigger('click')

      if (change === 'shape') {
        await wrapper.get('.shape-selector button:first-child').trigger('click')
      } else if (change === 'zoom') {
        await wrapper.get('input[aria-label="Zoom"]').setValue('1')
      } else if (change === 'reset') {
        await wrapper.get('.control-actions button').trigger('click')
      } else {
        await wrapper.get('.resize-handle.se').trigger('mousedown', { clientX: 200, clientY: 150 })
        document.dispatchEvent(
          new MouseEvent('mousemove', { buttons: 1, clientX: 200, clientY: 150 })
        )
        document.dispatchEvent(new MouseEvent('mouseup'))
        await nextTick()
      }

      expect(confirmButton(wrapper).element.disabled).toBe(true)
      await confirmButton(wrapper).trigger('click')
      expect(toBlob).toHaveBeenCalledOnce()
      const blob = new Blob(['unchanged crop'], { type: 'image/png' })
      pendingBlobs[0]?.(blob)
      await nextTick()

      expect(wrapper.emitted('crop')).toEqual([[blob]])
      expect(confirmButton(wrapper).element.disabled).toBe(false)
    }
  )

  it('starts only one encoding task while confirmation is pending', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)

    await confirmButton(wrapper).trigger('click')
    expect(confirmButton(wrapper).element.disabled).toBe(true)
    await confirmButton(wrapper).trigger('click')
    await confirmButton(wrapper).trigger('click')

    expect(toBlob).toHaveBeenCalledOnce()
  })

  it.each(['context', 'draw', 'encode', 'empty result'])(
    'shows a recoverable error after a failed crop (%s)',
    async (stage) => {
      const wrapper = createWrapper()
      await loadImage(wrapper)
      const fail = () => {
        throw new DOMException('Canvas unavailable')
      }
      if (stage === 'context')
        vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null)
      if (stage === 'draw') canvasContext.drawImage.mockImplementationOnce(fail)
      if (stage === 'encode') toBlob.mockImplementationOnce(fail)
      await confirmButton(wrapper).trigger('click')
      if (stage === 'empty result') pendingBlobs.shift()?.(null)
      await nextTick()

      expect(wrapper.emitted('crop')).toBeUndefined()
      expect(wrapper.get('[role="alert"]').text()).toBe('Could not crop. Try again.')
      expect(wrapper.get('.crop-overlay').isVisible()).toBe(true)
      expect(confirmButton(wrapper).element.disabled).toBe(false)
      await confirmButton(wrapper).trigger('click')
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(pendingBlobs).toHaveLength(1)

      const blob = new Blob(['retry image'], { type: 'image/png' })
      pendingBlobs[0]?.(blob)
      await nextTick()
      expect(wrapper.emitted('crop')).toEqual([[blob]])
    }
  )

  it('clears an export error when the source changes', async () => {
    const wrapper = createWrapper()
    await loadImage(wrapper)
    await confirmButton(wrapper).trigger('click')
    pendingBlobs[0]?.(null)
    await nextTick()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    await wrapper.setProps({ imageSrc: imageB })
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(confirmButton(wrapper).element.disabled).toBe(true)
  })
})
