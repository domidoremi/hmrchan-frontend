import { afterEach, describe, expect, it, vi } from 'vitest'

import { createScrollBehavior, shouldPreserveScrollForNavigation } from '../index'

afterEach(() => vi.unstubAllGlobals())

const route = (path: string, hash = '') =>
  ({ fullPath: path + hash, path, hash, meta: {} }) as never

describe('router scroll preservation', () => {
  it.each([
    { reducedMotion: false, smoothScroll: '', behavior: 'smooth' },
    { reducedMotion: false, smoothScroll: 'normal', behavior: 'auto' },
    { reducedMotion: true, smoothScroll: '', behavior: 'instant' },
    { reducedMotion: true, smoothScroll: 'normal', behavior: 'instant' },
  ] as const)(
    'uses $behavior for route scrolling with reduced motion=$reducedMotion and smooth scroll=$smoothScroll',
    ({ reducedMotion, smoothScroll, behavior }) => {
      vi.stubGlobal('document', { documentElement: { dataset: { smoothScroll } } })
      vi.stubGlobal('window', { matchMedia: vi.fn().mockReturnValue({ matches: reducedMotion }) })
      const scrollBehavior = createScrollBehavior()

      expect(scrollBehavior(route('/about'), route('/'), null)).toEqual({ top: 0, behavior })
      expect(scrollBehavior(route('/about', '#team'), route('/'), null)).toEqual({
        el: '#team',
        behavior,
      })
    }
  )

  it('keeps the selected tab in view only when its own panel hash changes on the same page', () => {
    const tab = document.createElement('button')
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-selected', 'true')
    tab.setAttribute('aria-controls', 'devices')
    document.body.append(tab)
    try {
      tab.focus()
      const scroll = createScrollBehavior()
      const page = '/profile/security'
      const target = route(page, '#devices')
      expect(scroll(target, route(page), null)).toBe(false)
      expect(scroll(target, route(page, '#mfa'), null)).toBe(false)
      expect(scroll(target, route('/profile'), null)).toMatchObject({ el: '#devices' })
      expect(scroll(route(page, '#activity'), target, null)).toMatchObject({ el: '#activity' })
      tab.blur()
      expect(scroll(target, route(page), null)).toMatchObject({ el: '#devices' })
    } finally {
      tab.remove()
    }
  })

  it('cancels a pending restoration when a newer navigation needs a different position', async () => {
    const frames = new Map<number, FrameRequestCallback>()
    let nextFrameId = 0
    const cancelFrame = vi.fn((frameId: number) => frames.delete(frameId))
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const frameId = ++nextFrameId
      frames.set(frameId, callback)
      return frameId
    })
    vi.stubGlobal('cancelAnimationFrame', cancelFrame)
    vi.stubGlobal('document', { documentElement: { dataset: {}, scrollHeight: 700 } })
    vi.stubGlobal('window', { innerHeight: 600 })

    const scrollBehavior = createScrollBehavior()
    const restoration = scrollBehavior(route('/feed'), route('/article'), { left: 0, top: 900 })
    const pendingFrameId = frames.keys().next().value
    const nextPosition = scrollBehavior(route('/about'), route('/feed'), null)

    await expect(restoration).resolves.toBe(false)
    expect(pendingFrameId).toBeDefined()
    expect(cancelFrame).toHaveBeenCalledWith(pendingFrameId)
    expect(frames.size).toBe(0)
    expect(nextPosition).toEqual({ top: 0, behavior: 'smooth' })
  })

  it('restores a saved position when the page becomes tall enough', async () => {
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(1, callback)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('document', { documentElement: { dataset: {}, scrollHeight: 1600 } })
    vi.stubGlobal('window', { innerHeight: 600 })

    const restoration = createScrollBehavior()(route('/feed'), route('/article'), {
      left: 12,
      top: 900,
    })
    const frame = frames.get(1)
    if (!frame) throw new Error('Expected one animation frame for the saved position')
    frame(0)

    await expect(restoration).resolves.toEqual({ left: 12, top: 900, behavior: 'auto' })
  })

  it('preserves a feed position when its address filters change', () => {
    expect(
      shouldPreserveScrollForNavigation(
        { fullPath: '/explore?layout=list', path: '/explore', hash: '', meta: {} },
        { fullPath: '/explore', path: '/explore', hash: '', meta: {} }
      )
    ).toBe(true)
    expect(
      shouldPreserveScrollForNavigation(
        { fullPath: '/explore#item', path: '/explore', hash: '#item', meta: {} },
        { fullPath: '/explore', path: '/explore', hash: '', meta: {} }
      )
    ).toBe(false)
  })
  it('preserves scroll for state-only navigation on the same fullPath', () => {
    expect(
      shouldPreserveScrollForNavigation(
        {
          fullPath: '/',
          meta: {},
        },
        {
          fullPath: '/',
          meta: {},
        }
      )
    ).toBe(true)
  })

  it('preserves scroll for intra-view routes that opt into shared view keys', () => {
    expect(
      shouldPreserveScrollForNavigation(
        {
          fullPath: '/schedule/abc',
          meta: {
            viewKey: 'schedule',
            preserveScrollOnIntraViewNav: true,
          },
        },
        {
          fullPath: '/schedule',
          meta: {
            viewKey: 'schedule',
            preserveScrollOnIntraViewNav: true,
          },
        }
      )
    ).toBe(true)
  })

  it('preserves scroll for same-route modal and preview state transitions', () => {
    expect(
      shouldPreserveScrollForNavigation(
        {
          fullPath: '/?preview=post-1',
          meta: {
            viewKey: 'home',
            preserveScrollOnIntraViewNav: true,
          },
        },
        {
          fullPath: '/',
          meta: {
            viewKey: 'home',
            preserveScrollOnIntraViewNav: true,
          },
        }
      )
    ).toBe(true)
  })

  it('does not preserve scroll across unrelated routes by default', () => {
    expect(
      shouldPreserveScrollForNavigation(
        {
          fullPath: '/about',
          meta: {},
        },
        {
          fullPath: '/',
          meta: {},
        }
      )
    ).toBe(false)
  })
})
