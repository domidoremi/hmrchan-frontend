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

function pointerTrack(wrapper: ReturnType<typeof createWrapper>) {
  const track = wrapper.get<HTMLElement>('.theme-mode-switch__track').element
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 76))
  track.setPointerCapture = vi.fn()
  track.hasPointerCapture = vi.fn(() => true)
  track.releasePointerCapture = vi.fn()
  return track
}

function pointer(target: Element, type: string, pointerId: number, clientX: number) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, clientX, button: 0 }))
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

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'ignores another pointer ending with %s and keeps the original drag',
    async (end) => {
      const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
      try {
        const root = wrapper.get('.theme-mode-switch')
        const track = pointerTrack(wrapper)
        const light = wrapper.get('[data-theme-value="light"]').element
        const dark = wrapper.get('[data-theme-value="dark"]').element
        pointer(light, 'pointerdown', 1, 34)
        pointer(track, 'pointermove', 1, 150)
        pointer(light, 'lostpointercapture', 1, 150)
        pointer(dark, 'pointerdown', 2, 266)
        pointer(track, 'pointermove', 2, 280)
        pointer(track, end, 2, 280)
        if (end === 'pointerup') {
          dark.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
        }
        await wrapper.vm.$nextTick()
        expect(root.attributes('data-dragging')).toBe('true')
        expect(root.attributes('data-auto')).toBe('true')
        expect(wrapper.emitted('update:modelValue')).toBeUndefined()
        expect(track.setPointerCapture).toHaveBeenCalledExactlyOnceWith(1)
        expect(track.releasePointerCapture).not.toHaveBeenCalled()

        pointer(track, 'pointerup', 1, 150)
        pointer(track, 'lostpointercapture', 1, 150)
        expect(track.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(1)
        expect(wrapper.emitted('update:modelValue')).toEqual([['auto']])
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['pointercancel', 'lostpointercapture'])(
    'cancels the preview on %s without accepting a late release',
    async (end) => {
      const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
      try {
        const root = wrapper.get('.theme-mode-switch')
        const track = pointerTrack(wrapper)
        pointer(track, 'pointerdown', 1, 34)
        pointer(track, 'pointermove', 1, 266)
        await wrapper.vm.$nextTick()
        expect(root.attributes('data-mode')).toBe('dark')
        track.hasPointerCapture = vi.fn(() => false)
        pointer(track, end, 1, 266)
        await wrapper.vm.$nextTick()
        expect(root.attributes('data-dragging')).toBe('false')
        expect(root.attributes('data-mode')).toBe('light')
        pointer(track, 'pointerup', 1, 266)
        expect(track.releasePointerCapture).not.toHaveBeenCalled()
        expect(wrapper.emitted('update:modelValue')).toBeUndefined()

        pointer(track, 'pointerdown', 2, 34)
        pointer(track, 'pointerup', 2, 266)
        expect(wrapper.emitted('update:modelValue')).toEqual([['dark']])
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('allows keyboard activation immediately after a captured pointer release', () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    try {
      const track = pointerTrack(wrapper)
      const dark = wrapper.get('[data-theme-value="dark"]').element
      pointer(dark, 'pointerdown', 1, 266)
      pointer(track, 'pointerup', 1, 266)
      pointer(track, 'lostpointercapture', 1, 266)
      dark.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
      expect(wrapper.emitted('update:modelValue')).toEqual([['dark'], ['auto']])
    } finally {
      wrapper.unmount()
    }
  })

  it('commits a pointer click once when the follow-up click event reaches the choice', async () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    pointerTrack(wrapper)
    const darkChoice = wrapper.get('[data-theme-value="dark"]')

    pointer(darkChoice.element, 'pointerdown', 1, 266)
    pointer(darkChoice.element, 'pointerup', 1, 266)
    darkChoice.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('update:modelValue')).toEqual([['dark']])

    wrapper.unmount()
  })

  it('snaps a drag gesture to the nearest theme stop', async () => {
    const wrapper = createWrapper({ modelValue: 'light', resolvedTheme: 'light' })
    const track = pointerTrack(wrapper)
    pointer(wrapper.get('[data-theme-value="light"]').element, 'pointerdown', 1, 34)
    pointer(track, 'pointermove', 1, 150)
    pointer(track, 'pointerup', 1, 150)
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
        const track = pointerTrack(wrapper)
        const label = wrapper.get(`[data-theme-value="${theme}"] span`)

        pointer(label.element, 'pointerdown', 1, clientX)
        pointer(track, 'pointerup', 1, clientX)
        track.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        await wrapper.vm.$nextTick()

        expect(wrapper.emitted('update:modelValue')).toEqual([[theme]])
      } finally {
        wrapper.unmount()
      }
    }
  )
})
