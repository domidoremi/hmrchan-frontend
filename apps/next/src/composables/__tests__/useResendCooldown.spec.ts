import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, h, isReadonly } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useResendCooldown } from '../useResendCooldown'

enableAutoUnmount(afterEach)

function mountCooldown() {
  let cooldown!: ReturnType<typeof useResendCooldown>
  const wrapper = mount(
    defineComponent({
      setup() {
        cooldown = useResendCooldown()
        return () => h('div')
      },
    })
  )
  return { wrapper, ...cooldown }
}

describe('useResendCooldown', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('keeps the cooldown for the full 60 seconds and exposes readonly state', () => {
    const cooldown = mountCooldown()
    expect(isReadonly(cooldown.remainingSeconds)).toBe(true)
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    cooldown.start()
    expect(cooldown.remainingSeconds.value).toBe(60)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(59_000)
    expect(cooldown.remainingSeconds.value).toBe(1)
    vi.advanceTimersByTime(999)
    expect(cooldown.remainingSeconds.value).toBe(1)
    vi.advanceTimersByTime(1)
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('calculates a delayed tick from the deadline rather than the callback count', () => {
    const cooldown = mountCooldown()
    cooldown.start()
    vi.setSystemTime(Date.now() + 45_000)
    expect(cooldown.remainingSeconds.value).toBe(60)
    vi.advanceTimersByTime(1000)
    expect(cooldown.remainingSeconds.value).toBe(14)
  })

  it('does not extend the cooldown when the system clock rolls back', () => {
    const cooldown = mountCooldown()
    cooldown.start()
    vi.advanceTimersByTime(10_000)
    vi.setSystemTime(Date.now() - 3_600_000)
    window.dispatchEvent(new Event('focus'))
    expect(cooldown.remainingSeconds.value).toBe(50)
    vi.advanceTimersByTime(49_000)
    expect(cooldown.remainingSeconds.value).toBe(1)
    vi.advanceTimersByTime(1000)
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['focus', 'visibilitychange'])(
    'refreshes on %s without shortening or restarting the cooldown',
    (event) => {
      const cooldown = mountCooldown()
      const startedAt = Date.now()
      const target = event === 'focus' ? window : document
      cooldown.start()
      vi.setSystemTime(startedAt + 59_001)
      target.dispatchEvent(new Event(event))
      expect(cooldown.remainingSeconds.value).toBe(1)
      expect(vi.getTimerCount()).toBe(1)
      vi.setSystemTime(startedAt + 60_000)
      target.dispatchEvent(new Event(event))
      expect(cooldown.remainingSeconds.value).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('restarts the full cooldown and ignores the old deadline', () => {
    const cooldown = mountCooldown()
    cooldown.start()
    vi.advanceTimersByTime(30_000)
    cooldown.start()
    expect(cooldown.remainingSeconds.value).toBe(60)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(30_000)
    expect(cooldown.remainingSeconds.value).toBe(30)
    vi.advanceTimersByTime(30_000)
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops immediately and does not restart on page events', () => {
    const cooldown = mountCooldown()
    cooldown.start()
    cooldown.stop()
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    vi.setSystemTime(Date.now() + 65_000)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    cooldown.start()
    expect(cooldown.remainingSeconds.value).toBe(60)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('releases the timer and event listeners on disposal without allowing a restart', () => {
    const addFocus = vi.spyOn(window, 'addEventListener')
    const addVisibility = vi.spyOn(document, 'addEventListener')
    const removeFocus = vi.spyOn(window, 'removeEventListener')
    const removeVisibility = vi.spyOn(document, 'removeEventListener')
    const cooldown = mountCooldown()
    const focusHandler = addFocus.mock.calls.find(([event]) => String(event) === 'focus')?.[1]
    const visibilityHandler = addVisibility.mock.calls.find(
      ([event]) => event === 'visibilitychange'
    )?.[1]
    expect(focusHandler).toEqual(expect.any(Function))
    expect(visibilityHandler).toEqual(expect.any(Function))
    cooldown.start()
    cooldown.wrapper.unmount()
    expect(removeFocus).toHaveBeenCalledWith('focus', focusHandler)
    expect(removeVisibility).toHaveBeenCalledWith('visibilitychange', visibilityHandler)
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    cooldown.start()
    vi.setSystemTime(Date.now() + 65_000)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(cooldown.remainingSeconds.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
