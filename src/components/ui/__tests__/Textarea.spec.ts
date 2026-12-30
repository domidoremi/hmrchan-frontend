import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import Textarea from '../Textarea.vue'

describe('Textarea', () => {
  it('forwards attributes, updates ordinary text, and exposes its element', async () => {
    const wrapper = mount(Textarea, {
      props: { modelValue: 'Before' },
      attrs: { id: 'message', rows: 4, 'aria-label': 'Message' },
    })
    const textarea = wrapper.get('textarea')

    expect(textarea.element.value).toBe('Before')
    expect(textarea.attributes('id')).toBe('message')
    expect(textarea.attributes('rows')).toBe('4')
    expect(textarea.attributes('aria-label')).toBe('Message')
    expect(wrapper.vm.el).toBe(textarea.element)

    await textarea.setValue('After')
    expect(wrapper.emitted('update:modelValue')).toEqual([['After']])
    await wrapper.setProps({ modelValue: 'Reset by parent' })
    expect(textarea.element.value).toBe('Reset by parent')
    wrapper.unmount()
  })

  it.each(['compositionend', 'change'] as const)(
    'publishes only the confirmed composition on %s',
    async (confirmation) => {
      const wrapper = mount(Textarea, { props: { modelValue: '' } })
      const textarea = wrapper.get('textarea')
      await textarea.trigger('compositionstart')
      textarea.element.value = 'zhong'
      await textarea.trigger('input')

      expect(wrapper.emitted('update:modelValue')).toBeUndefined()

      textarea.element.value = '中文'
      await textarea.trigger(confirmation)
      expect(wrapper.emitted('update:modelValue')).toEqual([['中文']])

      await textarea.trigger('input')
      expect(wrapper.emitted('update:modelValue')).toEqual([['中文']])
      wrapper.unmount()
    }
  )

  it('preserves in-progress text during a parent render', async () => {
    const wrapper = mount(Textarea, { props: { modelValue: 'Before' } })
    const textarea = wrapper.get('textarea')
    await textarea.trigger('compositionstart')
    textarea.element.value = '正在输入'
    await textarea.trigger('input')
    await wrapper.setProps({ modelValue: 'Updated by parent' })

    expect(textarea.element.value).toBe('正在输入')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    await textarea.trigger('compositionend')
    expect(wrapper.emitted('update:modelValue')).toEqual([['正在输入']])
    wrapper.unmount()
  })

  it('keeps the parent model unchanged until composition is confirmed', async () => {
    const message = ref('')
    const Host = defineComponent({
      setup: () => () =>
        h(Textarea, {
          modelValue: message.value,
          'onUpdate:modelValue': (value: string | undefined) => {
            message.value = value ?? ''
          },
        }),
    })
    const wrapper = mount(Host)
    const textarea = wrapper.get('textarea')
    await textarea.trigger('compositionstart')
    textarea.element.value = 'nihao'
    await textarea.trigger('input')
    expect(message.value).toBe('')

    textarea.element.value = '你好'
    await textarea.trigger('compositionend')
    expect(message.value).toBe('你好')
    expect(textarea.element.value).toBe('你好')
    wrapper.unmount()
  })
})
