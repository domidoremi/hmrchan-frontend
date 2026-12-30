import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { h, KeepAlive, nextTick, ref } from 'vue'
import ThumbnailImage from '../ThumbnailImage.vue'

enableAutoUnmount(afterEach)

describe('ThumbnailImage', () => {
  it('retries a failed responsive derivative at the requested quality before showing fallback', async () => {
    const wrapper = mount(ThumbnailImage, {
      props: {
        src: '/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=original',
        size: 'medium',
        responsive: true,
      },
      slots: { fallback: '<span>unavailable</span>' },
    })
    const derivative = wrapper.get<HTMLImageElement>('img').element
    Object.defineProperty(derivative, 'currentSrc', {
      configurable: true,
      value: derivative.src.replace('size=medium', 'size=small'),
    })
    await wrapper.get('img').trigger('error')
    const retry = wrapper.get<HTMLImageElement>('img')
    expect(retry.element).not.toBe(derivative)
    expect(retry.attributes('src')).toContain('size=medium')
    expect(retry.attributes('srcset')).toBeUndefined()
    derivative.dispatchEvent(new Event('error'))
    await nextTick()
    expect(wrapper.get('img').element).toBe(retry.element)
    await retry.trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toBe('unavailable')
  })

  it('renders normalized thumbnail src and responsive srcset when requested', () => {
    const wrapper = mount(ThumbnailImage, {
      attrs: {
        class: 'thumb-img',
        width: '80',
        height: '80',
      },
      props: {
        src: '/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=original',
        alt: 'Thumb',
        size: 'medium',
        responsive: true,
        sizes: '50vw',
      },
    })

    const img = wrapper.get('img')

    expect(img.attributes('class')).toContain('thumb-img')
    expect(img.attributes('width')).toBe('80')
    expect(img.attributes('height')).toBe('80')
    expect(img.attributes('alt')).toBe('Thumb')
    expect(img.attributes('src')).toContain('/thumbnail?size=medium')
    expect(img.attributes('srcset')).toContain('/thumbnail?size=small')
    expect(img.attributes('srcset')).toContain('/thumbnail?size=large')
    expect(img.attributes('sizes')).toBe('50vw')
  })

  it('keeps original media source untouched by default and omits thumbnail srcset', () => {
    const wrapper = mount(ThumbnailImage, {
      props: {
        src: '/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=original',
        alt: 'Thumb',
        responsive: true,
        sizes: '50vw',
      },
    })

    const img = wrapper.get('img')

    expect(img.attributes('src')).toContain('/thumbnail?size=original')
    expect(img.attributes('srcset')).toBeUndefined()
  })

  it('does not generate a srcset for original-size sources', () => {
    const wrapper = mount(ThumbnailImage, {
      props: {
        src: '/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=original',
        alt: 'Thumb',
        responsive: true,
        sizes: '50vw',
      },
    })

    const img = wrapper.get('img')

    expect(img.attributes('src')).toContain('size=original')
    expect(img.attributes('srcset')).toBeUndefined()
  })

  it('renders fallback slot when no thumbnail source exists', () => {
    const wrapper = mount(ThumbnailImage, {
      props: {
        src: null,
      },
      slots: {
        fallback: '<div class="thumb-fallback">fallback</div>',
      },
    })

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('.thumb-fallback').text()).toBe('fallback')
  })

  it('renders fallback slot after a thumbnail fails to load', async () => {
    const wrapper = mount(ThumbnailImage, {
      props: {
        src: '/api/v1/media/missing-media/thumbnail?size=medium',
      },
      slots: {
        fallback: '<div class="thumb-fallback">fallback</div>',
      },
    })

    await wrapper.get('img').trigger('error')

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('.thumb-fallback').text()).toBe('fallback')
  })

  it('retries a failed source on reconnect and releases recovery listeners when the source changes', async () => {
    const browserWindow: Window = window
    const addListener = vi.spyOn(browserWindow, 'addEventListener')
    const removeListener = vi.spyOn(browserWindow, 'removeEventListener')
    const wrapper = mount(ThumbnailImage, {
      props: { src: '/images/thumbnail-a.jpg' },
      slots: { fallback: '<div class="thumb-fallback">fallback</div>' },
    })

    try {
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)
      const previousImage = wrapper.get<HTMLImageElement>('img').element
      await wrapper.get('img').trigger('error')
      expect(wrapper.find('img').exists()).toBe(false)

      window.dispatchEvent(new Event('online'))
      await nextTick()
      const retriedImage = wrapper.get<HTMLImageElement>('img').element
      expect(retriedImage).not.toBe(previousImage)
      expect(retriedImage.getAttribute('src')).toBe('/images/thumbnail-a.jpg')
      expect(retriedImage.getAttribute('loading')).toBe('lazy')
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)
      expect(removeListener).toHaveBeenCalledWith('online', expect.any(Function))

      previousImage.dispatchEvent(new Event('error'))
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(wrapper.get('img').element).toBe(retriedImage)

      await wrapper.get('img').trigger('error')
      expect(wrapper.get('.thumb-fallback').text()).toBe('fallback')
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
      await wrapper.setProps({ src: '/images/thumbnail-b.jpg' })
      const currentImage = wrapper.get('img').element
      expect(removeListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(wrapper.get('img').element).toBe(currentImage)
      expect(currentImage.getAttribute('src')).toBe('/images/thumbnail-b.jpg')
    } finally {
      wrapper.unmount()
      addListener.mockRestore()
      removeListener.mockRestore()
    }
  })

  it('retries a failed source after KeepAlive activation and releases listeners while inactive or unmounted', async () => {
    const browserWindow: Window = window
    const addListener = vi.spyOn(browserWindow, 'addEventListener')
    const removeListener = vi.spyOn(browserWindow, 'removeEventListener')
    const visible = ref(true)
    const wrapper = mount({
      setup: () => () =>
        h(KeepAlive, null, {
          default: () =>
            visible.value
              ? h(
                  ThumbnailImage,
                  { src: '/images/thumbnail-a.jpg' },
                  {
                    fallback: () => h('div', { class: 'thumb-fallback' }, 'fallback'),
                  }
                )
              : null,
        }),
    })

    try {
      const previousImage = wrapper.get('img').element
      await wrapper.get('img').trigger('error')
      expect(wrapper.find('img').exists()).toBe(false)
      visible.value = false
      await nextTick()
      window.dispatchEvent(new Event('online'))
      await nextTick()

      visible.value = true
      await nextTick()
      expect(wrapper.get('img').element).not.toBe(previousImage)
      expect(wrapper.get('img').attributes('src')).toBe('/images/thumbnail-a.jpg')
      expect(removeListener).toHaveBeenCalledWith('online', expect.any(Function))
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)
      await wrapper.get('img').trigger('error')
      expect(wrapper.get('.thumb-fallback').text()).toBe('fallback')
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
      wrapper.unmount()
      expect(removeListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
    } finally {
      wrapper.unmount()
      addListener.mockRestore()
      removeListener.mockRestore()
    }
  })

  it.each([
    ['a replacement source', false, '/images/thumbnail-b.jpg'],
    ['a source after clearing', true, '/images/thumbnail-b.jpg'],
    ['the original source after clearing', true, '/images/thumbnail-a.jpg'],
  ])('ignores a removed image error for %s', async (_name, clearSource, nextSource) => {
    const wrapper = mount(ThumbnailImage, {
      props: { src: '/images/thumbnail-a.jpg' },
      slots: { fallback: '<div class="thumb-fallback">fallback</div>' },
    })
    const previousImage = wrapper.get<HTMLImageElement>('img').element

    if (clearSource) await wrapper.setProps({ src: null })
    await wrapper.setProps({ src: nextSource })
    const currentImage = wrapper.get<HTMLImageElement>('img').element

    previousImage.dispatchEvent(new Event('error'))
    await nextTick()

    expect(wrapper.find('img').exists()).toBe(true)
    expect(wrapper.find('img').element).toBe(currentImage)
    expect(currentImage.getAttribute('src')).toBe(nextSource)
    expect(wrapper.find('.thumb-fallback').exists()).toBe(false)

    currentImage.dispatchEvent(new Event('error'))
    await nextTick()

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('.thumb-fallback').text()).toBe('fallback')
  })
})
