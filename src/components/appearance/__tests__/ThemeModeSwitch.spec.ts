import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('motion-v', () => {
  const createMotionStub = (tag: 'div' | 'span') =>
    defineComponent({
      inheritAttrs: false,
      setup(_, { attrs, slots }) {
        return () => h(tag, attrs, slots['default']?.())
      },
    })

  return {
    m: {
      div: createMotionStub('div'),
      span: createMotionStub('span'),
    },
    domAnimation: {},
    LazyMotion: defineComponent({
      setup(_, { slots }) {
        return () => slots['default']?.()
      },
    }),
    useReducedMotion: () => ref(false),
  }
})

import ThemeModeSwitch from '../ThemeModeSwitch.vue'

function createWrapper(
  overrides: Partial<{
    modelValue: 'light' | 'dark' | 'auto'
    resolvedTheme: 'light' | 'dark'
  }> = {}
) {
  return mount(ThemeModeSwitch, {
    attachTo: document.body,
    props: {
      modelValue: 'auto',
      resolvedTheme: 'dark',
      label: 'Theme',
      lightLabel: 'Light',
      darkLabel: 'Dark',
      autoLabel: 'Auto',
      ...overrides,
    },
  })
}

function dispatchPointerEvent(target: Element, type: string, pointerId: number, clientX: number) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  target.dispatchEvent(event)
}

describe('ThemeModeSwitch', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders a dark celestial switch while preserving automatic mode', () => {
    const wrapper = createWrapper()
    const switchRoot = wrapper.get('.theme-mode-switch')
    const choices = wrapper.findAll('.theme-mode-switch__choice')

    expect(switchRoot.attributes('data-mode')).toBe('dark')
    expect(switchRoot.attributes('data-auto')).toBe('true')
    expect(wrapper.get('.theme-mode-switch__track').attributes('role')).toBe('radiogroup')
    expect(choices).toHaveLength(3)
    expect(choices[1]?.attributes('aria-checked')).toBe('true')
    expect(wrapper.find('.theme-mode-switch__auto').exists()).toBe(false)
    expect(wrapper.findAll('.theme-mode-switch__star')).toHaveLength(6)
    expect(wrapper.find('.theme-mode-switch__moon').exists()).toBe(true)
    expect(wrapper.find('.theme-mode-switch__sun').exists()).toBe(true)

    wrapper.unmount()
  })

  it('switches from the resolved night mode to an explicit light theme', async () => {
    const wrapper = createWrapper()

    await wrapper.get('[data-theme-value="light"]').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([['light']])
    expect(document.body.querySelector('.theme-mode-switch__page-wash--light')).not.toBeNull()

    wrapper.unmount()
  })

  it('restores automatic theme selection from an explicit mode', async () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })

    await wrapper.get('[data-theme-value="auto"]').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([['auto']])

    wrapper.unmount()
  })

  it('commits a pointer click once when the follow-up click event reaches the choice', async () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    const track = wrapper.get('.theme-mode-switch__track')
    const darkChoice = wrapper.get('[data-theme-value="dark"]')

    vi.spyOn(track.element, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 300,
      bottom: 76,
      width: 300,
      height: 76,
      toJSON: () => ({}),
    })

    dispatchPointerEvent(darkChoice.element, 'pointerdown', 1, 266)
    dispatchPointerEvent(darkChoice.element, 'pointerup', 1, 266)
    darkChoice.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('update:modelValue')).toEqual([['dark']])

    wrapper.unmount()
  })

  it('snaps a drag gesture to the nearest theme stop', async () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    const track = wrapper.get('.theme-mode-switch__track')

    vi.spyOn(track.element, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 300,
      bottom: 76,
      width: 300,
      height: 76,
      toJSON: () => ({}),
    })

    dispatchPointerEvent(track.element, 'pointerdown', 1, 34)
    dispatchPointerEvent(track.element, 'pointermove', 1, 150)
    dispatchPointerEvent(track.element, 'pointerup', 1, 150)
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('update:modelValue')).toEqual([['auto']])

    wrapper.unmount()
  })

  it.each(['pointerup', 'pointercancel'])(
    'ignores %s events from a different pointer than the active drag',
    async (endEvent) => {
      const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
      const track = wrapper.get('.theme-mode-switch__track')

      vi.spyOn(track.element, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 300,
        bottom: 76,
        width: 300,
        height: 76,
        toJSON: () => ({}),
      })

      dispatchPointerEvent(track.element, 'pointerdown', 1, 34)
      dispatchPointerEvent(track.element, 'pointermove', 1, 150)
      dispatchPointerEvent(track.element, 'pointermove', 2, 266)
      await wrapper.vm.$nextTick()

      expect(wrapper.get('.theme-mode-switch').attributes('data-auto')).toBe('true')

      dispatchPointerEvent(track.element, endEvent, 2, 266)

      dispatchPointerEvent(track.element, 'pointerup', 1, 150)

      expect(wrapper.emitted('update:modelValue')).toEqual([['auto']])
      wrapper.unmount()
    }
  )

  it('uses one radio tab stop and moves selection with the keyboard', async () => {
    const wrapper = createWrapper()
    expect(wrapper.findAll('[role=radio]').map((choice) => choice.attributes('tabindex'))).toEqual([
      '-1',
      '0',
      '-1',
    ])
    const auto = wrapper.get('[data-theme-value=auto]')
    await auto.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('update:modelValue')).toEqual([['dark']])
    expect(document.activeElement).toBe(wrapper.get('[data-theme-value=dark]').element)
    await wrapper.setProps({ modelValue: 'dark' })
    await wrapper.get('[data-theme-value=dark]').trigger('keydown', { key: 'Home' })
    expect(wrapper.emitted('update:modelValue')).toEqual([['dark'], ['light']])
    wrapper.unmount()
  })

  it('selects the pressed choice rather than its track position and commits before capture is lost', async () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    const track = wrapper.get('.theme-mode-switch__track').element
    Object.assign(track, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: (pointerId: number) =>
        dispatchPointerEvent(track, 'lostpointercapture', pointerId, 0),
    })
    const dark = wrapper.get('[data-theme-value=dark]').element
    dispatchPointerEvent(dark, 'pointerdown', 1, 0)
    dispatchPointerEvent(dark, 'pointerup', 1, 0)
    expect(wrapper.emitted('update:modelValue')).toEqual([['dark']])
    wrapper.unmount()
  })

  it('cancels a drag when the active pointer capture is lost', () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    const track = wrapper.get('.theme-mode-switch__track').element
    dispatchPointerEvent(track, 'pointerdown', 1, 0)
    dispatchPointerEvent(track, 'pointermove', 1, 100)
    dispatchPointerEvent(track, 'lostpointercapture', 1, 100)
    dispatchPointerEvent(track, 'pointerup', 1, 100)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    wrapper.unmount()
  })
})
