import { afterEach, describe, expect, it, vi } from 'vitest'
import { START_LOCATION } from 'vue-router'

import router, { createScrollBehavior, shouldPreserveScrollForNavigation } from '../index'

afterEach(() => vi.unstubAllGlobals())

const route = (path: string, hash = '') => ({
  ...START_LOCATION,
  fullPath: path + hash,
  path,
  hash,
  meta: router.resolve(path).meta,
})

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
    const devices = document.createElement('section')
    devices.id = 'devices'
    const activity = document.createElement('section')
    activity.id = 'activity'
    document.body.append(tab, devices, activity)
    try {
      tab.focus()
      const scroll = createScrollBehavior()
      const page = '/profile/security'
      const target = route(page, '#devices')
      expect(scroll(target, route(page), null)).toBe(false)
      expect(scroll(target, route(page, '#mfa'), null)).toBe(false)
      expect(target.meta.onAnchorMounted).toBeUndefined()
      expect(scroll(target, route('/profile'), null)).toMatchObject({ el: '#devices' })
      expect(scroll(route(page, '#activity'), target, null)).toMatchObject({ el: '#activity' })
      tab.blur()
      expect(scroll(target, route(page), null)).toMatchObject({ el: '#devices' })
    } finally {
      tab.remove()
      devices.remove()
      activity.remove()
    }
  })

  it.each([
    ['/profile/settings', '#basic-info', 'basic-info'],
    ['/profile/security', '#devices', 'devices'],
    ['/profile/security', '#activity', 'activity'],
    ['/profile/security', '#email', 'credentials'],
    ['/profile/security', '#MFA', 'mfa'],
    ['/community/discussions/discussion-1', '#comment-root', 'comment-root'],
    ['/post/post-1', '#comment-reply', 'comment-reply'],
  ] as const)('waits only on the navigation that requested %s%s', (path, hash, id) => {
    const scroll = createScrollBehavior()
    const target = route(path, hash)
    const section = document.createElement('section')
    section.scrollIntoView = vi.fn()

    expect(scroll(target, route('/profile'), null)).toBe(false)
    expect(router.resolve(target.fullPath).meta.onAnchorMounted).toBeUndefined()
    target.meta.onAnchorMounted?.(section)
    expect(section.scrollIntoView).not.toHaveBeenCalled()
    section.id = id
    target.meta.onAnchorMounted?.(section)
    expect(section.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      behavior: 'smooth',
      block: 'start',
    })
    expect(target.meta.onAnchorMounted).toBeUndefined()

    document.body.append(section)
    try {
      expect(scroll(target, route(path), null)).toMatchObject({ el: '#' + id })
      expect(target.meta.onAnchorMounted).toBeUndefined()
    } finally {
      section.remove()
    }
  })

  it.each([
    ['/profile/security', '#other'],
    ['/community/discussions/discussion-1', '#comment-'],
    ['/post/post-1', '#comments'],
  ])('does not defer unrelated fragments on %s%s', (path, hash) => {
    const other = route(path, hash)
    expect(createScrollBehavior()(other, route('/profile'), null)).toMatchObject({ el: hash })
    expect(other.meta.onAnchorMounted).toBeUndefined()
  })

  it('does not scroll to the top when leaving the edit anchor on the same settings page', () => {
    const scroll = createScrollBehavior()
    const edit = route('/profile/settings', '#basic-info')
    const settings = route('/profile/settings')
    expect(scroll(settings, edit, null)).toBe(false)
    expect(scroll(settings, route('/profile'), null)).toMatchObject({ top: 0 })
    expect(scroll(route('/about'), route('/about', '#team'), null)).toMatchObject({ top: 0 })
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

  it.each([
    ['/feed', ''],
    ['/community/discussions/discussion-1', '#comment-root'],
    ['/post/post-1', '#comment-reply'],
    ['/profile/settings', '#basic-info'],
    ['/profile/security', '#devices'],
  ] as const)(
    'restores the saved position on %s%s when the page becomes tall enough',
    async (path, hash) => {
      const frames = new Map<number, FrameRequestCallback>()
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.set(1, callback)
        return 1
      })
      vi.stubGlobal('cancelAnimationFrame', vi.fn())
      vi.stubGlobal('document', { documentElement: { dataset: {}, scrollHeight: 1600 } })
      vi.stubGlobal('window', { innerHeight: 600 })

      const target = route(path, hash)
      const restoration = createScrollBehavior()(target, route('/article'), {
        left: 12,
        top: 900,
      })
      expect(target.meta.onAnchorMounted).toBeUndefined()
      const frame = frames.get(1)
      if (!frame) throw new Error('Expected one animation frame for the saved position')
      frame(0)

      await expect(restoration).resolves.toEqual({ left: 12, top: 900, behavior: 'auto' })
    }
  )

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
