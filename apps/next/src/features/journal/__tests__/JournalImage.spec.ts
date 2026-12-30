import { createJournalTestI18n } from './journalTestI18n'
import { mount, shallowMount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import JournalImage from '../JournalImage.vue'
describe('journal images', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  function loaded(img: HTMLImageElement, width = 407, height = 300) {
    Object.defineProperties(img, {
      complete: { configurable: true, value: true },
      naturalWidth: { configurable: true, value: 267 },
      naturalHeight: { configurable: true, value: 400 },
      clientWidth: { configurable: true, value: width },
      clientHeight: { configurable: true, value: height },
    })
  }
  describe('network recovery', () => {
    it.each([
      { name: 'one source', originalSrc: null, failures: 1 },
      { name: 'both sources', originalSrc: '/photo.jpg', failures: 2 },
    ])(
      'retries $name on reconnect without accepting an old image error',
      async ({ originalSrc, failures }) => {
        const addListener = vi.spyOn(window, 'addEventListener')
        const removeListener = vi.spyOn(window, 'removeEventListener')
        const wrapper = shallowMount(JournalImage, {
          global: { plugins: [createJournalTestI18n()] },
          props: { src: '/thumbnail.webp', originalSrc, alt: 'Photo' },
        })
        try {
          const previous = wrapper.get('img')
          for (let attempt = 0; attempt < failures; attempt++)
            await wrapper.get('img').trigger('error')
          expect(wrapper.find('img').exists()).toBe(false)

          window.dispatchEvent(new Event('online'))
          await nextTick()

          const recovered = wrapper.get('img')
          expect(recovered.element).not.toBe(previous.element)
          expect(recovered.attributes('src')).toBe('/thumbnail.webp')
          expect(wrapper.find('.image-fallback').exists()).toBe(false)
          const retries = addListener.mock.calls.filter(([type]) => type === 'online')
          expect(retries).toHaveLength(1)
          expect(removeListener).toHaveBeenCalledWith('online', retries[0]?.[1])
          await previous.trigger('error')
          expect(wrapper.get('img').element).toBe(recovered.element)
          expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')

          await recovered.trigger('error')
          expect(wrapper.element.querySelector('img')?.getAttribute('src') ?? null).toBe(
            originalSrc
          )
        } finally {
          wrapper.unmount()
        }
      }
    )

    it.each([
      { source: 'thumbnail', expected: '/thumbnail.webp' },
      { source: 'original', expected: '/photo.jpg' },
      { source: 'thumbnail fallback', expected: '/thumbnail.webp' },
    ])(
      'preserves a healthy $source on reconnect and reactivation',
      async ({ source, expected }) => {
        const addListener = vi.spyOn(window, 'addEventListener')
        const active = ref(true)
        const wrapper = mount(
          defineComponent({
            setup: () => () =>
              h(KeepAlive, null, {
                default: () =>
                  active.value
                    ? h(JournalImage, {
                        src: '/thumbnail.webp',
                        originalSrc: '/photo.jpg',
                        alt: 'Photo',
                      })
                    : null,
              }),
          }),
          { global: { plugins: [createJournalTestI18n()], stubs: { JournalIcon: true } } }
        )
        try {
          if (source !== 'thumbnail') {
            loaded(wrapper.get('img').element, 800, 900)
            await wrapper.get('img').trigger('load')
          }
          if (source === 'thumbnail fallback') await wrapper.get('img').trigger('error')
          const healthy = wrapper.get('img').element

          window.dispatchEvent(new Event('online'))
          await nextTick()

          expect(wrapper.get('img').element).toBe(healthy)
          expect(wrapper.get('img').attributes('src')).toBe(expected)
          active.value = false
          await nextTick()
          active.value = true
          await nextTick()
          await wrapper.get('img').trigger('load')
          expect(wrapper.get('img').element).toBe(healthy)
          expect(wrapper.get('img').attributes('src')).toBe(expected)
          expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)
        } finally {
          wrapper.unmount()
        }
      }
    )

    it('releases recovery listeners when the source changes or the image unmounts', async () => {
      const addListener = vi.spyOn(window, 'addEventListener')
      const removeListener = vi.spyOn(window, 'removeEventListener')
      const wrapper = shallowMount(JournalImage, {
        global: { plugins: [createJournalTestI18n()] },
        props: { src: '/thumbnail.webp', alt: 'Photo' },
      })
      try {
        await wrapper.get('img').trigger('error')
        const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]
        expect(firstRetry).toEqual(expect.any(Function))

        await wrapper.setProps({ src: '/replacement.webp' })
        const replacement = wrapper.get('img').element
        window.dispatchEvent(new Event('online'))
        await nextTick()
        expect(wrapper.get('img').element).toBe(replacement)
        expect(removeListener).toHaveBeenCalledWith('online', firstRetry)

        await wrapper.get('img').trigger('error')
        const retries = addListener.mock.calls.filter(([type]) => type === 'online')
        expect(retries).toHaveLength(2)
        wrapper.unmount()
        expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
        window.dispatchEvent(new Event('online'))
        await nextTick()
        expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
      } finally {
        wrapper.unmount()
      }
    })

    it('retries a cached failure on activation and listens only while active', async () => {
      const addListener = vi.spyOn(window, 'addEventListener')
      const removeListener = vi.spyOn(window, 'removeEventListener')
      const active = ref(true)
      const wrapper = mount(
        defineComponent({
          setup: () => () =>
            h(KeepAlive, null, {
              default: () =>
                active.value ? h(JournalImage, { src: '/thumbnail.webp', alt: 'Photo' }) : null,
            }),
        }),
        { global: { plugins: [createJournalTestI18n()], stubs: { JournalIcon: true } } }
      )
      try {
        const image = wrapper.findComponent(JournalImage)
        const previous = image.get('img')
        await previous.trigger('error')
        const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]
        expect(firstRetry).toEqual(expect.any(Function))

        active.value = false
        await nextTick()
        expect(removeListener).toHaveBeenCalledWith('online', firstRetry)
        window.dispatchEvent(new Event('online'))
        await nextTick()
        expect(image.find('img').exists()).toBe(false)

        active.value = true
        await nextTick()
        const recovered = image.get('img').element
        expect(recovered).not.toBe(previous.element)
        expect(image.get('img').attributes('src')).toBe('/thumbnail.webp')
        active.value = false
        await nextTick()
        await image.get('img').trigger('error')
        expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)
        window.dispatchEvent(new Event('online'))
        await nextTick()
        expect(image.find('img').exists()).toBe(false)
        active.value = true
        await nextTick()
        expect(image.get('img').element).not.toBe(recovered)
        expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)

        await image.get('img').trigger('error')
        expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
        window.dispatchEvent(new Event('online'))
        await nextTick()
        expect(image.get('img').attributes('src')).toBe('/thumbnail.webp')
        await image.get('img').trigger('error')
        const retries = addListener.mock.calls.filter(([type]) => type === 'online')
        expect(retries).toHaveLength(3)
        wrapper.unmount()
        expect(removeListener).toHaveBeenCalledWith('online', retries[2]?.[1])
      } finally {
        wrapper.unmount()
      }
    })
  })

  it('uses the original when an actual thumbnail is too small for a high density preview', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo', fit: 'contain' },
    })
    loaded(wrapper.get('img').element)
    await wrapper.get('img').trigger('load')
    expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    wrapper.unmount()
  })
  it.each([
    { scenario: 'a high density preview', width: 480, height: 520, upgrade: true, original: true },
    { scenario: 'a small thumbnail', width: 40, height: 49, upgrade: true, original: false },
    { scenario: 'a background cover', width: 480, height: 520, upgrade: false, original: false },
  ])(
    'reevaluates $scenario when its original URL arrives after the thumbnail loads',
    async (testCase) => {
      vi.stubGlobal('devicePixelRatio', 2)
      const wrapper = shallowMount(JournalImage, {
        global: { plugins: [createJournalTestI18n()] },
        props: {
          src: '/thumbnail.webp',
          originalSrc: null,
          alt: 'Photo',
          upgrade: testCase.upgrade,
        },
      })
      try {
        const thumbnail = wrapper.get('img').element
        loaded(thumbnail, testCase.width, testCase.height)
        await wrapper.get('img').trigger('load')
        expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')

        await wrapper.setProps({ originalSrc: '/photo.jpg' })

        expect(wrapper.get('img').element).toBe(thumbnail)
        expect(wrapper.get('img').attributes('src')).toBe(
          testCase.original ? '/photo.jpg' : '/thumbnail.webp'
        )
      } finally {
        wrapper.unmount()
      }
    }
  )
  it('waits for a replacement thumbnail before deciding whether to upgrade it', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', alt: 'Photo' },
    })
    try {
      const previous = wrapper.get('img').element
      loaded(previous, 480, 520)
      await wrapper.get('img').trigger('load')

      await wrapper.setProps({ src: '/another-thumbnail.webp', originalSrc: '/another-photo.jpg' })

      expect(wrapper.get('img').element).not.toBe(previous)
      expect(wrapper.get('img').attributes('src')).toBe('/another-thumbnail.webp')
      loaded(wrapper.get('img').element, 40, 49)
      await wrapper.get('img').trigger('load')
      expect(wrapper.get('img').attributes('src')).toBe('/another-thumbnail.webp')
    } finally {
      wrapper.unmount()
    }
  })
  it('ignores a delayed error from a replaced backend image', async () => {
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/previous.jpg', alt: 'Previous photo' },
    })
    try {
      const previous = wrapper.get('img')
      await wrapper.setProps({ src: '/replacement.jpg', alt: 'Replacement photo' })
      await previous.trigger('error')

      expect(wrapper.get('img').attributes()).toMatchObject({
        src: '/replacement.jpg',
        alt: 'Replacement photo',
      })
      expect(wrapper.find('.image-fallback').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })
  it('retries a replacement original after the previous original failed', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo' },
    })
    try {
      loaded(wrapper.get('img').element, 480, 520)
      await wrapper.get('img').trigger('load')
      expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
      await wrapper.get('img').trigger('error')
      expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')
      await wrapper.get('img').trigger('load')
      expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')

      await wrapper.setProps({ originalSrc: '/replacement-photo.jpg' })

      expect(wrapper.get('img').attributes('src')).toBe('/replacement-photo.jpg')
    } finally {
      wrapper.unmount()
    }
  })
  it('keeps small rows light and upgrades after the image grows', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo' },
    })
    loaded(wrapper.get('img').element, 40, 49)
    await wrapper.get('img').trigger('load')
    expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')
    loaded(wrapper.get('img').element, 480, 520)
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    wrapper.unmount()
  })
  it('accounts for cover cropping instead of comparing only image width', async () => {
    vi.stubGlobal('devicePixelRatio', 1)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo' },
    })
    loaded(wrapper.get('img').element, 200, 600)
    await wrapper.get('img').trigger('load')
    expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    wrapper.unmount()
  })
  it('reevaluates resolution when cropping changes without resizing the image', async () => {
    vi.stubGlobal('devicePixelRatio', 1)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo', fit: 'contain' },
    })
    try {
      loaded(wrapper.get('img').element, 200, 600)
      await wrapper.get('img').trigger('load')
      expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')

      await wrapper.setProps({ fit: 'cover' })
      expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')

      await wrapper.setProps({ fit: 'contain' })
      expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    } finally {
      wrapper.unmount()
    }
  })
  it('upgrades a loaded thumbnail when its original URL arrives later', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', alt: 'Photo', fit: 'contain' },
    })
    loaded(wrapper.get('img').element, 600, 680)
    await wrapper.get('img').trigger('load')
    expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')

    await wrapper.setProps({ originalSrc: '/photo.jpg' })

    expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    wrapper.unmount()
  })
  it('defers a background cover original until that cover becomes selected', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo', upgrade: false },
    })
    loaded(wrapper.get('img').element, 480, 520)
    await wrapper.get('img').trigger('load')
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')
    await wrapper.setProps({ upgrade: true })
    expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    await wrapper.setProps({ upgrade: false })
    expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    wrapper.unmount()
  })
  it('still falls back to an original when a background thumbnail fails', async () => {
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo', upgrade: false },
    })
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('img').attributes('src')).toBe('/photo.jpg')
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[role="img"]').attributes('aria-label')).toBe('Photo')
    wrapper.unmount()
  })
  it('keeps the thumbnail after an original fails and resets for another backend image', async () => {
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/thumbnail.webp', originalSrc: '/photo.jpg', alt: 'Photo' },
    })
    loaded(wrapper.get('img').element, 800, 900)
    await wrapper.get('img').trigger('load')
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')
    await wrapper.get('img').trigger('load')
    expect(wrapper.get('img').attributes('src')).toBe('/thumbnail.webp')
    await wrapper.setProps({ src: '/another-thumbnail.webp', originalSrc: '/another-photo.jpg' })
    loaded(wrapper.get('img').element, 800, 900)
    await wrapper.get('img').trigger('load')
    expect(wrapper.get('img').attributes('src')).toBe('/another-photo.jpg')
    wrapper.unmount()
  })
  it('keeps an empty-alt failure as readable fallback text without an unnamed image role', async () => {
    const i18n = createJournalTestI18n()
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [i18n] },
      props: { src: '/missing.jpg', alt: '' },
    })
    try {
      await wrapper.get('img').trigger('error')

      const fallback = wrapper.get('.image-fallback')
      expect(wrapper.find('img').exists()).toBe(false)
      expect(fallback.attributes('role')).toBeUndefined()
      expect(fallback.attributes('aria-label')).toBeUndefined()
      expect(fallback.text()).toBe(i18n.global.t('journal.gallery.imageUnavailable'))
    } finally {
      wrapper.unmount()
    }
  })
  it('shows an accessible fallback on failure and retries when backend image changes', async () => {
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/missing.jpg', alt: 'A backend title' },
    })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[role="img"]').attributes('aria-label')).toBe('A backend title')
    await wrapper.setProps({ src: '/replaced.jpg', alt: 'New backend title' })
    expect(wrapper.get('img').attributes()).toMatchObject({
      src: '/replaced.jpg',
      alt: 'New backend title',
    })
    expect(wrapper.find('[role="img"]').exists()).toBe(false)
    wrapper.unmount()
  })
  it('ignores late errors from a replaced preview and still handles errors on the current image', async () => {
    const wrapper = shallowMount(JournalImage, {
      global: { plugins: [createJournalTestI18n()] },
      props: { src: '/first.webp', alt: 'First post' },
    })
    const previous = wrapper.get('img')
    await wrapper.setProps({ src: '/second.webp', alt: 'Second post' })
    await previous.trigger('error')
    expect(wrapper.get('img').attributes()).toMatchObject({
      src: '/second.webp',
      alt: 'Second post',
    })
    expect(wrapper.find('[role="img"]').exists()).toBe(false)
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('[role="img"]').attributes('aria-label')).toBe('Second post')
    wrapper.unmount()
  })
})
