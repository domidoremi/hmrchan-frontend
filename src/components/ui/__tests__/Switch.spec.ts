import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import Switch from '../Switch.vue'

enableAutoUnmount(afterEach)

describe('Switch', () => {
  it('is enabled by default and publishes the next checked value', async () => {
    const wrapper = mount(Switch, { props: { modelValue: false } })
    const button = wrapper.get<HTMLButtonElement>('button')

    expect(button.element.type).toBe('button')
    expect(button.attributes('role')).toBe('switch')
    expect(button.attributes('aria-checked')).toBe('false')
    expect(button.element.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).not.toBe('true')

    await button.trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])
    expect(button.attributes('aria-checked')).toBe('true')
  })

  it('keeps the existing native disabled behavior without opting in', async () => {
    const wrapper = mount(Switch, { props: { disabled: true, modelValue: true } })
    const button = wrapper.get<HTMLButtonElement>('button')

    expect(button.element.disabled).toBe(true)
    expect(button.classes()).toContain('ui-switch--disabled')

    await button.trigger('click')

    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(button.attributes('aria-checked')).toBe('true')
  })

  it('keeps an opted-in disabled switch focusable without allowing a toggle', async () => {
    const wrapper = mount(Switch, {
      attachTo: document.body,
      props: { disabled: true, focusableWhenDisabled: true, modelValue: false },
    })
    const button = wrapper.get<HTMLButtonElement>('button')

    expect(button.element.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.classes()).toContain('ui-switch--disabled')

    button.element.focus()
    expect(document.activeElement).toBe(button.element)

    await button.trigger('click')

    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(button.attributes('aria-checked')).toBe('false')
  })

  it('preserves the button and its focus through disabling and allows a toggle after enabling', async () => {
    const wrapper = mount(Switch, {
      attachTo: document.body,
      props: { focusableWhenDisabled: true, modelValue: false },
    })
    const button = wrapper.get<HTMLButtonElement>('button')
    const element = button.element
    element.focus()
    expect(document.activeElement).toBe(element)

    await wrapper.setProps({ disabled: true })

    expect(wrapper.get('button').element).toBe(element)
    expect(element.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(element)

    await button.trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    await wrapper.setProps({ disabled: false })

    expect(wrapper.get('button').element).toBe(element)
    expect(element.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).not.toBe('true')
    expect(button.classes()).not.toContain('ui-switch--disabled')
    expect(document.activeElement).toBe(element)

    await button.trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])
    expect(button.attributes('aria-checked')).toBe('true')
  })

  it('preserves the label and forwarded attributes while focusably disabled', () => {
    const wrapper = mount(Switch, {
      props: { disabled: true, focusableWhenDisabled: true, label: 'Email notifications' },
      attrs: {
        id: 'email-notifications',
        'aria-busy': 'true',
        'aria-describedby': 'email-notifications-hint',
      },
    })
    const button = wrapper.get('button')

    expect(button.attributes('id')).toBe('email-notifications')
    expect(button.attributes('aria-label')).toBe('Email notifications')
    expect(button.attributes('aria-busy')).toBe('true')
    expect(button.attributes('aria-describedby')).toBe('email-notifications-hint')
  })

  it('accepts an aria-label attribute when no label prop is supplied', () => {
    const wrapper = mount(Switch, { attrs: { 'aria-label': 'Inbox notifications' } })

    expect(wrapper.get('button').attributes('aria-label')).toBe('Inbox notifications')
  })
})
