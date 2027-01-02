import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

async function loadModernApis() {
  vi.resetModules()
  return import('../modernAPIs')
}

describe('modernAPIs', () => {
  const originalStartViewTransition = document.startViewTransition
  const originalClipboard = navigator.clipboard
  const originalExecCommand = document.execCommand

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
    document.startViewTransition = originalStartViewTransition
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
    document.execCommand = originalExecCommand
  })

  it('uses scheduler.postTask when available and honors delayed fallback scheduling', async () => {
    const postTask = vi.fn<Scheduler['postTask']>(async (cb) => cb())
    vi.stubGlobal('scheduler', { postTask })
    const { scheduleTask } = await loadModernApis()

    const promise = scheduleTask(() => 'done', {
      priority: 'background',
      delay: 50,
    })
    vi.advanceTimersByTime(50)
    await expect(promise).resolves.toBe('done')

    expect(postTask).toHaveBeenCalled()
  })

  it('falls back to requestIdleCallback for background work and can yield between chunks', async () => {
    const scheduled: { callback?: IdleRequestCallback } = {}
    const requestIdleCallback = vi.fn<Window['requestIdleCallback']>((cb) => {
      scheduled.callback = cb
      return 3
    })
    vi.stubGlobal('requestIdleCallback', requestIdleCallback)

    const { chunkedExecution, scheduleTask } = await loadModernApis()
    const schedulePromise = scheduleTask(() => 'idle-value', { priority: 'background' })
    scheduled.callback?.({ didTimeout: false, timeRemaining: () => 50 })
    await expect(schedulePromise).resolves.toBe('idle-value')

    const seen: number[] = []
    const chunkedPromise = chunkedExecution(
      [1, 2, 3],
      (item) => {
        seen.push(item)
        return item * 2
      },
      2
    )
    vi.runAllTimers()
    await expect(chunkedPromise).resolves.toEqual([2, 4, 6])
    expect(seen).toEqual([1, 2, 3])
  })

  it('rejects when a background callback throws inside requestIdleCallback', async () => {
    const scheduled: { callback?: IdleRequestCallback } = {}
    const requestIdleCallback = vi.fn<Window['requestIdleCallback']>((cb) => {
      scheduled.callback = cb
      return 4
    })
    vi.stubGlobal('scheduler', undefined)
    vi.stubGlobal('requestIdleCallback', requestIdleCallback)

    const { scheduleTask } = await loadModernApis()
    const failure = new Error('background task failed')
    const promise = scheduleTask(
      () => {
        throw failure
      },
      { priority: 'background' }
    )

    scheduled.callback?.({ didTimeout: false, timeRemaining: () => 50 })

    await expect(promise).rejects.toBe(failure)
  })

  it.each([0, 50])(
    'rejects when a callback throws through the fallback runner with %ims delay',
    async (delay) => {
      vi.stubGlobal('scheduler', undefined)
      const { scheduleTask } = await loadModernApis()
      const failure = new Error('scheduled task failed')
      const callback = vi.fn(() => {
        throw failure
      })

      const promise = scheduleTask(callback, { delay })
      if (delay > 0) vi.advanceTimersByTime(delay)

      await expect(promise).rejects.toBe(failure)
      expect(callback).toHaveBeenCalledOnce()
    }
  )

  it('creates observer wrappers and animation fallbacks', async () => {
    const resizeObserver = vi.fn()
    const intersectionObserver = vi.fn()
    vi.stubGlobal('ResizeObserver', resizeObserver)
    vi.stubGlobal('IntersectionObserver', intersectionObserver)
    class IntersectionObserverEntryMock {
      get isVisible() {
        return true
      }
    }
    vi.stubGlobal('IntersectionObserverEntry', IntersectionObserverEntryMock)
    document.startViewTransition = vi.fn<Document['startViewTransition']>((options) => {
      const callback = typeof options === 'function' ? options : options?.update
      const updateCallbackDone = Promise.resolve(callback?.()).then(() => undefined)
      return {
        ready: Promise.resolve(),
        finished: updateCallbackDone,
        updateCallbackDone,
        types: new Set(typeof options === 'function' ? [] : (options?.types ?? [])),
        skipTransition: vi.fn(),
      }
    })
    const { animate, createResizeObserver, createVisibilityObserver, startViewTransition } =
      await loadModernApis()

    const element = document.createElement('div')
    Object.defineProperty(element, 'animate', {
      configurable: true,
      value: vi.fn(() => ({ finished: Promise.resolve() })),
    })

    expect(createResizeObserver(vi.fn())).toBeTruthy()
    createVisibilityObserver(vi.fn(), { threshold: 0.25, trackVisibility: true, delay: 120 })
    expect(intersectionObserver).toHaveBeenCalled()
    expect(animate(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 })).toBeNull()

    const transitionCallback = vi.fn()
    startViewTransition(transitionCallback)
    expect(transitionCallback).toHaveBeenCalled()
  })

  it('permits observation and cleanup without visibility support or invented callbacks', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    vi.stubGlobal('IntersectionObserverEntry', undefined)
    const callback = vi.fn()
    const { createVisibilityObserver } = await loadModernApis()
    const observer = createVisibilityObserver(callback, { threshold: [0, 0.5], rootMargin: '10px' })
    const element = document.createElement('div')
    expect(() => {
      observer.observe(element)
      observer.unobserve(element)
      observer.disconnect()
    }).not.toThrow()
    expect(observer.takeRecords()).toEqual([])
    expect(observer.thresholds).toEqual([0, 0.5])
    expect(callback).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps native intersection notifications without the entry constructor', async () => {
    let notify: IntersectionObserverCallback | undefined
    const native = vi.fn(
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = callback
        }
      }
    )
    vi.stubGlobal('IntersectionObserver', native)
    vi.stubGlobal('IntersectionObserverEntry', undefined)
    const { createVisibilityObserver } = await loadModernApis()
    const callback = vi.fn()
    const observer = createVisibilityObserver(callback, { threshold: 0.25, trackVisibility: true })
    const entries = [{ isIntersecting: true }] as IntersectionObserverEntry[]
    notify?.(entries, observer)
    expect(callback).toHaveBeenCalledExactlyOnceWith(entries, observer)
    expect(native).toHaveBeenCalledWith(callback, { threshold: 0.25 })
  })

  it('evaluates network and media preferences', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches:
          query === '(prefers-reduced-motion: reduce)' ||
          query === '(prefers-color-scheme: dark)' ||
          query === '(prefers-contrast: more)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    })
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: {
        effectiveType: '4g',
        saveData: false,
      },
    })

    const {
      getNetworkInfo,
      prefersDarkMode,
      prefersHighContrast,
      prefersReducedMotion,
      shouldLoadHighQuality,
      shouldPrefetch,
      watchMediaQuery,
    } = await loadModernApis()

    expect(getNetworkInfo()).toEqual({
      effectiveType: '4g',
      saveData: false,
    })
    expect(shouldPrefetch()).toBe(true)
    expect(shouldLoadHighQuality()).toBe(true)
    expect(prefersReducedMotion()).toBe(true)
    expect(prefersDarkMode()).toBe(true)
    expect(prefersHighContrast()).toBe(true)

    const callback = vi.fn()
    const stop = watchMediaQuery('(prefers-color-scheme: dark)', callback)
    stop()
    expect(window.matchMedia).toHaveBeenCalled()
  })

  it('copies text with clipboard fallback, deep clones, and exposes cancellation helpers', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => undefined),
      },
    })

    const { copyToClipboard, createCancellablePromise, createTimeoutController, deepClone } =
      await loadModernApis()

    await expect(copyToClipboard('hello')).resolves.toBe(true)

    vi.stubGlobal(
      'structuredClone',
      vi.fn((value: unknown) => ({
        ...(value as Record<string, unknown>),
      }))
    )
    expect(deepClone({ title: 'MomiChan' })).toEqual({ title: 'MomiChan' })

    const { controller, timeoutId } = createTimeoutController(100)
    expect(controller.signal.aborted).toBe(false)
    vi.advanceTimersByTime(100)
    expect(controller.signal.aborted).toBe(true)
    clearTimeout(timeoutId)

    const executor = vi.fn(async (signal: AbortSignal) => {
      if (signal.aborted) throw new Error('aborted')
      return 'ok'
    })
    const cancellable = createCancellablePromise(executor)
    cancellable.cancel()
    await expect(cancellable.promise).resolves.toBe('ok')
  })

  it.each(['success', 'failure', 'exception'])(
    'removes the fallback copy field and restores focus on %s',
    async (outcome) => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
      const button = document.createElement('button')
      document.body.append(button)
      button.focus()
      const copy = vi.fn(() => {
        if (outcome === 'exception') throw new Error('Copy unavailable')
        return outcome === 'success'
      })
      document.execCommand = copy
      const { copyToClipboard } = await loadModernApis()

      await expect(copyToClipboard('fallback-copy')).resolves.toBe(outcome === 'success')
      expect(copy).toHaveBeenCalledWith('copy')
      expect(document.querySelector('textarea')).toBeNull()
      expect(document.activeElement).toBe(button)
    }
  )

  it('selects the fallback link inside the active dialog and returns focus to its button', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    const dialog = document.createElement('dialog')
    dialog.open = true
    const button = document.createElement('button')
    dialog.append(button)
    document.body.append(dialog)
    button.focus()
    const link = 'https://example.org/post/one?mediaId=two'
    const selected = vi.fn(() => {
      const field = dialog.querySelector('textarea')
      return (
        !!field &&
        field === document.activeElement &&
        field.value.slice(field.selectionStart, field.selectionEnd) === link
      )
    })
    document.execCommand = selected
    const { copyToClipboard } = await loadModernApis()

    await expect(copyToClipboard(link, undefined, dialog)).resolves.toBe(true)
    expect(selected).toHaveBeenCalledExactlyOnceWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it.each(['unavailable', 'cancelled'])(
    'does not copy the wrong selection when fallback focus is %s',
    async (reason) => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
      const controller = new AbortController()
      const original = document.createElement('input')
      document.body.append(original)
      original.focus()
      if (reason === 'unavailable')
        vi.spyOn(HTMLTextAreaElement.prototype, 'focus').mockImplementation(() => {})
      else original.addEventListener('blur', () => controller.abort())
      const copy = vi.fn(() => true)
      document.execCommand = copy
      const { copyToClipboard } = await loadModernApis()

      await expect(copyToClipboard('link', controller.signal)).resolves.toBe(false)
      expect(copy).not.toHaveBeenCalled()
      expect(document.querySelector('textarea')).toBeNull()
      expect(document.activeElement).toBe(original)
    }
  )

  it('still offers fallback copying when the browser denies access to the clipboard API', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      get() {
        throw new DOMException('Not available', 'NotAllowedError')
      },
    })
    const copy = vi.fn(() => false)
    document.execCommand = copy
    const { copyToClipboard } = await loadModernApis()

    await expect(copyToClipboard('link')).resolves.toBe(false)
    expect(copy).toHaveBeenCalledExactlyOnceWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('keeps focus moved by a copy handler after the clipboard API fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('Unavailable')) },
    })
    const button = document.createElement('button')
    const input = document.createElement('input')
    document.body.append(button, input)
    button.focus()
    const execCommand = vi.fn<Document['execCommand']>(() => {
      input.focus()
      return true
    })
    document.execCommand = execCommand
    const { copyToClipboard } = await loadModernApis()

    await expect(copyToClipboard('fallback-copy')).resolves.toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(document.activeElement).toBe(input)
    expect(document.querySelector('textarea')).toBeNull()
  })
})

describe('scheduled task failures without scheduler.postTask', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('scheduler', undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  it.each([
    ['user-visible', 0],
    ['user-visible', 25],
    ['background', 0],
    ['background', 25],
  ] as const)('rejects synchronous %s callback failures after %i ms', async (priority, delay) => {
    let idle: (() => void) | undefined
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => {
      idle = callback
      return 1
    })
    const { scheduleTask } = await loadModernApis()
    const failure = new Error('Task failed')
    let task!: Promise<never>
    expect(() => {
      task = scheduleTask(
        () => {
          throw failure
        },
        { priority, delay }
      )
    }).not.toThrow()
    const result = task.then(
      (value) => ({ value }),
      (error: unknown) => ({ error })
    )
    expect(() => vi.advanceTimersByTime(delay)).not.toThrow()
    expect(typeof idle).toBe(priority === 'background' ? 'function' : 'undefined')
    expect(() => idle?.()).not.toThrow()
    await expect(result).resolves.toEqual({ error: failure })
  })

  it.each([true, false])(
    'does not write a pre-cancelled copy (native clipboard: %s)',
    async (nativeClipboard) => {
      const writeText = vi.fn<Clipboard['writeText']>().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: nativeClipboard ? { writeText } : undefined,
      })
      const execCommand = vi.fn<Document['execCommand']>(() => true)
      document.execCommand = execCommand
      const { copyToClipboard } = await loadModernApis()
      const controller = new AbortController()
      controller.abort()

      await expect(copyToClipboard('cancelled-copy', controller.signal)).resolves.toBe(false)
      expect(writeText).not.toHaveBeenCalled()
      expect(execCommand).not.toHaveBeenCalled()
      expect(document.querySelector('textarea')).toBeNull()
    }
  )

  it.each(['success', 'failure'] as const)(
    'ignores a cancelled native copy after its late %s without falling back',
    async (outcome) => {
      const nativeCopy = Promise.withResolvers<void>()
      const writeText = vi.fn<Clipboard['writeText']>().mockReturnValue(nativeCopy.promise)
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      })
      const execCommand = vi.fn<Document['execCommand']>(() => true)
      document.execCommand = execCommand
      const { copyToClipboard } = await loadModernApis()
      const controller = new AbortController()
      const pending = copyToClipboard('pending-copy', controller.signal)
      expect(writeText).toHaveBeenCalledExactlyOnceWith('pending-copy')

      controller.abort()
      if (outcome === 'success') nativeCopy.resolve()
      else nativeCopy.reject(new Error('Native clipboard unavailable'))

      await expect(pending).resolves.toBe(false)
      expect(execCommand).not.toHaveBeenCalled()
      expect(document.querySelector('textarea')).toBeNull()
    }
  )

  it('keeps clipboard fallback available after an active native copy fails', async () => {
    const writeText = vi
      .fn<Clipboard['writeText']>()
      .mockRejectedValue(new Error('Native clipboard unavailable'))
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const execCommand = vi.fn<Document['execCommand']>(() => true)
    document.execCommand = execCommand
    const { copyToClipboard } = await loadModernApis()

    await expect(copyToClipboard('fallback-copy', new AbortController().signal)).resolves.toBe(true)
    expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('falls back to document.execCommand when clipboard writes are unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    })
    const execCommand = vi.fn<Document['execCommand']>(() => true)
    document.execCommand = execCommand
    const { copyToClipboard } = await loadModernApis()

    await expect(copyToClipboard('fallback-copy')).resolves.toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })
})
