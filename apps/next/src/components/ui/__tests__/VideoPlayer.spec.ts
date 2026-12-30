import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { apiClient } from '@/api/client'
import en from '@/i18n/locales/en.json'
import VideoPlayer from '../VideoPlayer.vue'
import { useVideoSettings } from '@/composables/useVideoSettings'
import vClickOutside from '@/directives/clickOutside'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en },
})

type VideoPlayerProps = InstanceType<typeof VideoPlayer>['$props']

const createWrapper = (props: VideoPlayerProps, attachTo?: HTMLElement) => {
  return mount(VideoPlayer, {
    props,
    ...(attachTo ? { attachTo } : {}),
    global: {
      plugins: [i18n],
      directives: {
        'click-outside': vClickOutside,
      },
    },
  })
}

function pendingPlayback() {
  let reject!: (error: DOMException) => void
  const promise = new Promise<void>((_, fail) => {
    reject = fail
  })
  return { promise, reject }
}

function mockSubtitleObjectUrls() {
  const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  const create = vi.fn(() => 'blob:subtitle-1')
  const revoke = vi.fn()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
  return {
    create,
    revoke,
    restore() {
      if (originalCreate) Object.defineProperty(URL, 'createObjectURL', originalCreate)
      else Reflect.deleteProperty(URL, 'createObjectURL')
      if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalRevoke)
      else Reflect.deleteProperty(URL, 'revokeObjectURL')
    },
  }
}

type MockSubtitleTextTrack = TextTrack & {
  emitCueChange: () => void
  setCues: (cues: ArrayLike<{ text: string }>) => void
}

function mockVideoTextTracks(video: HTMLVideoElement) {
  let readyState: number = HTMLMediaElement.HAVE_NOTHING
  const tracksBySource = new Map<string, MockSubtitleTextTrack>()
  Object.defineProperty(video, 'readyState', {
    configurable: true,
    get: () => readyState,
  })
  Object.defineProperty(video, 'textTracks', {
    configurable: true,
    get: () => {
      const source = video.querySelector('track')?.getAttribute('src')
      return source ? [getTrack(source)] : []
    },
  })

  function getTrack(source: string): MockSubtitleTextTrack {
    const existing = tracksBySource.get(source)
    if (existing) return existing

    let activeCues: ArrayLike<{ text: string }> | null = null
    const listeners = new Set<EventListenerOrEventListenerObject>()
    const track = {
      language: 'en',
      mode: 'disabled' as TextTrackMode,
      get activeCues() {
        return activeCues
      },
      addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'cuechange') listeners.add(listener)
      }),
      removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'cuechange') listeners.delete(listener)
      }),
      setCues(cues: ArrayLike<{ text: string }>) {
        activeCues = cues
      },
      emitCueChange() {
        const event = new Event('cuechange')
        listeners.forEach((listener) => {
          if (typeof listener === 'function') listener.call(track as unknown as TextTrack, event)
          else listener.handleEvent(event)
        })
      },
    } as unknown as MockSubtitleTextTrack
    tracksBySource.set(source, track)
    return track
  }

  return {
    getTrack,
    markMetadataReady() {
      readyState = HTMLMediaElement.HAVE_METADATA
    },
  }
}

function tapSurface(target: Element) {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, buttons: 1 }))
  target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
}

function subtitleTrack(language: string, text = '') {
  return Object.assign(new EventTarget(), {
    language,
    mode: 'disabled',
    activeCues: text ? [{ text }] : [],
  })
}

describe('VideoPlayer', () => {
  let mockPlay: Mock<HTMLMediaElement['play']>
  let mockPause: Mock<HTMLMediaElement['pause']>

  beforeEach(() => {
    mockPlay = vi.fn<HTMLMediaElement['play']>().mockResolvedValue(undefined)
    mockPause = vi.fn<HTMLMediaElement['pause']>()
    HTMLMediaElement.prototype.play = mockPlay
    HTMLMediaElement.prototype.pause = mockPause
    HTMLMediaElement.prototype.load = vi.fn()

    Object.defineProperty(document, 'pictureInPictureEnabled', {
      writable: true,
      value: true,
    })
    Object.defineProperty(document, 'pictureInPictureElement', {
      writable: true,
      value: null,
    })
    Object.defineProperty(document, 'fullscreenElement', {
      writable: true,
      value: null,
    })
    document.exitFullscreen = vi.fn().mockResolvedValue(undefined)
    document.exitPictureInPicture = vi.fn().mockResolvedValue(undefined)

    HTMLVideoElement.prototype.requestPictureInPicture = vi.fn().mockResolvedValue({})
    Element.prototype.requestFullscreen = vi.fn().mockResolvedValue(undefined)

    Object.defineProperty(HTMLMediaElement.prototype, 'buffered', {
      get: () => ({
        length: 1,
        start: () => 0,
        end: () => 10,
      }),
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('ignores native events from a previous media source and bounds seek accessibility values', async () => {
    const wrapper = createWrapper({ src: '/first.mp4' })
    try {
      const video = wrapper.get<HTMLVideoElement>('video')
      let currentSrc = video.element.src
      Object.defineProperties(video.element, {
        currentSrc: { configurable: true, get: () => currentSrc },
        duration: { configurable: true, value: 120 },
        currentTime: { configurable: true, writable: true, value: 180 },
      })
      await wrapper.setProps({ src: '/second.mp4' })
      for (const type of [
        'play',
        'playing',
        'pause',
        'ended',
        'loadedmetadata',
        'durationchange',
        'timeupdate',
        'waiting',
        'canplay',
        'progress',
        'error',
        'seeking',
        'seeked',
      ]) {
        await video.trigger(type)
      }
      for (const type of ['play', 'pause', 'ended', 'ready', 'timeupdate']) {
        expect(wrapper.emitted(type)).toBeUndefined()
      }
      const slider = wrapper.get('[role=slider]')
      expect(slider.attributes('aria-valuemax')).toBe('0')
      expect(slider.attributes('aria-valuenow')).toBe('0')
      expect(slider.attributes('aria-disabled')).toBe('true')
      expect(wrapper.get('.vp').classes()).not.toContain('is-buffering')
      expect(wrapper.get('.vp__recovery').classes()).not.toContain('is-active')

      currentSrc = video.element.src
      await video.trigger('loadedmetadata')
      await video.trigger('timeupdate')
      expect(wrapper.emitted('ready')).toHaveLength(1)
      expect(wrapper.emitted('timeupdate')).toEqual([[180]])
      expect(slider.attributes('aria-valuemax')).toBe('120')
      expect(slider.attributes('aria-valuenow')).toBe('120')
      expect(slider.attributes('aria-disabled')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
  })

  describe('Display modes', () => {
    it('tracks fullscreen only for the owning player and ignores a late request result', async () => {
      const first = createWrapper({ src: '/first.mp4' }, document.body)
      const second = createWrapper({ src: '/second.mp4' }, document.body)
      const firstPlayer = first.get<HTMLElement>('.vp')
      const secondPlayer = second.get<HTMLElement>('.vp')
      const firstButton = first.get('button[aria-label="Fullscreen"]')
      const secondButton = second.get('button[aria-label="Fullscreen"]')
      const change = async (element: Element | null) => {
        Object.defineProperty(document, 'fullscreenElement', { value: element })
        document.dispatchEvent(new Event('fullscreenchange'))
        await first.vm.$nextTick()
      }
      try {
        await change(firstPlayer.element)
        expect(firstPlayer.classes()).toContain('is-fullscreen')
        expect(secondPlayer.classes()).not.toContain('is-fullscreen')
        expect(firstButton.attributes('aria-pressed')).toBe('true')
        expect(secondButton.attributes('aria-pressed')).toBe('false')

        const request = Promise.withResolvers<void>()
        const enter = vi
          .spyOn(secondPlayer.element, 'requestFullscreen')
          .mockReturnValue(request.promise)
        await secondButton.trigger('click')
        expect(enter).toHaveBeenCalledOnce()
        expect(document.exitFullscreen).not.toHaveBeenCalled()
        await change(secondPlayer.element)
        expect(firstPlayer.classes()).not.toContain('is-fullscreen')
        expect(secondPlayer.classes()).toContain('is-fullscreen')
        await secondButton.trigger('click')
        expect(document.exitFullscreen).toHaveBeenCalledOnce()
        await change(null)
        request.resolve()
        await flushPromises()
        expect(secondPlayer.classes()).not.toContain('is-fullscreen')
      } finally {
        first.unmount()
        second.unmount()
      }
    })

    it('requests picture-in-picture for this video and exits only its own session', async () => {
      const wrapper = createWrapper({ src: '/second.mp4' })
      const video = wrapper.get<HTMLVideoElement>('video').element
      const button = wrapper.get('button[aria-label="Picture in picture"]')
      try {
        Object.defineProperty(document, 'pictureInPictureElement', {
          value: document.createElement('video'),
        })
        await button.trigger('click')
        expect(video.requestPictureInPicture).toHaveBeenCalledOnce()
        expect(document.exitPictureInPicture).not.toHaveBeenCalled()
        expect(button.attributes('aria-pressed')).toBe('false')

        Object.defineProperty(document, 'pictureInPictureElement', { value: video })
        await wrapper.get('video').trigger('enterpictureinpicture')
        expect(button.attributes('aria-pressed')).toBe('true')
        await button.trigger('click')
        expect(document.exitPictureInPicture).toHaveBeenCalledOnce()
        expect(video.requestPictureInPicture).toHaveBeenCalledOnce()
        Object.defineProperty(document, 'pictureInPictureElement', { value: null })
        await wrapper.get('video').trigger('leavepictureinpicture')
        expect(button.attributes('aria-pressed')).toBe('false')
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe('Volume controls', () => {
    beforeEach(() => {
      const { settings, setVolume, setMuted } = useVideoSettings()
      const { volume, muted } = settings.value
      setVolume(0.5)
      setMuted(false)
      return () => {
        setVolume(volume)
        setMuted(muted)
      }
    })

    it('applies each volume key press before the media volumechange event', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const video = wrapper.get<HTMLVideoElement>('video').element
        const slider = wrapper.get<HTMLInputElement>('.vp__volume-track input')
        await slider.setValue('40')
        const player = wrapper.get<HTMLElement>('.vp').element
        player.focus()
        for (const key of ['ArrowUp', 'ArrowUp', 'ArrowDown']) {
          player.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
          )
        }
        expect(video.volume).toBeCloseTo(0.5)
        await wrapper.get('video').trigger('volumechange')
        expect(slider.element.value).toBe('50')
        expect(wrapper.get('.vp__indicator-val').text()).toBe('50%')
      } finally {
        wrapper.unmount()
      }
    })

    it('keeps the suspended inline media aligned with volume and mute changes in another player', async () => {
      const inline = createWrapper({ src: '/inline.mp4' }, document.body)
      const expanded = createWrapper({ src: '/expanded.mp4' }, document.body)
      const inlineVideo = inline.get<HTMLVideoElement>('video')
      const expandedVideo = expanded.get<HTMLVideoElement>('video')

      try {
        await flushPromises()
        await inline.setProps({ suspended: true })
        await expanded.get<HTMLInputElement>('.vp__volume-track input').setValue('20')
        await expanded.get('button[aria-label="Mute"]').trigger('click')
        await expandedVideo.trigger('volumechange')
        await flushPromises()
        expect(expandedVideo.element.volume).toBeCloseTo(0.2)
        expect(expandedVideo.element.muted).toBe(true)

        expanded.unmount()
        await inline.setProps({ suspended: false })
        expect(inline.get('video').element).toBe(inlineVideo.element)
        expect(inline.get<HTMLInputElement>('.vp__volume-track input').element.value).toBe('20')
        expect(inline.find('button[aria-label="Unmute"]').exists()).toBe(true)
        expect(inlineVideo.element.volume).toBeCloseTo(0.2)
        expect(inlineVideo.element.muted).toBe(true)

        await inlineVideo.trigger('volumechange')
        expect(inline.get<HTMLInputElement>('.vp__volume-track input').element.value).toBe('20')
        expect(inline.find('button[aria-label="Unmute"]').exists()).toBe(true)
      } finally {
        expanded.unmount()
        inline.unmount()
      }
    })

    it('continues a volume swipe from the slider setting', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const player = wrapper.get('.vp').element
        vi.spyOn(player, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200))
        const video = wrapper.get<HTMLVideoElement>('video').element
        const slider = wrapper.get<HTMLInputElement>('.vp__volume-track input')
        await slider.setValue('20')
        expect(video.volume).toBeCloseTo(0.2)
        const pointer = { bubbles: true, buttons: 1, clientX: 300 }
        player.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientY: 100 }))
        player.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientY: 120 }))
        player.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
        await wrapper.vm.$nextTick()

        expect(video.volume).toBeCloseTo(0.08)
        expect(slider.element.value).toBe('8')
        expect(wrapper.get('.vp__indicator-val').text()).toBe('8%')
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe('Brightness controls', () => {
    beforeEach(() => {
      const { settings, setBrightness } = useVideoSettings()
      const { brightness } = settings.value
      setBrightness(0.5)
      return () => setBrightness(brightness)
    })

    it('applies session brightness on mount and restores it after buffering', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' })
      try {
        const video = wrapper.get<HTMLVideoElement>('video')
        expect(video.element.style.filter).toBe('brightness(0.5)')
        await video.trigger('waiting')
        expect(video.element.style.filter).toBe('brightness(0.35)')
        await video.trigger('playing')
        expect(video.element.style.filter).toBe('brightness(0.5)')
        const { setBrightness } = useVideoSettings()
        setBrightness(0)
        await wrapper.vm.$nextTick()
        expect(video.element.style.filter).toBe('brightness(0)')
        setBrightness(1)
        await wrapper.vm.$nextTick()
        expect(video.element.style.filter).toBe('')
      } finally {
        wrapper.unmount()
      }
    })

    it('starts the next swipe from the latest shared brightness setting', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const player = wrapper.get('.vp').element
        vi.spyOn(player, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200))
        const { setBrightness } = useVideoSettings()
        setBrightness(0.25)
        await wrapper.vm.$nextTick()
        const pointer = { bubbles: true, buttons: 1, clientX: 100 }
        player.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientY: 100 }))
        player.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientY: 120 }))
        player.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
        await wrapper.vm.$nextTick()
        expect(wrapper.get('.vp__indicator-val').text()).toBe('13%')
        expect(wrapper.get<HTMLVideoElement>('video').element.style.filter).toBe('brightness(0.13)')
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe('Background playback', () => {
    it('pauses behind the lightbox and leaves document shortcuts to the visible video', async () => {
      const inline = createWrapper({ src: '/inline.mp4' }, document.body)
      const expanded = createWrapper({ src: '/expanded.mp4' }, document.body)
      const video = inline.get<HTMLVideoElement>('video')
      const pressPlay = () =>
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', cancelable: true }))

      try {
        video.element.currentTime = 30
        await video.trigger('play')
        await inline.setProps({ suspended: true })
        expect(mockPause).toHaveBeenCalledOnce()
        expect(mockPause.mock.contexts[0]).toBe(video.element)
        expect(inline.get('.vp').attributes('inert')).toBeDefined()
        expect(document.activeElement).toBe(document.body)
        pressPlay()
        expect(mockPlay).toHaveBeenCalledOnce()
        expect(mockPlay.mock.contexts[0]).toBe(expanded.get('video').element)

        expanded.unmount()
        await inline.setProps({ suspended: false })
        expect(inline.get('.vp').attributes('inert')).toBeUndefined()
        expect(video.element.currentTime).toBe(30)
        expect(mockPlay).toHaveBeenCalledOnce()
        pressPlay()
        expect(mockPlay.mock.contexts[1]).toBe(video.element)
      } finally {
        expanded.unmount()
        inline.unmount()
      }
    })

    it.each([false, true])(
      'disables cached page controls and preserves active PiP (PiP: %s)',
      async (pictureInPicture) => {
        vi.useFakeTimers({ now: 1_000 })
        const visible = ref(true)
        const otherPage = defineComponent({ render: () => h('div') })
        const host = defineComponent({
          setup: () => () =>
            h(KeepAlive, () =>
              visible.value ? h(VideoPlayer, { src: '/clip.mp4' }) : h(otherPage)
            ),
        })
        const wrapper = mount(host, {
          attachTo: document.body,
          global: { plugins: [i18n], directives: { 'click-outside': vClickOutside } },
        })

        try {
          const video = wrapper.get('video')
          await video.trigger('play')
          if (pictureInPicture) {
            Object.defineProperty(document, 'pictureInPictureElement', { value: video.element })
            await video.trigger('enterpictureinpicture')
          }
          tapSurface(wrapper.get('.vp').element)
          visible.value = false
          await nextTick()
          await vi.advanceTimersByTimeAsync(350)
          expect(mockPause).toHaveBeenCalledTimes(pictureInPicture ? 0 : 1)
          const key = new KeyboardEvent('keydown', { key: 'k', cancelable: true })
          document.dispatchEvent(key)
          expect(key.defaultPrevented).toBe(false)
          expect(mockPlay).not.toHaveBeenCalled()

          if (pictureInPicture) {
            Object.defineProperty(document, 'pictureInPictureElement', { value: null })
            await video.trigger('leavepictureinpicture')
          }
          expect(mockPause).toHaveBeenCalledOnce()

          visible.value = true
          await nextTick()
          expect(wrapper.get('video').element).toBe(video.element)
          expect(mockPlay).not.toHaveBeenCalled()
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', cancelable: true }))
          expect(mockPlay).toHaveBeenCalledOnce()
        } finally {
          wrapper.unmount()
          vi.useRealTimers()
        }
      }
    )

    it('keeps interrupted retries actionable and ignores their late failures', async () => {
      const wrapper = createWrapper({ src: '/retry.mp4' }, document.body)
      const attempt = pendingPlayback()
      mockPlay.mockReturnValueOnce(attempt.promise)

      try {
        await wrapper.get('video').trigger('error')
        const retry = wrapper.get('.vp__recovery button')
        await retry.trigger('click')
        await wrapper.setProps({ suspended: true })
        await wrapper.setProps({ suspended: false })
        expect(retry.attributes('aria-disabled')).toBeUndefined()
        await retry.trigger('click')
        await wrapper.get('video').trigger('playing')
        attempt.reject(new DOMException('Interrupted', 'AbortError'))
        await flushPromises()
        expect(wrapper.find('.vp__recovery button').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe('Keyboard shortcuts', () => {
    function pressShortcut(player: HTMLElement, key: string, repeat = false) {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })
      player.dispatchEvent(event)
      return event.defaultPrevented
    }

    it.each(['.vp', '.vp__progress'])(
      'accumulates seeks before timeupdate on %s',
      async (target) => {
        const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
        try {
          const video = wrapper.get<HTMLVideoElement>('video')
          Object.defineProperty(video.element, 'duration', { value: 100 })
          video.element.currentTime = 80
          await video.trigger('loadedmetadata')
          await video.trigger('timeupdate')
          const control = wrapper.get<HTMLElement>(target).element
          control.focus()
          const press = (key: string) =>
            control.dispatchEvent(
              new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
            )
          video.element.currentTime = 88
          press('ArrowRight')
          press('ArrowRight')
          expect(video.element.currentTime).toBeCloseTo(98)
          press('ArrowRight')
          await wrapper.vm.$nextTick()
          expect(video.element.currentTime).toBe(100)
          expect(wrapper.get('.vp__indicator-val').text()).toBe('2s')
          expect(wrapper.get('.vp__progress').attributes('aria-valuenow')).toBe('100')
          press('ArrowLeft')
          expect(video.element.currentTime).toBeCloseTo(95)
        } finally {
          wrapper.unmount()
        }
      }
    )

    it('does not seek or show a skip indicator before metadata arrives', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const video = wrapper.get<HTMLVideoElement>('video').element
        video.currentTime = 12
        const player = wrapper.get<HTMLElement>('.vp')
        player.element.focus()
        await player.trigger('keydown', { key: 'ArrowRight' })
        expect(video.currentTime).toBe(12)
        expect(wrapper.find('.vp__indicator').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    })

    it('keeps Shift seeking on the progress bar and leaves browser and IME keys alone', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const video = wrapper.get<HTMLVideoElement>('video')
        Object.defineProperty(video.element, 'duration', { value: 100 })
        await video.trigger('loadedmetadata')
        const progress = wrapper.get<HTMLElement>('.vp__progress').element
        progress.focus()
        for (const modifier of [{ altKey: true }, { ctrlKey: true }, { isComposing: true }]) {
          const event = new KeyboardEvent('keydown', {
            key: 'ArrowRight',
            bubbles: true,
            cancelable: true,
            ...modifier,
          })
          progress.dispatchEvent(event)
          expect(event.defaultPrevented).toBe(false)
          expect(video.element.currentTime).toBe(0)
        }
        await wrapper.get('.vp__progress').trigger('keydown', { key: 'ArrowRight', shiftKey: true })
        expect(video.element.currentTime).toBe(15)
      } finally {
        wrapper.unmount()
      }
    })

    it('leaves arrow keys on the volume slider to its native keyboard behavior', async () => {
      const wrapper = createWrapper({ src: 'https://example.com/video.mp4' }, document.body)

      try {
        const video = wrapper.get<HTMLVideoElement>('video')
        Object.defineProperty(video.element, 'duration', { value: 120, configurable: true })
        video.element.currentTime = 30
        await video.trigger('loadedmetadata')
        await video.trigger('timeupdate')
        const initialVolume = video.element.volume
        const slider = wrapper.get<HTMLInputElement>('.vp__volume-track input')
        slider.element.focus()

        for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
          const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
          slider.element.dispatchEvent(event)

          expect(event.defaultPrevented).toBe(false)
          expect(document.activeElement).toBe(slider.element)
          expect(video.element.currentTime).toBe(30)
          expect(video.element.volume).toBe(initialVolume)
        }
      } finally {
        wrapper.unmount()
      }
    })

    it.each([
      { key: 'f', ctrlKey: true },
      { key: 'f', metaKey: true },
      { key: 'ArrowLeft', altKey: true },
      { key: 'ArrowRight', shiftKey: true },
      { key: 'k', isComposing: true },
      { key: 'k', keyCode: 229 },
    ])('leaves modified or composing shortcuts to their owner (%j)', async (shortcut) => {
      const wrapper = createWrapper({ src: 'https://example.com/video.mp4' }, document.body)

      try {
        const video = wrapper.get<HTMLVideoElement>('video')
        Object.defineProperty(video.element, 'duration', { value: 120, configurable: true })
        video.element.currentTime = 30
        await video.trigger('loadedmetadata')
        await video.trigger('timeupdate')
        wrapper.get<HTMLElement>('.vp').element.focus()
        const event = new KeyboardEvent('keydown', {
          ...shortcut,
          bubbles: true,
          cancelable: true,
        })
        document.activeElement?.dispatchEvent(event)

        expect(event.defaultPrevented).toBe(false)
        expect(video.element.currentTime).toBe(30)
        expect(mockPlay).not.toHaveBeenCalled()
        expect(Element.prototype.requestFullscreen).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    })

    it.each([' ', 'k'])('toggles playback only once for held %j', async (key) => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const player = wrapper.get<HTMLElement>('.vp').element
        player.focus()
        expect(pressShortcut(player, key)).toBe(true)
        expect(mockPlay).toHaveBeenCalledOnce()
        await wrapper.get('video').trigger('play')
        expect(pressShortcut(player, key, true)).toBe(true)
        expect(mockPause).not.toHaveBeenCalled()
        expect(pressShortcut(player, key)).toBe(true)
        expect(mockPause).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
      }
    })

    it('does not undo mute on a held key', () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const video = wrapper.get<HTMLVideoElement>('video').element
        const player = wrapper.get<HTMLElement>('.vp').element
        player.focus()
        const muted = video.muted
        expect(pressShortcut(player, 'm')).toBe(true)
        expect(pressShortcut(player, 'm', true)).toBe(true)
        expect(video.muted).toBe(!muted)
        expect(pressShortcut(player, 'm')).toBe(true)
        expect(video.muted).toBe(muted)
      } finally {
        wrapper.unmount()
      }
    })

    it('does not exit fullscreen on a held key', () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const player = wrapper.get<HTMLElement>('.vp').element
        player.focus()
        expect(pressShortcut(player, 'f')).toBe(true)
        expect(player.requestFullscreen).toHaveBeenCalledOnce()
        Object.defineProperty(document, 'fullscreenElement', { value: player })
        expect(pressShortcut(player, 'f', true)).toBe(true)
        expect(document.exitFullscreen).not.toHaveBeenCalled()
        expect(pressShortcut(player, 'f')).toBe(true)
        expect(document.exitFullscreen).toHaveBeenCalledOnce()
      } finally {
        Object.defineProperty(document, 'fullscreenElement', { value: null })
        wrapper.unmount()
      }
    })

    it('keeps seeking and adjusting volume with repeated arrows on the focused player', async () => {
      const wrapper = createWrapper({ src: 'https://example.com/video.mp4' }, document.body)

      try {
        const video = wrapper.get<HTMLVideoElement>('video')
        Object.defineProperty(video.element, 'duration', { value: 120, configurable: true })
        video.element.currentTime = 30
        await video.trigger('loadedmetadata')
        await video.trigger('timeupdate')
        const player = wrapper.get<HTMLElement>('.vp').element
        player.focus()

        expect(pressShortcut(player, 'ArrowRight')).toBe(true)
        expect(video.element.currentTime).toBe(35)
        expect(pressShortcut(player, 'ArrowRight', true)).toBe(true)
        expect(video.element.currentTime).toBe(40)
        video.element.volume = 0.5
        expect(pressShortcut(player, 'ArrowDown', true)).toBe(true)
        expect(video.element.volume).toBeCloseTo(0.4)
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe('Panel focus', () => {
    it('contains Tab in the mobile sheet until the player enters fullscreen', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('matchMedia', (media: string) =>
        Object.assign(new EventTarget(), { media, matches: media === '(max-width: 768px)' })
      )
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const trigger = wrapper.get<HTMLButtonElement>('button[aria-label="Settings"]')
        trigger.element.focus()
        await trigger.trigger('click')
        await vi.advanceTimersByTimeAsync(32)
        const panel = wrapper.get('[role="dialog"]')
        expect(panel.attributes('aria-modal')).toBe('true')
        const buttons = panel.findAll('button')
        for (const button of buttons) {
          Object.defineProperty(button.element, 'offsetParent', { value: panel.element })
        }
        const close = panel.get<HTMLButtonElement>('.vp__btn--close').element
        const backTab = () =>
          new KeyboardEvent('keydown', {
            key: 'Tab',
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          })
        expect(close.dispatchEvent(backTab())).toBe(false)
        expect(document.activeElement).toBe(buttons.at(-1)?.element)

        Object.defineProperty(document, 'fullscreenElement', { value: wrapper.get('.vp').element })
        document.dispatchEvent(new Event('fullscreenchange'))
        await nextTick()
        expect(panel.attributes('aria-modal')).toBeUndefined()
        close.focus()
        expect(close.dispatchEvent(backTab())).toBe(true)
      } finally {
        wrapper.unmount()
        vi.unstubAllGlobals()
        vi.useRealTimers()
      }
    })

    it.each(['Settings', 'Subtitles'])(
      'moves keyboard focus into %s and dismisses it when focus leaves',
      async (label) => {
        const wrapper = createWrapper(
          {
            src: '/fixture.mp4',
            subtitles: label === 'Subtitles' ? [{ language: 'en', url: '/en.vtt' }] : [],
          },
          document.body
        )
        const outside = document.createElement('button')
        document.body.append(outside)
        try {
          const trigger = wrapper.get<HTMLButtonElement>(`button[aria-label="${label}"]`)
          trigger.element.focus()
          await trigger.trigger('click')
          const popup = wrapper.get('[role="dialog"]')
          expect(popup.attributes('aria-label')).toBe(label)
          expect(popup.attributes('aria-modal')).toBeUndefined()
          expect(document.activeElement).toBe(popup.get('.vp__btn--close').element)

          popup.get<HTMLButtonElement>('.vp__chip, .vp__sub-item').element.focus()
          await nextTick()
          expect(trigger.attributes('aria-expanded')).toBe('true')
          outside.focus()
          await nextTick()
          expect(wrapper.find('.vp__panel').exists()).toBe(false)
          expect(document.activeElement).toBe(outside)
        } finally {
          wrapper.unmount()
          outside.remove()
        }
      }
    )

    it.each([
      { panel: 'settings', action: 'choice' },
      { panel: 'settings', action: 'close' },
      { panel: 'settings', action: 'escape' },
      { panel: 'settings', action: 'backdrop-enter' },
      { panel: 'settings', action: 'backdrop-space' },
      { panel: 'subtitles', action: 'choice' },
      { panel: 'subtitles', action: 'close' },
      { panel: 'subtitles', action: 'escape' },
      { panel: 'subtitles', action: 'backdrop-enter' },
      { panel: 'subtitles', action: 'backdrop-space' },
    ])('returns focus to $panel after $action closes its panel', async ({ panel, action }) => {
      const wrapper = createWrapper(
        {
          src: '/fixture.mp4',
          subtitles: panel === 'subtitles' ? [{ language: 'en', url: '/en.vtt' }] : [],
        },
        document.body
      )
      try {
        const isSettings = panel === 'settings'
        const trigger = wrapper.get<HTMLButtonElement>(
          `button[aria-label="${isSettings ? 'Settings' : 'Subtitles'}"]`
        )
        trigger.element.focus()
        await trigger.trigger('click')
        const popup = wrapper.get(isSettings ? '.vp__panel--settings' : '.vp__panel--subs')
        const target = action.startsWith('backdrop-')
          ? wrapper.get<HTMLElement>('.vp__panel-backdrop')
          : popup.get<HTMLButtonElement>(
              action === 'close' ? '.vp__btn--close' : isSettings ? '.vp__chip' : '.vp__sub-item'
            )
        target.element.focus()
        if (action.startsWith('backdrop-')) {
          await target.trigger('keydown', { key: action === 'backdrop-enter' ? 'Enter' : ' ' })
        } else if (action === 'escape') {
          await target.trigger('keydown', { key: 'Escape' })
        } else {
          await target.trigger('click')
        }
        expect(wrapper.find('.vp__panel').exists()).toBe(false)
        expect(trigger.attributes('aria-expanded')).toBe('false')
        expect(document.activeElement).toBe(trigger.element)
      } finally {
        wrapper.unmount()
      }
    })

    it.each(['Settings', 'Subtitles'])(
      'does not reclaim focus after an outside click closes %s',
      async (label) => {
        const outside = document.createElement('button')
        document.body.append(outside)
        const wrapper = createWrapper(
          {
            src: '/fixture.mp4',
            subtitles: label === 'Subtitles' ? [{ language: 'en', url: '/en.vtt' }] : [],
          },
          document.body
        )
        try {
          const trigger = wrapper.get<HTMLButtonElement>(`button[aria-label="${label}"]`)
          await trigger.trigger('click')
          wrapper.get<HTMLButtonElement>('.vp__panel .vp__btn--close').element.focus()
          outside.focus()
          outside.click()
          await nextTick()
          expect(wrapper.find('.vp__panel').exists()).toBe(false)
          expect(document.activeElement).toBe(outside)
        } finally {
          wrapper.unmount()
          outside.remove()
        }
      }
    )

    it('does not restore focus into a player that becomes suspended', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      try {
        const trigger = wrapper.get<HTMLButtonElement>('button[aria-label="Settings"]')
        await trigger.trigger('click')
        wrapper.get<HTMLButtonElement>('.vp__panel .vp__btn--close').element.focus()
        const focus = vi.spyOn(trigger.element, 'focus')
        await wrapper.setProps({ suspended: true })
        expect(wrapper.find('.vp__panel').exists()).toBe(false)
        expect(focus).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe('Subtitle tracks', () => {
    const subtitles = [
      { language: 'fr', url: '/fr.vtt' },
      { language: 'en', url: '/en.vtt' },
    ]

    it.each([
      { delivery: 'initial', preferred: 'fr', expected: 'fr' },
      { delivery: 'initial', preferred: null, expected: 'en' },
      { delivery: 'delayed', preferred: 'fr', expected: 'fr' },
      { delivery: 'delayed', preferred: 'ja', expected: 'en' },
    ])(
      'selects $expected for $delivery VTT tracks with preference $preferred',
      async ({ delivery, preferred, expected }) => {
        const { settings, setSubtitleLanguage } = useVideoSettings()
        const previous = settings.value.subtitleLanguage
        setSubtitleLanguage(preferred)
        const wrapper = createWrapper({
          src: '/video.mp4',
          subtitles: delivery === 'initial' ? subtitles : [],
        })
        const video = wrapper.get('video')
        const tracks = subtitles.map(({ language }) => subtitleTrack(language, language))
        Object.defineProperty(video.element, 'textTracks', { value: tracks })

        try {
          if (delivery === 'delayed') await wrapper.setProps({ subtitles })
          await video.trigger('loadedmetadata')

          expect(wrapper.get('[aria-label="Subtitles"]').attributes('aria-pressed')).toBe('true')
          expect(wrapper.get('track[default]').attributes('srclang')).toBe(expected)
          expect(wrapper.get('.vp__subtitle-text').text()).toBe(expected)
          expect(
            tracks.filter((track) => track.mode === 'hidden').map((track) => track.language)
          ).toEqual([expected])
          expect(settings.value.subtitleLanguage).toBe(preferred)
        } finally {
          wrapper.unmount()
          setSubtitleLanguage(previous)
        }
      }
    )

    it('renders the exact saved subtitle language when another region is listed first', async () => {
      const { settings, setSubtitleLanguage } = useVideoSettings()
      const previous = settings.value.subtitleLanguage
      setSubtitleLanguage('zh-TW')
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [
          { language: 'zh-CN', url: '/zh-cn.vtt' },
          { language: 'zh-TW', url: '/zh-tw.vtt' },
        ],
      })
      const video = wrapper.get('video')
      const simplified = subtitleTrack('zh-CN', '简体字幕')
      const traditional = subtitleTrack('zh-TW', '繁體字幕')
      Object.defineProperty(video.element, 'textTracks', { value: [simplified, traditional] })

      try {
        await video.trigger('loadedmetadata')
        expect(wrapper.get('track[default]').attributes('srclang')).toBe('zh-TW')
        expect(wrapper.get('.vp__subtitle-text').text()).toBe('繁體字幕')
        expect(simplified.mode).toBe('disabled')
        expect(traditional.mode).toBe('hidden')
        expect(settings.value.subtitleLanguage).toBe('zh-TW')
      } finally {
        wrapper.unmount()
        setSubtitleLanguage(previous)
      }
    })

    it('keeps subtitles off across file changes and retries until the source changes', async () => {
      const { settings, setSubtitleLanguage } = useVideoSettings()
      const previous = settings.value.subtitleLanguage
      const wrapper = createWrapper({ src: '/video.mp4' })
      const video = wrapper.get('video')
      const track = subtitleTrack('en', 'Caption')
      Object.defineProperty(video.element, 'textTracks', { value: [track] })

      try {
        await wrapper.setProps({ subtitles: [{ language: 'en', url: '/first.vtt' }] })
        await video.trigger('loadedmetadata')
        expect(track.mode).toBe('hidden')
        await wrapper.get('[aria-label="Subtitles"]').trigger('click')
        await wrapper.get('.vp__panel--subs .vp__sub-item').trigger('click')
        expect(track.mode).toBe('disabled')

        await wrapper.setProps({ subtitles: [{ language: 'en', url: '/second.vtt' }] })
        expect(track.mode).toBe('disabled')
        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
        await video.trigger('loadedmetadata')
        await video.trigger('playing')
        expect(wrapper.get('[aria-label="Subtitles"]').attributes('aria-pressed')).toBe('false')
        expect(wrapper.find('.vp__subtitle-text').exists()).toBe(false)
        expect(track.mode).toBe('disabled')

        await wrapper.setProps({ src: '/next.mp4' })
        await video.trigger('loadedmetadata')
        expect(track.mode).toBe('hidden')
        expect(wrapper.get('.vp__subtitle-text').text()).toBe('Caption')
      } finally {
        wrapper.unmount()
        setSubtitleLanguage(previous)
      }
    })

    it('keeps an explicit language when a different player falls back or loses its tracks', async () => {
      const { settings, setSubtitleLanguage } = useVideoSettings()
      const previous = settings.value.subtitleLanguage
      setSubtitleLanguage(null)
      const first = createWrapper({ src: '/first.mp4', subtitles })
      const second = createWrapper({ src: '/second.mp4' })

      try {
        await first.get('[aria-label="Subtitles"]').trigger('click')
        const french = first.get('.vp__panel--subs .vp__sub-item + .vp__sub-item')
        expect(french.text()).toContain('FR')
        await french.trigger('click')
        expect(settings.value.subtitleLanguage).toBe('fr')
        await second.setProps({ subtitles: [{ language: 'en', url: '/en.vtt' }] })
        expect(second.get('track[default]').attributes('srclang')).toBe('en')
        expect(settings.value.subtitleLanguage).toBe('fr')
        await second.setProps({ subtitles: [] })
        expect(settings.value.subtitleLanguage).toBe('fr')
        expect(first.get('track[default]').attributes('srclang')).toBe('fr')
        await second.setProps({ src: '/third.mp4', subtitles })
        expect(second.get('track[default]').attributes('srclang')).toBe('fr')
      } finally {
        first.unmount()
        second.unmount()
        setSubtitleLanguage(previous)
      }
    })

    it('rebinds cues after the rendered file changes in the same language', async () => {
      const { settings, setSubtitleLanguage } = useVideoSettings()
      const previous = settings.value.subtitleLanguage
      const wrapper = createWrapper({ src: '/video.mp4' })
      const video = wrapper.get('video')
      const first = subtitleTrack('en', 'First caption')
      const second = subtitleTrack('en')
      const detachFirst = vi.spyOn(first, 'removeEventListener')
      const detachSecond = vi.spyOn(second, 'removeEventListener')
      Object.defineProperty(video.element, 'textTracks', {
        configurable: true,
        get() {
          const src = video.element.querySelector('track')?.getAttribute('src')
          if (!src) return []
          return src.endsWith('/first.vtt') ? [first] : [second]
        },
      })

      try {
        await wrapper.setProps({ subtitles: [{ language: 'en', url: '/first.vtt' }] })
        await video.trigger('loadedmetadata')
        first.dispatchEvent(new Event('cuechange'))
        await wrapper.vm.$nextTick()
        expect(wrapper.get('.vp__subtitle-text').text()).toBe('First caption')
        detachFirst.mockClear()

        await wrapper.setProps({ subtitles: [{ language: 'en', url: '/second.vtt' }] })
        expect(wrapper.find('.vp__subtitle-text').exists()).toBe(false)
        expect(detachFirst).toHaveBeenCalledWith('cuechange', expect.any(Function))
        expect(second.mode).toBe('hidden')

        first.dispatchEvent(new Event('cuechange'))
        await wrapper.vm.$nextTick()
        expect(wrapper.find('.vp__subtitle-text').exists()).toBe(false)
        second.activeCues.push({ text: 'Second caption' })
        second.dispatchEvent(new Event('cuechange'))
        await wrapper.vm.$nextTick()
        expect(wrapper.get('.vp__subtitle-text').text()).toBe('Second caption')
      } finally {
        wrapper.unmount()
        setSubtitleLanguage(previous)
      }
      expect(detachSecond).toHaveBeenCalledWith('cuechange', expect.any(Function))
    })

    it('shows the active cue immediately and stops listening when playback fails', async () => {
      const { settings, setSubtitleLanguage } = useVideoSettings()
      const previous = settings.value.subtitleLanguage
      const wrapper = createWrapper({ src: '/video.mp4' })
      const video = wrapper.get('video')
      const track = subtitleTrack('en', 'Current caption')
      Object.defineProperty(video.element, 'textTracks', { value: [track] })

      try {
        await video.trigger('loadedmetadata')
        await wrapper.setProps({ subtitles: [{ language: 'en', url: '/current.vtt' }] })
        expect(wrapper.get('.vp__subtitle-text').text()).toBe('Current caption')

        await video.trigger('error')
        track.dispatchEvent(new Event('cuechange'))
        await wrapper.vm.$nextTick()
        expect(wrapper.find('.vp__subtitle-text').exists()).toBe(false)

        await wrapper.get('.vp__retry').trigger('click')
        await video.trigger('loadedmetadata')
        expect(wrapper.get('.vp__subtitle-text').text()).toBe('Current caption')
      } finally {
        wrapper.unmount()
        setSubtitleLanguage(previous)
      }
    })
  })

  describe('Rendering', () => {
    it('renders video element with correct src', () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      expect(video.exists()).toBe(true)
      expect(video.attributes('src')).toBe('https://example.com/video.mp4')
    })

    it('applies poster attribute when provided', () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
        poster: 'https://example.com/poster.jpg',
      })
      const video = wrapper.find('video')
      expect(video.attributes('poster')).toBe('https://example.com/poster.jpg')
    })

    it('sets playsinline attribute by default', () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      expect(video.attributes('playsinline')).toBeDefined()
    })

    it('sets loop attribute when provided', () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
        loop: true,
      })
      const video = wrapper.find('video')
      expect(video.attributes('loop')).toBeDefined()
    })

    it('aborts stale subtitle conversion and skips creating a late blob URL', async () => {
      let resolveFetch!: (response: Response) => void
      const fetchPromise = new Promise<Response>((resolve) => {
        resolveFetch = resolve
      })
      const fetchMock = vi.fn().mockReturnValue(fetchPromise)
      vi.stubGlobal('fetch', fetchMock)

      const originalCreateObjectURL = URL.createObjectURL
      const createObjectURL = vi.fn().mockReturnValue('blob:stale-subtitle')
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: createObjectURL,
      })

      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
        subtitles: [{ language: 'en', format: 'srt', url: '/captions.srt' }],
      })

      try {
        await flushPromises()
        const signal = fetchMock.mock.calls[0]![1].signal as AbortSignal
        expect(signal.aborted).toBe(false)

        await wrapper.setProps({ subtitles: [] })
        expect(signal.aborted).toBe(true)

        resolveFetch({ ok: true, text: () => Promise.resolve('subtitle text') } as Response)
        await flushPromises()

        expect(createObjectURL).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
        vi.unstubAllGlobals()
        if (originalCreateObjectURL) {
          Object.defineProperty(URL, 'createObjectURL', {
            configurable: true,
            value: originalCreateObjectURL,
          })
        } else {
          Reflect.deleteProperty(URL, 'createObjectURL')
        }
      }
    })

    it.each([
      { language: 'en', format: 'srt', url: '/captions.srt' },
      { language: 'en', url: '/captions.srt?version=2#track' },
      { language: 'en', format: 'srt', url: '/captions' },
    ])(
      'keeps the selected subtitle after conversion and shares its blob until the last track is removed (%j)',
      async (subtitle) => {
        const fetchMock = vi
          .fn()
          .mockResolvedValue({ ok: true, text: () => Promise.resolve('subtitle text') })
        vi.stubGlobal('fetch', fetchMock)
        const originalCreateObjectURL = URL.createObjectURL
        const originalRevokeObjectURL = URL.revokeObjectURL
        const createObjectURL = vi.fn().mockReturnValue('blob:active-subtitle')
        const revokeObjectURL = vi.fn()
        Object.defineProperty(URL, 'createObjectURL', {
          configurable: true,
          value: createObjectURL,
        })
        Object.defineProperty(URL, 'revokeObjectURL', {
          configurable: true,
          value: revokeObjectURL,
        })

        const wrapper = createWrapper({
          src: 'https://example.com/video.mp4',
          subtitles: [{ language: 'en-US', url: subtitle.url }, subtitle],
        })

        try {
          await flushPromises()
          expect(fetchMock).toHaveBeenCalledOnce()
          expect(createObjectURL).toHaveBeenCalledOnce()
          expect(wrapper.findAll('track').map((track) => track.attributes('src'))).toEqual([
            'blob:active-subtitle',
            'blob:active-subtitle',
          ])
          expect(wrapper.get('track[default]').attributes('src')).toBe('blob:active-subtitle')
          expect(wrapper.get('[aria-label="Subtitles"]').attributes('aria-pressed')).toBe('true')

          await wrapper.setProps({ subtitles: [subtitle] })
          expect(fetchMock).toHaveBeenCalledOnce()
          expect(revokeObjectURL).not.toHaveBeenCalled()
          expect(wrapper.get('track[default]').attributes('src')).toBe('blob:active-subtitle')

          await wrapper.setProps({ subtitles: [] })

          expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:active-subtitle')
        } finally {
          wrapper.unmount()
          vi.unstubAllGlobals()
          Object.defineProperty(URL, 'createObjectURL', {
            configurable: true,
            value: originalCreateObjectURL,
          })
          Object.defineProperty(URL, 'revokeObjectURL', {
            configurable: true,
            value: originalRevokeObjectURL,
          })
        }
      }
    )
  })

  describe('Subtitles', () => {
    it('retries just the failed subtitle from the picker without restarting the video', async () => {
      const urls = mockSubtitleObjectUrls()
      const retry = Promise.withResolvers<Response>()
      const request = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('', { status: 503 }))
        .mockReturnValueOnce(retry.promise)
      const wrapper = createWrapper(
        {
          src: '/video.mp4',
          subtitles: [
            { language: 'en', label: 'English', url: '/en.srt' },
            { language: 'ja', label: 'Japanese', url: '/ja.vtt' },
          ],
        },
        document.body
      )

      try {
        await flushPromises()
        const video = wrapper.get<HTMLVideoElement>('video').element
        video.currentTime = 31
        const cc = wrapper.get('.vp__btn--cc')
        expect(cc.attributes('aria-label')).toContain('Subtitles failed to load')
        await cc.trigger('click')
        const [, english, japanese] = wrapper.findAll<HTMLButtonElement>('.vp__sub-item')
        expect(english!.text()).toContain('English · Retry')
        expect(japanese!.text()).not.toContain('Retry')
        english!.element.focus()
        await english!.trigger('click')
        expect(document.activeElement).toBe(english!.element)
        expect(english!.attributes('aria-busy')).toBe('true')
        expect(english!.text()).toContain('English · Loading')
        await english!.trigger('click')
        expect(request).toHaveBeenCalledTimes(2)
        expect(request.mock.calls[1]?.[0]).toBe(request.mock.calls[0]?.[0])
        retry.resolve(new Response('1\n00:00:01,000 --> 00:00:02,000\nHello'))
        await flushPromises()

        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-1')
        expect(english!.text()).not.toContain('Loading')
        expect(english!.text()).not.toContain('Retry')
        expect(document.activeElement).toBe(english!.element)
        expect(cc.attributes('aria-label')).toBe('Subtitles')
        expect(video.currentTime).toBe(31)
        expect(video.load).not.toHaveBeenCalled()
        expect(mockPlay).not.toHaveBeenCalled()
        expect(request).toHaveBeenCalledTimes(2)
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('offers a retry from settings for a failed API track and respects Off during recovery', async () => {
      const urls = mockSubtitleObjectUrls()
      const retry = Promise.withResolvers<string>()
      const request = vi
        .spyOn(apiClient, 'text')
        .mockRejectedValueOnce(new TypeError('Offline'))
        .mockResolvedValueOnce('  ')
        .mockReturnValueOnce(retry.promise)
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [
          { language: 'en', label: 'English', url: '/api/v1/media/abc/subtitle?language=en' },
        ],
      })

      try {
        await flushPromises()
        await wrapper.get('button[aria-label="Settings"]').trigger('click')
        const english = wrapper
          .findAll('.vp__chip')
          .find((chip) => chip.text().includes('English'))!
        expect(english.text()).toContain('Retry')
        await english.trigger('click')
        await flushPromises()
        expect(request).toHaveBeenCalledTimes(2)
        expect(request.mock.calls[0]?.[1]?.skipErrorToast).toBe(true)
        expect(english.text()).toContain('Retry')
        expect(urls.create).not.toHaveBeenCalled()
        await english.trigger('click')
        const section = english.element.closest('.vp__panel-section')!
        section.querySelector('button')!.click()
        await nextTick()
        expect(wrapper.get('.vp__btn--cc').attributes('aria-pressed')).toBe('false')
        retry.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello')
        await flushPromises()
        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-1')
        expect(wrapper.get('track').attributes('default')).toBeUndefined()
        expect(wrapper.get('.vp__btn--cc').attributes('aria-pressed')).toBe('false')
        expect(request).toHaveBeenCalledTimes(3)
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('keeps a failed language available without replaying it when another conversion finishes', async () => {
      const urls = mockSubtitleObjectUrls()
      const other = Promise.withResolvers<Response>()
      const request = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('Offline'))
        .mockReturnValueOnce(other.promise)
        .mockRejectedValue(new TypeError('Unexpected retry'))
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [
          { language: 'en', label: 'English', url: '/en.srt' },
          { language: 'ja', label: 'Japanese', url: '/ja.srt' },
        ],
      })

      try {
        await flushPromises()
        other.resolve(new Response('1\n00:00:01,000 --> 00:00:02,000\nHello'))
        await flushPromises()
        expect(request).toHaveBeenCalledTimes(2)
        await wrapper.get('.vp__btn--cc').trigger('click')
        const [, english, japanese] = wrapper.findAll('.vp__sub-item')
        expect(english!.text()).toContain('English · Retry')
        expect(japanese!.text()).not.toContain('Retry')
        await japanese!.trigger('click')
        expect(wrapper.get('.vp__btn--cc').attributes('aria-label')).toBe('Subtitles')
        expect(wrapper.findAll('track')[1]!.attributes('default')).toBeDefined()
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('keeps the current cue visible after switching away from a pending retry', async () => {
      const urls = mockSubtitleObjectUrls()
      const retry = Promise.withResolvers<Response>()
      const request = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('Offline'))
        .mockReturnValueOnce(retry.promise)
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [
          { language: 'en', url: '/en.vtt' },
          { language: 'ja', url: '/ja.srt' },
        ],
      })

      try {
        const video = wrapper.get<HTMLVideoElement>('video')
        const tracks = mockVideoTextTracks(video.element)
        tracks.markMetadataReady()
        await video.trigger('loadedmetadata')
        await flushPromises()
        await wrapper.get('.vp__btn--cc').trigger('click')
        const [, english, japanese] = wrapper.findAll('.vp__sub-item')
        await japanese!.trigger('click')
        expect(japanese!.attributes('aria-busy')).toBe('true')
        await english!.trigger('click')
        const current = tracks.getTrack(wrapper.get('track').attributes('src')!)
        current.setCues([{ text: 'Current line' }])
        current.emitCueChange()
        await nextTick()
        expect(wrapper.get('.vp__subtitle-overlay').text()).toBe('Current line')

        retry.resolve(new Response('1\n00:00:01,000 --> 00:00:02,000\nOther language'))
        await flushPromises()
        expect(wrapper.findAll('track')[1]!.attributes('src')).toBe('blob:subtitle-1')
        expect(wrapper.get('.vp__subtitle-overlay').text()).toBe('Current line')
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('allows retry after timeout and ignores the old response even if abort was ignored', async () => {
      const urls = mockSubtitleObjectUrls()
      const stalled = Promise.withResolvers<Response>()
      const request = vi
        .spyOn(globalThis, 'fetch')
        .mockReturnValueOnce(stalled.promise)
        .mockResolvedValueOnce(new Response('1\n00:00:01,000 --> 00:00:02,000\nRestored'))
      vi.useFakeTimers()
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [{ language: 'en', label: 'English', url: '/en.srt' }],
      })

      try {
        const signal = request.mock.calls[0]?.[1]?.signal
        await vi.advanceTimersByTimeAsync(30_000)
        expect(signal?.aborted).toBe(true)
        await wrapper.get('.vp__btn--cc').trigger('click')
        const english = wrapper.findAll('.vp__sub-item')[1]!
        expect(english.text()).toContain('Retry')
        await english.trigger('click')
        await vi.advanceTimersByTimeAsync(0)
        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-1')
        stalled.resolve(new Response('1\n00:00:01,000 --> 00:00:02,000\nStale'))
        await vi.advanceTimersByTimeAsync(30_000)
        expect(urls.create).toHaveBeenCalledOnce()
        expect(english.text()).not.toContain('Retry')
        expect(request.mock.calls[1]?.[1]?.signal?.aborted).toBe(false)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
        request.mockRestore()
        urls.restore()
      }
    })

    it('loads subtitles supplied on mount and converts an SRT track once', async () => {
      const urls = mockSubtitleObjectUrls()
      const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('1\r\n00:00:01,000 --> 00:00:02,000\r\nHello'),
      } as Response)
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [{ language: 'en', url: 'https://example.com/subtitles/en.srt', format: 'srt' }],
      })

      try {
        await flushPromises()

        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-1')
        expect(wrapper.get('track').attributes('default')).toBeDefined()
        expect(request).toHaveBeenCalledTimes(1)
        expect(request.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
        expect(urls.create).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('aborts an in-flight fallback and ignores its late result after unmount', async () => {
      const urls = mockSubtitleObjectUrls()
      let resolveRequest!: (text: string) => void
      const pendingRequest = new Promise<Response>((resolve) => {
        resolveRequest = (text) =>
          resolve({ ok: true, text: () => Promise.resolve(text) } as Response)
      })
      const request = vi.spyOn(globalThis, 'fetch').mockReturnValue(pendingRequest)
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [{ language: 'en', url: 'https://example.com/subtitles/en.srt', format: 'srt' }],
      })
      const signal = request.mock.calls[0]?.[1]?.signal

      try {
        expect(signal).toBeInstanceOf(AbortSignal)
        wrapper.unmount()
        expect(signal?.aborted).toBe(true)

        resolveRequest('1\n00:00:01.000 --> 00:00:02.000\nLate subtitle')
        await flushPromises()

        expect(urls.create).not.toHaveBeenCalled()
      } finally {
        request.mockRestore()
        urls.restore()
      }
    })

    it('releases a converted subtitle when its source track is replaced', async () => {
      const urls = mockSubtitleObjectUrls()
      urls.create.mockReturnValueOnce('blob:subtitle-old').mockReturnValueOnce('blob:subtitle-new')
      const request = vi.spyOn(globalThis, 'fetch').mockImplementation(
        async () =>
          ({
            ok: true,
            text: () => Promise.resolve('1\n00:00:01.000 --> 00:00:02.000\nSubtitle'),
          }) as Response
      )
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [{ language: 'en', url: 'https://example.com/old.srt', format: 'srt' }],
      })

      try {
        await flushPromises()
        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-old')

        await wrapper.setProps({
          subtitles: [{ language: 'ja', url: 'https://example.com/new.srt', format: 'srt' }],
        })
        await flushPromises()

        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-new')
        expect(urls.revoke).toHaveBeenCalledExactlyOnceWith('blob:subtitle-old')
      } finally {
        wrapper.unmount()
        expect(urls.revoke).toHaveBeenCalledWith('blob:subtitle-new')
        request.mockRestore()
        urls.restore()
      }
    })

    it('restarts a fallback when its track is removed and immediately restored', async () => {
      const urls = mockSubtitleObjectUrls()
      urls.create.mockReturnValueOnce('blob:subtitle-current')
      let resolveOldRequest!: (response: Response) => void
      const oldRequest = new Promise<Response>((resolve) => {
        resolveOldRequest = resolve
      })
      const request = vi
        .spyOn(globalThis, 'fetch')
        .mockReturnValueOnce(oldRequest)
        .mockResolvedValueOnce({
          ok: true,
          text: () => Promise.resolve('1\n00:00:01.000 --> 00:00:02.000\nCurrent'),
        } as Response)
      const subtitles = [{ language: 'en', url: 'https://example.com/reload.srt', format: 'srt' }]
      const wrapper = createWrapper({ src: '/video.mp4', subtitles })

      try {
        expect(request).toHaveBeenCalledTimes(1)
        const oldSignal = request.mock.calls[0]?.[1]?.signal

        await wrapper.setProps({ subtitles: [] })
        await wrapper.setProps({ subtitles })
        await flushPromises()

        expect(oldSignal?.aborted).toBe(true)
        expect(request).toHaveBeenCalledTimes(2)
        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-current')

        resolveOldRequest({
          ok: true,
          text: () => Promise.resolve('1\n00:00:01.000 --> 00:00:02.000\nStale'),
        } as Response)
        await flushPromises()

        expect(urls.create).toHaveBeenCalledTimes(1)
        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-current')
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('rebinds the active text track when fallback finishes after video metadata', async () => {
      const urls = mockSubtitleObjectUrls()
      let resolveRequest!: (response: Response) => void
      const request = vi.spyOn(globalThis, 'fetch').mockReturnValue(
        new Promise((resolve) => {
          resolveRequest = resolve
        })
      )
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [{ language: 'en', url: 'https://example.com/subtitles/en.srt', format: 'srt' }],
      })
      const video = wrapper.get('video')
      const tracks = mockVideoTextTracks(video.element as HTMLVideoElement)
      const originalTrack = tracks.getTrack(wrapper.get<HTMLTrackElement>('track').element.src)

      try {
        tracks.markMetadataReady()
        await video.trigger('loadedmetadata')
        expect(originalTrack.mode).toBe('hidden')

        resolveRequest({
          ok: true,
          text: () => Promise.resolve('1\n00:00:01.000 --> 00:00:02.000\nLate subtitle'),
        } as Response)
        await flushPromises()

        const fallbackSource = wrapper.get<HTMLTrackElement>('track').element.src
        const fallbackTrack = tracks.getTrack(fallbackSource)
        expect(fallbackSource).toBe('blob:subtitle-1')
        expect(originalTrack.removeEventListener).toHaveBeenCalledOnce()
        expect(fallbackTrack.mode).toBe('hidden')
        expect(fallbackTrack.addEventListener).toHaveBeenCalledOnce()

        fallbackTrack.setCues([{ text: 'Late subtitle' }])
        fallbackTrack.emitCueChange()
        await nextTick()
        expect(wrapper.get('.vp__subtitle-overlay').text()).toBe('Late subtitle')
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('applies subtitle mode when metadata arrives after fallback finishes', async () => {
      const urls = mockSubtitleObjectUrls()
      const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('1\n00:00:01.000 --> 00:00:02.000\nEarly subtitle'),
      } as Response)
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [{ language: 'en', url: 'https://example.com/subtitles/en.srt', format: 'srt' }],
      })
      const video = wrapper.get('video')
      const tracks = mockVideoTextTracks(video.element as HTMLVideoElement)

      try {
        await flushPromises()
        const fallbackTrack = tracks.getTrack(wrapper.get<HTMLTrackElement>('track').element.src)
        expect(fallbackTrack.mode).toBe('disabled')

        tracks.markMetadataReady()
        await video.trigger('loadedmetadata')
        expect(fallbackTrack.mode).toBe('hidden')
        expect(fallbackTrack.addEventListener).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })

    it('passes cancellation to local API subtitle requests and ignores late results', async () => {
      const urls = mockSubtitleObjectUrls()
      let resolveRequest!: (text: string) => void
      const request = vi.spyOn(apiClient, 'text').mockReturnValue(
        new Promise((resolve) => {
          resolveRequest = resolve
        })
      )
      const wrapper = createWrapper({
        src: '/video.mp4',
        subtitles: [
          { language: 'en', url: '/api/v1/media/abc123/subtitle?language=en', format: 'srt' },
        ],
      })

      try {
        await nextTick()
        const signal = request.mock.calls[0]?.[1]?.signal
        expect(request).toHaveBeenCalledOnce()
        expect(request.mock.calls[0]?.[0]).toBe(
          `${window.location.origin}/api/v1/media/abc123/subtitle?language=en`
        )
        expect(signal).toBeInstanceOf(AbortSignal)

        await wrapper.setProps({ subtitles: [] })
        expect(signal?.aborted).toBe(true)

        resolveRequest('1\n00:00:01.000 --> 00:00:02.000\nLate API subtitle')
        await flushPromises()
        expect(urls.create).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
      }
    })
  })

  describe('Events', () => {
    it('updates the seek range and buffered progress when the duration becomes known', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' })
      const video = wrapper.get<HTMLVideoElement>('video')
      let duration = Number.POSITIVE_INFINITY
      Object.defineProperty(video.element, 'duration', { get: () => duration })
      const progress = wrapper.get('.vp__progress')
      const buffered = wrapper.get<HTMLElement>('.vp__progress-buffered').element
      try {
        await video.trigger('loadedmetadata')
        expect(progress.attributes('aria-valuemax')).toBe('0')
        expect(buffered.style.width).toBe('0%')

        duration = 40
        await video.trigger('durationchange')
        expect(progress.attributes('aria-valuemax')).toBe('40')
        expect(wrapper.get('.vp__time-total').text()).toBe('0:40')
        expect(buffered.style.width).toBe('25%')
        await progress.trigger('keydown', { key: 'End' })
        expect(video.element.currentTime).toBe(40)
        await video.trigger('seeked')

        duration = 80
        await video.trigger('durationchange')
        expect(video.element.currentTime).toBe(40)
        expect(wrapper.get<HTMLElement>('.vp__progress-fill').element.style.width).toBe('50%')
        expect(buffered.style.width).toBe('12.5%')

        duration = Number.NaN
        await video.trigger('durationchange')
        expect(progress.attributes('aria-valuemax')).toBe('0')
        expect(buffered.style.width).toBe('0%')
        expect(wrapper.emitted('ready')).toHaveLength(1)
      } finally {
        wrapper.unmount()
      }
    })

    it('emits ready event when video metadata is loaded', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      const videoElement = video.element as HTMLVideoElement
      Object.defineProperty(videoElement, 'duration', { value: 120, writable: true })
      await video.trigger('loadedmetadata')
      expect(wrapper.emitted('ready')).toBeTruthy()
      expect(wrapper.emitted('ready')).toHaveLength(1)
    })

    it('emits play event when video starts playing', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      await video.trigger('play')
      expect(wrapper.emitted('play')).toBeTruthy()
      expect(wrapper.emitted('play')).toHaveLength(1)
    })

    it('emits pause event when video is paused', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      await video.trigger('pause')
      expect(wrapper.emitted('pause')).toBeTruthy()
      expect(wrapper.emitted('pause')).toHaveLength(1)
    })

    it('emits ended event when video finishes', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      await video.trigger('ended')
      expect(wrapper.emitted('ended')).toBeTruthy()
      expect(wrapper.emitted('ended')).toHaveLength(1)
    })

    it('emits timeupdate event with current time', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      const videoElement = video.element as HTMLVideoElement
      Object.defineProperty(videoElement, 'currentTime', { value: 30, writable: true })
      await video.trigger('timeupdate')
      expect(wrapper.emitted('timeupdate')).toBeTruthy()
      expect(wrapper.emitted('timeupdate')?.[0]).toEqual([30])
    })
  })

  describe('UI State', () => {
    it('shows center play button when not playing', () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const centerPlayBtn = wrapper.find('.vp__center-play')
      expect(centerPlayBtn.exists()).toBe(true)
    })

    it('hides center play button when playing', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      await video.trigger('play')
      await wrapper.vm.$nextTick()
      const centerPlayBtn = wrapper.find('.vp__center-play')
      expect(centerPlayBtn.exists()).toBe(false)
    })

    it('shows loading indicator when buffering', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      await video.trigger('waiting')
      await wrapper.vm.$nextTick()
      const loader = wrapper.find('.vp__loader')
      expect(loader.exists()).toBe(true)
    })

    it('restores the paused controls after stopping buffered playback', async () => {
      const wrapper = createWrapper({ src: '/buffering-pause.mp4' })
      try {
        const video = wrapper.get('video')
        await video.trigger('play')
        await video.trigger('waiting')
        expect(wrapper.find('.vp__loader').exists()).toBe(true)

        await video.trigger('pause')
        expect(wrapper.find('.vp__loader').exists()).toBe(false)
        expect(wrapper.find('.vp__center-play').exists()).toBe(true)
        expect(wrapper.classes()).not.toContain('is-buffering')

        await video.trigger('play')
        await video.trigger('waiting')
        expect(wrapper.find('.vp__loader').exists()).toBe(true)
        expect(wrapper.find('.vp__center-play').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    })

    it('hides loading indicator when ready to play', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      await video.trigger('waiting')
      await wrapper.vm.$nextTick()
      await video.trigger('canplay')
      await wrapper.vm.$nextTick()
      const loader = wrapper.find('.vp__loader')
      expect(loader.exists()).toBe(false)
    })
  })

  describe('Playback recovery', () => {
    const src = '/api/v1/media/fixture-video/stream'

    it('keeps the selected speed when reloading the media on retry', async () => {
      const { settings, setPlaybackRate } = useVideoSettings()
      const originalRate = settings.value.playbackRate
      setPlaybackRate(1.5)
      const wrapper = createWrapper({ src })
      const video = wrapper.get<HTMLVideoElement>('video')
      const element = video.element
      vi.mocked(element.load).mockImplementation(() => {
        element.playbackRate = element.defaultPlaybackRate
      })
      try {
        expect(element.playbackRate).toBe(1.5)
        expect(element.defaultPlaybackRate).toBe(1.5)
        await wrapper.setProps({ src: '/another.mp4' })
        expect(element.defaultPlaybackRate).toBe(1.5)
        const settingsButton = wrapper.get('button[aria-label="Settings"]')
        await settingsButton.trigger('click')
        const speed = wrapper.findAll('.vp__chip').find((button) => button.text() === '1.25x')
        expect(speed).toBeDefined()
        await speed?.trigger('click')
        expect(element.playbackRate).toBe(1.25)
        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
        expect(element.load).toHaveBeenCalledOnce()
        expect(element.playbackRate).toBe(1.25)
        await video.trigger('playing')
        await settingsButton.trigger('click')
        expect(wrapper.get('.vp__panel-chips [aria-pressed="true"]').text()).toBe('1.25x')
      } finally {
        wrapper.unmount()
        setPlaybackRate(originalRate)
      }
    })

    it('resumes the same video at the last settled position after repeated failures', async () => {
      const wrapper = createWrapper({ src })
      const video = wrapper.get('video')
      const element = video.element
      let seeking = false
      Object.defineProperty(element, 'duration', { value: 120 })
      Object.defineProperty(element, 'seeking', { get: () => seeking })
      vi.mocked(element.load).mockImplementation(() => {
        seeking = false
        element.currentTime = 0
      })

      try {
        await video.trigger('loadedmetadata')
        await video.trigger('playing')
        element.currentTime = 31
        await video.trigger('timeupdate')
        seeking = true
        element.currentTime = 85
        await video.trigger('timeupdate')
        await video.trigger('error')

        const retry = wrapper.get('.vp__retry')
        await retry.trigger('click')
        expect(element.currentTime).toBe(0)
        await video.trigger('timeupdate')
        await video.trigger('error')
        await retry.trigger('click')
        expect(mockPlay).toHaveBeenCalledTimes(2)
        expect(element.currentTime).toBe(0)
        await video.trigger('loadedmetadata')
        expect(element.currentTime).toBe(31)

        await video.trigger('playing')
        expect(wrapper.find('.vp__retry').exists()).toBe(false)
        expect(wrapper.get('[role="slider"]').attributes('aria-valuenow')).toBe('31')
      } finally {
        wrapper.unmount()
      }
    })

    it('does not carry the saved position into a retry for another source', async () => {
      const wrapper = createWrapper({ src })
      const video = wrapper.get('video')
      Object.defineProperty(video.element, 'duration', { value: 120 })
      vi.mocked(video.element.load).mockImplementation(() => {
        video.element.currentTime = 0
      })

      try {
        await video.trigger('loadedmetadata')
        video.element.currentTime = 31
        await video.trigger('timeupdate')
        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
        await wrapper.setProps({ src: `${src}?next=1` })

        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
        await video.trigger('loadedmetadata')
        expect(video.element.currentTime).toBe(0)
      } finally {
        wrapper.unmount()
      }
    })

    it.each([20, Number.POSITIVE_INFINITY])(
      'starts normally when the new duration (%s) cannot use the saved position',
      async (newDuration) => {
        const wrapper = createWrapper({ src })
        const video = wrapper.get('video')
        let duration = 120
        Object.defineProperty(video.element, 'duration', { get: () => duration })
        vi.mocked(video.element.load).mockImplementation(() => {
          video.element.currentTime = 0
        })

        try {
          await video.trigger('loadedmetadata')
          video.element.currentTime = 31
          await video.trigger('timeupdate')
          await video.trigger('error')
          await wrapper.get('.vp__retry').trigger('click')
          duration = newDuration
          await video.trigger('loadedmetadata')
          expect(video.element.currentTime).toBe(0)
          await video.trigger('playing')
          expect(wrapper.find('.vp__retry').exists()).toBe(false)
        } finally {
          wrapper.unmount()
        }
      }
    )

    it('replaces buffering with a localized retry, waits for an explicit attempt, and recovers', async () => {
      const outside = document.createElement('button')
      document.body.append(outside)
      const wrapper = createWrapper({ src }, document.body)
      const video = wrapper.get('video')
      const load = vi.mocked(HTMLMediaElement.prototype.load)
      const attempt = pendingPlayback()
      mockPlay.mockReturnValueOnce(attempt.promise)

      try {
        await video.trigger('waiting')
        expect(wrapper.find('.vp__loader').exists()).toBe(true)
        outside.focus()
        await video.trigger('error')
        expect(document.activeElement).toBe(outside)
        expect(wrapper.find('.vp__loader').exists()).toBe(false)
        expect(wrapper.get('[role="alert"]').text()).toContain('Media failed to load')
        expect(load).not.toHaveBeenCalled()
        expect(mockPlay).not.toHaveBeenCalled()

        const retryButtons = () =>
          wrapper.findAll('button').filter((button) => button.text() === 'Retry')
        expect(retryButtons()).toHaveLength(1)
        const retry = retryButtons()[0]!
        retry.element.focus()
        const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
        retry.element.dispatchEvent(space)
        expect(space.defaultPrevented).toBe(false)
        expect(mockPlay).not.toHaveBeenCalled()

        retry.element.click()
        retry.element.click()
        await flushPromises()
        expect(retry.text()).toBe('Loading...')
        expect(retry.attributes('aria-disabled')).toBe('true')
        retry.element.click()
        await flushPromises()
        expect(load).toHaveBeenCalledTimes(1)
        expect(mockPlay).toHaveBeenCalledTimes(1)
        expect(video.attributes('src')).toBe(src)

        attempt.reject(new DOMException('Cannot start playback', 'NotSupportedError'))
        await flushPromises()
        expect(wrapper.get('[role="alert"]').text()).toContain('Media failed to load')
        expect(retryButtons()).toHaveLength(1)
        await retryButtons()[0]!.trigger('click')
        outside.focus()
        await video.trigger('canplay')
        await video.trigger('play')
        await video.trigger('playing')
        await flushPromises()
        expect(load).toHaveBeenCalledTimes(2)
        expect(mockPlay).toHaveBeenCalledTimes(2)
        expect(wrapper.get('[role="alert"]').text()).toBe('')
        expect(retryButtons()).toHaveLength(0)
        expect(document.activeElement).toBe(outside)
      } finally {
        wrapper.unmount()
        outside.remove()
      }
    })

    it('allows an explicit retry from the saved position when playback stalls', async () => {
      vi.useFakeTimers()
      const wrapper = createWrapper({ src }, document.body)
      const video = wrapper.get('video')
      const stalled = pendingPlayback()
      mockPlay.mockReturnValueOnce(stalled.promise)
      Object.defineProperty(video.element, 'duration', { value: 120 })

      try {
        video.element.currentTime = 31
        await video.trigger('timeupdate')
        await video.trigger('error')
        const retry = wrapper.get<HTMLButtonElement>('.vp__retry')
        retry.element.focus()
        await retry.trigger('click')
        await video.trigger('play')
        await video.trigger('waiting')
        await vi.advanceTimersByTimeAsync(29_999)
        expect(retry.attributes('aria-disabled')).toBe('true')
        expect(mockPause).not.toHaveBeenCalled()

        await vi.advanceTimersByTimeAsync(1)
        expect(mockPause).toHaveBeenCalledTimes(1)
        expect(mockPlay).toHaveBeenCalledTimes(1)
        expect(wrapper.get('[role="alert"]').text()).toBe('Media failed to load')
        expect(retry.text()).toBe('Retry')
        expect(retry.attributes('aria-disabled')).toBeUndefined()
        expect(document.activeElement).toBe(retry.element)

        video.element.currentTime = 0
        await video.trigger('timeupdate')
        await retry.trigger('click')
        stalled.reject(new DOMException('Old attempt failed', 'NotSupportedError'))
        await video.trigger('loadedmetadata')
        expect(video.element.currentTime).toBe(31)
        expect(retry.text()).toBe('Loading...')
        await video.trigger('playing')
        await vi.advanceTimersByTimeAsync(30_000)
        expect(wrapper.find('.vp__retry').exists()).toBe(false)
        expect(mockPause).toHaveBeenCalledTimes(1)
        expect(mockPlay).toHaveBeenCalledTimes(2)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    })

    it('cancels stalled retries on source change and unmount', async ({ onTestFinished }) => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const wrapper = createWrapper({ src })
      const video = wrapper.get('video')
      mockPlay.mockImplementation(() => pendingPlayback().promise)

      try {
        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
        await wrapper.setProps({ src: src + '?next=1' })
        await vi.advanceTimersByTimeAsync(30_000)
        expect(wrapper.find('.vp__retry').exists()).toBe(false)
        expect(mockPause).not.toHaveBeenCalled()

        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
      } finally {
        wrapper.unmount()
      }
      expect(vi.getTimerCount()).toBe(0)
    })

    it('returns keyboard focus to the player after recovery when retry held focus', async () => {
      const wrapper = createWrapper({ src }, document.body)

      try {
        const video = wrapper.get('video')
        wrapper.get<HTMLButtonElement>('.vp__center-play').element.focus()
        await video.trigger('error')
        await flushPromises()
        const retry = wrapper.findAll('button').find((button) => button.text() === 'Retry')!
        expect(document.activeElement).toBe(retry.element)

        await retry.trigger('click')
        expect(document.activeElement).toBe(retry.element)
        await video.trigger('playing')
        await flushPromises()
        expect(document.activeElement).toBe(wrapper.get('.vp').element)
        expect(wrapper.get('[role="alert"]').text()).toBe('')
      } finally {
        wrapper.unmount()
      }
    })

    it('does not toggle playback after a pointer retry following a surface tap', async () => {
      vi.useFakeTimers({ now: 1_000 })
      const wrapper = createWrapper({ src }, document.body)
      const video = wrapper.get('video')
      const tap = (target: Element) => {
        target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, buttons: 1 }))
        target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
      }

      try {
        tap(video.element)
        await vi.advanceTimersByTimeAsync(350)
        expect(mockPlay).toHaveBeenCalledTimes(1)
        await video.trigger('error')

        const retry = wrapper.get<HTMLButtonElement>('.vp__retry')
        tap(retry.element)
        retry.element.click()
        await video.trigger('play')
        await video.trigger('playing')
        expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1)
        expect(mockPlay).toHaveBeenCalledTimes(2)
        expect(mockPause).not.toHaveBeenCalled()

        await vi.advanceTimersByTimeAsync(350)
        expect(mockPause).not.toHaveBeenCalled()
        expect(mockPlay).toHaveBeenCalledTimes(2)
        expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    })

    it('shows a retry when the user requests playback and play rejects', async () => {
      const wrapper = createWrapper({ src })
      mockPlay.mockRejectedValueOnce(new DOMException('Cannot start playback', 'NotSupportedError'))

      try {
        await wrapper.get('.vp__center-play').trigger('click')
        await flushPromises()
        expect(wrapper.get('[role="alert"]').text()).toContain('Media failed to load')
        expect(
          wrapper.findAll('button').filter((button) => button.text() === 'Retry')
        ).toHaveLength(1)
        expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    })

    it.each(['source changed', 'play interrupted'] as const)(
      'ignores a stale play rejection when %s',
      async (scenario) => {
        const outside = document.createElement('button')
        document.body.append(outside)
        const wrapper = createWrapper({ src }, document.body)
        const attempt = pendingPlayback()
        mockPlay.mockReturnValueOnce(attempt.promise)

        try {
          await wrapper.get('.vp__center-play').trigger('click')
          expect(mockPlay).toHaveBeenCalledTimes(1)
          outside.focus()
          if (scenario === 'source changed') await wrapper.setProps({ src: `${src}?next=1` })
          attempt.reject(
            new DOMException(
              'Playback did not finish',
              scenario === 'source changed' ? 'NotSupportedError' : 'AbortError'
            )
          )
          await flushPromises()
          expect(wrapper.get('[role="alert"]').text()).toBe('')
          expect(document.activeElement).toBe(outside)
        } finally {
          wrapper.unmount()
          outside.remove()
        }
      }
    )
  })

  describe('User Interactions', () => {
    it.each(['completed tap', 'active pointer'] as const)(
      'discards the old source gesture when switching during %s',
      async (phase) => {
        vi.useFakeTimers({ now: 1_000 })
        const wrapper = createWrapper({ src: '/api/v1/media/first-video/stream' }, document.body)
        const surface = wrapper.get('.vp').element

        try {
          surface.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, buttons: 1 }))
          if (phase === 'completed tap')
            surface.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
          await wrapper.setProps({ src: '/api/v1/media/second-video/stream' })
          if (phase === 'active pointer')
            surface.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
          await vi.advanceTimersByTimeAsync(350)

          expect(mockPlay).not.toHaveBeenCalled()
          expect(Element.prototype.requestFullscreen).not.toHaveBeenCalled()

          tapSurface(surface)
          await vi.advanceTimersByTimeAsync(350)
          expect(mockPlay).toHaveBeenCalledOnce()
          expect(Element.prototype.requestFullscreen).not.toHaveBeenCalled()
        } finally {
          wrapper.unmount()
          vi.useRealTimers()
        }
      }
    )

    it('does not apply a pending surface tap after playback recovers', async () => {
      vi.useFakeTimers({ now: 1_000 })
      const wrapper = createWrapper({ src: '/api/v1/media/fixture-video/stream' }, document.body)
      const video = wrapper.get('video')

      try {
        tapSurface(wrapper.get('.vp').element)
        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
        await video.trigger('play')
        await video.trigger('playing')
        await vi.advanceTimersByTimeAsync(350)

        expect(mockPlay).toHaveBeenCalledOnce()
        expect(mockPause).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    })

    it('toggles play/pause via gesture system (single tap)', () => {
      vi.useFakeTimers()
      const wrapper = createWrapper({ src: 'https://example.com/video.mp4' }, document.body)
      try {
        tapSurface(wrapper.get('.vp').element)
        vi.advanceTimersByTime(350)
        expect(mockPlay).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
    })

    it('toggles play/pause when clicking center button', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const centerBtn = wrapper.find('.vp__center-play')
      await centerBtn.trigger('click')
      expect(mockPlay).toHaveBeenCalledTimes(1)
    })

    it('toggles play/pause when clicking control button', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const controlBtn = wrapper.find('.vp__btn')
      await controlBtn.trigger('click')
      expect(mockPlay).toHaveBeenCalledTimes(1)
    })

    it('seeks to correct position when clicking progress bar', async () => {
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      const video = wrapper.find('video')
      const videoElement = video.element as HTMLVideoElement
      Object.defineProperty(videoElement, 'duration', { value: 100, writable: true })
      Object.defineProperty(videoElement, 'currentTime', { value: 0, writable: true })
      await video.trigger('loadedmetadata')

      const progressBar = wrapper.find('.vp__progress')
      const rect = { left: 0, width: 100 }
      vi.spyOn(progressBar.element, 'getBoundingClientRect').mockReturnValue(rect as DOMRect)
      await progressBar.trigger('click', { clientX: 50 })
      await wrapper.vm.$nextTick()
      expect(videoElement.currentTime).toBe(50)
    })

    it.each(['touchend', 'touchcancel'])(
      'stops seeking only on %s from the active finger',
      async (endEvent) => {
        const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
        const video = wrapper.get('video')
        const progress = wrapper.get('.vp__progress')
        Object.defineProperty(video.element, 'duration', { value: 100 })
        vi.spyOn(progress.element, 'getBoundingClientRect').mockReturnValue(
          new DOMRect(0, 0, 100, 12)
        )

        function touch(
          target: EventTarget,
          type: string,
          clientX: number,
          identifier = 0,
          other?: number
        ) {
          const point = { identifier, clientX }
          const touches = type === 'touchend' || type === 'touchcancel' ? [] : [point]
          if (other !== undefined) touches.unshift({ identifier: 1 - identifier, clientX: other })
          const event = new Event(type, { bubbles: true, cancelable: true })
          Object.assign(event, { touches, changedTouches: [point] })
          return target.dispatchEvent(event)
        }

        try {
          await video.trigger('loadedmetadata')
          touch(progress.element, 'touchstart', 20)
          touch(document.body, 'touchmove', 40)
          expect(video.element.currentTime).toBe(40)

          touch(document.body, endEvent, 95, 1, 40)
          touch(document.body, 'touchmove', 50)
          expect(video.element.currentTime).toBe(50)

          touch(progress.element, 'touchstart', 95, 1, 50)
          expect(touch(document.body, 'touchmove', 90, 1, 50)).toBe(true)
          expect(video.element.currentTime).toBe(50)
          touch(document.body, 'touchmove', 40, 0, 90)
          expect(video.element.currentTime).toBe(40)

          touch(progress.element, endEvent, 40, 0, 90)
          expect(touch(document.body, 'touchmove', 95, 1)).toBe(true)
          expect(touch(document.body, 'touchmove', 80)).toBe(true)
          expect(video.element.currentTime).toBe(40)

          touch(progress.element, 'touchstart', 60)
          touch(document.body, 'touchmove', 70)
          expect(video.element.currentTime).toBe(70)
          touch(progress.element, endEvent, 70)
          expect(touch(document.body, 'touchmove', 80)).toBe(true)
          expect(video.element.currentTime).toBe(70)
        } finally {
          wrapper.unmount()
        }
      }
    )

    it('keeps seeking until the primary mouse button is released', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      const progress = wrapper.get('.vp__progress')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      vi.spyOn(progress.element, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 100, 12)
      )
      try {
        await video.trigger('loadedmetadata')
        await progress.trigger('mousedown', { button: 2, clientX: 90 })
        expect(video.element.currentTime).toBe(0)
        await progress.trigger('mousedown', { clientX: 20, buttons: 1 })
        expect(video.element.currentTime).toBe(20)
        document.dispatchEvent(new Event('touchend'))
        document.dispatchEvent(new MouseEvent('mouseup', { button: 1, buttons: 1 }))
        document.dispatchEvent(new MouseEvent('mousemove', { clientX: 50, buttons: 1 }))
        expect(video.element.currentTime).toBe(50)
        document.dispatchEvent(new MouseEvent('mouseup'))
        document.dispatchEvent(new MouseEvent('mousemove', { clientX: 80 }))
        expect(video.element.currentTime).toBe(50)
      } finally {
        wrapper.unmount()
      }
    })

    it.each(['blur', 0, 2] as const)('ends seek on blur or lost mouseup (%s)', async (end) => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      const progress = wrapper.get('.vp__progress')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      vi.spyOn(progress.element, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 100, 12)
      )
      const move = (clientX: number, buttons: number) =>
        document.dispatchEvent(new MouseEvent('mousemove', { clientX, buttons, cancelable: true }))
      try {
        await video.trigger('loadedmetadata')
        await progress.trigger('mousedown', { clientX: 20, buttons: 1 })
        expect(move(40, 3)).toBe(false)
        expect(video.element.currentTime).toBe(40)

        if (end === 'blur') window.dispatchEvent(new FocusEvent('blur'))
        expect(move(80, end === 'blur' ? 1 : end)).toBe(true)
        await video.trigger('seeked')
        expect(move(80, 1)).toBe(true)
        expect(video.element.currentTime).toBe(40)
        expect(progress.classes()).not.toContain('is-active')

        await progress.trigger('mousedown', { clientX: 60, buttons: 1 })
        expect(move(70, 1)).toBe(false)
        expect(video.element.currentTime).toBe(70)
        document.dispatchEvent(new MouseEvent('mouseup'))
        expect(move(90, 1)).toBe(true)
        expect(video.element.currentTime).toBe(70)
      } finally {
        wrapper.unmount()
      }
    })
  })
})
