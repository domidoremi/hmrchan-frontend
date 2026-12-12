import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import Input from '../Input.vue'

enableAutoUnmount(afterEach)

describe('Input', () => {
  it('forwards native attributes and supports ordinary model updates and parent resets', async () => {
    const wrapper = mount(Input, {
      props: { modelValue: 'Before', type: 'email' },
      attrs: { id: 'email', autocomplete: 'email', 'aria-label': 'Email' },
    })
    const input = wrapper.get('input')

    expect(input.element.value).toBe('Before')
    expect(input.attributes('id')).toBe('email')
    expect(input.attributes('type')).toBe('email')
    expect(input.attributes('autocomplete')).toBe('email')
    expect(input.attributes('aria-label')).toBe('Email')

    await input.setValue('reader@example.com')
    expect(wrapper.emitted('update:modelValue')).toEqual([['reader@example.com']])
    await wrapper.setProps({ modelValue: 'reset@example.com' })
    expect(input.element.value).toBe('reset@example.com')
  })

  it.each(['compositionend', 'change'] as const)(
    'publishes the confirmed composition on %s',
    async (confirmation) => {
      const wrapper = mount(Input, { props: { modelValue: '' } })
      const input = wrapper.get('input')
      await input.trigger('compositionstart')
      input.element.value = 'zhong'
      await input.trigger('input')

      expect(wrapper.emitted('update:modelValue')).toBeUndefined()

      input.element.value = '中文'
      await input.trigger(confirmation)
      expect(wrapper.emitted('update:modelValue')).toEqual([['中文']])

      await input.trigger('input')
      expect(wrapper.emitted('update:modelValue')).toEqual([['中文']])
    }
  )

  it('preserves the draft during a parent model update', async () => {
    const wrapper = mount(Input, { props: { modelValue: 'Before' } })
    const input = wrapper.get('input')
    await input.trigger('compositionstart')
    input.element.value = '正在输入'
    await input.trigger('input')
    await wrapper.setProps({ modelValue: 'Updated by parent' })

    expect(input.element.value).toBe('正在输入')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    await input.trigger('compositionend')
    expect(wrapper.emitted('update:modelValue')).toEqual([['正在输入']])
  })

  it('keeps a bound parent model unchanged until composition is confirmed', async () => {
    const name = ref('')
    const Host = defineComponent({
      setup: () => () =>
        h(Input, {
          modelValue: name.value,
          'onUpdate:modelValue': (value: string | number | undefined) => {
            name.value = String(value ?? '')
          },
        }),
    })
    const wrapper = mount(Host)
    const input = wrapper.get('input')
    await input.trigger('compositionstart')
    input.element.value = 'nihao'
    await input.trigger('input')
    expect(name.value).toBe('')

    input.element.value = '你好'
    await input.trigger('compositionend')
    expect(name.value).toBe('你好')
    expect(input.element.value).toBe('你好')
  })

  it('preserves the native value and input contract used by passkey renaming', async () => {
    const name = ref('Laptop')
    const inputEvents: Event[] = []
    const Host = defineComponent({
      setup: () => () =>
        h(Input, {
          value: name.value,
          onInput: (event: Event) => {
            inputEvents.push(event)
            name.value = (event.target as HTMLInputElement).value
          },
        }),
    })
    const wrapper = mount(Host)
    const input = wrapper.get('input')

    expect(input.element.value).toBe('Laptop')
    await input.setValue('Work laptop')
    expect(name.value).toBe('Work laptop')
    expect(inputEvents[0]?.target).toBe(input.element)

    name.value = 'Reset by parent'
    await wrapper.vm.$nextTick()
    expect(input.element.value).toBe('Reset by parent')

    await input.trigger('compositionstart')
    input.element.value = '工作电脑'
    await input.trigger('input')
    expect(name.value).toBe('工作电脑')
    name.value = 'Concurrent parent update'
    await wrapper.vm.$nextTick()
    expect(input.element.value).toBe('工作电脑')

    await input.trigger('compositionend')
    expect(name.value).toBe('工作电脑')
    expect(input.element.value).toBe('工作电脑')
  })

  it('keeps numeric models editable, including clearing the input', async () => {
    const wrapper = mount(Input, { props: { modelValue: 12, type: 'number' } })
    const input = wrapper.get('input')
    expect(input.element.value).toBe('12')
    await input.setValue('24')
    expect(wrapper.emitted('update:modelValue')).toEqual([['24']])
    await input.setValue('1.20')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['1.20'])
    await input.setValue('')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([''])
    await wrapper.setProps({ modelValue: 0 })
    expect(input.element.value).toBe('0')
  })
})
