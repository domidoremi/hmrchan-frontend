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
