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

  it('permits observation and cleanup without visibility support or invented callbacks', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    vi.stubGlobal('IntersectionObserverEntry', undefined)
    const { browserSupports, createVisibilityObserver } = await loadModernApis()
    const notify = vi.fn()
    const target = document.createElement('section')
    const observer = createVisibilityObserver(notify)
    observer.observe(target)
    await vi.runAllTimersAsync()
    expect(browserSupports.intersectionObserver).toBe(false)
    expect(observer.takeRecords()).toEqual([])
    expect(notify).not.toHaveBeenCalled()
    observer.unobserve(target)
    observer.disconnect()
  })

  it('keeps native intersection notifications without the entry constructor', async () => {
    const native = vi.fn()
    vi.stubGlobal('IntersectionObserver', native)
    vi.stubGlobal('IntersectionObserverEntry', undefined)
    const { createVisibilityObserver } = await loadModernApis()
    const notify = vi.fn()
    const observer = createVisibilityObserver(notify, {
      rootMargin: '100px',
      threshold: 0.2,
      trackVisibility: true,
      delay: 120,
    })
    expect(native).toHaveBeenCalledExactlyOnceWith(notify, { rootMargin: '100px', threshold: 0.2 })
    expect(observer).toBe(native.mock.instances[0])
  })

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
    expect(intersectionObserver).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      threshold: 0.25,
      trackVisibility: true,
      delay: 120,
    })
    expect(animate(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 })).toBeNull()

    const transitionCallback = vi.fn()
    startViewTransition(transitionCallback)
    expect(transitionCallback).toHaveBeenCalled()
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

  it.each([true, false, 'throw'] as const)(
    'cleans up and restores focus after fallback copy with execCommand outcome %s',
    async (outcome) => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
      const button = document.createElement('button')
      document.body.append(button)
      button.focus()
      document.execCommand = vi.fn<Document['execCommand']>(() => {
        if (outcome === 'throw') throw new Error('copy failed')
        return outcome
      })
      const { copyToClipboard } = await loadModernApis()

      await expect(copyToClipboard('fallback-copy')).resolves.toBe(outcome === true)
      expect(document.execCommand).toHaveBeenCalledExactlyOnceWith('copy')
      expect(document.querySelector('textarea')).toBeNull()
      expect(document.activeElement).toBe(button)
    }
  )

  it.each(['focus moved', 'button removed'] as const)(
    'leaves the original button alone after a rejected clipboard write and %s',
    async (change) => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn().mockRejectedValue(new Error('clipboard unavailable')) },
      })
      const button = document.createElement('button')
      const input = document.createElement('input')
      document.body.append(button, input)
      button.focus()
      const focus = vi.spyOn(button, 'focus')
      document.execCommand = () => {
        if (change === 'focus moved') input.focus()
        else button.remove()
        return true
      }
      const { copyToClipboard } = await loadModernApis()

      await expect(copyToClipboard('fallback-copy')).resolves.toBe(true)
      expect(document.querySelector('textarea')).toBeNull()
      expect(focus).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(change === 'focus moved' ? input : document.body)
    }
  )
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
})
