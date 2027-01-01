import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mediaMocks = vi.hoisted(() => ({
  getMediaStreamUrl: vi.fn((id: string) => `https://cdn.example.com/media/${id}`),
  warmDecodedImage: vi.fn(),
  useFocusTrap: vi.fn(() => ({ isTopMost: () => true })),
  lockBodyScroll: vi.fn(),
  unlockBodyScroll: vi.fn(),
}))

vi.mock('@/utils/mediaOptimizer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/mediaOptimizer')>()),
  getMediaStreamUrl: mediaMocks.getMediaStreamUrl,
}))

vi.mock('@/utils/performance', () => ({
  warmDecodedImage: mediaMocks.warmDecodedImage,
}))

vi.mock('@/composables/useFocusTrap', () => ({
  useFocusTrap: mediaMocks.useFocusTrap,
}))

vi.mock('@/utils/bodyScrollLock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/bodyScrollLock')>()
  return {
    ...actual,
    lockBodyScroll: mediaMocks.lockBodyScroll.mockImplementation(actual.lockBodyScroll),
    unlockBodyScroll: mediaMocks.unlockBodyScroll.mockImplementation(actual.unlockBodyScroll),
  }
})

import MediaLightbox from '../MediaLightbox.vue'

enableAutoUnmount(afterEach)

const mediaList = [
  { id: 'img-1', file_type: 'image', stream_url: 'https://cdn.example.com/media/img-1' },
  { id: 'img-2', file_type: 'image', stream_url: 'https://cdn.example.com/media/img-2' },
]
const mixedMediaList = [
  { id: 'img-1', file_type: 'image', stream_url: 'https://cdn.example.com/media/img-1' },
  { id: 'video-1', file_type: 'video', stream_url: 'https://cdn.example.com/media/video-1' },
  { id: 'img-2', file_type: 'image', stream_url: 'https://cdn.example.com/media/img-2' },
]

function createWrapper(props: Record<string, unknown> = {}, stubTeleport = true) {
  return mount(MediaLightbox, {
    attachTo: document.body,
    props: {
      isOpen: true,
      mediaList,
      allowDownload: true,
      ...props,
    },
    global: {
      mocks: {
        $t: (key: string) => key,
      },
      stubs: {
        teleport: stubTeleport,
        transition: false,
        AnimatedIcon: {
          template: '<span data-stub="animated-icon" />',
        },
        Button: {
          emits: ['click'],
          template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        VideoPlayer: {
          name: 'VideoPlayer',
          props: ['subtitles'],
          template:
            '<div class="vp" data-testid="video-player"><button type="button" data-testid="video-player-control">Play</button></div>',
        },
      },
    },
  })
}

describe('MediaLightbox', () => {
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
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    mediaMocks.getMediaStreamUrl.mockClear()
    mediaMocks.warmDecodedImage.mockClear()
    mediaMocks.useFocusTrap.mockClear()
    mediaMocks.lockBodyScroll.mockClear()
    mediaMocks.unlockBodyScroll.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('does not release a scroll lock when mounted and unmounted while closed', () => {
    const wrapper = createWrapper({ isOpen: false })

    expect(mediaMocks.lockBodyScroll).not.toHaveBeenCalled()
    expect(mediaMocks.unlockBodyScroll).not.toHaveBeenCalled()

    wrapper.unmount()

    expect(mediaMocks.unlockBodyScroll).not.toHaveBeenCalled()
  })

  it('releases only its own scroll lock when unmounted while open', () => {
    mediaMocks.lockBodyScroll()
    try {
      const wrapper = createWrapper()

      expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(2)
      expect(document.body.style.position).toBe('fixed')

      wrapper.unmount()

      expect(mediaMocks.unlockBodyScroll).toHaveBeenCalledTimes(1)
      expect(document.body.style.position).toBe('fixed')
      expect(document.documentElement.style.overflow).toBe('hidden')
    } finally {
      mediaMocks.unlockBodyScroll()
    }

    expect(document.body.style.position).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('returns the chosen slide only if the reader navigated in this opening', async () => {
    const wrapper = createWrapper()
    await wrapper.get('.lightbox-nav.next').trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toEqual([[1]])

    await wrapper.setProps({ isOpen: false })
    await wrapper.setProps({ isOpen: true, initialIndex: 1 })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toEqual([[1], []])
  })

  it('locks body scroll on open, supports navigation, and closes from UI / keyboard', async () => {
    const wrapper = createWrapper()

    expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(1)
    expect(mediaMocks.warmDecodedImage).toHaveBeenCalledWith('https://cdn.example.com/media/img-1')
    expect(wrapper.text()).toContain('1 / 2')

    await wrapper.find('.lightbox-nav.next').trigger('click')
    expect(wrapper.text()).toContain('2 / 2')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('1 / 2')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:isOpen')?.[0]).toEqual([false])
  })

  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])('leaves shortcuts to the input method ($isComposing, $keyCode)', async (eventInit) => {
    const wrapper = createWrapper()

    for (const key of ['ArrowRight', '+', 'Escape']) {
      const event = new KeyboardEvent('keydown', {
        ...eventInit,
        key,
        bubbles: true,
        cancelable: true,
      })
      document.dispatchEvent(event)
      await wrapper.vm.$nextTick()

      expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
      expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
      expect(wrapper.emitted('close')).toBeUndefined()
      expect(event.defaultPrevented).toBe(false)
    }

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await wrapper.vm.$nextTick()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
    expect(wrapper.get('.zoom-indicator').text()).toBe('125%')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('keeps displaying valid media when the open list shrinks past the selected index', async () => {
    const wrapper = createWrapper({ initialIndex: 1 })

    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('img-2')

    await wrapper.setProps({ mediaList: mediaList.slice(0, 1) })
    await vi.advanceTimersByTimeAsync(100)

    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('img-1')
    expect(wrapper.find('.lightbox-nav').exists()).toBe(false)
    expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it.each(['reordered', 'shortened'])(
    'keeps the navigated image and zoom when the list is %s',
    async (change) => {
      const extra = { id: 'img-3', file_type: 'image', stream_url: '/uploads/img-3.jpg' }
      const wrapper = createWrapper({ mediaList: [...mediaList, extra] }, false)
      document.querySelector<HTMLButtonElement>('.lightbox-nav.next')?.click()
      await vi.advanceTimersByTimeAsync(100)
      const selected = document.querySelector('img.lightbox-media')
      expect(selected?.getAttribute('src')).toContain('img-2')
      selected?.dispatchEvent(new Event('load'))
      document.querySelector<HTMLButtonElement>('[aria-label="common.zoomIn"]')?.click()
      await wrapper.vm.$nextTick()
      mediaMocks.warmDecodedImage.mockClear()

      const refreshed = change === 'reordered' ? [...mediaList].reverse() : mediaList.slice(1)
      refreshed.push(extra)
      await wrapper.setProps({ mediaList: refreshed.map((media) => ({ ...media })) })
      await vi.advanceTimersByTimeAsync(100)

      expect(document.querySelector('.lightbox-count')?.textContent).toBe(`1 / ${refreshed.length}`)
      expect(document.querySelector('img.lightbox-media')).toBe(selected)
      expect(selected?.classList.contains('is-loaded')).toBe(true)
      expect(document.querySelector('.zoom-indicator')?.textContent).toBe('125%')
      expect(mediaMocks.warmDecodedImage).not.toHaveBeenCalled()
    }
  )

  it.each(['stream_url', 'thumbnail_url'])(
    'keeps a direct image selected by %s on reorder when no file id is available',
    async (key) => {
      const direct = { id: '', file_type: 'image', [key]: '/uploads/photo.jpg' }
      const wrapper = createWrapper({ mediaList: [direct, ...mediaList] })
      await wrapper.setProps({ mediaList: [...mediaList, direct] })
      expect(wrapper.get('.lightbox-count').text()).toBe('3 / 3')
      expect(wrapper.get('img.lightbox-media').attributes('src')).toBe('/uploads/photo.jpg')
    }
  )

  it('honors an explicit index update even if the previous selection moved', async () => {
    const wrapper = createWrapper()
    await wrapper.get('.lightbox-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(100)

    await wrapper.setProps({ mediaList: [...mediaList].reverse(), initialIndex: 1 })
    await vi.advanceTimersByTimeAsync(100)

    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('img-1')
  })

  it.each(['prev', 'next'])('moves focus off the disappearing %s button', async (direction) => {
    const wrapper = createWrapper({}, false)
    const button = document.querySelector<HTMLButtonElement>(`.lightbox-nav.${direction}`)
    button?.focus()
    expect(document.activeElement).toBe(button)

    await wrapper.setProps({ mediaList: mediaList.slice(0, 1) })

    expect(document.activeElement).toBe(document.querySelector('.lightbox-shell'))
  })

  it('does not take focus from the close button when navigation disappears', async () => {
    const wrapper = createWrapper({}, false)
    const close = document.querySelector<HTMLButtonElement>('[aria-label="common.close"]')
    close?.focus()
    expect(document.activeElement).toBe(close)

    await wrapper.setProps({ mediaList: mediaList.slice(0, 1) })

    expect(document.activeElement).toBe(close)
  })

  it('keeps the loaded image and zoom when metadata refreshes', async () => {
    const wrapper = createWrapper({}, false)
    const image = document.querySelector('img.lightbox-media')
    image?.dispatchEvent(new Event('load'))
    document.querySelector<HTMLButtonElement>('[aria-label="common.zoomIn"]')?.click()
    mediaMocks.warmDecodedImage.mockClear()

    await wrapper.setProps({ mediaList: mediaList.map((item) => ({ ...item, width: 640 })) })

    expect(document.querySelector('.zoom-indicator')?.textContent).toBe('125%')
    expect(document.querySelector('img.lightbox-media')).toBe(image)
    expect(image?.classList.contains('is-loaded')).toBe(true)
    expect(mediaMocks.warmDecodedImage).not.toHaveBeenCalled()
  })

  it('keeps the player mounted while subtitles refresh', async () => {
    const video = { id: 'clip', file_type: 'video', stream_url: '/uploads/clip.mp4' }
    const wrapper = createWrapper({ mediaList: [video] }, false)
    const player = wrapper.getComponent({ name: 'VideoPlayer' }).element
    const subtitles = [{ language: 'en', url: '/uploads/en.vtt' }]
    await wrapper.setProps({ mediaList: [{ ...video, subtitles }] })

    expect(wrapper.getComponent({ name: 'VideoPlayer' }).element).toBe(player)
    expect(wrapper.getComponent({ name: 'VideoPlayer' }).props('subtitles')).toEqual(subtitles)
  })

  it('reloads an image when the stream changes under the same id', async () => {
    const image = { id: 'photo', file_type: 'image', stream_url: '/uploads/old.png' }
    const wrapper = createWrapper({ mediaList: [image] })
    const previous = wrapper.get('img.lightbox-media')
    await previous.trigger('load')
    await wrapper.get('[aria-label="common.zoomIn"]').trigger('click')

    await wrapper.setProps({ mediaList: [{ ...image, stream_url: '/uploads/new.png' }] })
    await vi.advanceTimersByTimeAsync(100)

    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('new.png')
    expect(wrapper.get('img.lightbox-media').element).not.toBe(previous.element)
    expect(wrapper.find('.media-loading').exists()).toBe(true)
    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
  })

  it('resets the selected media state when same-length content is replaced', async () => {
    const wrapper = createWrapper()

    await wrapper.get('[aria-label="common.zoomIn"]').trigger('click')
    expect(wrapper.get('.zoom-indicator').text()).toBe('125%')
    await wrapper.get('img.lightbox-media').trigger('error')
    expect(wrapper.find('.media-error').exists()).toBe(true)

    await wrapper.setProps({
      mediaList: [
        {
          id: 'replacement',
          file_type: 'image',
          stream_url: 'https://cdn.example.com/media/replacement',
        },
        {
          id: 'img-2',
          file_type: 'image',
          stream_url: 'https://cdn.example.com/media/img-2',
        },
      ],
    })

    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('replacement')
    expect(wrapper.find('.media-error').exists()).toBe(false)
    expect(wrapper.find('.media-loading').exists()).toBe(true)
    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
    expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(1)
  })

  it.each(['load', 'error'] as const)(
    'ignores a stale image %s event after navigating to another item',
    async (eventName) => {
      const wrapper = createWrapper()
      const previousImage = wrapper.get('img.lightbox-media').element

      await wrapper.get('.lightbox-nav.next').trigger('click')
      await vi.advanceTimersByTimeAsync(100)

      expect(wrapper.get('img.lightbox-media').element).not.toBe(previousImage)
      previousImage.dispatchEvent(new Event(eventName))
      await wrapper.vm.$nextTick()

      const currentImage = wrapper.get('img.lightbox-media')
      expect(currentImage.classes()).not.toContain('is-loaded')
      expect(wrapper.find('.media-error').exists()).toBe(false)
      expect(wrapper.find('.media-loading').exists()).toBe(true)

      await currentImage.trigger(eventName)
      expect({
        isLoaded: currentImage.classes().includes('is-loaded'),
        hasError: wrapper.find('.media-error').exists(),
      }).toEqual({ isLoaded: eventName === 'load', hasError: eventName === 'error' })
    }
  )

  it('preserves the current selection when list length changes within its valid range', async () => {
    const wrapper = createWrapper()
    await wrapper.get('.lightbox-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(100)

    await wrapper.setProps({
      mediaList: [
        ...mediaList,
        { id: 'img-3', file_type: 'image', stream_url: 'https://cdn.example.com/media/img-3' },
      ],
    })
    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 3')
    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('img-2')

    await wrapper.setProps({ mediaList })

    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('img-2')
    expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(1)
  })

  it('clamps a stale initial index when reopened after the closed list shrinks', async () => {
    const wrapper = createWrapper({ isOpen: false, initialIndex: 1 })

    await wrapper.setProps({ mediaList: mediaList.slice(0, 1) })
    expect(mediaMocks.warmDecodedImage).not.toHaveBeenCalled()

    await wrapper.setProps({ isOpen: true })

    expect(mediaMocks.warmDecodedImage).toHaveBeenCalledTimes(1)
    expect(mediaMocks.warmDecodedImage).toHaveBeenCalledWith('https://cdn.example.com/media/img-1')
    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain('img-1')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('defers replacement images until reopening and warms each neighbor only once', async () => {
    const wrapper = createWrapper()
    await wrapper.setProps({ isOpen: false })
    mediaMocks.warmDecodedImage.mockClear()

    await wrapper.setProps({ mediaList: [...mediaList].reverse() })
    expect(mediaMocks.warmDecodedImage).not.toHaveBeenCalled()

    await wrapper.setProps({ isOpen: true })
    expect(mediaMocks.warmDecodedImage.mock.calls).toEqual([
      ['https://cdn.example.com/media/img-2'],
      ['https://cdn.example.com/media/img-1'],
    ])
  })

  it.each([
    { index: -1, expectedId: 'img-1' },
    { index: 9, expectedId: 'img-2' },
    { index: 1.8, expectedId: 'img-2' },
    { index: Number.NaN, expectedId: 'img-1' },
  ])('normalizes an initial index of $index on opening', async ({ index, expectedId }) => {
    const wrapper = createWrapper({ isOpen: false, initialIndex: index })

    await wrapper.setProps({ isOpen: true })

    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain(expectedId)
  })

  it.each([
    { index: -1, expectedId: 'img-1' },
    { index: 9, expectedId: 'img-2' },
    { index: 1.8, expectedId: 'img-2' },
    { index: Number.NaN, expectedId: 'img-1' },
  ])('normalizes an initial index update of $index while open', async ({ index, expectedId }) => {
    const wrapper = createWrapper()

    await wrapper.setProps({ initialIndex: index })
    await vi.advanceTimersByTimeAsync(100)

    expect(wrapper.get('img.lightbox-media').attributes('src')).toContain(expectedId)
    expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(1)
  })

  it('requests closing when the open media list becomes empty', async () => {
    const wrapper = createWrapper()

    await wrapper.setProps({ mediaList: [] })

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
    expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ isOpen: false })

    expect(mediaMocks.unlockBodyScroll).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'requests closing when opened empty (initially open: %s)',
    async (isOpen) => {
      const wrapper = createWrapper({ isOpen, mediaList: [] })
      if (!isOpen) await wrapper.setProps({ isOpen: true })

      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
      expect(mediaMocks.lockBodyScroll).not.toHaveBeenCalled()
    }
  )

  it('requests closing only once when opening and clearing media in the same update', async () => {
    const wrapper = createWrapper({ isOpen: false })

    await wrapper.setProps({ isOpen: true, mediaList: [] })

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
    expect(mediaMocks.lockBodyScroll).not.toHaveBeenCalled()
  })

  it.each(['zoomIn', 'download'])(
    'returns focus to the shell when switching to video removes %s',
    async (action) => {
      const wrapper = createWrapper({ mediaList: mixedMediaList })
      const button = wrapper.get<HTMLButtonElement>(`[aria-label="common.${action}"]`)
      button.element.focus()
      expect(document.activeElement).toBe(button.element)

      await button.trigger('keydown', { key: 'ArrowRight' })
      await vi.advanceTimersByTimeAsync(100)

      expect(wrapper.find('[data-testid="video-player"]').exists()).toBe(true)
      expect(document.activeElement).toBe(wrapper.get('.lightbox-shell').element)
    }
  )

  it('returns focus to the shell when the focused video is replaced', async () => {
    const wrapper = createWrapper({ mediaList: mixedMediaList, initialIndex: 1 }, false)
    const control = document.querySelector<HTMLButtonElement>(
      '[data-testid="video-player-control"]'
    )
    control?.focus()
    expect(document.activeElement).toBe(control)

    await wrapper.setProps({ mediaList })
    await vi.advanceTimersByTimeAsync(100)

    expect(document.querySelector('img.lightbox-media')).not.toBeNull()
    expect(document.activeElement).toBe(document.querySelector('.lightbox-shell'))
  })

  it('keeps focus on the zoom button while navigating between images', async () => {
    const wrapper = createWrapper()
    const button = wrapper.get<HTMLButtonElement>('[aria-label="common.zoomIn"]')
    button.element.focus()

    await button.trigger('keydown', { key: 'ArrowRight' })
    await vi.advanceTimersByTimeAsync(100)

    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
    expect(document.activeElement).toBe(button.element)
  })

  it('does not take outside focus when the current media changes', async () => {
    const wrapper = createWrapper({ mediaList: mixedMediaList }, false)
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()

    await wrapper.setProps({ initialIndex: 1 })
    await vi.advanceTimersByTimeAsync(100)

    expect(document.activeElement).toBe(outside)
  })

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

  it.each([
    { direction: 'horizontal', clientX: 50, clientY: 100 },
    { direction: 'downward', clientX: 200, clientY: 250 },
  ])('discards a cancelled $direction swipe and accepts a new gesture', async (point) => {
    const wrapper = createWrapper()
    const stage = wrapper.get<HTMLElement>('.media-stage')
    const restingTransform = stage.element.style.transform
    await stage.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] })
    await stage.trigger('touchmove', { touches: [point] })
    expect(stage.element.style.transform).not.toBe(restingTransform)

    await stage.trigger('touchcancel', { touches: [] })

    expect(stage.element.style.transform).toBe(restingTransform)
    await stage.trigger('touchend', { touches: [] })
    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
    expect(wrapper.emitted('close')).toBeUndefined()

    await stage.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] })
    await stage.trigger('touchmove', { touches: [point] })
    await stage.trigger('touchend', { touches: [] })
    expect(wrapper.get('.lightbox-count').text()).toBe(
      point.direction === 'horizontal' ? '2 / 2' : '1 / 2'
    )
    expect(wrapper.emitted('close') ?? []).toHaveLength(point.direction === 'downward' ? 1 : 0)
  })

  it.each(['touchstart', 'touchmove', 'touchend'] as const)(
    'discards a swipe when another touch is detected at %s',
    async (phase) => {
      const wrapper = createWrapper()
      const stage = wrapper.get<HTMLElement>('.media-stage')
      const resting = stage.element.style.transform
      const start = { clientX: 200, clientY: 100 }
      const left = { clientX: 50, clientY: 100 }
      const second = { clientX: 280, clientY: 160 }
      await stage.trigger('touchstart', { touches: [start] })
      if (phase === 'touchstart') await stage.trigger('touchstart', { touches: [start, second] })
      await stage.trigger('touchmove', { touches: phase === 'touchmove' ? [left, second] : [left] })
      await stage.trigger('touchend', { touches: phase === 'touchend' ? [second] : [] })
      expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
      expect(stage.element.style.transform).toBe(resting)

      await stage.trigger('touchstart', { touches: [start] })
      await stage.trigger('touchmove', { touches: [left] })
      await stage.trigger('touchend', { touches: [] })
      expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
    }
  )

  it('does not dismiss the viewer on a two-finger downward gesture', async () => {
    const wrapper = createWrapper()
    const stage = wrapper.get('.media-stage')
    const second = { clientX: 260, clientY: 100 }
    await stage.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }, second] })
    await stage.trigger('touchmove', { touches: [{ clientX: 200, clientY: 250 }, second] })
    await stage.trigger('touchend', { touches: [] })
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it.each([1, 2])('does not pan with mouse button %i', async (button) => {
    const wrapper = createWrapper()
    await wrapper.get('input[type="range"]').setValue('2')
    const stage = wrapper.get<HTMLElement>('.media-stage')
    const resting = stage.element.style.transform
    await stage.trigger('mousedown', { button, clientX: 100, clientY: 100 })
    await stage.trigger('mousemove', { clientX: 150, clientY: 130 })
    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    expect(stage.element.style.transform).toBe(resting)
  })

  it.each([0, 2, 4])(
    'ends a mouse pan when the left button is no longer held (buttons=%i)',
    async (buttons) => {
      const wrapper = createWrapper()
      await wrapper.get('input[type="range"]').setValue('2')
      const stage = wrapper.get<HTMLElement>('.media-stage')
      const resting = stage.element.style.transform
      await stage.trigger('mousedown', { button: 0, buttons: 1, clientX: 100, clientY: 100 })
      const combinedButtons = new MouseEvent('mousemove', {
        buttons: 3,
        clientX: 150,
        clientY: 130,
        cancelable: true,
      })
      document.dispatchEvent(combinedButtons)
      await wrapper.vm.$nextTick()
      expect(combinedButtons.defaultPrevented).toBe(true)
      expect(wrapper.get('img.lightbox-media').classes()).toContain('is-dragging')
      expect(stage.element.style.transform).not.toBe(resting)
      const interruptedTransform = stage.element.style.transform

      const released = new MouseEvent('mousemove', {
        buttons,
        clientX: 220,
        clientY: 180,
        cancelable: true,
      })
      document.dispatchEvent(released)
      await wrapper.vm.$nextTick()
      expect(released.defaultPrevented).toBe(false)
      expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
      expect(stage.element.style.transform).toBe(interruptedTransform)

      const laterMovement = new MouseEvent('mousemove', {
        buttons: 1,
        clientX: 270,
        clientY: 230,
        cancelable: true,
      })
      document.dispatchEvent(laterMovement)
      await wrapper.vm.$nextTick()
      expect(laterMovement.defaultPrevented).toBe(false)
      expect(stage.element.style.transform).toBe(interruptedTransform)

      await stage.trigger('mousedown', { button: 0, buttons: 1, clientX: 100, clientY: 100 })
      document.dispatchEvent(
        new MouseEvent('mousemove', { buttons: 1, clientX: 120, clientY: 100 })
      )
      document.dispatchEvent(new MouseEvent('mouseup'))
      await wrapper.vm.$nextTick()
      expect(stage.element.style.transform).not.toBe(interruptedTransform)
      expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    }
  )

  it('ends a zoomed pan when a second finger joins and ignores remaining movement', async () => {
    const wrapper = createWrapper()
    await wrapper.get('input[type="range"]').setValue('2')
    const stage = wrapper.get<HTMLElement>('.media-stage')
    const start = { clientX: 100, clientY: 100 }
    const second = { clientX: 250, clientY: 150 }
    await stage.trigger('touchstart', { touches: [start] })
    const resting = stage.element.style.transform
    await stage.trigger('touchstart', { touches: [start, second] })
    await stage.trigger('touchmove', { touches: [second] })
    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    expect(stage.element.style.transform).toBe(resting)
  })

  it('stops panning after touch cancellation without moving on a later touchmove', async () => {
    const wrapper = createWrapper()
    await wrapper.get('input[type="range"]').setValue('2')
    const stage = wrapper.get<HTMLElement>('.media-stage')
    await stage.trigger('touchstart', { touches: [{ clientX: 100, clientY: 100 }] })
    await stage.trigger('touchmove', { touches: [{ clientX: 150, clientY: 130 }] })
    expect(wrapper.get('img.lightbox-media').classes()).toContain('is-dragging')
    const cancelledTransform = stage.element.style.transform

    await stage.trigger('touchcancel', { touches: [] })

    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    await stage.trigger('touchmove', { touches: [{ clientX: 220, clientY: 180 }] })
    expect(stage.element.style.transform).toBe(cancelledTransform)

    await stage.trigger('touchstart', { touches: [{ clientX: 100, clientY: 100 }] })
    await stage.trigger('touchmove', { touches: [{ clientX: 120, clientY: 100 }] })
    await stage.trigger('touchend', { touches: [] })
    expect(stage.element.style.transform).not.toBe(cancelledTransform)
    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
  })

  it.each([
    { deltaX: 100, deltaY: 0 },
    { deltaX: 100, deltaY: -1 },
    { deltaY: -100, ctrlKey: true },
    { deltaY: -100, metaKey: true },
  ])('leaves horizontal and browser zoom gestures alone (%o)', async (init) => {
    const wrapper = createWrapper()
    const event = new WheelEvent('wheel', { ...init, cancelable: true })
    wrapper.get('.lightbox-content').element.dispatchEvent(event)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
    expect(event.defaultPrevented).toBe(false)
  })

  it.each([
    { key: '=', ctrlKey: true },
    { key: '-', metaKey: true },
    { key: 'ArrowLeft', altKey: true },
  ])('leaves browser shortcuts alone (%o)', async (init) => {
    const wrapper = createWrapper()
    document.dispatchEvent(new KeyboardEvent('keydown', init))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
  })

  it('keeps the pointer anchored on the first wheel zoom from original size', async () => {
    const wrapper = createWrapper()
    const event = new WheelEvent('wheel', {
      deltaY: -100,
      clientX: 200,
      clientY: 100,
      cancelable: true,
    })
    wrapper.get('.lightbox-content').element.dispatchEvent(event)
    await wrapper.vm.$nextTick()
    expect(event.defaultPrevented).toBe(true)
    expect(wrapper.get<HTMLElement>('.media-stage').element.style.transform).toBe(
      'translate(-50px, -25px) scale(1.25)'
    )
  })

  it.each(['0', '-'])('ends an active pan when %s restores the original size', async (key) => {
    const wrapper = createWrapper()
    await wrapper.get('input[type="range"]').setValue('1.25')
    const stage = wrapper.get<HTMLElement>('.media-stage')
    await stage.trigger('mousedown', { clientX: 100, clientY: 100 })
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 125, clientY: 110 }))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('img.lightbox-media').classes()).toContain('is-dragging')

    document.dispatchEvent(new KeyboardEvent('keydown', { key }))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')

    await wrapper.get('input[type="range"]').setValue('2')
    const centered = stage.element.style.transform
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 180, clientY: 130 }))
    await wrapper.vm.$nextTick()
    expect(stage.element.style.transform).toBe(centered)
  })

  it('stops panning when the window loses focus and accepts a new drag', async () => {
    const wrapper = createWrapper()
    await wrapper.get('input[type="range"]').setValue('2')
    const stage = wrapper.get<HTMLElement>('.media-stage')
    await stage.trigger('mousedown', { clientX: 100, clientY: 100 })
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 150, clientY: 130 }))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('img.lightbox-media').classes()).toContain('is-dragging')
    const interruptedTransform = stage.element.style.transform

    window.dispatchEvent(new Event('blur'))
    await wrapper.vm.$nextTick()

    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 220, clientY: 180 }))
    await wrapper.vm.$nextTick()
    expect(stage.element.style.transform).toBe(interruptedTransform)

    await stage.trigger('mousedown', { clientX: 100, clientY: 100 })
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 120, clientY: 100 }))
    document.dispatchEvent(new MouseEvent('mouseup'))
    await wrapper.vm.$nextTick()
    expect(stage.element.style.transform).not.toBe(interruptedTransform)
    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('discards a swipe interrupted by window blur without navigating on a later touchend', async () => {
    const wrapper = createWrapper()
    const stage = wrapper.get<HTMLElement>('.media-stage')
    const restingTransform = stage.element.style.transform
    await stage.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] })
    await stage.trigger('touchmove', { touches: [{ clientX: 50, clientY: 100 }] })
    expect(stage.element.style.transform).not.toBe(restingTransform)

    window.dispatchEvent(new Event('blur'))
    await wrapper.vm.$nextTick()

    expect(stage.element.style.transform).toBe(restingTransform)
    await stage.trigger('touchend', { touches: [] })
    expect(wrapper.get('.lightbox-count').text()).toBe('1 / 2')
    expect(wrapper.emitted('close')).toBeUndefined()

    await stage.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] })
    await stage.trigger('touchmove', { touches: [{ clientX: 50, clientY: 100 }] })
    await stage.trigger('touchend', { touches: [] })
    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
  })

  it('releases an active pan when switching to another image', async () => {
    const wrapper = createWrapper()
    await wrapper.get('input[type="range"]').setValue('2')
    const stage = wrapper.get('.media-stage')
    await stage.trigger('touchstart', { touches: [{ clientX: 100, clientY: 100 }] })
    await stage.trigger('touchmove', { touches: [{ clientX: 150, clientY: 130 }] })
    expect(wrapper.get('img.lightbox-media').classes()).toContain('is-dragging')

    await wrapper.get('.lightbox-nav.next').trigger('click')
    await vi.advanceTimersByTimeAsync(100)

    expect(wrapper.get('.lightbox-count').text()).toBe('2 / 2')
    expect(wrapper.get('.zoom-indicator').text()).toBe('100%')
    expect(wrapper.get('img.lightbox-media').classes()).not.toContain('is-dragging')
    const nextStage = wrapper.get<HTMLElement>('.media-stage')
    const settledTransform = nextStage.element.style.transform
    await nextStage.trigger('touchmove', { touches: [{ clientX: 220, clientY: 180 }] })
    expect(nextStage.element.style.transform).toBe(settledTransform)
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
    expect(mediaMocks.lockBodyScroll).toHaveBeenCalledTimes(1)
    expect(mediaMocks.unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.body.style.position).toBe('')

    wrapper.unmount()
    expect(mediaMocks.unlockBodyScroll).toHaveBeenCalledTimes(1)

    createElementSpy.mockRestore()
  })
})
