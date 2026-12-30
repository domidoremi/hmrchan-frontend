import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { compileStyle, parse } from '@vue/compiler-sfc'
import Button from '../Button.vue'
import buttonSource from '../Button.vue?raw'

describe('Button', () => {
  it('skips ripples while motion is reduced and resumes them when full motion returns', async () => {
    const originalMotion = document.body.dataset['motion']
    document.body.dataset['motion'] = 'reduced'
    const wrapper = mount(Button, { slots: { default: 'Save' } })
    try {
      for (let click = 0; click < 3; click++) await wrapper.trigger('click')
      expect(wrapper.findAll('.btn-ripple')).toHaveLength(0)
      expect(wrapper.emitted('click')).toHaveLength(3)

      document.body.dataset['motion'] = 'full'
      await wrapper.trigger('click')
      expect(wrapper.findAll('.btn-ripple')).toHaveLength(1)
      await wrapper.get('.btn-ripple').trigger('animationend')

      document.body.dataset['motion'] = 'reduced'
      await wrapper.trigger('click')
      expect(wrapper.findAll('.btn-ripple')).toHaveLength(0)
      expect(wrapper.emitted('click')).toHaveLength(5)
    } finally {
      wrapper.unmount()
      if (originalMotion === undefined) delete document.body.dataset['motion']
      else document.body.dataset['motion'] = originalMotion
    }
  })

  it('removes an interrupted ripple without affecting the next click', async () => {
    const wrapper = mount(Button, { slots: { default: 'Save' } })
    try {
      await wrapper.trigger('click')
      const interruptedRipple = wrapper.get('.btn-ripple')
      await interruptedRipple.trigger('animationcancel')
      expect(wrapper.find('.btn-ripple').exists()).toBe(false)

      await wrapper.trigger('click')
      expect(wrapper.findAll('.btn-ripple')).toHaveLength(1)
      expect(wrapper.get('.btn-ripple').element).not.toBe(interruptedRipple.element)
      expect(wrapper.emitted('click')).toHaveLength(2)
      await wrapper.get('.btn-ripple').trigger('animationend')
      expect(wrapper.find('.btn-ripple').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('applies its scoped animation to click ripples and removes them after completion', async () => {
    const wrapper = mount(Button, { attachTo: document.body, slots: { default: 'Save' } })
    const style = document.createElement('style')
    try {
      const scopeId = wrapper
        .get('button')
        .element.getAttributeNames()
        .find((name) => name.startsWith('data-v-'))
      const scopedStyle = parse(buttonSource).descriptor.styles.find((block) => block.scoped)
      if (!scopeId || !scopedStyle) throw new Error('Expected scoped button styles')
      const compiled = compileStyle({
        source: scopedStyle.content,
        filename: 'Button.vue',
        id: scopeId,
        scoped: true,
      })
      expect(compiled.errors).toEqual([])
      style.textContent = compiled.code
      document.head.appendChild(style)

      await wrapper.trigger('click', { clientX: 20, clientY: 10 })
      const ripple = wrapper.get('.btn-ripple')
      expect(getComputedStyle(ripple.element).animation).toContain('btn-ripple-expand')
      expect(wrapper.emitted('click')).toHaveLength(1)

      await ripple.trigger('animationend')
      expect(wrapper.find('.btn-ripple').exists()).toBe(false)
    } finally {
      style.remove()
      wrapper.unmount()
    }
  })

  it('preserves the visual content subtree while showing the loader', () => {
    const wrapper = mount(Button, {
      props: {
        loading: true,
      },
      slots: {
        default: 'Send message',
      },
    })

    expect(wrapper.attributes('aria-busy')).toBe('true')
    expect(wrapper.find('.btn-loader').exists()).toBe(true)
    expect(wrapper.find('.btn-visual').text()).toContain('Send message')
    expect(wrapper.find('.btn-visual').classes()).toContain('btn-visual--hidden')
  })
})
