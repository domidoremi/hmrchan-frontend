import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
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
})
