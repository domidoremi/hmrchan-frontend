import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import Input from '../Input.vue'
import Select from '../Select.vue'
import Textarea from '../Textarea.vue'

const controls = [
  {
    name: 'Input',
    errorClass: 'ui-input--error',
    render: (attrs: Record<string, unknown>, error = false) =>
      mount(Input, { props: { modelValue: '', error }, attrs }),
  },
  {
    name: 'Select',
    errorClass: 'ui-select--error',
    render: (attrs: Record<string, unknown>, error = false) =>
      mount(Select, { props: { modelValue: '', error }, attrs }),
  },
  {
    name: 'Textarea',
    errorClass: 'ui-textarea--error',
    render: (attrs: Record<string, unknown>, error = false) =>
      mount(Textarea, { props: { modelValue: '', error }, attrs }),
  },
]

describe.each(controls)('$name validation state', ({ render, errorClass }) => {
  it.each([false, 'false', undefined])(
    'preserves the component error when aria-invalid is %s',
    async (ariaInvalid) => {
      const wrapper = render(
        { 'aria-invalid': ariaInvalid, 'aria-describedby': 'field-error' },
        true
      )
      try {
        const field = wrapper.get('input, select, textarea')
        expect(field.attributes('aria-invalid')).toBe('true')
        expect(field.classes()).toContain(errorClass)
        expect(field.attributes('aria-describedby')).toBe('field-error')

        await wrapper.setProps({ error: false })
        expect(field.attributes('aria-invalid')).toBe(
          ariaInvalid === undefined ? undefined : String(ariaInvalid)
        )
        expect(field.classes()).not.toContain(errorClass)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([true, 'true'])('styles the native aria-invalid value %s', (ariaInvalid) => {
    const wrapper = render({ 'aria-invalid': ariaInvalid })
    try {
      const field = wrapper.get('input, select, textarea')
      expect(field.attributes('aria-invalid')).toBe('true')
      expect(field.classes()).toContain(errorClass)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['grammar', 'spelling'])('preserves the native %s validation value', (ariaInvalid) => {
    const wrapper = render({ 'aria-invalid': ariaInvalid })
    try {
      expect(wrapper.get('input, select, textarea').attributes('aria-invalid')).toBe(ariaInvalid)
    } finally {
      wrapper.unmount()
    }
  })

  it('updates validation styling when the native attribute changes', async () => {
    const wrapper = render({ 'aria-invalid': 'false' })
    try {
      const field = wrapper.get('input, select, textarea')
      expect(field.classes()).not.toContain(errorClass)
      await wrapper.setProps({ error: false, ...{ 'aria-invalid': 'true' } })
      expect(field.attributes('aria-invalid')).toBe('true')
      expect(field.classes()).toContain(errorClass)
      await wrapper.setProps({ error: false, ...{ 'aria-invalid': 'false' } })
      expect(field.attributes('aria-invalid')).toBe('false')
      expect(field.classes()).not.toContain(errorClass)
    } finally {
      wrapper.unmount()
    }
  })
})
