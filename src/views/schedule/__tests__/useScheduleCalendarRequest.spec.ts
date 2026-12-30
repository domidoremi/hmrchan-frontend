import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref, type Ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useScheduleCalendarRequest } from '../useScheduleCalendarRequest'

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

async function mountCalendar(
  load: (signal: AbortSignal) => Promise<void>,
  allowed?: Readonly<Ref<boolean>>,
  initialPath = '/schedule'
) {
  const visible = ref(true)
  const year = ref(2026)
  const month = ref(5)
  const Calendar = defineComponent({
    setup() {
      useScheduleCalendarRequest(year, month, load, allowed)
      return () => h('div', 'calendar')
    },
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/schedule', name: 'schedule', component: Calendar },
      { path: '/other', name: 'other', component: Calendar },
      { path: '/schedule/:id', name: 'schedule-detail', component: Calendar },
    ],
  })
  await router.push(initialPath)
  wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(Calendar) : h('p', 'outside')) }),
    }),
    { global: { plugins: [router] } }
  )
  await flushPromises()
  return { visible, year, month, router }
}

describe('useScheduleCalendarRequest', () => {
  it('cancels a cached calendar request and loads the latest month when reactivated', async () => {
    const pending = Promise.withResolvers<void>()
    const load = vi.fn<(signal: AbortSignal) => Promise<void>>(() => pending.promise)
    const { visible, year, month } = await mountCalendar(load)
    expect(load).toHaveBeenCalledOnce()
    const firstSignal = load.mock.calls[0]?.[0]
    expect(firstSignal?.aborted).toBe(false)

    visible.value = false
    await nextTick()
    expect(firstSignal?.aborted).toBe(true)
    year.value = 2027
    month.value = 0
    await flushPromises()
    expect(load).toHaveBeenCalledOnce()

    visible.value = true
    await flushPromises()
    expect(load).toHaveBeenCalledTimes(2)
    expect(load.mock.calls[1]?.[0].aborted).toBe(false)

    wrapper?.unmount()
    wrapper = undefined
    expect(load.mock.calls[1]?.[0].aborted).toBe(true)
    pending.resolve()
    await flushPromises()
  })

  it('loads once for a same-tick year and month change and cancels when the route leaves', async () => {
    const load = vi.fn<(signal: AbortSignal) => Promise<void>>().mockResolvedValue(undefined)
    const { year, month, router } = await mountCalendar(load)
    expect(load).toHaveBeenCalledOnce()

    year.value = 2027
    month.value = 0
    await flushPromises()
    expect(load).toHaveBeenCalledTimes(2)
    expect(load.mock.calls[0]?.[0].aborted).toBe(true)
    expect(load.mock.calls[1]?.[0].aborted).toBe(false)

    await router.push('/other')
    month.value = 1
    await flushPromises()
    expect(load.mock.calls[1]?.[0].aborted).toBe(true)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('waits for detail readiness and loads only its settled calendar month', async () => {
    const allowed = ref(false)
    const load = vi.fn<(signal: AbortSignal) => Promise<void>>().mockResolvedValue(undefined)
    const { year, month } = await mountCalendar(load, allowed, '/schedule/event-1')
    expect(load).not.toHaveBeenCalled()

    year.value = 2027
    month.value = 2
    allowed.value = true
    await flushPromises()
    expect(load).toHaveBeenCalledOnce()
    expect(load.mock.calls[0]?.[0].aborted).toBe(false)

    allowed.value = false
    month.value = 3
    await flushPromises()
    expect(load.mock.calls[0]?.[0].aborted).toBe(true)
    expect(load).toHaveBeenCalledOnce()
  })
})
