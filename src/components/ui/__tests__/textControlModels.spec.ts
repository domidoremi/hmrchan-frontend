import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import Input from '../Input.vue'
import Textarea from '../Textarea.vue'

const controls = [
  { name: 'Input', render: () => mount(Input, { props: { modelValue: '' } }) },
  { name: 'Textarea', render: () => mount(Textarea, { props: { modelValue: '' } }) },
]

describe.each(controls)('$name composition input', ({ render }) => {
  it('publishes the confirmed text after composition ends', async () => {
    const wrapper = render()
    const field = wrapper.get<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    try {
      await field.trigger('compositionstart')
      field.element.value = 'him'
      await field.trigger('input', { isComposing: true })
      expect(wrapper.emitted('update:modelValue')).toBeUndefined()

      field.element.value = 'ひめり'
      await field.trigger('compositionend')
      expect(wrapper.emitted('update:modelValue')).toEqual([['ひめり']])
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps in-progress text during a parent model update', async () => {
    const wrapper = render()
    const field = wrapper.get<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    try {
      await field.trigger('compositionstart')
      field.element.value = 'zhong'
      await field.trigger('input', { isComposing: true })
      await wrapper.setProps({ modelValue: 'parent update' })
      expect(field.element.value).toBe('zhong')

      field.element.value = '中'
      await field.trigger('compositionend')
      expect(wrapper.emitted('update:modelValue')).toEqual([['中']])
    } finally {
      wrapper.unmount()
    }
  })

  it('still updates ordinary input and reflects an external reset', async () => {
    const wrapper = render()
    const field = wrapper.get<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    try {
      await field.setValue('confirmed')
      expect(wrapper.emitted('update:modelValue')).toEqual([['confirmed']])
      await wrapper.setProps({ modelValue: 'replacement' })
      expect(field.element.value).toBe('replacement')
      await wrapper.setProps({ modelValue: '' })
      expect(field.element.value).toBe('')
      expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })
})
