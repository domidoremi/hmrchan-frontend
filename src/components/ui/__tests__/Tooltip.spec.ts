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
        default:
          '<button type="button" aria-describedby="help">Open</button><button type="button">Other</button>',
      },
    })

    try {
      const trigger = wrapper.get('.ui-tooltip-trigger')
      const button = wrapper.get('button:first-child')
      const nextButton = wrapper.get('button:last-of-type')
      await button.trigger('focusin')
      expect(button.attributes('aria-describedby')).toBe('help')
      await vi.advanceTimersByTimeAsync(100)
      const tooltip = document.body.querySelector('[role="tooltip"]')
      expect(tooltip?.textContent).toContain('Helpful detail')
      expect(tooltip?.id).toBeTruthy()
      expect(button.attributes('aria-describedby')).toBe(`help ${tooltip?.id}`)

      await trigger.trigger('mouseenter')
      await trigger.trigger('mouseleave')

      expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()

      await button.trigger('focusout', { relatedTarget: nextButton.element })
      await nextButton.trigger('focusin')
      expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()
      expect(button.attributes('aria-describedby')).toBe('help')
      expect(nextButton.attributes('aria-describedby')).toBe(tooltip?.id)

      await nextButton.trigger('focusout')
      expect(nextButton.attributes('aria-describedby')).toBeUndefined()
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it('removes only its own description on Escape and on blur while hovered', async () => {
    vi.useFakeTimers()
    const wrapper = mount(Tooltip, {
      attachTo: document.body,
      props: { content: 'Helpful detail', delay: 100 },
      slots: { default: '<button type="button">Open</button>' },
    })

    try {
      await wrapper.get('.ui-tooltip-trigger').trigger('mouseenter')
      await vi.advanceTimersByTimeAsync(100)
      const button = wrapper.get('button')
      const id = document.body.querySelector('[role="tooltip"]')?.id
      expect(button.attributes('aria-describedby')).toBeUndefined()
      button.element.focus()
      await wrapper.vm.$nextTick()
      expect(button.attributes('aria-describedby')).toBe(id)
      button.element.blur()
      await wrapper.vm.$nextTick()
      expect(button.attributes('aria-describedby')).toBeUndefined()
      expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()

      button.element.focus()
      await wrapper.vm.$nextTick()
      button.element.setAttribute('aria-describedby', `hint ${id} error`)
      await button.trigger('keydown', { key: 'Escape' })
      expect(button.attributes('aria-describedby')).toBe('hint error')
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

  it.each([
    { phase: 'pending', movement: 'ancestor scroll' },
    { phase: 'pending', movement: 'window scroll' },
    { phase: 'pending', movement: 'window resize' },
    { phase: 'visible', movement: 'ancestor scroll' },
    { phase: 'visible', movement: 'window scroll' },
    { phase: 'visible', movement: 'window resize' },
  ])(
    'closes a $phase tooltip on $movement and allows a new hover or focus interaction',
    async ({ phase, movement }) => {
      vi.useFakeTimers()
      const scrollContainer = document.createElement('div')
      document.body.appendChild(scrollContainer)
      const wrapper = mount(Tooltip, {
        attachTo: scrollContainer,
        props: { content: 'Helpful detail', delay: 100 },
        slots: { default: '<button type="button">Open</button>' },
      })

      try {
        const trigger = wrapper.get('.ui-tooltip-trigger')
        const button = wrapper.get('button')
        await trigger.trigger('mouseenter')
        button.element.focus()
        await vi.advanceTimersByTimeAsync(phase === 'pending' ? 50 : 100)
        expect(document.body.querySelector('[role="tooltip"]') !== null).toBe(phase === 'visible')

        if (movement === 'ancestor scroll') {
          scrollContainer.dispatchEvent(new Event('scroll', { bubbles: false }))
        } else {
          window.dispatchEvent(new Event(movement === 'window scroll' ? 'scroll' : 'resize'))
        }
        await wrapper.vm.$nextTick()
        await vi.advanceTimersByTimeAsync(100)
        expect.soft(document.body.querySelector('[role="tooltip"]')).toBeNull()

        button.element.blur()
        await trigger.trigger('mouseleave')
        await trigger.trigger('mouseenter')
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')?.textContent).toContain(
          'Helpful detail'
        )
        await trigger.trigger('mouseleave')
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

        button.element.focus()
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()
        button.element.blur()
        await wrapper.vm.$nextTick()
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
      } finally {
        wrapper.unmount()
        scrollContainer.remove()
      }
    }
  )

  it.each([
    { phase: 'pending', movement: 'ancestor scroll' },
    { phase: 'pending', movement: 'window scroll' },
    { phase: 'pending', movement: 'window resize' },
    { phase: 'visible', movement: 'ancestor scroll' },
    { phase: 'visible', movement: 'window scroll' },
    { phase: 'visible', movement: 'window resize' },
  ])(
    'preserves retained focus when a $phase tooltip reopens after $movement',
    async ({ phase, movement }) => {
      vi.useFakeTimers()
      const scrollContainer = document.createElement('div')
      document.body.appendChild(scrollContainer)
      const wrapper = mount(Tooltip, {
        attachTo: scrollContainer,
        props: { content: 'Helpful detail', delay: 100 },
        slots: { default: '<button type="button">Open</button>' },
      })

      try {
        const trigger = wrapper.get('.ui-tooltip-trigger')
        const button = wrapper.get('button')
        button.element.focus()
        await vi.advanceTimersByTimeAsync(phase === 'pending' ? 50 : 100)
        expect(document.body.querySelector('[role="tooltip"]') !== null).toBe(phase === 'visible')

        if (movement === 'ancestor scroll') {
          scrollContainer.dispatchEvent(new Event('scroll', { bubbles: false }))
        } else {
          window.dispatchEvent(new Event(movement === 'window scroll' ? 'scroll' : 'resize'))
        }
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
        expect(document.activeElement).toBe(button.element)

        await trigger.trigger('mouseenter')
        await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()
        await trigger.trigger('mouseleave')
        expect(document.activeElement).toBe(button.element)
        expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull()

        button.element.blur()
        await wrapper.vm.$nextTick()
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
      } finally {
        wrapper.unmount()
        scrollContainer.remove()
      }
    }
  )

  it('cleans up pending display and its keyboard listener when unmounted', async () => {
    vi.useFakeTimers()
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')
    const addWindowListener = vi.spyOn(window, 'addEventListener')
    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    const wrapper = mount(Tooltip, {
      attachTo: document.body,
      props: { content: 'Helpful detail', delay: 100 },
      slots: { default: '<button type="button">Open</button>' },
    })

    try {
      await wrapper.get('.ui-tooltip-trigger').trigger('mouseenter')
      const keyboardListener = addListener.mock.calls.find(([type]) => type === 'keydown')?.[1]
      expect(keyboardListener).toEqual(expect.any(Function))
      const movementListeners = addWindowListener.mock.calls.filter(
        ([type]) => String(type) === 'scroll' || String(type) === 'resize'
      )

      wrapper.unmount()
      expect(removeListener).toHaveBeenCalledWith('keydown', keyboardListener)
      for (const listener of movementListeners) {
        expect(removeWindowListener.mock.calls).toContainEqual(listener)
      }
      await vi.advanceTimersByTimeAsync(100)
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      wrapper.unmount()
      addListener.mockRestore()
      removeListener.mockRestore()
      addWindowListener.mockRestore()
      removeWindowListener.mockRestore()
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
      const addWindowListener = vi.spyOn(window, 'addEventListener')
      const removeWindowListener = vi.spyOn(window, 'removeEventListener')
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
        const movementListeners = addWindowListener.mock.calls.filter(
          ([type]) => String(type) === 'scroll' || String(type) === 'resize'
        )
        if (phase !== 'pending') await vi.advanceTimersByTimeAsync(100)
        expect(document.body.querySelector('[role="tooltip"]') !== null).toBe(phase !== 'pending')
        if (phase === 'dismissed') {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await wrapper.vm.$nextTick()
        }

        isActive.value = false
        await wrapper.vm.$nextTick()
        expect(document.body.contains(trigger.element)).toBe(false)
        expect(button.attributes('aria-describedby')).toBeUndefined()
        expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
        expect(removeListener).toHaveBeenCalledWith('keydown', keyboardListener)
        for (const listener of movementListeners) {
          expect(removeWindowListener.mock.calls).toContainEqual(listener)
        }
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
        addWindowListener.mockRestore()
        removeWindowListener.mockRestore()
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
