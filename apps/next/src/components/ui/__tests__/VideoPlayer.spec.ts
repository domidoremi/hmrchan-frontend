import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { KeepAlive, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { apiClient } from '@/api/client'
import en from '@/i18n/locales/en.json'
import VideoPlayer from '../VideoPlayer.vue'
import vClickOutside from '@/directives/clickOutside'

enableAutoUnmount(afterEach)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: { loading: 'Loading...', retry: 'Retry', close: 'Close' },
      error: { mediaLoadFailed: 'Media failed to load' },
      video: en.video,
    },
  },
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
  let resolve!: () => void
  let reject!: (error: DOMException) => void
  const promise = new Promise<void>((complete, fail) => {
    resolve = complete
    reject = fail
  })
  return { promise, resolve, reject }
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

  describe('Fullscreen ownership', () => {
    async function setFullscreen(element: Element | null) {
      Object.defineProperty(document, 'fullscreenElement', { value: element })
      document.dispatchEvent(new Event('fullscreenchange'))
      await nextTick()
    }

    const button = 'button[aria-label="Fullscreen"]'

    it('marks only the current fullscreen player and lets it exit', async () => {
      const first = createWrapper({ src: '/first.mp4' })
      const second = createWrapper({ src: '/second.mp4' })
      await setFullscreen(first.element)
      expect(first.classes()).toContain('is-fullscreen')
      expect(second.classes()).not.toContain('is-fullscreen')
      expect(first.get(button).attributes('aria-pressed')).toBe('true')
      expect(second.get(button).attributes('aria-pressed')).toBe('false')
      await setFullscreen(second.element)
      expect(first.classes()).not.toContain('is-fullscreen')
      expect(second.classes()).toContain('is-fullscreen')
      await second.get(button).trigger('click')
      expect(document.exitFullscreen).toHaveBeenCalledTimes(1)
      await setFullscreen(null)
      expect(second.classes()).not.toContain('is-fullscreen')
    })

    it('never exits fullscreen on behalf of another element', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' })
      await setFullscreen(document.body)
      await wrapper.get(button).trigger('click')
      expect(document.exitFullscreen).not.toHaveBeenCalled()
      expect(Element.prototype.requestFullscreen).not.toHaveBeenCalled()
    })

    it('resyncs after leaving fullscreen while cached', async () => {
      const visible = ref(true)
      const wrapper = mount(
        {
          components: { KeepAlive, VideoPlayer },
          setup: () => ({ visible }),
          template: '<KeepAlive><VideoPlayer v-if="visible" src="/fixture.mp4" /></KeepAlive>',
        },
        { global: { plugins: [i18n], directives: { 'click-outside': vClickOutside } } }
      )
      const player = wrapper.get('.vp').element
      await setFullscreen(player)
      expect(player.classList.contains('is-fullscreen')).toBe(true)
      visible.value = false
      await nextTick()
      await setFullscreen(null)
      visible.value = true
      await nextTick()
      expect(wrapper.get('.vp').element).toBe(player)
      expect(wrapper.get('.vp').classes()).not.toContain('is-fullscreen')
    })

    it('does not restore fullscreen when an earlier request resolves after exit', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' })
      const pending = pendingPlayback()
      vi.mocked(Element.prototype.requestFullscreen).mockReturnValueOnce(pending.promise)
      await wrapper.get(button).trigger('click')
      expect(Element.prototype.requestFullscreen).toHaveBeenCalledTimes(1)
      await setFullscreen(wrapper.element)
      await setFullscreen(null)
      pending.resolve()
      await flushPromises()
      expect(wrapper.classes()).not.toContain('is-fullscreen')
    })
  })

  it('requests picture in picture for this video and only exits its own session', async () => {
    const wrapper = createWrapper({ src: '/fixture.mp4' })
    const video = wrapper.get('video').element
    const button = wrapper.get('button[aria-label="Picture in picture"]')
    Object.defineProperty(document, 'pictureInPictureElement', {
      configurable: true,
      value: document.createElement('video'),
    })
    try {
      await button.trigger('click')
      expect(document.exitPictureInPicture).not.toHaveBeenCalled()
      expect(vi.mocked(HTMLVideoElement.prototype.requestPictureInPicture).mock.contexts[0]).toBe(
        video
      )
      Object.defineProperty(document, 'pictureInPictureElement', { value: video })
      await button.trigger('click')
      expect(document.exitPictureInPicture).toHaveBeenCalledTimes(1)
      expect(HTMLVideoElement.prototype.requestPictureInPicture).toHaveBeenCalledTimes(1)
    } finally {
      Reflect.deleteProperty(document, 'pictureInPictureElement')
    }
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
  })

  it('keeps the mounted video and speed controls in sync with a settings reset', async () => {
    const { useVideoSettings } = await import('@/composables/useVideoSettings')
    const preferences = useVideoSettings()
    preferences.resetSettings()
    preferences.setVolume(0.2)
    preferences.setMuted(true)
    preferences.setPlaybackRate(1.5)
    const wrapper = createWrapper({ src: '/video.mp4' })
    const video = wrapper.get('video').element

    try {
      expect(video.volume).toBe(0.2)
      expect(video.muted).toBe(true)
      expect(video.playbackRate).toBe(1.5)
      expect(video.defaultPlaybackRate).toBe(1.5)
      await wrapper.get('[aria-label="Settings"]').trigger('click')
      const selectedSpeed = () => wrapper.get('.vp__chip[aria-pressed="true"]').text()
      expect(selectedSpeed()).toBe('1.5x')

      preferences.resetSettings()
      await nextTick()
      expect(video.volume).toBe(0.5)
      expect(video.muted).toBe(false)
      expect(video.playbackRate).toBe(1)
      expect(video.defaultPlaybackRate).toBe(1)
      expect(selectedSpeed()).toBe('1x')
    } finally {
      wrapper.unmount()
      preferences.resetSettings()
    }
  })

  it.each(['pointer', 'touch'] as const)(
    'closes the settings backdrop without toggling playback through %s gestures',
    async (input) => {
      const pointerEventDescriptor = Object.getOwnPropertyDescriptor(window, 'PointerEvent')
      vi.useFakeTimers()
      if (input === 'touch') Reflect.deleteProperty(window, 'PointerEvent')
      const wrapper = createWrapper({ src: '/video.mp4' })
      const tap = (target: EventTarget) => {
        for (const active of [true, false]) {
          let event: Event
          if (input === 'pointer') {
            event = new PointerEvent(active ? 'pointerdown' : 'pointerup', {
              bubbles: true,
              buttons: active ? 1 : 0,
              clientX: 200,
              clientY: 120,
              pointerId: 1,
              pointerType: 'touch',
              isPrimary: true,
            })
          } else {
            event = new Event(active ? 'touchstart' : 'touchend', { bubbles: true })
            Object.defineProperty(event, 'touches', {
              value: active ? [{ clientX: 200, clientY: 120 }] : [],
            })
          }
          target.dispatchEvent(event)
        }
      }

      try {
        await wrapper.get('[aria-label="Settings"]').trigger('click')
        const backdrop = wrapper.get('.vp__panel-backdrop')
        tap(backdrop.element)
        await backdrop.trigger('click')
        vi.advanceTimersByTime(350)

        expect(wrapper.find('.vp__panel--settings').exists()).toBe(false)
        expect(mockPlay).not.toHaveBeenCalled()
        expect(mockPause).not.toHaveBeenCalled()
        expect(Element.prototype.requestFullscreen).not.toHaveBeenCalled()

        tap(wrapper.get('video').element)
        vi.advanceTimersByTime(350)
        expect(mockPlay).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
        if (pointerEventDescriptor) {
          Object.defineProperty(window, 'PointerEvent', pointerEventDescriptor)
        } else {
          Reflect.deleteProperty(window, 'PointerEvent')
        }
        vi.clearAllTimers()
        vi.useRealTimers()
      }
    }
  )

  describe('panel completion focus', () => {
    const panelActions = [
      {
        name: 'selecting a speed in Settings',
        trigger: '[aria-label="Settings"]',
        panel: '.vp__panel--settings',
        choice: '1.5x',
      },
      {
        name: 'closing Settings',
        trigger: '[aria-label="Settings"]',
        panel: '.vp__panel--settings',
        choice: null,
      },
      {
        name: 'selecting a language in CC',
        trigger: '.vp__btn--cc',
        panel: '.vp__panel--subs',
        choice: 'Japanese',
      },
      {
        name: 'turning subtitles Off in CC',
        trigger: '.vp__btn--cc',
        panel: '.vp__panel--subs',
        choice: 'Off',
      },
      {
        name: 'closing CC',
        trigger: '.vp__btn--cc',
        panel: '.vp__panel--subs',
        choice: null,
      },
      {
        name: 'selecting a subtitle language in Settings',
        trigger: '[aria-label="Settings"]',
        panel: '.vp__panel--settings',
        choice: 'Japanese',
      },
    ] as const
    let resetPreferences: (() => void) | undefined

    beforeEach(async () => {
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      resetPreferences = useVideoSettings().resetSettings
      resetPreferences()
    })

    afterEach(() => resetPreferences?.())

    async function openPanelAction(action: (typeof panelActions)[number]) {
      const wrapper = createWrapper(
        {
          src: '/fixture.mp4',
          subtitles: [
            { language: 'en', label: 'English', url: '/en.vtt' },
            { language: 'ja', label: 'Japanese', url: '/ja.vtt' },
          ],
        },
        document.body
      )
      const trigger = wrapper.get<HTMLButtonElement>(action.trigger).element
      trigger.focus()
      trigger.click()
      await nextTick()
      const panel = wrapper.get(action.panel)
      const button =
        action.choice === null
          ? panel.get<HTMLButtonElement>('[aria-label="Close"]')
          : panel
              .findAll<HTMLButtonElement>('button')
              .find((candidate) => candidate.text().replace('✓', '').trim() === action.choice)
      if (!button) throw new Error(`Missing panel action: ${action.name}`)
      return { wrapper, trigger, button: button.element }
    }

    it.each(panelActions)('returns focus to the opener after $name', async (action) => {
      const { wrapper, trigger, button } = await openPanelAction(action)

      try {
        button.focus()
        expect(document.activeElement).toBe(button)
        button.click()
        await flushPromises()

        expect(wrapper.find(action.panel).exists()).toBe(false)
        expect(trigger.getAttribute('aria-expanded')).toBe('false')
        expect(document.activeElement).toBe(trigger)
      } finally {
        wrapper.unmount()
      }
    })

    describe.each(['before', 'after'] as const)('external focus moves %s the action', (phase) => {
      it.each(panelActions)('does not steal external focus when $name', async (action) => {
        const outside = document.createElement('button')
        document.body.append(outside)
        const { wrapper, button } = await openPanelAction(action)

        try {
          button.focus()
          expect(document.activeElement).toBe(button)
          if (phase === 'before') outside.focus()
          button.click()
          if (phase === 'after') outside.focus()
          expect(document.activeElement).toBe(outside)
          await flushPromises()

          expect(wrapper.find(action.panel).exists()).toBe(false)
          expect(document.activeElement).toBe(outside)
        } finally {
          wrapper.unmount()
          outside.remove()
        }
      })
    })
  })

  describe('Brightness', () => {
    it('applies saved brightness on mount and follows later updates and a settings reset', async () => {
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      const preferences = useVideoSettings()
      preferences.resetSettings()
      preferences.setBrightness(0.4)
      await nextTick()
      const wrapper = createWrapper({ src: '/video.mp4' })
      const video = wrapper.get('video').element

      try {
        expect(video.style.filter).toBe('brightness(0.4)')

        preferences.setBrightness(0.65)
        await nextTick()
        expect(video.style.filter).toBe('brightness(0.65)')

        preferences.resetSettings()
        await nextTick()
        expect(video.style.filter).toBe('brightness(1)')
      } finally {
        wrapper.unmount()
        preferences.resetSettings()
        await nextTick()
      }
    })

    it('restores the current brightness after the player is unmounted and mounted again', async () => {
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      const preferences = useVideoSettings()
      preferences.resetSettings()
      await nextTick()
      const previous = createWrapper({ src: '/previous-video.mp4' })

      try {
        preferences.setBrightness(0.35)
        await nextTick()
        expect(previous.get('video').element.style.filter).toBe('brightness(0.35)')
      } finally {
        previous.unmount()
      }

      const current = createWrapper({ src: '/current-video.mp4' })
      try {
        expect(current.get('video').element.style.filter).toBe('brightness(0.35)')
      } finally {
        current.unmount()
        preferences.resetSettings()
        await nextTick()
      }
    })
  })

  describe('Subtitles', () => {
    it.each([false, true])(
      'keeps another player from overwriting the selected subtitle preference (has subtitles: %s)',
      async (hasSubtitles) => {
        const { useVideoSettings } = await import('@/composables/useVideoSettings')
        const preferences = useVideoSettings()
        preferences.resetSettings()
        const subtitles = [
          { language: 'en', url: 'https://example.com/subtitles/en.vtt' },
          { language: 'ja', url: 'https://example.com/subtitles/ja.vtt' },
        ]
        const other = createWrapper({
          src: '/other-video.mp4',
          subtitles: hasSubtitles ? subtitles : [],
        })
        const wrapper = createWrapper({ src: '/video.mp4', subtitles })

        try {
          await wrapper.get('.vp__btn--cc').trigger('click')
          await wrapper.findAll('.vp__sub-item')[2]!.trigger('click')
          expect(preferences.settings.value.subtitleLanguage).toBe('ja')
          expect(wrapper.get('track[srclang="ja"]').attributes('default')).toBeDefined()
          expect(other.find('track[srclang="en"][default]').exists()).toBe(hasSubtitles)

          preferences.setSubtitleLanguage('en')
          await nextTick()
          expect(preferences.settings.value.subtitleLanguage).toBe('en')
          await wrapper.get('.vp__btn--cc').trigger('click')
          await wrapper.findAll('.vp__sub-item')[2]!.trigger('click')
          expect(preferences.settings.value.subtitleLanguage).toBe('ja')

          await wrapper.get('.vp__btn--cc').trigger('click')
          await wrapper.get('.vp__sub-item').trigger('click')
          expect(preferences.settings.value.subtitleLanguage).toBeNull()
          expect(wrapper.get('.vp__btn--cc').attributes('aria-pressed')).toBe('false')
          expect(other.find('.vp__btn--cc[aria-pressed="true"]').exists()).toBe(hasSubtitles)

          preferences.setSubtitleLanguage('en')
          await nextTick()
          await wrapper.get('.vp__btn--cc').trigger('click')
          await wrapper.get('.vp__sub-item').trigger('click')
          expect(preferences.settings.value.subtitleLanguage).toBeNull()
        } finally {
          other.unmount()
          wrapper.unmount()
          preferences.resetSettings()
          await nextTick()
        }
      }
    )

    it('preserves the chosen subtitle preference across a temporary language fallback', async () => {
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      const preferences = useVideoSettings()
      preferences.resetSettings()
      const subtitles = [
        { language: 'en', url: 'https://example.com/subtitles/en.vtt' },
        { language: 'ja', url: 'https://example.com/subtitles/ja.vtt' },
      ]
      const wrapper = createWrapper({ src: '/video.mp4', subtitles })

      try {
        await wrapper.get('.vp__btn--cc').trigger('click')
        await wrapper.findAll('.vp__sub-item')[2]!.trigger('click')
        expect(preferences.settings.value.subtitleLanguage).toBe('ja')

        await wrapper.setProps({
          src: '/english-only.mp4',
          subtitles: [{ language: 'en', url: 'https://example.com/subtitles/next-en.vtt' }],
        })
        expect(wrapper.get('track[srclang="en"]').attributes('default')).toBeDefined()
        expect(preferences.settings.value.subtitleLanguage).toBe('ja')

        await wrapper.setProps({ src: '/video.mp4', subtitles })
        expect(wrapper.get('track[srclang="ja"]').attributes('default')).toBeDefined()
        expect(wrapper.get('track[srclang="en"]').attributes('default')).toBeUndefined()
        expect(preferences.settings.value.subtitleLanguage).toBe('ja')
      } finally {
        wrapper.unmount()
        preferences.resetSettings()
        await nextTick()
      }
    })

    it('restores a saved subtitle preference when it becomes available on the next video', async () => {
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      const preferences = useVideoSettings()
      preferences.resetSettings()
      preferences.setSubtitleLanguage('ja')
      const wrapper = createWrapper({
        src: '/english-only.mp4',
        subtitles: [{ language: 'en', url: 'https://example.com/subtitles/en.vtt' }],
      })

      try {
        await nextTick()
        expect(wrapper.get('track[srclang="en"]').attributes('default')).toBeDefined()
        expect(preferences.settings.value.subtitleLanguage).toBe('ja')

        await wrapper.setProps({
          src: '/multilingual.mp4',
          subtitles: [
            { language: 'en', url: 'https://example.com/subtitles/next-en.vtt' },
            { language: 'ja', url: 'https://example.com/subtitles/next-ja.vtt' },
          ],
        })
        expect(wrapper.get('track[srclang="ja"]').attributes('default')).toBeDefined()
        expect(wrapper.get('track[srclang="en"]').attributes('default')).toBeUndefined()
        expect(preferences.settings.value.subtitleLanguage).toBe('ja')
      } finally {
        wrapper.unmount()
        preferences.resetSettings()
        await nextTick()
      }
    })

    it('keeps the language preference when tracks disappear and accepts a settings reset', async () => {
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      const preferences = useVideoSettings()
      preferences.resetSettings()
      const subtitles = [{ language: 'ja', url: 'https://example.com/subtitles/ja.vtt' }]
      const wrapper = createWrapper({ src: '/video.mp4', subtitles })

      try {
        await wrapper.get('.vp__btn--cc').trigger('click')
        await wrapper.findAll('.vp__sub-item')[1]!.trigger('click')
        expect(preferences.settings.value.subtitleLanguage).toBe('ja')

        await wrapper.setProps({ subtitles: [] })
        expect(wrapper.find('.vp__btn--cc').exists()).toBe(false)
        expect(preferences.settings.value.subtitleLanguage).toBe('ja')

        await wrapper.setProps({ subtitles })
        expect(wrapper.get('track[srclang="ja"]').attributes('default')).toBeDefined()
        preferences.resetSettings()
        await nextTick()
        expect(preferences.settings.value.subtitleLanguage).toBeNull()
      } finally {
        wrapper.unmount()
        preferences.resetSettings()
        await nextTick()
      }
    })

    it('keeps explicit subtitle Off after fallback, then selects a default for the next video', async () => {
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      const preferences = useVideoSettings()
      preferences.resetSettings()
      await nextTick()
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

      try {
        tracks.markMetadataReady()
        await video.trigger('loadedmetadata')
        await nextTick()
        expect(wrapper.get('.vp__btn--cc').attributes('aria-pressed')).toBe('true')

        await wrapper.get('.vp__btn--cc').trigger('click')
        await wrapper.get('.vp__panel--subs .vp__sub-item').trigger('click')
        expect(wrapper.get('.vp__btn--cc').attributes('aria-pressed')).toBe('false')
        expect(preferences.settings.value.subtitleLanguage).toBeNull()

        resolveRequest({
          ok: true,
          text: () => Promise.resolve('1\n00:00:01.000 --> 00:00:02.000\nLate subtitle'),
        } as Response)
        await flushPromises()

        expect(wrapper.get('track').attributes('src')).toBe('blob:subtitle-1')
        expect(wrapper.get('.vp__btn--cc').attributes('aria-pressed')).toBe('false')
        expect(preferences.settings.value.subtitleLanguage).toBeNull()
        expect(tracks.getTrack(wrapper.get<HTMLTrackElement>('track').element.src).mode).toBe(
          'disabled'
        )

        await wrapper.setProps({
          src: '/next-video.mp4',
          subtitles: [{ language: 'en', url: 'https://example.com/subtitles/next.vtt' }],
        })
        await flushPromises()
        expect(wrapper.get('.vp__btn--cc').attributes('aria-pressed')).toBe('true')
        expect(preferences.settings.value.subtitleLanguage).toBe('en')
      } finally {
        wrapper.unmount()
        request.mockRestore()
        urls.restore()
        preferences.resetSettings()
        await nextTick()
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

    async function mountWithSubtitleTrack() {
      const subtitle = { language: 'en', url: 'https://example.com/en.vtt' }
      const wrapper = createWrapper({ src: '/video.mp4', subtitles: [subtitle] })
      const video = wrapper.get('video')
      const tracks = mockVideoTextTracks(video.element)
      const current = tracks.getTrack(subtitle.url)
      tracks.markMetadataReady()
      await video.trigger('loadedmetadata')
      return { wrapper, video, tracks, current, subtitle }
    }

    it('keeps a paused cue visible when the subtitle list refreshes', async () => {
      const { wrapper, tracks, current, subtitle } = await mountWithSubtitleTrack()
      current.setCues([{ text: 'Paused cue' }])
      current.emitCueChange()
      await nextTick()
      expect(wrapper.get('.vp__subtitle-overlay').text()).toBe('Paused cue')

      await wrapper.setProps({ subtitles: [{ ...subtitle, label: 'English' }] })
      expect(wrapper.get('.vp__subtitle-overlay').text()).toBe('Paused cue')
      expect(current.removeEventListener).not.toHaveBeenCalled()

      const replacement = { ...subtitle, url: 'https://example.com/replacement.vtt' }
      tracks.getTrack(replacement.url).setCues([{ text: 'Replacement cue' }])
      await wrapper.setProps({ subtitles: [replacement] })
      await nextTick()
      expect(wrapper.get('.vp__subtitle-overlay').text()).toBe('Replacement cue')
      expect(current.removeEventListener).toHaveBeenCalledOnce()

      await wrapper.setProps({ subtitles: [] })
      expect(wrapper.find('.vp__subtitle-overlay').exists()).toBe(false)
    })

    it('ignores cue changes and track refreshes after a media error until retry', async () => {
      const { wrapper, video, current, subtitle } = await mountWithSubtitleTrack()
      await video.trigger('error')
      current.setCues([{ text: 'Stale cue' }])
      current.emitCueChange()
      await nextTick()
      expect(wrapper.find('.vp__subtitle-overlay').exists()).toBe(false)
      await wrapper.setProps({ subtitles: [{ ...subtitle, label: 'English' }] })
      await nextTick()
      expect(wrapper.find('.vp__subtitle-overlay').exists()).toBe(false)

      await wrapper.get('.vp__retry').trigger('click')
      current.setCues([{ text: 'Retry cue' }])
      await video.trigger('loadedmetadata')
      await video.trigger('playing')
      expect(wrapper.get('.vp__subtitle-overlay').text()).toBe('Retry cue')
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

    it('updates the timeline and enables seeking when a stream duration becomes known', async () => {
      const wrapper = createWrapper({ src: '/stream.mp4' })
      const video = wrapper.get('video')
      const slider = wrapper.get('[role="slider"]')
      let duration = Number.POSITIVE_INFINITY
      Object.defineProperty(video.element, 'duration', { get: () => duration })
      await video.trigger('loadedmetadata')
      video.element.currentTime = 15
      await video.trigger('timeupdate')
      await slider.trigger('keydown', { key: 'End' })
      expect(video.element.currentTime).toBe(15)
      expect(slider.attributes('aria-disabled')).toBe('true')
      await slider.trigger('mousedown', { button: 0, clientX: 20 })
      expect(slider.classes()).not.toContain('is-active')

      duration = 40
      await video.trigger('durationchange')
      expect(slider.attributes('aria-disabled')).toBeUndefined()
      expect(slider.attributes('aria-valuemax')).toBe('40')
      expect(slider.attributes('aria-valuenow')).toBe('15')
      expect(wrapper.get('.vp__progress-buffered').attributes('style')).toContain('width: 25%')
      expect(wrapper.get('.vp__progress-fill').attributes('style')).toContain('width: 37.5%')
      await slider.trigger('keydown', { key: 'End' })
      expect(video.element.currentTime).toBe(40)
      await video.trigger('seeked')

      duration = Number.NaN
      await video.trigger('durationchange')
      expect(slider.attributes('aria-valuemax')).toBe('0')
      expect(slider.attributes('aria-valuenow')).toBe('0')
      expect(wrapper.get('.vp__progress-buffered').attributes('style')).toContain('width: 0%')
      expect(wrapper.emitted('ready')).toHaveLength(1)
    })

    it('clears a pending seek even when the duration is unknown and seeked never arrives', async () => {
      vi.useFakeTimers()
      try {
        const wrapper = createWrapper({ src: '/stream.mp4' })
        await wrapper.get('video').trigger('seeking')
        expect(wrapper.get('.vp').classes()).toContain('is-buffering')
        await vi.advanceTimersByTimeAsync(1500)
        expect(wrapper.get('.vp').classes()).not.toContain('is-buffering')
      } finally {
        vi.useRealTimers()
      }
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

    it('clears buffering and restores the center play button when paused', async () => {
      const wrapper = createWrapper({ src: 'https://example.com/video.mp4' })
      const video = wrapper.get('video')
      await video.trigger('play')
      await video.trigger('waiting')
      expect(wrapper.find('.vp__loader').exists()).toBe(true)
      expect(wrapper.find('.vp__center-play').exists()).toBe(false)

      await wrapper.get('button[aria-label="Pause"]').trigger('click')
      expect(mockPause).toHaveBeenCalledTimes(1)
      await video.trigger('pause')

      expect(wrapper.emitted('pause')).toHaveLength(1)
      expect(wrapper.find('.vp__loader').exists()).toBe(false)
      expect(wrapper.get('.vp').classes()).not.toContain('is-buffering')
      expect(wrapper.find('.vp__center-play').exists()).toBe(true)

      await wrapper.get('.vp__center-play').trigger('click')
      expect(mockPlay).toHaveBeenCalledTimes(1)
      await video.trigger('play')
      await video.trigger('waiting')
      expect(wrapper.find('.vp__loader').exists()).toBe(true)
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

    it('restores a pending retry once without autoplaying when cached before metadata', async () => {
      const visible = ref(true)
      const wrapper = mount(
        {
          components: { KeepAlive, VideoPlayer },
          setup: () => ({ visible, src }),
          template: '<KeepAlive><VideoPlayer v-if="visible" :src="src" /></KeepAlive>',
        },
        { global: { plugins: [i18n], directives: { 'click-outside': vClickOutside } } }
      )
      const video = wrapper.get('video')
      const element = video.element
      Object.defineProperty(element, 'duration', { value: 120 })
      vi.mocked(element.load).mockImplementation(() => {
        element.currentTime = 0
      })
      const attempt = pendingPlayback()
      mockPlay.mockReturnValueOnce(attempt.promise)

      await video.trigger('loadedmetadata')
      element.currentTime = 31
      await video.trigger('timeupdate')
      await video.trigger('error')
      await wrapper.get('.vp__retry').trigger('click')
      expect(element.currentTime).toBe(0)

      visible.value = false
      await nextTick()
      expect(mockPause).toHaveBeenCalledTimes(1)
      attempt.reject(new DOMException('Playback paused', 'AbortError'))
      await video.trigger('timeupdate')
      await video.trigger('loadedmetadata')
      visible.value = true
      await nextTick()

      expect(wrapper.get('video').element).toBe(element)
      expect(element.currentTime).toBe(31)
      expect(wrapper.get('[role="slider"]').attributes('aria-valuenow')).toBe('31')
      expect(mockPlay).toHaveBeenCalledTimes(1)
      await wrapper.get('.vp__center-play').trigger('click')
      expect(mockPlay).toHaveBeenCalledTimes(2)
      element.currentTime = 42
      await video.trigger('loadedmetadata')
      expect(element.currentTime).toBe(42)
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
        await video.trigger('loadedmetadata')
        expect(video.element.currentTime).toBe(0)

        await video.trigger('error')
        await wrapper.get('.vp__retry').trigger('click')
        await video.trigger('loadedmetadata')
        expect(video.element.currentTime).toBe(0)
      } finally {
        wrapper.unmount()
      }
    })

    it('ignores a media error from the previous source after a source change', async () => {
      const wrapper = createWrapper({ src })
      const video = wrapper.get('video')
      const element = video.element
      let currentSource = element.src
      Object.defineProperty(element, 'currentSrc', { get: () => currentSource })
      Object.defineProperty(element, 'duration', { value: 120 })

      try {
        await wrapper.setProps({ src: `${src}?next=1` })
        await video.trigger('error')

        expect(wrapper.find('.vp__retry').exists()).toBe(false)

        currentSource = element.src
        await video.trigger('loadedmetadata')
        await video.trigger('playing')

        expect(wrapper.find('.vp__retry').exists()).toBe(false)
        expect(wrapper.get('[role="alert"]').text()).toBe('')
      } finally {
        wrapper.unmount()
      }
    })

    it('ignores stale playback events from the previous source after a source change', async () => {
      const wrapper = createWrapper({ src })
      const video = wrapper.get('video')
      const element = video.element
      let currentSource = element.src
      Object.defineProperty(element, 'currentSrc', { get: () => currentSource })
      Object.defineProperty(element, 'duration', { value: 120 })

      try {
        await wrapper.setProps({ src: `${src}?next=1` })

        await video.trigger('waiting')
        expect(wrapper.find('.vp__loader').exists()).toBe(false)
        await video.trigger('seeking')
        expect(wrapper.get('.vp').classes()).not.toContain('is-buffering')

        await video.trigger('play')
        expect(wrapper.find('.vp__center-play').exists()).toBe(true)
        expect(wrapper.emitted('play')).toBeUndefined()
        await video.trigger('pause')
        expect(wrapper.emitted('pause')).toBeUndefined()

        await video.trigger('timeupdate')
        expect(wrapper.emitted('timeupdate')).toBeUndefined()

        await video.trigger('durationchange')
        expect(wrapper.get('[role="slider"]').attributes('aria-valuemax')).toBe('0')
        await video.trigger('loadedmetadata')
        expect(wrapper.get('[role="slider"]').attributes('aria-valuemax')).toBe('0')
        expect(wrapper.emitted('ready')).toBeUndefined()

        await video.trigger('ended')
        expect(wrapper.emitted('ended')).toBeUndefined()

        currentSource = element.src
        await video.trigger('loadedmetadata')
        expect(wrapper.get('[role="slider"]').attributes('aria-valuemax')).toBe('120')
        expect(wrapper.emitted('ready')).toHaveLength(1)
        await video.trigger('seeking')
        expect(wrapper.get('.vp').classes()).toContain('is-buffering')
        await video.trigger('seeked')
        expect(wrapper.get('.vp').classes()).not.toContain('is-buffering')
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
    function press(key: string, shiftKey = false, repeat = false) {
      const event = new KeyboardEvent('keydown', {
        key,
        shiftKey,
        repeat,
        bubbles: true,
        cancelable: true,
      })
      document.activeElement?.dispatchEvent(event)
      return event.defaultPrevented
    }

    it.each([' ', 'k'])('toggles playback only once while holding "%s"', (key) => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      wrapper.get<HTMLElement>('.vp').element.focus()
      expect(press(key)).toBe(true)
      expect(press(key, false, true)).toBe(true)
      expect(mockPlay).toHaveBeenCalledTimes(1)
      expect(press(key)).toBe(true)
      expect(mockPlay).toHaveBeenCalledTimes(2)
    })

    it('does not undo mute while holding m', () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      wrapper.get<HTMLElement>('.vp').element.focus()
      const video = wrapper.get('video').element
      const initial = video.muted
      expect(press('m')).toBe(true)
      expect(press('m', false, true)).toBe(true)
      expect(video.muted).toBe(!initial)
      expect(press('m')).toBe(true)
      expect(video.muted).toBe(initial)
    })

    it('does not exit fullscreen while holding f', () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      wrapper.get<HTMLElement>('.vp').element.focus()
      expect(press('f')).toBe(true)
      expect(Element.prototype.requestFullscreen).toHaveBeenCalledTimes(1)
      Object.defineProperty(document, 'fullscreenElement', { value: wrapper.element })
      expect(press('f', false, true)).toBe(true)
      expect(document.exitFullscreen).not.toHaveBeenCalled()
      expect(press('f')).toBe(true)
      expect(document.exitFullscreen).toHaveBeenCalledTimes(1)
    })

    it('still seeks while holding arrows and leaves repeated button space to the browser', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      await video.trigger('loadedmetadata')
      wrapper.get<HTMLElement>('.vp').element.focus()
      expect(press('ArrowRight')).toBe(true)
      expect(press('ArrowRight', false, true)).toBe(true)
      expect(video.element.currentTime).toBe(10)
      wrapper.get<HTMLButtonElement>('button[aria-label="Settings"]').element.focus()
      expect(press(' ', false, true)).toBe(false)
      expect(mockPlay).not.toHaveBeenCalled()
    })

    it('uses the advertised seek shortcuts on the focused player and preserves native navigation', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      video.element.currentTime = 25
      await video.trigger('loadedmetadata')
      await video.trigger('timeupdate')

      for (const key of ['Home', 'End']) expect(press(key)).toBe(false)
      wrapper.get<HTMLElement>('.vp').element.focus()
      expect(press('ArrowRight', true)).toBe(true)
      expect(video.element.currentTime).toBe(40)
      expect(press('ArrowLeft', true)).toBe(true)
      expect(video.element.currentTime).toBe(25)
      expect(press('End')).toBe(true)
      expect(video.element.currentTime).toBe(100)
      expect(press('ArrowLeft')).toBe(true)
      expect(video.element.currentTime).toBe(95)
      expect(press('ArrowRight', true)).toBe(true)
      expect(video.element.currentTime).toBe(100)
      expect(press('Home')).toBe(true)
      expect(video.element.currentTime).toBe(0)
    })

    it.each([
      { key: 'k', ctrlKey: true },
      { key: 'f', metaKey: true },
      { key: 'ArrowLeft', altKey: true },
      { key: 'End', ctrlKey: true },
    ])('leaves modified $key to the browser on the player and progress bar', async (init) => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      video.element.currentTime = 25
      await video.trigger('loadedmetadata')
      await video.trigger('timeupdate')

      for (const selector of ['.vp', '.vp__progress']) {
        const target = wrapper.get<HTMLElement>(selector).element
        target.focus()
        const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
        target.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
        expect(video.element.currentTime).toBe(25)
        expect(mockPlay).not.toHaveBeenCalled()
      }
    })

    it('ignores a seek key already handled before it reaches the progress bar', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      await video.trigger('loadedmetadata')
      const progress = wrapper.get<HTMLElement>('.vp__progress').element
      progress.focus()
      const event = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })
      event.preventDefault()
      progress.dispatchEvent(event)
      expect(video.element.currentTime).toBe(0)
      expect(press('ArrowRight', true)).toBe(true)
      expect(video.element.currentTime).toBe(15)
    })

    it('leaves arrow keys to focused volume and subtitle sliders', async () => {
      const wrapper = createWrapper(
        { src: '/fixture.mp4', subtitles: [{ language: 'en', url: '/en.vtt' }] },
        document.body
      )
      const video = wrapper.get('video')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      video.element.currentTime = 25
      await video.trigger('loadedmetadata')
      await video.trigger('timeupdate')
      const volume = video.element.volume

      try {
        await wrapper.get('[aria-label="Settings"]').trigger('click')
        for (const selector of ['.vp__volume input', '.vp__panel input']) {
          const slider = wrapper.get<HTMLInputElement>(selector).element
          slider.focus()
          expect(document.activeElement).toBe(slider)
          for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
            expect(press(key)).toBe(false)
            expect(video.element.currentTime).toBe(25)
            expect(video.element.volume).toBe(volume)
          }
        }
        expect(press('Escape')).toBe(true)
        await nextTick()
        expect(wrapper.find('.vp__panel--settings').exists()).toBe(false)
        wrapper.get<HTMLElement>('.vp').element.focus()
        expect(press('ArrowRight')).toBe(true)
        expect(video.element.currentTime).toBeGreaterThan(25)
      } finally {
        wrapper.unmount()
      }
    })

    it('releases shortcuts and pending taps while cached and restores shortcuts on return', async () => {
      vi.useFakeTimers()
      const visible = ref(true)
      const wrapper = mount(
        {
          components: { KeepAlive, VideoPlayer },
          setup: () => ({ visible }),
          template: '<KeepAlive><VideoPlayer v-if="visible" src="/fixture.mp4" /></KeepAlive>',
        },
        {
          attachTo: document.body,
          global: { plugins: [i18n], directives: { 'click-outside': vClickOutside } },
        }
      )
      const pressPlay = () => {
        const event = new KeyboardEvent('keydown', { key: 'k', cancelable: true })
        document.dispatchEvent(event)
        return event.defaultPrevented
      }

      try {
        const player = wrapper.get('.vp').element
        const video = wrapper.get('video')
        const attempt = pendingPlayback()
        mockPlay.mockReturnValueOnce(attempt.promise)
        player.dispatchEvent(new PointerEvent('pointerdown', { buttons: 1, bubbles: true }))
        player.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
        visible.value = false
        await nextTick()
        expect(pressPlay()).toBe(false)
        vi.advanceTimersByTime(350)
        expect(mockPlay).not.toHaveBeenCalled()

        visible.value = true
        await nextTick()
        expect(wrapper.get('.vp').element).toBe(player)
        expect(pressPlay()).toBe(true)
        expect(mockPlay).toHaveBeenCalledTimes(1)
        await video.trigger('play')

        visible.value = false
        await nextTick()
        expect(mockPause).toHaveBeenCalled()
        attempt.reject(new DOMException('Playback did not finish', 'NotSupportedError'))
        await flushPromises()
        expect(wrapper.find('[role="alert"]').exists()).toBe(false)

        visible.value = true
        await nextTick()
        expect(wrapper.get('.vp').element).toBe(player)
        expect(wrapper.get('.vp__row .vp__group--left > .vp__btn').attributes('aria-label')).toBe(
          'Play'
        )
        expect(mockPlay).toHaveBeenCalledTimes(1)
        expect(pressPlay()).toBe(true)
        expect(mockPlay).toHaveBeenCalledTimes(2)
      } finally {
        wrapper.unmount()
        vi.useRealTimers()
      }
      expect(pressPlay()).toBe(false)
    })

    it.each([
      { isComposing: true, keyCode: 27 },
      { isComposing: false, keyCode: 229 },
    ])(
      'leaves player shortcuts to the input method ($isComposing, $keyCode)',
      async (eventInit) => {
        const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
        const video = wrapper.get('video')
        Object.defineProperty(video.element, 'duration', { value: 100 })
        video.element.currentTime = 25
        await video.trigger('loadedmetadata')
        await video.trigger('timeupdate')
        await wrapper.get('[aria-label="Settings"]').trigger('click')
        const player = wrapper.get<HTMLElement>('.vp')
        player.element.focus()

        for (const key of ['ArrowRight', 'k', 'Escape']) {
          const event = new KeyboardEvent('keydown', {
            ...eventInit,
            key,
            bubbles: true,
            cancelable: true,
          })
          player.element.dispatchEvent(event)
          await nextTick()

          expect(video.element.currentTime).toBe(25)
          expect(mockPlay).not.toHaveBeenCalled()
          expect(wrapper.find('.vp__panel--settings').exists()).toBe(true)
          expect(event.defaultPrevented).toBe(false)
        }

        player.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }))
        expect(mockPlay).toHaveBeenCalledOnce()
        player.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await nextTick()
        expect(wrapper.find('.vp__panel--settings').exists()).toBe(false)
      }
    )

    it.each([
      { isComposing: true, keyCode: 39 },
      { isComposing: false, keyCode: 229 },
    ])('leaves seek keys to the input method ($isComposing, $keyCode)', async (eventInit) => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      video.element.currentTime = 25
      await video.trigger('loadedmetadata')
      await video.trigger('timeupdate')
      const progress = wrapper.get<HTMLElement>('.vp__progress')
      progress.element.focus()

      for (const key of ['ArrowRight', 'End']) {
        const event = new KeyboardEvent('keydown', {
          ...eventInit,
          key,
          bubbles: true,
          cancelable: true,
        })
        progress.element.dispatchEvent(event)
        await nextTick()

        expect(video.element.currentTime).toBe(25)
        expect(event.defaultPrevented).toBe(false)
      }

      const event = new KeyboardEvent('keydown', {
        key: 'End',
        bubbles: true,
        cancelable: true,
      })
      progress.element.dispatchEvent(event)
      expect(video.element.currentTime).toBe(100)
      expect(event.defaultPrevented).toBe(true)
    })

    it('toggles play/pause via gesture system (single tap)', async () => {
      vi.useFakeTimers()
      const wrapper = createWrapper({
        src: 'https://example.com/video.mp4',
      })
      // Gesture-based tap is handled by pointerdown/pointerup on the container.
      // In jsdom, PointerEvent properties are read-only, so we dispatch a native event.
      const container = wrapper.find('.vp').element
      const down = new PointerEvent('pointerdown', {
        clientX: 200,
        clientY: 200,
        buttons: 1,
        bubbles: true,
      })
      container.dispatchEvent(down)
      const up = new PointerEvent('pointerup', { bubbles: true })
      container.dispatchEvent(up)
      vi.advanceTimersByTime(350)
      expect(mockPlay).toHaveBeenCalledTimes(1)
      vi.useRealTimers()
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

    it.each(['middle', 'right', 'blur', 'released', 'mouseup'])(
      'ignores mouse movement without an active primary seek drag (%s)',
      async (scenario) => {
        const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
        const video = wrapper.get('video')
        const progress = wrapper.get('.vp__progress').element
        Object.defineProperty(video.element, 'duration', { value: 100 })
        vi.spyOn(progress, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 12))

        function move(clientX: number, buttons = 1) {
          document.dispatchEvent(new MouseEvent('mousemove', { clientX, buttons }))
        }

        try {
          await video.trigger('loadedmetadata')
          const button = scenario === 'middle' ? 1 : scenario === 'right' ? 2 : 0
          progress.dispatchEvent(new MouseEvent('mousedown', { button, clientX: 20 }))
          const expectedTime = button === 0 ? 40 : 0
          move(40)
          expect(video.element.currentTime).toBe(expectedTime)

          if (scenario === 'blur') window.dispatchEvent(new Event('blur'))
          if (scenario === 'released') move(60, 0)
          if (scenario === 'mouseup') document.dispatchEvent(new MouseEvent('mouseup'))
          move(80)
          expect(video.element.currentTime).toBe(expectedTime)
          progress.dispatchEvent(new MouseEvent('click', { clientX: 80, detail: 1 }))
          expect(video.element.currentTime).toBe(expectedTime)

          progress.dispatchEvent(new MouseEvent('mousedown', { clientX: 30 }))
          move(75)
          expect(video.element.currentTime).toBe(75)
        } finally {
          wrapper.unmount()
        }
      }
    )

    it('ignores multi-touch starts and stops seeking when a second finger lands elsewhere', async () => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      const progress = wrapper.get('.vp__progress').element
      Object.defineProperty(video.element, 'duration', { value: 100 })
      vi.spyOn(progress, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 12))
      const touch = (target: EventTarget, type: string, ...positions: number[]) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        const touches = positions.map((clientX, identifier) => ({ clientX, identifier }))
        Object.defineProperty(event, 'touches', { value: touches })
        return target.dispatchEvent(event)
      }

      try {
        await video.trigger('loadedmetadata')
        touch(progress, 'touchstart', 85, 55)
        expect(video.element.currentTime).toBe(0)
        touch(progress, 'touchend')
        touch(progress, 'touchstart', 40)
        touch(document.body, 'touchstart', 40, 60)
        expect(touch(progress, 'touchmove', 75, 60)).toBe(true)
        expect(video.element.currentTime).toBe(40)
        touch(progress, 'touchend')
        touch(progress, 'touchstart', 90)
        expect(video.element.currentTime).toBe(90)
      } finally {
        wrapper.unmount()
      }
    })

    it.each(['touchend', 'touchcancel'])('stops seeking after %s', async (endEvent) => {
      const wrapper = createWrapper({ src: '/fixture.mp4' }, document.body)
      const video = wrapper.get('video')
      const progress = wrapper.get('.vp__progress')
      Object.defineProperty(video.element, 'duration', { value: 100 })
      vi.spyOn(progress.element, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 100, 12)
      )

      function touch(target: EventTarget, type: string, clientX?: number) {
        const touches = clientX === undefined ? [] : [{ clientX }]
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'touches', { value: touches })
        return target.dispatchEvent(event)
      }

      try {
        await video.trigger('loadedmetadata')
        touch(progress.element, 'touchstart', 20)
        touch(document.body, 'touchmove', 40)
        expect(video.element.currentTime).toBe(40)

        touch(progress.element, endEvent)
        expect(touch(document.body, 'touchmove', 80)).toBe(true)
        expect(video.element.currentTime).toBe(40)

        touch(progress.element, 'touchstart', 60)
        touch(document.body, 'touchmove', 70)
        expect(video.element.currentTime).toBe(70)
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe.each(['pointer', 'touch'] as const)('Gestures across media changes (%s)', (input) => {
    let wrapper: ReturnType<typeof createWrapper>
    let video: HTMLVideoElement
    let pointerEventDescriptor: PropertyDescriptor | undefined
    let resetPreferences: () => void

    beforeEach(async () => {
      vi.useFakeTimers()
      pointerEventDescriptor = Object.getOwnPropertyDescriptor(window, 'PointerEvent')
      if (input === 'touch') Reflect.deleteProperty(window, 'PointerEvent')
      const { useVideoSettings } = await import('@/composables/useVideoSettings')
      const preferences = useVideoSettings()
      resetPreferences = preferences.resetSettings
      resetPreferences()
      await nextTick()

      wrapper = createWrapper({ src: '/previous.mp4' })
      video = wrapper.get('video').element
      video.currentTime = 30
      Object.defineProperty(video, 'duration', { configurable: true, value: 120 })
      vi.spyOn(wrapper.get('.vp').element, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 400, 240)
      )
    })

    afterEach(async () => {
      wrapper.unmount()
      resetPreferences()
      await nextTick()
      if (pointerEventDescriptor) {
        Object.defineProperty(window, 'PointerEvent', pointerEventDescriptor)
      } else {
        Reflect.deleteProperty(window, 'PointerEvent')
      }
      vi.clearAllTimers()
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    function send(phase: 'start' | 'move' | 'end', point: readonly [number, number] = [200, 120]) {
      const [x, y] = point
      const active = phase !== 'end'
      let event: Event
      if (input === 'pointer') {
        const type = { start: 'pointerdown', move: 'pointermove', end: 'pointerup' }[phase]
        event = new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          buttons: active ? 1 : 0,
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
        })
      } else {
        const type = { start: 'touchstart', move: 'touchmove', end: 'touchend' }[phase]
        event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'touches', {
          value: active ? [{ clientX: x, clientY: y }] : [],
        })
      }
      video.dispatchEvent(event)
    }

    function tap() {
      send('start')
      send('end')
    }

    it('cancels the previous source tap and keeps new source taps working', async () => {
      tap()
      vi.advanceTimersByTime(80)
      await wrapper.setProps({ src: '/current.mp4' })
      expect(wrapper.get('video').element).toBe(video)
      vi.advanceTimersByTime(350)
      expect(mockPlay).not.toHaveBeenCalled()

      tap()
      vi.advanceTimersByTime(350)
      expect(mockPlay).toHaveBeenCalledTimes(1)
    })

    it('does not combine taps from different sources and keeps new double taps working', async () => {
      tap()
      vi.advanceTimersByTime(80)
      await wrapper.setProps({ src: '/current.mp4' })
      tap()
      expect(Element.prototype.requestFullscreen).not.toHaveBeenCalled()
      vi.advanceTimersByTime(350)
      expect(mockPlay).toHaveBeenCalledTimes(1)

      tap()
      vi.advanceTimersByTime(80)
      tap()
      expect(Element.prototype.requestFullscreen).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(350)
      expect(mockPlay).toHaveBeenCalledTimes(1)
    })

    it.each([
      { label: 'tap', start: [200, 120], move: null, later: [200, 120] },
      { label: 'seek drag', start: [160, 120], move: [200, 120], later: [220, 120] },
      { label: 'brightness drag', start: [80, 80], move: [80, 120], later: [80, 140] },
      { label: 'volume drag', start: [320, 80], move: [320, 120], later: [320, 140] },
    ] as const)(
      'cancels an active $label on source change without disabling new gestures',
      async ({ start, move, later }) => {
        const readState = () => ({
          time: video.currentTime,
          volume: video.volume,
          brightness: video.style.filter,
          playCount: mockPlay.mock.calls.length,
        })
        send('start', start)
        if (move) send('move', move)
        await nextTick()
        expect(wrapper.find('.vp__indicator').exists()).toBe(move !== null)

        await wrapper.setProps({ src: '/current.mp4' })
        expect(wrapper.get('video').element).toBe(video)
        video.currentTime = 40
        const currentMedia = readState()
        send('move', later)
        send('end', later)
        vi.advanceTimersByTime(350)
        await nextTick()
        expect(readState()).toEqual(currentMedia)
        expect(wrapper.find('.vp__indicator').exists()).toBe(false)
        expect(mockPlay).not.toHaveBeenCalled()
        expect(Element.prototype.requestFullscreen).not.toHaveBeenCalled()

        send('start', start)
        if (move) send('move', move)
        send('end', move ?? start)
        vi.advanceTimersByTime(350)
        await nextTick()
        expect(readState()).not.toEqual(currentMedia)
        expect(wrapper.find('.vp__indicator').exists()).toBe(move !== null)
        expect(mockPlay).toHaveBeenCalledTimes(move ? 0 : 1)
      }
    )
  })
})
