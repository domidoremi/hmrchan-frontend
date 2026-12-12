import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import Select from '../Select.vue'

enableAutoUnmount(afterEach)

describe('Select', () => {
  it('forwards native attributes and preserves string choices and parent resets', async () => {
    const wrapper = mount(Select, {
      props: { modelValue: '', error: true },
      attrs: { id: 'folder', name: 'folder', 'aria-label': 'Folder', required: true },
      slots: {
        default: () => [h('option', { value: '' }, 'All'), h('option', { value: '001' }, '001')],
      },
    })
    const select = wrapper.get('select')

    expect(select.attributes('id')).toBe('folder')
    expect(select.attributes('name')).toBe('folder')
    expect(select.attributes('aria-label')).toBe('Folder')
    expect(select.attributes('aria-invalid')).toBe('true')
    expect(select.element.required).toBe(true)
    expect(select.element.value).toBe('')

    await select.setValue('001')
    expect(wrapper.emitted('update:modelValue')).toEqual([['001']])
    await wrapper.setProps({ modelValue: '001' })
    await wrapper.setProps({ modelValue: '' })
    expect(select.element.value).toBe('')
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
  })

  it.each([0, 2])('preserves the numeric option value %s', async (value) => {
    const wrapper = mount(Select, {
      props: { modelValue: 1 },
      slots: {
        default: () => [0, 1, 2].map((option) => h('option', { value: option }, String(option))),
      },
    })
    const select = wrapper.get('select')

    expect(select.element.value).toBe('1')
    await select.setValue(String(value))

    expect(wrapper.emitted('update:modelValue')).toEqual([[value]])
  })

  it('selects a matching choice when options arrive after the model', async () => {
    const choices = ref<string[]>([])
    const Host = defineComponent({
      setup: () => () =>
        h(Select, { modelValue: 'saved' }, () =>
          choices.value.map((value) => h('option', { value }, value))
        ),
    })
    const wrapper = mount(Host)
    const select = wrapper.get('select')
    expect(select.element.selectedIndex).toBe(-1)

    choices.value = ['', 'saved']
    await nextTick()

    expect(select.element.value).toBe('saved')
    expect(wrapper.getComponent(Select).emitted('update:modelValue')).toBeUndefined()
  })

  it('does not display an unrelated choice when the selected option is removed', async () => {
    const choices = ref(['', 'saved'])
    const Host = defineComponent({
      setup: () => () =>
        h(Select, { modelValue: 'saved' }, () =>
          choices.value.map((value) => h('option', { value }, value))
        ),
    })
    const wrapper = mount(Host)
    const select = wrapper.get('select')
    expect(select.element.value).toBe('saved')

    choices.value = ['', 'other']
    await nextTick()
    expect(select.element.selectedIndex).toBe(-1)

    choices.value = ['', 'saved']
    await nextTick()
    expect(select.element.value).toBe('saved')
    expect(wrapper.getComponent(Select).emitted('update:modelValue')).toBeUndefined()
  })
})
