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
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: originalCSS,
    })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    })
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

  it('keeps work scheduled by a debounced callback cancellable', () => {
    const callback = vi.fn<(value: string) => void>()
    const debounced = debounce(callback, 100)
    callback.mockImplementationOnce(() => debounced('second'))

    debounced('first')
    vi.advanceTimersByTime(100)
    expect(callback).toHaveBeenCalledExactlyOnceWith('first')

    debounced.cancel?.()
    vi.advanceTimersByTime(100)
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('cancels zero-valued timeout handles when rescheduling and cancelling', () => {
    vi.spyOn(globalThis, 'setTimeout').mockReturnValue(
      0 as unknown as ReturnType<typeof setTimeout>
    )
    const clear = vi.spyOn(globalThis, 'clearTimeout')
    const debounced = debounce(vi.fn(), 100)

    debounced()
    debounced()
    expect(clear).toHaveBeenCalledWith(0)
    clear.mockClear()
    debounced.cancel?.()
    expect(clear).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('delays work scheduled by a debounced callback until the next timeout', () => {
    const callback = vi.fn<(value: string) => void>()
    const debounced = debounce(callback, 100)
    callback.mockImplementationOnce(() => debounced('second'))

    debounced('first')
    vi.advanceTimersByTime(100)
    expect(callback).toHaveBeenCalledExactlyOnceWith('first')

    vi.advanceTimersByTime(99)
    expect(callback).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    expect(callback).toHaveBeenCalledTimes(2)
    expect(callback).toHaveBeenLastCalledWith('second')
  })

  it('throttles callbacks to the next animation frame and clears pending work on cancel', () => {
    const callback = vi.fn()
    const throttled = throttleRAF(callback)
    throttled('alpha')
    throttled('beta')

    expect(callback).not.toHaveBeenCalled()
    vi.advanceTimersToNextFrame()
    expect(callback).toHaveBeenCalledExactlyOnceWith('beta')

    throttled('gamma')
    throttled.cancel?.()
    vi.advanceTimersToNextFrame()
    expect(callback).toHaveBeenCalledTimes(1)

    throttled('delta')
    vi.advanceTimersToNextFrame()
    expect(callback).toHaveBeenCalledTimes(2)
    expect(callback).toHaveBeenLastCalledWith('delta')
  })

  it('schedules work requested by a callback for the following animation frame', () => {
    const callback = vi.fn<(value: string) => void>()
    const throttled = throttleRAF(callback)
    callback.mockImplementationOnce(() => throttled('next'))

    throttled('first')
    vi.advanceTimersToNextFrame()
    expect(callback).toHaveBeenCalledExactlyOnceWith('first')

    vi.advanceTimersToNextFrame()
    expect(callback).toHaveBeenCalledTimes(2)
    expect(callback).toHaveBeenLastCalledWith('next')
  })

  it('allows later frames after a callback throws', () => {
    const callback = vi.fn<(value: string) => void>().mockImplementationOnce(() => {
      throw new Error('Failed frame')
    })
    const throttled = throttleRAF(callback)

    throttled('first')
    expect(() => vi.advanceTimersToNextFrame()).toThrow('Failed frame')

    throttled('second')
    vi.advanceTimersToNextFrame()
    expect(callback).toHaveBeenCalledTimes(2)
    expect(callback).toHaveBeenLastCalledWith('second')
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

  afterEach(() => {
    globalThis.Image = originalImage
    vi.useRealTimers()
  })

  it.each(['load', 'decode'] as const)(
    'releases a stalled %s after ten seconds and allows a fresh request',
    async (phase) => {
      vi.useFakeTimers()
      const pendingDecode = Promise.withResolvers<void>()
      const images: MockImage[] = []
      class MockImage {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        decoding = ''
        complete = false
        src = ''
        decode = vi.fn(() => pendingDecode.promise)
        removeAttribute = vi.fn()
        constructor() {
          images.push(this)
        }
      }
      globalThis.Image = MockImage as unknown as typeof Image
      const first = warmDecodedImage('/img/stalled-' + phase + '.webp')
      const settled = vi.fn()
      void first.then(settled)
      if (phase === 'decode') images[0]?.onload?.()
      await vi.advanceTimersByTimeAsync(9999)
      expect(settled).not.toHaveBeenCalled()
      expect(warmDecodedImage('/img/stalled-' + phase + '.webp')).toBe(first)

      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toHaveBeenCalledExactlyOnceWith(false)
      expect(images[0]?.onload).toBeNull()
      expect(images[0]?.onerror).toBeNull()
      expect(images[0]?.removeAttribute).toHaveBeenCalledExactlyOnceWith('src')
      expect(vi.getTimerCount()).toBe(0)

      const retry = warmDecodedImage('/img/stalled-' + phase + '.webp')
      expect(retry).not.toBe(first)
      expect(images).toHaveLength(2)
      pendingDecode.resolve()
      await Promise.resolve()
      expect(warmDecodedImage('/img/stalled-' + phase + '.webp')).toBe(retry)
      images[1]?.onload?.()
      await expect(retry).resolves.toBe(true)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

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
  })

  it('reports failed image loads and allows another request for the same URL', async () => {
    let attempts = 0
    class MockImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      decoding = ''
      complete = false
      set src(_value: string) {
        attempts += 1
        if (attempts === 1) this.onerror?.()
        else this.onload?.()
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image

    expect(await warmDecodedImage('/img/retry.webp')).toBe(false)
    expect(await warmDecodedImage('/img/retry.webp')).toBe(true)
    expect(attempts).toBe(2)
  })

  it('reports decoding failure and releases the pending request', async () => {
    const decode = vi
      .fn()
      .mockRejectedValueOnce(new Error('Decode failed'))
      .mockResolvedValue(undefined)
    class MockImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      decoding = ''
      complete = false
      decode = decode
      set src(_value: string) {
        this.onload?.()
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image

    expect(await warmDecodedImage('/img/decode-retry.webp')).toBe(false)
    expect(await warmDecodedImage('/img/decode-retry.webp')).toBe(true)
    expect(decode).toHaveBeenCalledTimes(2)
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
