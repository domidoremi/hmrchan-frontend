import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LayoutCache,
  applyContainment,
  batchInsertNodes,
  batchDOMWrite,
  debounce,
  disableGPUAcceleration,
  enableGPUAcceleration,
  getAnimationDuration,
  getPreferredScrollBehavior,
  preconnect,
  preloadResource,
  runWhenIdle,
  scheduleDOMUpdate,
  throttleRAF,
  warmDecodedImage,
} from '../performance'

describe('runWhenIdle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('cancels a scheduled requestIdleCallback task before it runs', () => {
    const cancelIdleCallback = vi.fn<Window['cancelIdleCallback']>()
    const scheduled: { callback?: IdleRequestCallback } = {}
    const requestIdleCallback = vi.fn<Window['requestIdleCallback']>((cb) => {
      scheduled.callback = cb
      return 7
    })
    vi.stubGlobal('requestIdleCallback', requestIdleCallback)
    vi.stubGlobal('cancelIdleCallback', cancelIdleCallback)

    const task = vi.fn()
    const cancel = runWhenIdle(task, 1200)

    cancel()
    scheduled.callback?.({ didTimeout: false, timeRemaining: () => 50 })

    expect(cancelIdleCallback).toHaveBeenCalledWith(7)
    expect(task).not.toHaveBeenCalled()
  })

  it('falls back to a timeout and clears it when cancelled', () => {
    const task = vi.fn()

    const cancel = runWhenIdle(task)
    cancel()
    vi.runAllTimers()

    expect(task).not.toHaveBeenCalled()
  })
})

describe('performance helpers', () => {
  const originalCSS = globalThis.CSS
  const originalMatchMedia = window.matchMedia

  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: {
        supports: vi.fn(() => true),
        escape: (value: string) => value,
      },
    })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    delete document.documentElement.dataset['motion']
    delete document.documentElement.dataset['smoothScroll']
    delete document.body.dataset['motion']
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: originalCSS,
    })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    })
  })

  it('honors app and system motion preferences without forcing active smooth scroll to be instant', () => {
    expect(getPreferredScrollBehavior()).toBe('instant')
    document.body.dataset['motion'] = 'full'
    expect(getPreferredScrollBehavior()).toBe('smooth')
    document.documentElement.dataset['smoothScroll'] = 'true'
    expect(getPreferredScrollBehavior()).toBe('auto')
    for (const element of [document.documentElement, document.body]) {
      for (const motion of ['none', 'reduced']) {
        element.dataset['motion'] = motion
        expect(getPreferredScrollBehavior()).toBe('instant')
      }
      delete element.dataset['motion']
    }
  })

  it('removes only owned resource hints when their request is cancelled', () => {
    const existing = document.createElement('link')
    existing.rel = 'preconnect'
    existing.href = '/existing'
    document.head.append(existing)
    const controller = new AbortController()
    preconnect('/existing', controller.signal)
    preconnect('/new-origin', controller.signal)
    preloadResource('/responsive.jpg', 'image', controller.signal, {
      srcset: '/small.jpg 320w, /large.jpg 1280w',
      sizes: '50vw',
    })
    const image = document.head.querySelector('link[rel=preload]')
    expect(image?.getAttribute('imagesrcset')).toBe('/small.jpg 320w, /large.jpg 1280w')
    expect(image?.getAttribute('imagesizes')).toBe('50vw')
    controller.abort()
    expect(document.head.querySelectorAll('link')).toHaveLength(1)
    expect(existing.isConnected).toBe(true)
    preloadResource('/already-cancelled', 'image', controller.signal)
    preconnect('/already-cancelled', controller.signal)
    expect(document.head.querySelectorAll('link')).toHaveLength(1)
  })

  it('debounces repeated calls and supports cancellation', () => {
    const fn = vi.fn()
    const debounced = debounce(fn, 100)

    debounced('first')
    debounced('second')
    vi.advanceTimersByTime(99)
    expect(fn).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledWith('second')

    debounced('third')
    debounced.cancel?.()
    vi.runAllTimers()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('can cancel a debounce scheduled by its own callback', () => {
    const callback = vi.fn((value: string) => {
      if (value === 'first') debounced('second')
    })
    const debounced = debounce(callback, 100)

    debounced('first')
    vi.advanceTimersByTime(100)
    debounced.cancel?.()
    vi.runAllTimers()

    expect(callback.mock.calls).toEqual([['first']])
  })

  it('runs the latest arguments per frame and can cancel a pending frame', () => {
    const callback = vi.fn()
    const throttled = throttleRAF(callback)
    throttled('alpha')
    throttled('beta')

    expect(callback).not.toHaveBeenCalled()
    vi.advanceTimersToNextFrame()
    expect(callback.mock.calls).toEqual([['beta']])

    throttled('gamma')
    throttled.cancel?.()
    vi.advanceTimersToNextFrame()
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('defers calls made during a frame callback to the next frame', () => {
    const callback = vi.fn((value: string) => {
      if (value === 'first') throttled('second')
    })
    const throttled = throttleRAF(callback)

    throttled('first')
    vi.advanceTimersToNextFrame()
    expect(callback.mock.calls).toEqual([['first']])
    vi.advanceTimersToNextFrame()
    expect(callback.mock.calls).toEqual([['first'], ['second']])
  })

  it('can schedule another frame after a callback throws', () => {
    const callback = vi.fn().mockImplementationOnce(() => {
      throw new Error('frame failed')
    })
    const throttled = throttleRAF(callback)

    throttled('first')
    expect(() => vi.advanceTimersToNextFrame()).toThrow('frame failed')
    throttled('second')
    vi.advanceTimersToNextFrame()
    expect(callback.mock.calls).toEqual([['first'], ['second']])
  })

  it('caches layout reads and invalidates entries', () => {
    const getter = vi.fn(() => 42)
    const cache = new LayoutCache()
    vi.spyOn(performance, 'now').mockReturnValue(100)

    expect(cache.get('card', getter)).toBe(42)
    expect(cache.get('card', getter)).toBe(42)
    expect(getter).toHaveBeenCalledTimes(1)

    cache.invalidate('card')
    expect(cache.get('card', getter)).toBe(42)
    expect(getter).toHaveBeenCalledTimes(2)
  })

  it('inserts batched nodes on the next animation frame', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(16)
      return 1
    })
    const parent = document.createElement('div')
    const first = document.createElement('span')
    const second = document.createElement('span')

    batchInsertNodes(parent, () => [first, second])

    expect(parent.children).toHaveLength(2)
  })

  it('updates GPU acceleration styles and containment helpers', () => {
    const element = document.createElement('div')
    const supportsSpy = vi
      .spyOn(globalThis.CSS, 'supports')
      .mockImplementation((property) => property === 'will-change')

    enableGPUAcceleration(element)
    applyContainment(element, 'paint')
    expect(supportsSpy).toHaveBeenCalled()
    expect(element.style.willChange).toBe('transform, opacity')
    expect(element.style.transform).toMatch(/^translateZ\(0(?:px)?\)$/)
    expect(element.style.contain).toBe('paint')

    disableGPUAcceleration(element)
    expect(element.style.willChange).toBe('auto')
    expect(element.style.transform).toBe('')
  })

  it('deduplicates preload and preconnect links', () => {
    preloadResource('/assets/app.js', 'script')
    preloadResource('/assets/app.js', 'script')
    preconnect('https://momichan.com')
    preconnect('https://momichan.com')

    expect(document.head.querySelectorAll('link[rel="preload"]')).toHaveLength(1)
    expect(document.head.querySelectorAll('link[rel="preconnect"]')).toHaveLength(1)
  })

  it('runs batched DOM writes and respects reduced motion when calculating duration', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(16)
      return 1
    })

    const writer = vi.fn()
    batchDOMWrite(writer)

    expect(writer).toHaveBeenCalledTimes(1)
    expect(getAnimationDuration(240)).toBe(0)
  })

  it('separates synchronous DOM reads from next-frame writes', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    const read = vi.fn(() => ({ width: 320 }))
    const write = vi.fn()

    scheduleDOMUpdate(read, write)

    expect(read).toHaveBeenCalledTimes(1)
    expect(write).not.toHaveBeenCalled()

    frames[0]?.(16)

    expect(write).toHaveBeenCalledWith({ width: 320 })
  })
})

describe('warmDecodedImage', () => {
  const originalImage = globalThis.Image

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    globalThis.Image = originalImage
  })

  it('decodes a loaded image when decode is supported', async () => {
    const decode = vi.fn(() => Promise.resolve())

    class MockImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      decoding = ''
      complete = false
      decode = decode

      set src(_value: string) {
        this.complete = true
        this.onload?.()
      }
    }

    globalThis.Image = MockImage as unknown as typeof Image

    await warmDecodedImage('/img/post-detail.webp')

    expect(decode).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['load', 'decode'])('allows a retry after a stalled %s', async (stage) => {
    const url = '/img/stalled-' + stage + '.webp'
    const pendingDecode: { resolve?: () => void } = {}
    const images: MockImage[] = []
    class MockImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      removeAttribute = vi.fn()
      decode = () =>
        new Promise<void>((resolve) => {
          pendingDecode.resolve = resolve
        })

      set src(_value: string) {
        images.push(this)
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image

    const first = warmDecodedImage(url)
    if (stage === 'decode') images[0]?.onload?.()
    await vi.advanceTimersByTimeAsync(15_000)

    const retry = warmDecodedImage(url)
    expect(retry).not.toBe(first)
    await first
    expect(images).toHaveLength(2)
    expect(images[0]?.onload).toBeNull()
    expect(images[0]?.onerror).toBeNull()
    expect(images[0]?.removeAttribute.mock.calls).toEqual(stage === 'load' ? [['src']] : [])

    pendingDecode.resolve?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(warmDecodedImage(url)).toBe(retry)
    images[1]?.onerror?.()
    await retry
    expect(vi.getTimerCount()).toBe(0)
  })

  it('deduplicates in-flight warm requests for the same image url', async () => {
    const pendingDecode: { resolve?: () => void } = {}
    const decode = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          pendingDecode.resolve = resolve
        })
    )

    class MockImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      decoding = ''
      complete = false
      decode = decode

      set src(_value: string) {
        this.complete = true
        this.onload?.()
      }
    }

    globalThis.Image = MockImage as unknown as typeof Image

    const first = warmDecodedImage('/img/hero.webp')
    const second = warmDecodedImage('/img/hero.webp')

    expect(first).toBe(second)
    expect(decode).toHaveBeenCalledTimes(1)

    pendingDecode.resolve?.()
    await first
  })
})
