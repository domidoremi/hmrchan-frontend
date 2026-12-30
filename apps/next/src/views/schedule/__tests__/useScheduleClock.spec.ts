import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useScheduleClock } from '../useScheduleClock'

let wrapper: VueWrapper | undefined
let visibility: DocumentVisibilityState

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 30))
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function setVisibility(state: DocumentVisibilityState) {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
  await nextTick()
}

async function mountClock() {
  const visible = ref(true)
  const Clock = defineComponent({
    setup() {
      return useScheduleClock()
    },
    render() {
      return h('time', this.now.toISOString())
    },
  })

  wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(Clock) : h('p', 'outside')) }),
    })
  )
  await nextTick()
  return { visible, clock: wrapper.findComponent(Clock) }
}

describe('useScheduleClock', () => {
  it('updates once a minute and pauses while hidden until visibility immediately refreshes it', async () => {
    const initialTime = Date.now()
    const { clock } = await mountClock()
    expect(clock.vm.now.getTime()).toBe(initialTime)
    expect(clock.vm.today).toEqual(new Date(2026, 11, 31))
    expect(vi.getTimerCount()).toBe(1)

    vi.advanceTimersByTime(59_999)
    expect(clock.vm.now.getTime()).toBe(initialTime)
    vi.advanceTimersByTime(1)
    expect(clock.vm.now.getTime()).toBe(initialTime + 60_000)
    expect(clock.vm.today).toEqual(new Date(2027, 0, 1))

    await setVisibility('hidden')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(180_000)
    expect(clock.vm.now.getTime()).toBe(initialTime + 60_000)

    const resumedTime = new Date(2027, 0, 2, 10, 15).getTime()
    vi.setSystemTime(resumedTime)
    await setVisibility('visible')
    expect(clock.vm.now.getTime()).toBe(resumedTime)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(clock.vm.now.getTime()).toBe(resumedTime + 60_000)
  })

  it('stays paused through visibility changes while cached and immediately refreshes on activation', async () => {
    const initialTime = Date.now()
    const { visible, clock } = await mountClock()

    visible.value = false
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(60_000)
    expect(clock.vm.now.getTime()).toBe(initialTime)

    await setVisibility('hidden')
    const resumedTime = new Date(2027, 0, 3, 8, 30).getTime()
    vi.setSystemTime(resumedTime)
    await setVisibility('visible')
    expect(clock.vm.now.getTime()).toBe(initialTime)
    expect(vi.getTimerCount()).toBe(0)

    visible.value = true
    await nextTick()
    expect(clock.vm.now.getTime()).toBe(resumedTime)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(clock.vm.now.getTime()).toBe(resumedTime + 60_000)
  })

  it('clears its timer on unmount and cannot restart from later visibility events', async () => {
    const initialTime = Date.now()
    const { clock } = await mountClock()
    expect(vi.getTimerCount()).toBe(1)

    wrapper?.unmount()
    wrapper = undefined
    expect(vi.getTimerCount()).toBe(0)

    vi.setSystemTime(new Date(2027, 0, 4, 12))
    await setVisibility('hidden')
    await setVisibility('visible')
    vi.advanceTimersByTime(60_000)
    expect(clock.vm.now.getTime()).toBe(initialTime)
    expect(vi.getTimerCount()).toBe(0)
  })
})
