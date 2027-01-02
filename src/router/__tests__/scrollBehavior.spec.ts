import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { START_LOCATION, type RouteLocationNormalized, type RouteLocationRaw } from 'vue-router'

import router, { shouldPreserveScrollForNavigation } from '../index'

function resolveRoute(location: RouteLocationRaw): RouteLocationNormalized {
  const route = router.resolve(location)
  return { ...route, name: route.name ?? undefined }
}

describe('router scroll motion preferences', () => {
  const scroll = router.options.scrollBehavior!
  const root = document.documentElement
  const originalMotion = root.getAttribute('data-motion')
  const originalSmoothScroll = root.getAttribute('data-smooth-scroll')
  const originalJournalMotion = document.body.getAttribute('data-motion')
  const media = { matches: false }

  beforeEach(() => {
    delete root.dataset['motion']
    delete root.dataset['smoothScroll']
    delete document.body.dataset['motion']
    media.matches = false
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue(media))
  })

  afterEach(() => {
    for (const [element, name, value] of [
      [root, 'data-motion', originalMotion],
      [root, 'data-smooth-scroll', originalSmoothScroll],
      [document.body, 'data-motion', originalJournalMotion],
    ] as const) {
      if (value === null) element.removeAttribute(name)
      else element.setAttribute(name, value)
    }
    document.getElementById('comment-motion-target')?.remove()
    vi.unstubAllGlobals()
  })

  it.each(['none', 'reduced'])('jumps to the top when application motion is %s', async (motion) => {
    root.dataset['motion'] = motion
    expect(await scroll(resolveRoute('/about'), START_LOCATION, null)).toEqual({
      top: 0,
      behavior: 'instant',
    })
  })

  it('follows system reductions when journal motion has not been resolved', async () => {
    media.matches = true
    expect(await scroll(resolveRoute('/about'), START_LOCATION, null)).toMatchObject({
      behavior: 'instant',
    })
  })

  it('preserves the journal full-motion choice when the system prefers reduced motion', async () => {
    media.matches = true
    document.body.dataset['motion'] = 'full'
    expect(await scroll(resolveRoute('/about'), START_LOCATION, null)).toMatchObject({
      behavior: 'smooth',
    })
  })

  it('applies the current journal reduction before delegating to smooth scrolling', async () => {
    root.dataset['smoothScroll'] = 'lenis'
    const route = resolveRoute('/about')
    expect(await scroll(route, START_LOCATION, null)).toMatchObject({ behavior: 'auto' })
    document.body.dataset['motion'] = 'reduced'
    expect(await scroll(route, START_LOCATION, null)).toMatchObject({ behavior: 'instant' })
    document.body.dataset['motion'] = 'full'
    delete root.dataset['smoothScroll']
    expect(await scroll(route, START_LOCATION, null)).toMatchObject({ behavior: 'smooth' })
  })

  it('jumps to an ordinary anchor when motion is reduced', async () => {
    document.body.dataset['motion'] = 'reduced'
    expect(await scroll(resolveRoute('/about#details'), START_LOCATION, null)).toEqual({
      el: '#details',
      behavior: 'instant',
    })
  })

  it.each(['/post/', '/community/discussions/'])(
    'jumps to a delayed comment in %s when motion is reduced',
    async (path) => {
      document.body.dataset['motion'] = 'reduced'
      const pending = scroll(
        resolveRoute(`${path}0195fe30-6f9d-7f31-9e6f-c9a5c478a336#comment-motion-target`),
        START_LOCATION,
        null
      )
      const target = document.createElement('div')
      target.id = 'comment-motion-target'
      document.body.append(target)
      expect(await pending).toMatchObject({ el: target, behavior: 'instant' })
    }
  )
})

describe('shared comment links', () => {
  const scroll = router.options.scrollBehavior!
  const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
  const post = resolveRoute(`/post/${id}#comment-target`)
  const discussion = resolveRoute(`/community/discussions/${id}#comment-target`)
  const originalPadding = document.documentElement.style.scrollPaddingTop

  afterEach(() => {
    document.getElementById('comment-target')?.remove()
    document.documentElement.style.scrollPaddingTop = originalPadding
    vi.useRealTimers()
  })

  it.each([post, discussion])('waits for a delayed comment on $name', async (route) => {
    const pending = scroll(route, START_LOCATION, null)
    document.documentElement.style.scrollPaddingTop = '96px'
    const target = document.createElement('div')
    target.id = 'comment-target'
    document.body.append(target)

    expect(await pending).toMatchObject({ el: target, top: 96 })
  })

  it.each(['already rendered', 'inserted later'] as const)(
    'waits for a hidden comment to be revealed when it is %s',
    async (timing) => {
      vi.useFakeTimers()
      const list = document.createElement('div')
      list.hidden = true
      const target = document.createElement('article')
      target.id = 'comment-target'
      list.append(target)

      try {
        if (timing === 'already rendered') document.body.append(list)
        const pending = Promise.resolve(scroll(post, START_LOCATION, null))
        const onResolved = vi.fn()
        void pending.then(onResolved)
        if (timing === 'inserted later') document.body.append(list)

        await vi.advanceTimersByTimeAsync(0)
        expect(onResolved).not.toHaveBeenCalled()

        list.hidden = false
        await vi.runAllTimersAsync()
        expect(await pending).toMatchObject({ el: target })
      } finally {
        window.dispatchEvent(new Event('wheel'))
        list.remove()
      }
    }
  )

  it('stops waiting when navigating away and leaves other anchors alone', async () => {
    const pending = scroll(post, START_LOCATION, null)
    const other = resolveRoute('/about#details')
    expect(await scroll(other, START_LOCATION, null)).toMatchObject({ el: '#details' })
    expect(await pending).toBe(false)
  })

  it('uses an existing comment but preserves a same-address navigation', async () => {
    const target = document.createElement('div')
    target.id = 'comment-target'
    document.body.append(target)

    expect(await scroll(post, START_LOCATION, null)).toMatchObject({ el: target })
    expect(await scroll(post, post, null)).toBe(false)
  })

  it('returns to the top when a missing page retains a discussion anchor', async () => {
    const missing = resolveRoute('/missing-discussion?from=inbox#reply-1')
    expect(missing.name).toBe('not-found')
    const position = await scroll(missing, discussion, null)
    expect(position).toMatchObject({ top: 0 })
    expect(position).toEqual(await scroll(resolveRoute('/missing-discussion'), discussion, null))
  })

  it.each(['wheel', 'touchmove'])('stops waiting on user input via %s', async (event) => {
    vi.useFakeTimers()
    const pending = scroll(post, START_LOCATION, null)
    window.dispatchEvent(new Event(event))
    expect(await pending).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('releases a missing comment without moving the page', async () => {
    vi.useFakeTimers()
    const pending = scroll(discussion, START_LOCATION, null)
    await vi.runAllTimersAsync()
    expect(await pending).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('restores saved coordinates before considering a comment anchor', async () => {
    vi.useFakeTimers()
    const pending = scroll(post, START_LOCATION, { left: 0, top: 120 })
    await vi.runAllTimersAsync()
    expect(await pending).toEqual({ left: 0, top: 120, behavior: 'auto' })
  })

  it.each(['wheel', 'touchmove'])('yields a pending history restoration to %s', async (event) => {
    vi.useFakeTimers()
    const pending = scroll(post, START_LOCATION, { left: 0, top: 120 })
    await vi.advanceTimersToNextFrame()
    window.dispatchEvent(new Event(event))
    expect(vi.getTimerCount()).toBe(0)
    expect(await pending).toBe(false)
  })

  it('only restores the most recent history position', async () => {
    vi.useFakeTimers()
    const first = scroll(post, START_LOCATION, { left: 0, top: 120 })
    const second = scroll(discussion, post, { left: 5, top: 0 })
    await vi.advanceTimersToNextFrame()
    expect(vi.getTimerCount()).toBe(0)
    expect(await first).toBe(false)
    expect(await second).toEqual({ left: 5, top: 0, behavior: 'auto' })
  })
})

describe.each(['comment', 'history'] as const)('pending %s scroll keyboard intent', (mode) => {
  const scroll = router.options.scrollBehavior!
  const route = resolveRoute('/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a336#comment-keyboard')
  const startPending = () =>
    scroll(route, START_LOCATION, mode === 'history' ? { left: 0, top: 120 } : null)

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(async () => {
    await scroll(resolveRoute('/about'), START_LOCATION, null)
    document.getElementById('keyboard-target')?.remove()
    document.getElementById('comment-keyboard')?.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'PageUp',
    'PageDown',
    'Home',
    'End',
    ' ',
  ])('yields to the unhandled %j scroll key', async (key) => {
    const pending = startPending()
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(await pending).toBe(false)
  })

  it.each(['a', 'Enter', 'Escape', 'Tab'])('keeps waiting after the %j key', async (key) => {
    const pending = startPending()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await vi.runAllTimersAsync()
    expect(await pending).toEqual(
      mode === 'history' ? { left: 0, top: 120, behavior: 'auto' } : false
    )
  })

  it('keeps waiting when a scroll key has already been handled', async () => {
    const pending = startPending()
    const event = new KeyboardEvent('keydown', {
      key: 'PageDown',
      bubbles: true,
      cancelable: true,
    })
    event.preventDefault()
    document.body.dispatchEvent(event)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    window.dispatchEvent(new Event('wheel'))
    expect(await pending).toBe(false)
  })

  it.each(['input', 'textarea', 'select', 'contenteditable', 'button'])(
    'keeps waiting when a key operates a %s control',
    async (type) => {
      const target = document.createElement(type === 'contenteditable' ? 'div' : type)
      target.id = 'keyboard-target'
      if (type === 'contenteditable') target.setAttribute('contenteditable', 'true')
      document.body.append(target)
      const pending = startPending()
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: type === 'button' ? ' ' : 'ArrowDown',
          bubbles: true,
        })
      )
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      window.dispatchEvent(new Event('wheel'))
      expect(await pending).toBe(false)
    }
  )

  it.each(['input', 'timeout', 'navigation', 'success'])(
    'removes the keyboard listener after %s',
    async (completion) => {
      const add = vi.spyOn(window, 'addEventListener')
      const remove = vi.spyOn(window, 'removeEventListener')
      const pending =
        completion === 'success' && mode === 'history'
          ? scroll(route, START_LOCATION, { left: 0, top: 0 })
          : startPending()
      const listener = add.mock.calls.find(([type]) => String(type) === 'keydown')?.[1]
      expect(listener).toBeTypeOf('function')

      if (completion === 'input') {
        window.dispatchEvent(new Event('wheel'))
      } else if (completion === 'timeout') {
        await vi.runAllTimersAsync()
      } else if (completion === 'navigation') {
        await scroll(resolveRoute('/about'), START_LOCATION, null)
      } else if (mode === 'comment') {
        const target = document.createElement('div')
        target.id = 'comment-keyboard'
        document.body.append(target)
      } else {
        await vi.advanceTimersToNextFrame()
      }

      await pending
      expect(remove).toHaveBeenCalledWith('keydown', listener)
      expect(vi.getTimerCount()).toBe(0)
    }
  )
})

describe('router scroll preservation', () => {
  it('retains position for switching result types but not for a different search or anchor', () => {
    const from = resolveRoute('/search?q=Ocean')
    expect(
      shouldPreserveScrollForNavigation(resolveRoute('/search?q=Ocean&tab=authors'), from)
    ).toBe(true)
    expect(
      shouldPreserveScrollForNavigation(resolveRoute('/search?q=Wave&tab=authors'), from)
    ).toBe(false)
    expect(shouldPreserveScrollForNavigation(resolveRoute('/search?q=Ocean#top'), from)).toBe(false)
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
