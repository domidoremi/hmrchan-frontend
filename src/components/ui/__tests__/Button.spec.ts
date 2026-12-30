import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import Button from '../Button.vue'

describe('Button', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(['disabled', 'loading'] as const)(
    'restores the resting appearance when %s interrupts a press',
    async (state) => {
      const wrapper = mount(Button)
      const resting = wrapper.classes()
      wrapper.element.dispatchEvent(new PointerEvent('pointerdown', { button: 0 }))
      await wrapper.trigger('mousedown')
      await wrapper.setProps({ [state]: true })
      expect(wrapper.attributes('disabled')).toBeDefined()
      await wrapper.setProps({ [state]: false })

      expect(wrapper.classes()).toEqual(resting)
      expect(wrapper.emitted('click')).toBeUndefined()
      await wrapper.trigger('click')
      expect(wrapper.emitted('click')).toHaveLength(1)
    }
  )

  it('restarts one ripple on repeated clicks and removes it on completion or cancellation', async () => {
    const wrapper = mount(Button)
    await wrapper.trigger('click')
    const first = wrapper.get('.btn-ripple').element
    await wrapper.trigger('click')
    expect(wrapper.findAll('.btn-ripple')).toHaveLength(1)
    expect(wrapper.get('.btn-ripple').element).not.toBe(first)
    first.dispatchEvent(new Event('animationcancel', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.btn-ripple').exists()).toBe(true)
    await wrapper.get('.btn-ripple').trigger('animationcancel')
    expect(wrapper.find('.btn-ripple').exists()).toBe(false)

    await wrapper.trigger('click')
    await wrapper.get('.btn-ripple').trigger('animationend')
    expect(wrapper.find('.btn-ripple').exists()).toBe(false)
    expect(wrapper.emitted('click')).toHaveLength(3)
  })

  it('centers keyboard feedback and positions pointer feedback relative to the button', async () => {
    const wrapper = mount(Button)
    vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 15, 80, 40))
    wrapper.element.dispatchEvent(new MouseEvent('click', { detail: 1, clientX: 32, clientY: 39 }))
    await wrapper.vm.$nextTick()
    const pointer = wrapper.get<HTMLElement>('.btn-ripple').element.style
    expect([pointer.left, pointer.top]).toEqual(['12px', '24px'])
    await wrapper.trigger('click')
    const keyboard = wrapper.get<HTMLElement>('.btn-ripple').element.style
    expect([keyboard.left, keyboard.top]).toEqual(['50%', '50%'])
  })

  it('respects changes to the system motion preference without blocking clicks', async () => {
    const wrapper = mount(Button)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await wrapper.trigger('click')
    expect(wrapper.find('.btn-ripple').exists()).toBe(false)
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    await wrapper.trigger('click')
    expect(wrapper.find('.btn-ripple').exists()).toBe(true)
    expect(wrapper.emitted('click')).toHaveLength(2)
  })

  it.each(['none', 'reduced'])('skips ripples in the %s motion mode', async (mode) => {
    const wrapper = mount(Button)
    const root = document.documentElement
    const previous = root.getAttribute('data-motion')
    try {
      root.setAttribute('data-motion', mode)
      await wrapper.trigger('click')
      expect(wrapper.find('.btn-ripple').exists()).toBe(false)
      expect(wrapper.emitted('click')).toHaveLength(1)
    } finally {
      if (previous === null) root.removeAttribute('data-motion')
      else root.setAttribute('data-motion', previous)
    }
  })

  it.each(['none', 'reduced'])('respects the body %s motion override', async (mode) => {
    const wrapper = mount(Button)
    const previous = document.body.getAttribute('data-motion')
    try {
      document.body.dataset['motion'] = mode
      await wrapper.trigger('click')
      expect(wrapper.find('.btn-ripple').exists()).toBe(false)
      expect(wrapper.emitted('click')).toHaveLength(1)
    } finally {
      if (previous === null) document.body.removeAttribute('data-motion')
      else document.body.setAttribute('data-motion', previous)
    }
    wrapper.unmount()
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
