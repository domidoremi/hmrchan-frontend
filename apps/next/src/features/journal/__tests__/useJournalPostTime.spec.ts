import { effectScope, nextTick, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useJournalPostTime } from '../useJournalPostTime'

const scopes: EffectScope[] = []
let hidden = false
function start() {
  const scope = effectScope()
  scopes.push(scope)
  return { ...scope.run(useJournalPostTime)!, stop: () => scope.stop() }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-11T12:00:00Z'))
  hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
})
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('journal post time clock', () => {
  it('shares one minute timer and releases it only after the last consumer leaves', async () => {
    const first = start()
    const second = start()
    expect(second.now).toBe(first.now)
    expect(vi.getTimerCount()).toBe(1)
    first.stop()

    await vi.advanceTimersByTimeAsync(60_000)

    expect(second.now.value).toBe(Date.now())
    expect(vi.getTimerCount()).toBe(1)
    second.stop()
    expect(vi.getTimerCount()).toBe(0)
    window.dispatchEvent(new Event('focus'))
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)

    const reopened = start()
    expect(reopened.now).not.toBe(second.now)
    expect(reopened.now.value).toBe(Date.now())
    expect(vi.getTimerCount()).toBe(1)
  })

  it('pauses in the background and catches up immediately when visible again', async () => {
    const clock = start()
    const initial = clock.now.value
    hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(5 * 60_000)
    window.dispatchEvent(new Event('focus'))
    expect(clock.now.value).toBe(initial)
    expect(vi.getTimerCount()).toBe(0)

    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    expect(clock.now.value).toBe(Date.now())
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(clock.now.value).toBe(Date.now())
  })

  it.each(['focus', 'pageshow'])('catches up after %s without adding another timer', (event) => {
    const clock = start()
    vi.setSystemTime(new Date('2026-11-11T13:00:00Z'))
    window.dispatchEvent(new Event(event))
    expect(clock.now.value).toBe(Date.now())
    expect(vi.getTimerCount()).toBe(1)
  })

  it('starts without a timer in a hidden document and resumes on return', () => {
    hidden = true
    const clock = start()
    expect(vi.getTimerCount()).toBe(0)
    vi.setSystemTime(new Date('2026-11-11T13:00:00Z'))
    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    expect(clock.now.value).toBe(Date.now())
    expect(vi.getTimerCount()).toBe(1)
  })
})
