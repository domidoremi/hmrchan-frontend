import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, ref } from 'vue'
import Tooltip from '../Tooltip.vue'

describe('Tooltip', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('keeps the tooltip visible while the trigger remains keyboard-focused after pointer exit', async () => {
    vi.useFakeTimers()
    const wrapper = mount(Tooltip, {
      attachTo: document.body,
      props: { content: 'Helpful detail', delay: 100 },
      slots: {
        default: '<button type="button">Open</button><button type="button">Other</button>',
      },
    })

    try {
      const trigger = wrapper.get('.ui-tooltip-trigger')
      const [button, nextButton] = wrapper.findAll('button')
      await button.trigger('focusin')
      await vi.advanceTimersByTimeAsync(100)
      expect(document.body.querySelector('[role="tooltip"]')?.textContent).toContain(
        'Helpful detail'
      )

      await trigger.trigger('mouseenter')
      await trigger.trigger('mouseleave')

      expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()

      await button.trigger('focusout', { relatedTarget: nextButton!.element })
      await nextButton!.trigger('focusin')
      expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()

      await nextButton!.trigger('focusout')
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['hover', 'focus'] as const)(
    'dismisses the visible %s tooltip with Escape until the interaction ends',
    async (interaction) => {
      vi.useFakeTimers()
      const wrapper = mount(Tooltip, {
        attachTo: document.body,
        props: { content: 'Helpful detail', delay: 100 },
        slots: { default: '<button type="button">Open</button>' },
      })

      try {
        const trigger = wrapper.get('.ui-tooltip-trigger')
        const button = wrapper.get('button')
        if (interaction === 'focus') button.element.focus()
        else await trigger.trigger('mouseenter')
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await wrapper.vm.$nextTick()
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
        expect(document.activeElement).toBe(
          interaction === 'focus' ? button.element : document.body
        )

        if (interaction === 'focus') await trigger.trigger('mouseenter')
        else button.element.focus()
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
        if (interaction === 'focus') {
          await trigger.trigger('mouseleave')
          button.element.blur()
          button.element.focus()
        } else {
          button.element.blur()
          await trigger.trigger('mouseleave')
          await trigger.trigger('mouseenter')
        }
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('cancels delayed display when Escape is pressed before the tooltip opens', async () => {
    vi.useFakeTimers()
    const wrapper = mount(Tooltip, {
      attachTo: document.body,
      props: { content: 'Helpful detail', delay: 100 },
      slots: { default: '<button type="button">Open</button>' },
    })

    try {
      await wrapper.get('.ui-tooltip-trigger').trigger('mouseenter')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await vi.advanceTimersByTimeAsync(100)
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it('cleans up pending display and its keyboard listener when unmounted', async () => {
    vi.useFakeTimers()
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')
    const wrapper = mount(Tooltip, {
      attachTo: document.body,
      props: { content: 'Helpful detail', delay: 100 },
      slots: { default: '<button type="button">Open</button>' },
    })

    try {
      await wrapper.get('.ui-tooltip-trigger').trigger('mouseenter')
      const keyboardListener = addListener.mock.calls.find(([type]) => type === 'keydown')?.[1]
      expect(keyboardListener).toEqual(expect.any(Function))

      wrapper.unmount()
      expect(removeListener).toHaveBeenCalledWith('keydown', keyboardListener)
      await vi.advanceTimersByTimeAsync(100)
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      wrapper.unmount()
      addListener.mockRestore()
      removeListener.mockRestore()
    }
  })

  it.each([
    { phase: 'pending', interaction: 'hover' },
    { phase: 'pending', interaction: 'focus' },
    { phase: 'visible', interaction: 'hover' },
    { phase: 'visible', interaction: 'focus' },
    { phase: 'dismissed', interaction: 'hover' },
    { phase: 'dismissed', interaction: 'focus' },
  ])(
    'clears a $phase $interaction tooltip when its page is cached',
    async ({ phase, interaction }) => {
      vi.useFakeTimers()
      const isActive = ref(true)
      const addListener = vi.spyOn(document, 'addEventListener')
      const removeListener = vi.spyOn(document, 'removeEventListener')
      const wrapper = mount(
        defineComponent({
          setup: () => () =>
            h(KeepAlive, null, {
              default: () =>
                isActive.value
                  ? h(
                      Tooltip,
                      { content: 'Helpful detail', delay: 100 },
                      { default: () => h('button', 'Open') }
                    )
                  : null,
            }),
        }),
        { attachTo: document.body }
      )

      try {
        const trigger = wrapper.get('.ui-tooltip-trigger')
        const button = wrapper.get('button')
        if (interaction === 'hover') await trigger.trigger('mouseenter')
        else await button.trigger('focusin')
        const keyboardListener = addListener.mock.calls.find(([type]) => type === 'keydown')?.[1]
        expect(keyboardListener).toEqual(expect.any(Function))
        if (phase !== 'pending') await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]') !== null).toBe(phase !== 'pending')
        if (phase === 'dismissed') {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await wrapper.vm.$nextTick()
        }

        isActive.value = false
        await wrapper.vm.$nextTick()
        expect(document.body.contains(trigger.element)).toBe(false)
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
        expect(removeListener).toHaveBeenCalledWith('keydown', keyboardListener)
        expect(vi.getTimerCount()).toBe(0)
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

        isActive.value = true
        await wrapper.vm.$nextTick()
        await vi.advanceTimersByTimeAsync(100)
        expect(wrapper.get('.ui-tooltip-trigger').element).toBe(trigger.element)
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

        if (interaction === 'hover') await button.trigger('focusin')
        else await trigger.trigger('mouseenter')
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()
        if (interaction === 'hover') await button.trigger('focusout')
        else await trigger.trigger('mouseleave')
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
      } finally {
        wrapper.unmount()
        addListener.mockRestore()
        removeListener.mockRestore()
      }
    }
  )

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'keeps the tooltip open for an input method Escape (%j)',
    async (composition) => {
      vi.useFakeTimers()
      const wrapper = mount(Tooltip, {
        attachTo: document.body,
        props: { content: 'Helpful detail', delay: 100 },
        slots: { default: '<input aria-label="Search" />' },
      })

      try {
        wrapper.get('input').element.focus()
        await vi.advanceTimersByTimeAsync(100)
        document.dispatchEvent(
          new KeyboardEvent('keydown', { ...composition, key: 'Escape', bubbles: true })
        )
        await wrapper.vm.$nextTick()
        expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await wrapper.vm.$nextTick()
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
      } finally {
        wrapper.unmount()
      }
    }
  )
})
