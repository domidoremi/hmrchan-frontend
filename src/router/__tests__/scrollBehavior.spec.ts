import { afterEach, describe, expect, it, vi } from 'vitest'
import { START_LOCATION } from 'vue-router'

import router, { shouldPreserveScrollForNavigation } from '../index'

describe('shared comment links', () => {
  const scroll = router.options.scrollBehavior!
  const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
  const post = router.resolve(`/post/${id}#comment-target`)
  const discussion = router.resolve(`/community/discussions/${id}#comment-target`)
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

  it('stops waiting when navigating away and leaves other anchors alone', async () => {
    const pending = scroll(post, START_LOCATION, null)
    const other = router.resolve('/about#details')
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
    const missing = router.resolve('/missing-discussion?from=inbox#reply-1')
    expect(missing.name).toBe('not-found')
    const position = await scroll(missing, discussion, null)
    expect(position).toMatchObject({ top: 0 })
    expect(position).toEqual(await scroll(router.resolve('/missing-discussion'), discussion, null))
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

describe('router scroll preservation', () => {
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
