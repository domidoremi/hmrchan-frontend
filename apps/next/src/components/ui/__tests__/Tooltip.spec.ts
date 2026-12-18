import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import Tooltip from '../Tooltip.vue'

const wrappers: VueWrapper[] = []

function createTooltip(cached = false) {
  const active = ref(true)
  const page = defineComponent({
    setup: () => () =>
      h('main', [h(Tooltip, { content: 'Post views' }, () => h('span', '12 views'))]),
  })
  const host = defineComponent({
    setup: () => () =>
      cached ? h(KeepAlive, null, { default: () => (active.value ? h(page) : null) }) : h(page),
  })
  const wrapper = mount(host, {
    attachTo: document.body,
    global: { stubs: { transition: true } },
  })
  wrappers.push(wrapper)
  return { wrapper, active }
}

describe('Tooltip lifecycle', () => {
  beforeEach(() => vi.useFakeTimers())

  afterEach(() => {
    for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('shows after the hover delay and cancels pending display when leaving', async () => {
    const { wrapper } = createTooltip()
    const trigger = wrapper.get('.ui-tooltip-trigger')
    await trigger.trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(199)
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

    await vi.advanceTimersByTimeAsync(1)
    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe('Post views')
    await trigger.trigger('mouseleave')
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

    await trigger.trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(100)
    await trigger.trigger('mouseleave')
    await vi.advanceTimersByTimeAsync(200)
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
  })

  it.each(
    [
      { phase: 'pending', elapsed: 100 },
      { phase: 'visible', elapsed: 200 },
    ].flatMap((phase) =>
      ['window scroll', 'nested scroll', 'window resize'].map((event) => ({ ...phase, event }))
    )
  )('clears a $phase tooltip after $event', async ({ elapsed, event }) => {
    const { wrapper } = createTooltip()
    const trigger = wrapper.get('.ui-tooltip-trigger')
    vi.spyOn(trigger.element, 'getBoundingClientRect')
      .mockReturnValueOnce(new DOMRect(100, 200, 40, 20))
      .mockReturnValue(new DOMRect(150, 250, 40, 20))
    await trigger.trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(elapsed)

    if (event === 'nested scroll') wrapper.get('main').element.dispatchEvent(new Event('scroll'))
    else window.dispatchEvent(new Event(event === 'window resize' ? 'resize' : 'scroll'))
    await nextTick()
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
    await vi.advanceTimersByTimeAsync(200)
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

    await trigger.trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(200)
    const tooltip = document.body.querySelector<HTMLElement>('[role="tooltip"]')
    expect(tooltip?.textContent).toBe('Post views')
    expect(tooltip?.style.left).toBe('170px')
    expect(tooltip?.style.top).toBe('242px')
  })

  it.each(['leaving', 'caching', 'unmounting'])(
    'releases position listeners when %s the trigger',
    async (stop) => {
      const browserWindow: Window = window
      const addListener = vi.spyOn(browserWindow, 'addEventListener')
      const removeListener = vi.spyOn(browserWindow, 'removeEventListener')
      const { wrapper, active } = createTooltip(true)
      expect(
        addListener.mock.calls.filter(([type]) => type === 'scroll' || type === 'resize')
      ).toEqual([])

      const trigger = wrapper.get('.ui-tooltip-trigger')
      await trigger.trigger('mouseenter')
      await vi.advanceTimersByTimeAsync(200)
      const scrollListener = addListener.mock.calls.find(([type]) => type === 'scroll')?.[1]
      const resizeListener = addListener.mock.calls.find(([type]) => type === 'resize')?.[1]
      expect(scrollListener).toEqual(expect.any(Function))
      expect(resizeListener).toEqual(expect.any(Function))

      if (stop === 'leaving') await trigger.trigger('mouseleave')
      else if (stop === 'caching') {
        active.value = false
        await nextTick()
      } else {
        wrappers.splice(wrappers.indexOf(wrapper), 1)
        wrapper.unmount()
      }

      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
      expect(removeListener).toHaveBeenCalledWith('scroll', scrollListener, true)
      expect(removeListener).toHaveBeenCalledWith('resize', resizeListener)
    }
  )

  it.each([
    { phase: 'pending', elapsed: 100 },
    { phase: 'visible', elapsed: 200 },
  ])('clears a $phase tooltip when the page is cached', async ({ elapsed }) => {
    const { wrapper, active } = createTooltip(true)
    await wrapper.get('.ui-tooltip-trigger').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(elapsed)

    active.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(200)
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

    active.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(200)
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

    await wrapper.get('.ui-tooltip-trigger').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(200)
    expect(document.body.querySelectorAll('[role="tooltip"]')).toHaveLength(1)
    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe('Post views')
  })
})
