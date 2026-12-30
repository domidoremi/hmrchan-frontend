import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import ThumbnailImage from '../ThumbnailImage.vue'

enableAutoUnmount(afterEach)

describe('ThumbnailImage', () => {
  afterEach(() => vi.unstubAllEnvs())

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

  it('renders responsive thumbnails for a configured API path', () => {
    vi.stubEnv('VITE_API_ENDPOINT', '')
    vi.stubEnv('VITE_API_URL', '/backend/')
    const mediaId = '123e4567-e89b-12d3-a456-426614174000'
    const wrapper = mount(ThumbnailImage, {
      props: {
        src: `/backend/v1/media/${mediaId}/stream`,
        size: 'small',
        responsive: true,
      },
    })

    const img = wrapper.get('img')
    expect(img.attributes('src')).toContain(`/backend/v1/media/${mediaId}/thumbnail?size=small`)
    expect(img.attributes('srcset')).toContain(`/backend/v1/media/${mediaId}/thumbnail?size=small`)
    expect(img.attributes('srcset')).toContain(`/backend/v1/media/${mediaId}/thumbnail?size=large`)
    wrapper.unmount()
  })

  it('tries the default thumbnail once after a different responsive candidate fails', async () => {
    const wrapper = mount(ThumbnailImage, {
      props: { src: '/api/v1/media/aaaa/stream', responsive: true, sizes: '800px' },
      slots: { fallback: '<span>Unavailable</span>' },
    })
    const candidate = wrapper.get('img')
    const defaultSrc = candidate.element.src
    Object.defineProperty(candidate.element, 'currentSrc', {
      value: defaultSrc.replace('size=medium', 'size=large'),
    })

    await candidate.trigger('error')

    const retry = wrapper.get('img')
    expect(retry.element.src).toBe(defaultSrc)
    expect(retry.attributes('srcset')).toBeUndefined()
    expect(retry.attributes('sizes')).toBeUndefined()
    await candidate.trigger('error')
    expect(wrapper.find('img').exists()).toBe(true)

    await retry.trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toBe('Unavailable')

    await wrapper.setProps({ src: '/api/v1/media/bbbb/stream' })
    expect(wrapper.get('img').attributes('srcset')).toContain('/bbbb/thumbnail?size=large')
    expect(wrapper.get('img').attributes('sizes')).toBe('800px')
    wrapper.unmount()
  })

  it('does not retry a failed responsive candidate that is already the default', async () => {
    const wrapper = mount(ThumbnailImage, {
      props: { src: '/api/v1/media/aaaa/stream', responsive: true },
      slots: { fallback: '<span>Unavailable</span>' },
    })
    const img = wrapper.get('img')
    Object.defineProperty(img.element, 'currentSrc', { value: img.element.src })

    await img.trigger('error')

    expect(wrapper.text()).toBe('Unavailable')
    wrapper.unmount()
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

  it('ignores a late error event from the previous source after replacement', async () => {
    const wrapper = mount(ThumbnailImage, {
      props: {
        src: '/api/v1/media/first/thumbnail?size=medium',
      },
      slots: {
        fallback: '<div class="thumb-fallback">fallback</div>',
      },
    })
    const previousImage = wrapper.get('img').element

    await wrapper.setProps({ src: '/api/v1/media/second/thumbnail?size=medium' })
    expect(previousImage).not.toBe(wrapper.get('img').element)
    previousImage.dispatchEvent(new Event('error'))
    await nextTick()

    expect(wrapper.get('img').attributes('src')).toContain('/second/thumbnail?size=medium')
    expect(wrapper.find('.thumb-fallback').exists()).toBe(false)
    wrapper.unmount()
  })

  it('restores responsive candidates after a terminal failure when the network returns', async () => {
    const wrapper = mount(ThumbnailImage, {
      props: { src: '/api/v1/media/aaaa/stream', responsive: true },
    })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)

    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(wrapper.get('img').attributes('srcset')).toContain('size=large')
  })

  it('retries a cached failed thumbnail on reactivation without replacing a pending candidate retry', async () => {
    const active = ref(true)
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(KeepAlive, null, {
            default: () =>
              active.value
                ? h(ThumbnailImage, { src: '/api/v1/media/aaaa/stream', responsive: true })
                : null,
          }),
      })
    )
    const image = wrapper.get('img')
    Object.defineProperty(image.element, 'currentSrc', {
      value: image.element.src.replace('size=medium', 'size=large'),
    })
    await image.trigger('error')
    expect(wrapper.get('img').attributes('srcset')).toBeUndefined()
    active.value = false
    await nextTick()
    active.value = true
    await nextTick()
    expect(wrapper.get('img').attributes('srcset')).toBeUndefined()
    await wrapper.get('img').trigger('error')
    active.value = false
    await nextTick()
    window.dispatchEvent(new Event('online'))
    active.value = true
    await nextTick()
    expect(wrapper.get('img').attributes('srcset')).toContain('size=large')
  })
})
