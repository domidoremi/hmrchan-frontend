import { DOMWrapper, enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import vClickOutside from '@/directives/clickOutside'

enableAutoUnmount(afterEach)

const mediaMocks = vi.hoisted(() => ({
  getMediaStreamUrl: vi.fn((id: string) => `https://cdn.example.com/media/${id}`),
  warmDecodedImage: vi.fn(),
}))

vi.mock('@/utils/mediaOptimizer', () => ({
  getMediaStreamUrl: mediaMocks.getMediaStreamUrl,
  resolveMediaSources: (
    media: {
      media_id: string
      file_type: string
      stream_url?: string
      thumbnail_url?: string
    } | null
  ) => ({
    kind: media?.file_type ?? 'unknown',
    streamUrl: media?.stream_url || (media ? mediaMocks.getMediaStreamUrl(media.media_id) : null),
    posterUrl: media?.thumbnail_url || null,
  }),
}))

vi.mock('@/utils/performance', () => ({
  warmDecodedImage: mediaMocks.warmDecodedImage,
}))

import MediaLightbox from '../MediaLightbox.vue'

const mediaList = [
  { id: 'img-1', file_type: 'image' },
  { id: 'img-2', file_type: 'image' },
]
const mixedMediaList = [
  { id: 'img-1', file_type: 'image' },
  { id: 'video-1', file_type: 'video' },
  { id: 'img-2', file_type: 'image' },
]

function createWrapper(
  props: Record<string, unknown> = {},
  { renderVideo = false, teleport = false } = {}
) {
  return mount(MediaLightbox, {
    attachTo: document.body,
    props: {
      isOpen: true,
      mediaList,
      allowDownload: true,
      ...props,
    },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: {} },
          missingWarn: false,
          fallbackWarn: false,
        }),
      ],
      directives: { 'click-outside': vClickOutside },
      mocks: {
        $t: (key: string) => key,
      },
      stubs: {
        teleport: !teleport,
        transition: false,
        AnimatedIcon: {
          template: '<span data-stub="animated-icon" />',
        },
        Button: {
          emits: ['click'],
          template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        VideoPlayer: renderVideo
          ? false
          : {
              template:
                '<div class="vp" data-testid="video-player"><button type="button" data-testid="video-player-control">Play</button></div>',
            },
      },
    },
  })
}

function dispatchTouchEvent(
  target: Element | Document,
  type: string,
  touches: Array<{ clientX: number; clientY: number }>
) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', { value: touches })
  target.dispatchEvent(event)
  return event
}

describe('MediaLightbox', () => {
  it.each([
    { button: 1, buttons: 4 },
    { button: 2, buttons: 2 },
  ])(
    'ignores non-primary drag button $button while preserving left-button panning',
    async (init) => {
      const wrapper = createWrapper()
      const stage = wrapper.get<HTMLElement>('.media-stage')
      await wrapper.get('input[type="range"]').setValue('2')
      const transform = stage.element.style.transform
      await stage.trigger('mousedown', { ...init, clientX: 100, clientY: 100 })
      expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
      const ignoredMove = new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        clientX: 140,
        clientY: 125,
      })
      document.dispatchEvent(ignoredMove)
      await wrapper.vm.$nextTick()
      expect(ignoredMove.defaultPrevented).toBe(false)
      expect(stage.element.style.transform).toBe(transform)

      await stage.trigger('mousedown', { button: 0, buttons: 1, clientX: 100, clientY: 100 })
      expect(wrapper.get('img.lightbox-media').classes()).toContain('is-dragging')
      const draggingMove = new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        clientX: 140,
        clientY: 125,
      })
      document.dispatchEvent(draggingMove)
      await wrapper.vm.$nextTick()
      expect(draggingMove.defaultPrevented).toBe(true)
      document.dispatchEvent(new MouseEvent('mouseup'))
      await wrapper.vm.$nextTick()
      expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    }
  )

  it.each([NaN, Infinity, -Infinity, 0.9])('normalizes the initial index %s', (initialIndex) => {
    const wrapper = createWrapper({ initialIndex })
    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('img-1')
  })

  it('uses explicit streams and resets the current image when its URL changes in place', async () => {
    const media = reactive({ id: 'img-1', file_type: 'image', stream_url: '/first.jpg' })
    const wrapper = createWrapper({ mediaList: [media] })
    const original = wrapper.get('img.lightbox-media')
    expect(original.attributes('src')).toBe('/first.jpg')
    await original.trigger('load')
    await wrapper.get('input[type="range"]').setValue('2')
    media.stream_url = '/replacement.jpg'
    await wrapper.vm.$nextTick()
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.get('img.lightbox-media').element).not.toBe(original.element)
    expect(wrapper.get('img.lightbox-media').attributes('src')).toBe('/replacement.jpg')
    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-loaded')
    expect(wrapper.get<HTMLInputElement>('input[type="range"]').element.value).toBe('1')
    await original.trigger('error')
    expect(wrapper.find('.media-error').exists()).toBe(false)
  })
  it.each(['touchcancel', 'unmount'] as const)(
    'stops a zoomed touch drag after %s and releases its document listeners',
    async (ending) => {
      const wrapper = createWrapper()
      const stage = wrapper.get<HTMLElement>('.media-stage')
      await wrapper.get('input[type="range"]').setValue('2')
      await stage.trigger('touchstart', { touches: [{ clientX: 100, clientY: 100 }] })
      expect(stage.element.style.cursor).toBe('grabbing')
      const move = () =>
        Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), {
          touches: [{ clientX: 140, clientY: 125 }],
        })
      const dragging = move()
      document.dispatchEvent(dragging)
      await wrapper.vm.$nextTick()
      expect(dragging.defaultPrevented).toBe(true)
      const transform = stage.element.style.transform

      if (ending === 'unmount') wrapper.unmount()
      else {
        document.dispatchEvent(new Event('touchcancel'))
        await wrapper.vm.$nextTick()
      }
      expect(stage.element.isConnected ? stage.element.style.cursor : null).toBe(
        ending === 'unmount' ? null : 'grab'
      )
      const after = move()
      document.dispatchEvent(after)
      await wrapper.vm.$nextTick()
      expect(after.defaultPrevented).toBe(false)
      expect(stage.element.style.transform).toBe(transform)
      if (ending !== 'unmount') wrapper.unmount()
    }
  )

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    mediaMocks.getMediaStreamUrl.mockClear()
    mediaMocks.warmDecodedImage.mockClear()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('locks body scroll on open, supports navigation, and closes from UI / keyboard', async () => {
    const wrapper = createWrapper()

    expect(document.body.style.position).toBe('fixed')
    expect(mediaMocks.warmDecodedImage).toHaveBeenCalledWith('https://cdn.example.com/media/img-1')
    expect(wrapper.text()).toContain('1 / 2')

    await wrapper.find('.lightbox-nav.next').trigger('click')
    expect(wrapper.text()).toContain('2 / 2')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('1 / 2')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toEqual([[{ id: 'img-1', file_type: 'image' }]])
    expect(wrapper.emitted('update:isOpen')?.[0]).toEqual([false])
  })

  it('returns the last viewed item without exposing URLs or relying on its old position', async () => {
    const video = { id: 'clip', file_type: 'video', stream_url: '/clip.mp4' }
    const wrapper = createWrapper({ mediaList: [mediaList[0]!, video] })
    await wrapper.get('.lightbox-nav.next').trigger('click')
    await wrapper.setProps({ mediaList: [video, mediaList[0]!] })
    await wrapper.get('[aria-label="common.close"]').trigger('click')
    expect(wrapper.emitted('close')).toEqual([[{ id: 'clip', file_type: 'video' }]])
  })

  it('keeps the viewed UUID through a reorder and a case change', async () => {
    const id = '019ab001-0000-7000-8000-0000000000ab'
    const photo = { id, file_type: 'image' }
    const wrapper = createWrapper({ mediaList: [photo, mediaList[0]!] })
    await wrapper.setProps({ mediaList: [mediaList[0]!, { ...photo, id: id.toUpperCase() }] })
    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
    await wrapper.get('.lightbox-shell').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toEqual([[{ id: id.toUpperCase(), file_type: 'image' }]])
  })

  it('does not publish a selection when its parent closes the viewer', async () => {
    const wrapper = createWrapper()
    await wrapper.get('.lightbox-nav.next').trigger('click')
    await wrapper.setProps({ isOpen: false })
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it.each([1, 2, 3])('warms each visible or adjacent image once in a %i-image gallery', (count) => {
    const images = [...mediaList, { id: 'img-3', file_type: 'image' }].slice(0, count)
    createWrapper({ mediaList: images })

    expect(mediaMocks.warmDecodedImage.mock.calls).toEqual(
      images.map(({ id }) => [`https://cdn.example.com/media/${id}`])
    )
  })

  it.each([{ saveData: true }, { effectiveType: '2g' }])(
    'loads only the requested image on a constrained connection %o',
    async (connection) => {
      vi.stubGlobal('navigator', { onLine: true, connection })
      const wrapper = createWrapper()
      expect(mediaMocks.warmDecodedImage.mock.calls).toEqual([
        ['https://cdn.example.com/media/img-1'],
      ])

      await wrapper.get('.lightbox-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      expect(wrapper.get('img').attributes('src')).toBe('https://cdn.example.com/media/img-2')
      expect(mediaMocks.warmDecodedImage).toHaveBeenCalledTimes(2)
    }
  )

  it('keeps horizontal arrow keys on the zoom slider from changing images', async () => {
    const wrapper = createWrapper()
    const slider = wrapper.get<HTMLInputElement>('input[type="range"]')
    slider.element.focus()

    for (const key of ['ArrowRight', 'ArrowLeft']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      slider.element.dispatchEvent(event)
      await wrapper.vm.$nextTick()

      expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
      expect(document.activeElement).toBe(slider.element)
      expect(event.defaultPrevented).toBe(false)
    }

    await slider.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('leaves arrow keys on focused video controls to the video player', async () => {
    const wrapper = createWrapper({ mediaList: mixedMediaList, initialIndex: 1 })
    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 3')

    const control = wrapper.get<HTMLButtonElement>('[data-testid="video-player-control"]')
    control.element.focus()

    for (const key of ['ArrowLeft', 'ArrowRight']) {
      control.element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await wrapper.vm.$nextTick()

      expect(wrapper.get('.lightbox-count').text()).toBe('2 / 3')
      expect(document.activeElement).toBe(control.element)
    }
  })

  it('handles Escape without closing another overlay listening on the window', async () => {
    const wrapper = createWrapper()
    const onKeydown = vi.fn()
    window.addEventListener('keydown', onKeydown)
    try {
      await wrapper.get('.lightbox-shell').trigger('keydown', { key: 'Escape' })
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(onKeydown).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', onKeydown)
    }
  })

  it('only routes global shortcuts to the top viewer until it closes', async () => {
    const outer = createWrapper()
    const inner = createWrapper()
    await vi.advanceTimersByTimeAsync(40)
    await inner.get('.lightbox-shell').trigger('keydown', { key: 'ArrowRight' })
    expect(inner.get('.lightbox-count').text()).toBe('2 / 2')
    expect(outer.get('.lightbox-count').text()).toBe('1 / 2')

    await inner.get('.lightbox-shell').trigger('keydown', { key: 'Escape' })
    expect(inner.emitted('close')).toHaveLength(1)
    expect(outer.emitted('close')).toBeUndefined()
    await inner.setProps({ isOpen: false })
    await vi.advanceTimersByTimeAsync(40)
    await outer.get('.lightbox-shell').trigger('keydown', { key: 'Escape' })
    expect(outer.emitted('close')).toHaveLength(1)
  })

  it('seeks the focused video without also switching the lightbox media', async () => {
    const wrapper = createWrapper(
      { mediaList: [{ id: 'video-1', file_type: 'video' }, mediaList[0]!] },
      { renderVideo: true }
    )
    const video = wrapper.get<HTMLVideoElement>('video')
    Object.defineProperty(video.element, 'duration', { value: 120, configurable: true })
    video.element.currentTime = 30
    await video.trigger('loadedmetadata')
    await video.trigger('timeupdate')
    const player = wrapper.get<HTMLElement>('.vp').element
    player.focus()
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    })

    player.dispatchEvent(event)
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
    expect(wrapper.get('video').element).toBe(video.element)
    expect(video.element.currentTime).toBe(35)
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves the video volume slider arrow keys to the native control', async () => {
    const wrapper = createWrapper(
      { mediaList: [{ id: 'video-1', file_type: 'video' }, mediaList[0]!] },
      { renderVideo: true }
    )
    const slider = wrapper.get<HTMLInputElement>('.vp__volume-track input')
    slider.element.focus()
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    })

    slider.element.dispatchEvent(event)
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
    expect(document.activeElement).toBe(slider.element)
    expect(event.defaultPrevented).toBe(false)
  })

  it.each(['settings', 'subtitles'])(
    'closes the video %s panel before closing the lightbox with Escape',
    async (panel) => {
      const wrapper = createWrapper(
        {
          mediaList: [
            {
              id: 'video-1',
              file_type: 'video',
              subtitles: [{ language: 'en', url: 'https://cdn.example.com/captions.vtt' }],
            },
          ],
        },
        { renderVideo: true }
      )
      await vi.advanceTimersByTimeAsync(40)
      const trigger = wrapper.get<HTMLButtonElement>(`[aria-label="video.${panel}"]`)
      trigger.element.focus()
      await trigger.trigger('click')
      expect(trigger.attributes('aria-expanded')).toBe('true')

      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      trigger.element.dispatchEvent(event)
      await wrapper.vm.$nextTick()

      expect(trigger.attributes('aria-expanded')).toBe('false')
      expect(wrapper.emitted('close')).toBeUndefined()
      expect(event.defaultPrevented).toBe(true)

      await trigger.trigger('keydown', { key: 'Escape' })
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
    }
  )

  it('keeps Tab and Shift-Tab within the lightbox controls', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.parentElement
    })
    const wrapper = createWrapper()
    await vi.advanceTimersByTimeAsync(40)
    expect(document.activeElement).toBe(wrapper.get('.lightbox-shell').element)
    const first = wrapper.get<HTMLButtonElement>('[aria-label="common.download"]')
    const last = wrapper.get<HTMLButtonElement>('[aria-label="common.resetZoom"]')
    last.element.focus()

    await last.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(first.element)

    await first.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last.element)
  })

  it.each(['close', 'unmount', 'reopen'])(
    'returns focus to the opener without scrolling after %s',
    async (action) => {
      const opener = document.createElement('button')
      document.body.append(opener)
      opener.focus()
      const focus = vi.spyOn(opener, 'focus')
      const wrapper = createWrapper({ isOpen: false }, { teleport: true })
      await wrapper.setProps({ isOpen: true })
      await vi.advanceTimersByTimeAsync(40)
      if (action === 'reopen') {
        await wrapper.setProps({ isOpen: false })
        await wrapper.setProps({ isOpen: true })
        await vi.advanceTimersByTimeAsync(40)
      }
      expect(document.activeElement).toBe(document.querySelector('.lightbox-shell'))
      expect(focus).not.toHaveBeenCalled()
      if (action === 'unmount') wrapper.unmount()
      else await wrapper.setProps({ isOpen: false })
      await vi.advanceTimersByTimeAsync(100)
      expect(document.activeElement).toBe(opener)
      expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    }
  )

  it('does not take focus back from a new dialog when closing', async () => {
    const opener = document.createElement('button')
    const nextInput = document.createElement('input')
    document.body.append(opener, nextInput)
    opener.focus()
    const wrapper = createWrapper({}, { teleport: true })
    await vi.advanceTimersByTimeAsync(40)
    await wrapper.setProps({ isOpen: false })
    nextInput.focus()
    await vi.advanceTimersByTimeAsync(100)
    expect(document.activeElement).toBe(nextInput)
  })

  it('keeps an early control selection and still remembers the original opener', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const wrapper = createWrapper({ isOpen: false }, { teleport: true })
    await wrapper.setProps({ isOpen: true })
    const slider = document.querySelector<HTMLInputElement>('.zoom-slider input')
    expect(slider).not.toBeNull()
    slider?.focus()
    await vi.advanceTimersByTimeAsync(40)
    expect(document.activeElement).toBe(slider)
    await wrapper.setProps({ isOpen: false })
    await vi.advanceTimersByTimeAsync(100)
    expect(document.activeElement).toBe(opener)
  })

  it.each([
    { key: 'ArrowRight', ctrlKey: true },
    { key: 'ArrowLeft', metaKey: true },
    { key: 'ArrowRight', altKey: true },
    { key: 'ArrowRight', isComposing: true },
    { key: 'Escape', keyCode: 229 },
  ])('ignores modified or composing shortcuts (%j)', async (shortcut) => {
    const wrapper = createWrapper()
    const shell = wrapper.get<HTMLElement>('.lightbox-shell').element
    shell.dispatchEvent(
      new KeyboardEvent('keydown', { ...shortcut, bubbles: true, cancelable: true })
    )
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('keeps Shift-plus available for keyboard zoom', async () => {
    const wrapper = createWrapper()
    wrapper
      .get('.lightbox-shell')
      .element.dispatchEvent(
        new KeyboardEvent('keydown', { key: '+', shiftKey: true, bubbles: true })
      )
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.zoom-indicator').text()).toBe('125%')
  })

  it.each(['load', 'error'])(
    'resets the image %s state when the media at the current index changes',
    async (event) => {
      const wrapper = createWrapper()
      await wrapper.get('img').trigger(event)
      await wrapper.get('.media-stage').trigger('dblclick')

      await wrapper.setProps({
        mediaList: [{ id: 'replacement', file_type: 'image' }, mediaList[1]!],
      })

      expect(wrapper.get('img').attributes('src')).toBe('https://cdn.example.com/media/replacement')
      expect(wrapper.get('img').classes()).not.toContain('is-loaded')
      expect(wrapper.find('.media-error').exists()).toBe(false)
      expect(wrapper.find('.media-loading').exists()).toBe(true)
      expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
      expect(mediaMocks.warmDecodedImage).toHaveBeenCalledWith(
        'https://cdn.example.com/media/replacement'
      )
    }
  )

  it('keeps the current index within the shortened media list', async () => {
    const wrapper = createWrapper({ initialIndex: 1 })
    await wrapper.get('img').trigger('load')

    await wrapper.setProps({ mediaList: [mediaList[0]!] })

    expect(wrapper.get('img').attributes('src')).toBe('https://cdn.example.com/media/img-1')
    expect(wrapper.find('.media-loading').exists()).toBe(true)
    expect(wrapper.find('.lightbox-count').exists()).toBe(false)
  })

  it.each(['replacement', 'in-place reorder'])(
    'keeps the selected image and zoom when its position changes by %s',
    async (change) => {
      const list = reactive([...mediaList])
      // The Teleport stub remounts its children on setProps, masking DOM reuse.
      const wrapper = createWrapper({ mediaList: list }, { teleport: true })
      const viewer = new DOMWrapper(document.body)
      await viewer.get('.lightbox-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      const image = viewer.get('img')
      await image.trigger('load')
      await viewer.get('.media-stage').trigger('dblclick')

      if (change === 'replacement') {
        await wrapper.setProps({ mediaList: list.map((item) => ({ ...item })).reverse() })
      } else {
        list.reverse()
        await wrapper.vm.$nextTick()
      }
      expect(viewer.get('.lightbox-count').text()).toBe('1 / 2')
      expect(viewer.get('img').element).toBe(image.element)
      expect(viewer.get('img').classes()).toContain('is-loaded')
      expect(viewer.get('.zoom-indicator').text()).toBe('200%')
      await viewer.get('.lightbox-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)
      expect(viewer.get('img').attributes('src')).toBe('https://cdn.example.com/media/img-1')
    }
  )

  it('keeps the video element mounted when earlier items are removed', async () => {
    const video = { id: 'vid', file_type: 'video' }
    const wrapper = createWrapper(
      { mediaList: [mediaList[0], video, mediaList[1]], initialIndex: 1 },
      { renderVideo: true, teleport: true }
    )
    const viewer = new DOMWrapper(document.body)
    const player = viewer.get<HTMLVideoElement>('video').element
    player.currentTime = 30
    await wrapper.setProps({ mediaList: [{ ...video }, ...mediaList.slice(1)] })
    await vi.advanceTimersByTimeAsync(100)
    expect(viewer.get('.lightbox-count').text()).toBe('1 / 2')
    expect(viewer.get('video').element).toBe(player)
    expect(player.currentTime).toBe(30)
  })

  it('honors a new initial index when replacing the list or reopening the viewer', async () => {
    const wrapper = createWrapper()
    await wrapper.setProps({
      mediaList: [{ id: 'third', file_type: 'image' }, ...mediaList],
      initialIndex: 2,
    })
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.get('img').attributes('src')).toBe('https://cdn.example.com/media/img-2')
    await wrapper.setProps({ isOpen: false })
    await vi.advanceTimersByTimeAsync(100)
    await wrapper.setProps({ isOpen: true, initialIndex: 0, mediaList })
    expect(wrapper.get('img').attributes('src')).toBe('https://cdn.example.com/media/img-1')
  })

  it('keeps the loaded image and zoom when only media metadata changes', async () => {
    const wrapper = createWrapper()
    await wrapper.get('img').trigger('load')
    await wrapper.get('.media-stage').trigger('dblclick')

    await wrapper.setProps({
      mediaList: mediaList.map((item) => ({ ...item, width: 1200, height: 800 })),
    })

    expect(wrapper.get('img').classes()).toContain('is-loaded')
    expect(wrapper.get('.zoom-indicator').text()).toBe('200%')
  })

  it.each(['load', 'error'])('ignores a late %s from the previous image', async (event) => {
    const wrapper = createWrapper()
    const previous = wrapper.get('img')
    await wrapper.get('.lightbox-nav.next').trigger('click')
    await previous.trigger(event)
    await vi.advanceTimersByTimeAsync(100)

    const current = wrapper.get('img')
    expect(current.attributes('src')).toBe('https://cdn.example.com/media/img-2')
    expect(wrapper.find('.media-loading').exists()).toBe(true)
    expect(wrapper.find('.media-error').exists()).toBe(false)
    expect(current.classes()).not.toContain('is-loaded')

    await current.trigger('load')
    expect(current.classes()).toContain('is-loaded')
    expect(wrapper.find('.media-loading').exists()).toBe(false)
  })

  it('ignores an earlier error after retrying the same image', async () => {
    const wrapper = createWrapper()
    const original = wrapper.get('img')
    await original.trigger('error')
    await wrapper.get('.media-error-actions button').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    const retry = wrapper.get('img')
    expect(retry.element).not.toBe(original.element)
    await retry.trigger('load')
    await original.trigger('error')

    expect(wrapper.find('.media-error').exists()).toBe(false)
    expect(retry.classes()).toContain('is-loaded')
  })

  it('keeps image recovery centered and releases the drag when loading fails', async () => {
    const wrapper = createWrapper()
    await vi.advanceTimersByTimeAsync(40)
    const stage = wrapper.get<HTMLElement>('.media-stage')
    await stage.trigger('dblclick')
    await stage.trigger('mousedown', { clientX: 20, clientY: 30 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 480, clientY: 390 }))
    await wrapper.get('img').trigger('error')

    const move = new MouseEvent('mousemove', { clientX: 490, clientY: 410, cancelable: true })
    document.dispatchEvent(move)
    expect(move.defaultPrevented).toBe(false)
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('error.mediaLoadFailed')
    expect(wrapper.find('.lightbox-toolbar').exists()).toBe(false)
    await wrapper.get('.media-error').trigger('dblclick')
    await wrapper.get('.lightbox-shell').trigger('keydown', { key: '+' })
    expect(stage.element.style.transform).toMatch(/^translate\(0px(?:, 0px)?\) scale\(1\)$/)

    const retry = wrapper.get<HTMLButtonElement>('.media-error-actions button')
    retry.element.focus()
    await retry.trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    expect(document.activeElement).toBe(wrapper.get('.lightbox-shell').element)
    expect(wrapper.find('.media-loading').exists()).toBe(true)
    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
    await wrapper.get('img').trigger('load')
    expect(wrapper.get('img').classes()).toContain('is-loaded')
  })

  it('leaves buffering and error recovery to the video player', async () => {
    const wrapper = createWrapper(
      { mediaList: [{ id: 'video-1', file_type: 'video' }, mediaList[0]!] },
      { renderVideo: true }
    )
    const video = wrapper.get('video')
    await video.trigger('waiting')
    expect(wrapper.findAll('.spinner')).toHaveLength(1)
    await video.trigger('error')
    expect(wrapper.find('.media-loading').exists()).toBe(false)
    expect(wrapper.get('.vp__retry').text()).toBe('common.retry')

    await wrapper.get('.lightbox-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.find('.media-loading').exists()).toBe(true)
    await wrapper.get('img').trigger('load')
    expect(wrapper.find('.media-loading').exists()).toBe(false)
  })

  it('does not prefetch replacement media while the viewer is closed', async () => {
    const wrapper = createWrapper({ isOpen: false })

    await wrapper.setProps({ mediaList: [{ id: 'replacement', file_type: 'image' }] })

    expect(mediaMocks.warmDecodedImage).not.toHaveBeenCalled()
  })

  it('does not restart panning or capture the wheel while fading out', async () => {
    const wrapper = createWrapper({}, { teleport: true })
    const viewer = new DOMWrapper(document.body)
    const stage = viewer.get('.media-stage')
    await stage.trigger('dblclick')
    await wrapper.setProps({ isOpen: false })
    expect(stage.element.isConnected).toBe(true)

    await stage.trigger('mousedown', { clientX: 10, clientY: 20 })
    const move = new MouseEvent('mousemove', { clientX: 100, clientY: 120, cancelable: true })
    document.dispatchEvent(move)
    const wheel = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })
    stage.element.dispatchEvent(wheel)
    expect(move.defaultPrevented).toBe(false)
    expect(wheel.defaultPrevented).toBe(false)
  })

  it('disables the departing controls and allows immediate reopening', async () => {
    const wrapper = createWrapper({}, { teleport: true })
    const viewer = new DOMWrapper(document.body)
    await wrapper.setProps({ isOpen: false })
    expect(viewer.get('.lightbox-shell').attributes('inert')).toBeDefined()
    await viewer.get('.lightbox-overlay').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ isOpen: true })
    expect(viewer.get('.lightbox-shell').attributes('inert')).toBeUndefined()
    await viewer.get('.media-stage').trigger('dblclick')
    expect(viewer.get('.zoom-indicator').text()).toBe('200%')
  })

  it('ends panning on window blur without losing the zoom or position', async () => {
    const wrapper = createWrapper()
    const stage = wrapper.get<HTMLElement>('.media-stage')
    await stage.trigger('dblclick')
    await stage.trigger('mousedown', { clientX: 10, clientY: 20 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 60, clientY: 50 }))
    window.dispatchEvent(new Event('blur'))
    const move = new MouseEvent('mousemove', { clientX: 100, clientY: 120, cancelable: true })
    document.dispatchEvent(move)
    await wrapper.vm.$nextTick()

    expect(move.defaultPrevented).toBe(false)
    expect(wrapper.get('img').classes()).not.toContain('is-dragging')
    expect(stage.element.style.transform).toBe('translate(50px, 30px) scale(2)')
  })

  it('discards a pending swipe when the window loses focus', async () => {
    const wrapper = createWrapper()
    const stage = wrapper.get('.media-stage').element
    dispatchTouchEvent(stage, 'touchstart', [{ clientX: 200, clientY: 10 }])
    dispatchTouchEvent(stage, 'touchmove', [{ clientX: 50, clientY: 10 }])
    window.dispatchEvent(new Event('blur'))
    dispatchTouchEvent(stage, 'touchend', [])
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
  })

  it.each(['navigation', 'replacement'])(
    'ends the active drag when the image changes through %s',
    async (change) => {
      const wrapper = createWrapper()
      await wrapper.get('.media-stage').trigger('dblclick')
      await wrapper.get('.media-stage').trigger('mousedown', { clientX: 10, clientY: 20 })
      expect(wrapper.get('img').classes()).toContain('is-dragging')

      if (change === 'navigation') await wrapper.get('.lightbox-nav.next').trigger('click')
      else await wrapper.setProps({ mediaList: [{ id: 'replacement', file_type: 'image' }] })
      await vi.advanceTimersByTimeAsync(100)
      const event = new MouseEvent('mousemove', { clientX: 100, clientY: 120, cancelable: true })
      document.dispatchEvent(event)
      await wrapper.vm.$nextTick()

      expect(event.defaultPrevented).toBe(false)
      expect(wrapper.get('img').classes()).not.toContain('is-dragging')
      expect(wrapper.get<HTMLElement>('.media-stage').element.style.transform).toMatch(
        /^translate\(0px(?:, 0px)?\) scale\(1\)$/
      )
    }
  )

  it.each([
    { deltaX: 100, deltaY: 0 },
    { deltaX: -100, deltaY: 2 },
    { deltaY: 100, shiftKey: true },
    { deltaY: -100, ctrlKey: true },
    { deltaY: -100, metaKey: true },
  ])('leaves horizontal scrolling and browser zoom alone for %j', async (input) => {
    const wrapper = createWrapper()
    const event = new WheelEvent('wheel', { ...input, bubbles: true, cancelable: true })
    wrapper.get('img').element.dispatchEvent(event)
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
    expect(event.defaultPrevented).toBe(false)
  })

  it('leaves wheel events over the video player available to its controls', () => {
    const wrapper = createWrapper({ mediaList: [{ id: 'clip', file_type: 'video' }] })
    const event = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })
    wrapper.get('[data-testid="video-player"]').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it('keeps the point under the cursor fixed on the first zoom step', async () => {
    const wrapper = createWrapper()
    const content = wrapper.get('.lightbox-content')
    vi.spyOn(content.element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(20, 30, 400, 200)
    )
    const stage = wrapper.get<HTMLElement>('.media-stage').element
    const wheel = async (deltaY: number) => {
      const event = new WheelEvent('wheel', {
        deltaY,
        clientX: 320,
        clientY: 170,
        cancelable: true,
      })
      content.element.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      await wrapper.vm.$nextTick()
    }
    await wheel(-100)
    expect(stage.style.transform).toBe('translate(-25px, -10px) scale(1.25)')
    await wheel(100)
    expect(stage.style.transform).toMatch(/^translate\(0px(?:, 0px)?\) scale\(1\)$/)
    await wrapper.get('.media-stage').trigger('dblclick', { clientX: 320, clientY: 170 })
    expect(stage.style.transform).toBe('translate(-100px, -40px) scale(2)')
  })

  it.each(['reset', 'slider'])(
    'ends active panning when returning to the original scale via %s',
    async (method) => {
      const wrapper = createWrapper()
      const stage = wrapper.get('.media-stage')
      await stage.trigger('dblclick')
      await stage.trigger('mousedown', { clientX: 10, clientY: 20 })
      expect(wrapper.get('img').classes()).toContain('is-dragging')

      if (method === 'reset') await wrapper.get('[aria-label="common.resetZoom"]').trigger('click')
      else await wrapper.get('input[type="range"]').setValue('1')
      const move = new MouseEvent('mousemove', { clientX: 100, clientY: 120, cancelable: true })
      document.dispatchEvent(move)
      await wrapper.vm.$nextTick()
      expect(move.defaultPrevented).toBe(false)
      expect(wrapper.get('img').classes()).not.toContain('is-dragging')
      expect(wrapper.get<HTMLElement>('.media-stage').element.style.transform).toMatch(
        /^translate\(0px(?:, 0px)?\) scale\(1\)$/
      )
    }
  )

  it.each(['touchstart', 'touchmove', 'touchend'])(
    'discards a swipe when %s reveals another finger',
    async (type) => {
      const wrapper = createWrapper()
      const stage = wrapper.get<HTMLElement>('.media-stage').element
      const start = { clientX: 200, clientY: 10 }
      const left = { clientX: 50, clientY: 10 }
      const other = { clientX: 100, clientY: 30 }
      dispatchTouchEvent(stage, 'touchstart', [start])
      dispatchTouchEvent(stage, 'touchmove', [left])
      const interruption = dispatchTouchEvent(
        stage,
        type,
        type === 'touchend' ? [other] : [left, other]
      )
      await wrapper.vm.$nextTick()
      expect(stage.style.transform).toMatch(/^translate\(0px(?:, 0px)?\) scale\(1\)$/)
      if (type !== 'touchend') dispatchTouchEvent(stage, 'touchend', [other])
      const drift = dispatchTouchEvent(stage, 'touchmove', [{ clientX: 100, clientY: 200 }])
      dispatchTouchEvent(stage, 'touchend', [])
      await wrapper.vm.$nextTick()

      expect(interruption.defaultPrevented).toBe(false)
      expect(drift.defaultPrevented).toBe(false)
      expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
      expect(wrapper.emitted('close')).toBeUndefined()

      dispatchTouchEvent(stage, 'touchstart', [start])
      dispatchTouchEvent(stage, 'touchmove', [left])
      dispatchTouchEvent(stage, 'touchend', [])
      await wrapper.vm.$nextTick()
      expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
    }
  )

  it('does not close on a two-finger downward swipe', () => {
    const wrapper = createWrapper()
    const stage = wrapper.get('.media-stage').element
    const fingers = [
      { clientX: 30, clientY: 10 },
      { clientX: 130, clientY: 10 },
    ]
    dispatchTouchEvent(stage, 'touchstart', fingers)
    const move = dispatchTouchEvent(
      stage,
      'touchmove',
      fingers.map((p) => ({ ...p, clientY: 170 }))
    )
    dispatchTouchEvent(stage, 'touchend', [])
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(move.defaultPrevented).toBe(false)
  })

  it.each(['touchstart', 'touchmove'])('stops panning on a two-finger %s', async (type) => {
    const wrapper = createWrapper()
    await wrapper.get('input[type="range"]').setValue('2')
    const stage = wrapper.get<HTMLElement>('.media-stage').element
    const moved = { clientX: 40, clientY: 60 }
    const other = { clientX: 100, clientY: 120 }
    dispatchTouchEvent(stage, 'touchstart', [{ clientX: 10, clientY: 20 }])
    const pan = dispatchTouchEvent(stage, 'touchmove', [moved])
    expect(pan.defaultPrevented).toBe(true)
    const interruption = dispatchTouchEvent(type === 'touchstart' ? stage : document, type, [
      moved,
      other,
    ])
    const drift = dispatchTouchEvent(document, 'touchmove', [other])
    await wrapper.vm.$nextTick()

    expect(interruption.defaultPrevented).toBe(false)
    expect(drift.defaultPrevented).toBe(false)
    expect(wrapper.get('img').classes()).not.toContain('is-dragging')
    expect(stage.style.transform).toBe('translate(30px, 40px) scale(2)')
  })

  it('ends image panning when a touch is cancelled', async () => {
    const wrapper = createWrapper()
    await wrapper.get<HTMLInputElement>('input[type="range"]').setValue('2')
    expect(wrapper.get('.zoom-indicator').text()).toBe('200%')
    const stage = wrapper.get<HTMLElement>('.media-stage').element

    dispatchTouchEvent(stage, 'touchstart', [{ clientX: 10, clientY: 20 }])
    await wrapper.vm.$nextTick()
    expect(wrapper.get('img').classes()).toContain('is-dragging')

    dispatchTouchEvent(stage, 'touchcancel', [])
    await wrapper.vm.$nextTick()

    expect(wrapper.get('img').classes()).not.toContain('is-dragging')
    const move = dispatchTouchEvent(document, 'touchmove', [{ clientX: 100, clientY: 120 }])
    expect(move.defaultPrevented).toBe(false)
    expect(stage.style.transform).toMatch(/^translate\(0px(?:, 0px)?\) scale\(2\)$/)
  })

  it('resets swipe state without navigating or closing when a touch is cancelled', async () => {
    const wrapper = createWrapper()
    const stage = wrapper.get<HTMLElement>('.media-stage').element

    dispatchTouchEvent(stage, 'touchstart', [{ clientX: 0, clientY: 0 }])
    dispatchTouchEvent(stage, 'touchmove', [{ clientX: -150, clientY: 0 }])
    await wrapper.vm.$nextTick()
    expect(stage.style.transform).toMatch(/^translate\(-150px(?:, 0px)?\) scale\(1\)$/)

    dispatchTouchEvent(stage, 'touchcancel', [])
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(stage.style.transform).toMatch(/^translate\(0px(?:, 0px)?\) scale\(1\)$/)
  })

  it.each([
    { gesture: 'horizontal reversal', x: -150, y: 0, endX: 0, endY: 0 },
    { gesture: 'downward reversal', x: 0, y: 150, endX: 0, endY: 0 },
    { gesture: 'diagonal finish', x: -150, y: 0, endX: -150, endY: 150 },
    {
      gesture: 'horizontal turn on a single image',
      x: 0,
      y: 150,
      endX: 180,
      endY: 150,
      single: true,
    },
  ])('clears the old swipe offset after a $gesture', async ({ x, y, endX, endY, single }) => {
    const wrapper = createWrapper({ mediaList: single ? mediaList.slice(0, 1) : mediaList })
    const stage = wrapper.get<HTMLElement>('.media-stage').element

    dispatchTouchEvent(stage, 'touchstart', [{ clientX: 0, clientY: 0 }])
    dispatchTouchEvent(stage, 'touchmove', [{ clientX: x, clientY: y }])
    dispatchTouchEvent(stage, 'touchmove', [{ clientX: endX, clientY: endY }])
    dispatchTouchEvent(stage, 'touchend', [])
    await wrapper.vm.$nextTick()

    const countText = wrapper.find('.lightbox-count').exists()
      ? wrapper.get('.lightbox-count').text()
      : ''
    expect(countText).toBe(single ? '' : '1 / 2')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(stage.style.transform).toMatch(/^translate\(0px(?:, 0px)?\) scale\(1\)$/)
  })

  it.each([
    { gesture: 'navigate', x: -150, y: 0, count: '2 / 2', closes: 0 },
    { gesture: 'close', x: 0, y: 150, count: '1 / 2', closes: 1 },
  ])(
    'can still $gesture after moving back to the starting point',
    async ({ x, y, count, closes }) => {
      const wrapper = createWrapper()
      const stage = wrapper.get('.media-stage').element
      dispatchTouchEvent(stage, 'touchstart', [{ clientX: 0, clientY: 0 }])
      dispatchTouchEvent(stage, 'touchmove', [{ clientX: 0, clientY: 0 }])
      dispatchTouchEvent(stage, 'touchmove', [{ clientX: x, clientY: y }])
      dispatchTouchEvent(stage, 'touchend', [])
      await wrapper.vm.$nextTick()

      expect(wrapper.get('.lightbox-count').text()).toBe(count)
      const expected = closes ? [[{ id: 'img-1', file_type: 'image' }]] : []
      expect(wrapper.emitted('close') ?? []).toEqual(expected)
    }
  )

  it('reveals the zoom controls on focus and waits for focus to leave before hiding', async () => {
    const wrapper = createWrapper()
    const toolbar = wrapper.get('.lightbox-toolbar')
    await vi.advanceTimersByTimeAsync(2500)
    expect(toolbar.classes()).toContain('hidden')

    wrapper.get<HTMLInputElement>('input[type="range"]').element.focus()
    await wrapper.vm.$nextTick()
    expect(toolbar.classes()).not.toContain('hidden')
    await toolbar.trigger('mousemove')
    await vi.advanceTimersByTimeAsync(3000)
    expect(toolbar.classes()).not.toContain('hidden')

    wrapper.get<HTMLButtonElement>('[aria-label="common.zoomIn"]').element.focus()
    await vi.advanceTimersByTimeAsync(3000)
    expect(toolbar.classes()).not.toContain('hidden')
    wrapper.get<HTMLButtonElement>('[aria-label="common.close"]').element.focus()
    await vi.advanceTimersByTimeAsync(2499)
    expect(toolbar.classes()).not.toContain('hidden')
    await vi.advanceTimersByTimeAsync(1)
    expect(toolbar.classes()).toContain('hidden')
  })

  it('updates zoom controls and auto-hides toolbar controls after inactivity', async () => {
    const wrapper = createWrapper()

    expect(wrapper.find('.zoom-indicator').text()).toBe('100%')

    wrapper.find('.lightbox-content').element.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -100,
        clientX: 200,
        clientY: 150,
        bubbles: true,
        cancelable: true,
      })
    )
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.zoom-indicator').text()).toBe('125%')

    await wrapper.find('[aria-label="common.resetZoom"]').trigger('click')
    expect(wrapper.find('.zoom-indicator').text()).toBe('100%')

    await wrapper.find('.media-stage').trigger('dblclick', { clientX: 220, clientY: 180 })
    expect(wrapper.find('.zoom-indicator').text()).toBe('200%')

    await wrapper.find('input[type="range"]').setValue('3')
    expect(wrapper.find('.zoom-indicator').text()).toBe('300%')

    await wrapper.find('[aria-label="common.resetZoom"]').trigger('click')
    expect(wrapper.find('.zoom-indicator').text()).toBe('100%')

    wrapper.find('.lightbox-shell').trigger('mousemove')
    await vi.advanceTimersByTimeAsync(2500)
    expect(wrapper.find('.lightbox-toolbar').classes()).toContain('hidden')
  })

  it('downloads current image and unlocks body scroll when closed/unmounted', async () => {
    const originalCreateElement = document.createElement.bind(document)
    const clickMock = vi.fn()
    const anchorStub = {
      href: '',
      download: '',
      rel: '',
      click: clickMock,
    }

    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((
      tagName: string
    ) => {
      if (tagName === 'a') {
        return anchorStub as unknown as HTMLAnchorElement
      }
      return originalCreateElement(tagName)
    }) as typeof document.createElement)

    const wrapper = createWrapper({ isOpen: false })

    await wrapper.setProps({ isOpen: true })
    await wrapper.find('[aria-label="common.download"]').trigger('click')

    expect(anchorStub.href).toBe('https://cdn.example.com/media/img-1')
    expect(anchorStub.download).toBe('media-img-1')
    expect(clickMock).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ isOpen: false })
    expect(document.body.style.position).toBe('')

    wrapper.unmount()
    expect(document.body.style.position).toBe('')

    createElementSpy.mockRestore()
  })

  it('does not release another dialog scroll lock when mounted and unmounted closed', () => {
    lockBodyScroll()
    const wrapper = createWrapper({ isOpen: false })

    try {
      expect(document.body.style.position).toBe('fixed')
      wrapper.unmount()
      expect(document.body.style.position).toBe('fixed')
    } finally {
      wrapper.unmount()
      unlockBodyScroll()
    }
    expect(document.body.style.position).toBe('')
  })

  it.each([false, true])(
    'releases only its own scroll lock on unmount (closed first: %s)',
    async (closeFirst) => {
      lockBodyScroll()
      const wrapper = createWrapper()

      try {
        if (closeFirst) await wrapper.setProps({ isOpen: false })
        expect(document.body.style.position).toBe('fixed')

        wrapper.unmount()
        expect(document.body.style.position).toBe('fixed')
      } finally {
        wrapper.unmount()
        unlockBodyScroll()
      }
      expect(document.body.style.position).toBe('')
    }
  )
})
