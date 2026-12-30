import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { describe, expect, it } from 'vitest'
import Select from '../Select.vue'

describe('Select model values', () => {
  it.each([
    { initial: 1, next: 2 },
    { initial: 1, next: 0 },
    { initial: '01', next: '02' },
    { initial: '', next: 2 },
  ])('preserves the option type from $initial to $next', async ({ initial, next }) => {
    const wrapper = mount(Select, {
      props: { modelValue: initial },
      slots: {
        default: () => [
          h('option', { value: initial }, 'First'),
          h('option', { value: next }, 'Next'),
        ],
      },
    })
    try {
      const field = wrapper.get('select')
      expect(field.element.selectedIndex).toBe(0)
      await field.setValue(String(next))
      expect(wrapper.emitted('update:modelValue')).toEqual([[next]])

      await wrapper.setProps({ modelValue: next })
      expect(field.element.selectedIndex).toBe(1)
      await wrapper.setProps({ modelValue: initial })
      expect(field.element.selectedIndex).toBe(0)
      expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })
})
