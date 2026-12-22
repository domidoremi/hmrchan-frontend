import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
    expect(wrapper.get<HTMLElement>('.theme-mode-switch__moon').element.style.opacity).toBe('1')
    expect(wrapper.get<HTMLElement>('.theme-mode-switch__sun').element.style.opacity).toBe('0')

    wrapper.unmount()
  })

  it('switches from the resolved night mode to an explicit light theme', async () => {
    const wrapper = createWrapper()

    await wrapper.get('[data-theme-value="light"]').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([['light']])
    expect(document.body.querySelector('.theme-mode-switch__page-wash--light')).not.toBeNull()

    wrapper.unmount()
  })

  it('renders the light theme before the first animation frame', () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    try {
      expect(wrapper.get<HTMLElement>('.theme-mode-switch__sun').element.style.opacity).toBe('1')
      expect(wrapper.get<HTMLElement>('.theme-mode-switch__moon').element.style.opacity).toBe('0')
    } finally {
      wrapper.unmount()
    }
  })

  it('restores automatic theme selection from an explicit mode', async () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })

    await wrapper.get('[data-theme-value="auto"]').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([['auto']])

    wrapper.unmount()
  })

  it('navigates theme choices with arrow keys and one tab stop', async () => {
    const wrapper = createWrapper()
    try {
      const choices = wrapper.findAll<HTMLButtonElement>('[role="radio"]')
      const expectSelection = (index: number) => {
        expect(document.activeElement).toBe(choices[index]!.element)
        expect(choices[index]!.attributes('aria-checked')).toBe('true')
        expect(choices.map((choice) => choice.attributes('tabindex'))).toEqual(
          choices.map((_, itemIndex) => (itemIndex === index ? '0' : '-1'))
        )
      }
      const press = async (key: string, nextIndex: number, value: 'light' | 'dark' | 'auto') => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        document.activeElement?.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([value])
        await wrapper.setProps({ modelValue: value })
        expectSelection(nextIndex)
      }

      choices[1]!.element.focus()
      expectSelection(1)
      await press('ArrowRight', 2, 'dark')
      await press('ArrowDown', 0, 'light')
      await press('ArrowLeft', 2, 'dark')
      await press('Home', 0, 'light')
      await press('End', 2, 'dark')
      await press('ArrowUp', 1, 'auto')
    } finally {
      wrapper.unmount()
    }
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

    darkChoice.element.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 266 })
    )
    darkChoice.element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 266 }))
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

    wrapper
      .get('[data-theme-value="light"]')
      .element.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 34 })
      )
    track.element.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 150 }))
    track.element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 150 }))
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('update:modelValue')).toEqual([['auto']])

    wrapper.unmount()
  })

  it.each([
    { theme: 'light', clientX: 95 },
    { theme: 'dark', clientX: 205 },
  ] as const)(
    'selects the clicked $theme button near its inner edge',
    async ({ theme, clientX }) => {
      const wrapper = createWrapper()
      try {
        const track = wrapper.get('.theme-mode-switch__track')
        const label = wrapper.get(`[data-theme-value="${theme}"] span`)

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

        label.element.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX })
        )
        track.element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX }))
        track.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        await wrapper.vm.$nextTick()

        expect(wrapper.emitted('update:modelValue')).toEqual([[theme]])
      } finally {
        wrapper.unmount()
      }
    }
  )
})
