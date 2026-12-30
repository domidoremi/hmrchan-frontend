import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import EmailCodeInput from '../EmailCodeInput.vue'

let wrapper: VueWrapper<InstanceType<typeof EmailCodeInput>> | undefined

function render(code = '', length = 6) {
  wrapper = mount(EmailCodeInput, {
    attachTo: document.body,
    props: {
      modelValue: code,
      length,
      'onUpdate:modelValue': (value: string) => {
        void wrapper?.setProps({ modelValue: value })
      },
    },
    global: { mocks: { $t: (key: string) => key } },
  })
  return wrapper
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
})

describe('EmailCodeInput', () => {
  it('adds digit fields when the configured length grows and accepts the rest of the code', async () => {
    const input = render('1234', 4)
    await input.setProps({ length: 6 })

    const digits = input.findAll('input')
    expect(digits.map((digit) => digit.element.value)).toEqual(['1', '2', '3', '4', '', ''])
    expect(input.emitted('update:modelValue')).toBeUndefined()
    expect(input.emitted('complete')).toBeUndefined()
    expect(document.activeElement).toBe(document.body)

    await digits[4]!.setValue('5')
    expect(input.emitted('complete')).toBeUndefined()
    await digits[5]!.setValue('6')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['123456'])
    expect(input.emitted('complete')).toEqual([['123456']])
  })

  it('truncates the fields and form value when the configured length shrinks', async () => {
    const input = render('123456')
    await input.setProps({ length: 4 })

    expect(input.findAll('input').map((digit) => digit.element.value)).toEqual(['1', '2', '3', '4'])
    expect(input.emitted('update:modelValue')).toEqual([['1234']])
    expect(input.emitted('complete')).toBeUndefined()

    await input.findAll('input')[3]!.setValue('9')
    expect(input.emitted('complete')).toEqual([['1239']])
    await input.setProps({ length: 6 })
    expect(input.findAll('input').map((digit) => digit.element.value)).toEqual([
      '1',
      '2',
      '3',
      '9',
      '',
      '',
    ])
    expect(input.emitted('update:modelValue')).toEqual([['1234'], ['1239']])
  })

  it.each([
    { length: 4, expected: ['1', '', '3', '4'], code: '134' },
    { length: 8, expected: ['1', '', '3', '4', '5', '6', '', ''], code: '13456' },
  ])('preserves empty middle digits when resizing to $length fields', async (options) => {
    const input = render('123456')
    await input.findAll('input')[1]!.setValue('')
    await input.setProps({ length: options.length })

    expect(input.findAll('input').map((digit) => digit.element.value)).toEqual(options.expected)
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual([options.code])
    expect(input.emitted('complete')).toBeUndefined()
  })

  it.each([
    { length: 4, expected: ['9', '8', '7', '6'], code: '9876' },
    { length: 8, expected: ['9', '8', '7', '6', '5', '4', '', ''], code: '987654' },
  ])('uses an external model received together with length=$length', async (options) => {
    const input = render('123456')
    await input.setProps({ length: options.length, modelValue: '98 76-54' })

    expect(input.findAll('input').map((digit) => digit.element.value)).toEqual(options.expected)
    expect(input.emitted('update:modelValue')).toEqual([[options.code]])
    expect(input.emitted('complete')).toBeUndefined()
    expect(document.activeElement).toBe(document.body)
  })

  it('associates the current description with every digit and removes stale references', async () => {
    const input = render()
    await input.setProps({ describedBy: 'verification-error' })
    expect(input.findAll('input').map((digit) => digit.attributes('aria-describedby'))).toEqual(
      Array(6).fill('verification-error')
    )

    await input.setProps({ describedBy: undefined })
    expect(input.findAll('input').map((digit) => digit.attributes('aria-describedby'))).toEqual(
      Array(6).fill(undefined)
    )
  })

  it('clears an invalid replacement from both the visible digit and the form value', async () => {
    const input = render('123456')
    const digit = input.findAll('input')[2]!
    await digit.setValue('x')

    expect(digit.element.value).toBe('')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['12456'])
    expect(input.emitted('complete')).toBeUndefined()
  })

  it.each([
    { inserted: '9', expected: ['1', '2', '9', '4', '5', '6'], code: '129456' },
    { inserted: 'x', expected: ['1', '2', '', '4', '5', '6'], code: '12456' },
  ])('replaces only the current digit for a single inserted $inserted', async (options) => {
    const input = render('123456')
    const digits = input.findAll('input')
    const current = digits[2]!.element
    current.value = '3' + options.inserted
    current.dispatchEvent(
      new InputEvent('input', { bubbles: true, data: options.inserted, inputType: 'insertText' })
    )
    await input.vm.$nextTick()
    expect(digits.map((digit) => digit.element.value)).toEqual(options.expected)
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual([options.code])
  })

  it.each([true, false])(
    'waits for composition commit before updating, completing or advancing (isComposing=%s)',
    async (isComposing) => {
      const input = render('123456')
      const digits = input.findAll('input')
      const current = digits[0]!.element
      current.focus()
      await input.vm.$nextTick()

      current.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      current.value = '9'
      current.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          data: '9',
          inputType: 'insertCompositionText',
          isComposing,
        })
      )
      await input.vm.$nextTick()

      expect(input.emitted('complete')).toBeUndefined()
      expect(input.emitted('update:modelValue')).toBeUndefined()
      expect(document.activeElement).toBe(current)
      expect(current.value).toBe('9')

      current.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '9' }))
      await input.vm.$nextTick()

      expect(digits.map((digit) => digit.element.value)).toEqual(['9', '2', '3', '4', '5', '6'])
      expect(input.emitted('update:modelValue')).toEqual([['923456']])
      expect(input.emitted('complete')).toEqual([['923456']])
      expect(document.activeElement).toBe(digits[1]!.element)
    }
  )

  it.each([
    { value: 'x', expected: ['', '2', '3', '4', '5', '6'], code: '23456', focusIndex: 0 },
    { value: '98 76-54', expected: ['9', '8', '7', '6', '5', '4'], code: '987654', focusIndex: 5 },
  ])('normalizes the committed composition value $value', async (options) => {
    const input = render('123456')
    const digits = input.findAll('input')
    const current = digits[0]!.element
    current.focus()
    await input.vm.$nextTick()

    current.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    current.value = options.value
    current.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertCompositionText',
        isComposing: true,
      })
    )
    current.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, data: options.value })
    )
    await input.vm.$nextTick()

    expect(digits.map((digit) => digit.element.value)).toEqual(options.expected)
    expect(input.emitted('update:modelValue')).toEqual([[options.code]])
    expect(input.emitted('complete') ?? []).toEqual(
      options.code.length === 6 ? [[options.code]] : []
    )
    expect(document.activeElement).toBe(digits[options.focusIndex]!.element)
  })

  it.each([
    { name: 'Alt+Left', key: 'ArrowLeft', altKey: true },
    { name: 'Alt+Right', key: 'ArrowRight', altKey: true },
    { name: 'Ctrl+Left', key: 'ArrowLeft', ctrlKey: true },
    { name: 'Meta+Right', key: 'ArrowRight', metaKey: true },
    { name: 'Shift+Left', key: 'ArrowLeft', shiftKey: true },
    { name: 'Ctrl+Backspace', key: 'Backspace', ctrlKey: true },
    { name: 'Shift+Backspace', key: 'Backspace', shiftKey: true },
    { name: 'composition', key: 'Backspace', isComposing: true },
    { name: 'legacy composition', key: 'ArrowLeft', keyCode: 229 },
    { name: 'handled event', key: 'ArrowRight', prevented: true },
  ])('leaves $name to the browser or input method', async (options) => {
    const input = render('1234')
    const digits = input.findAll('input')
    const current = digits[4]!.element
    current.focus()
    const event = new KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true })
    const prevented = 'prevented' in options
    if (prevented) event.preventDefault()
    current.dispatchEvent(event)
    await input.vm.$nextTick()

    expect(document.activeElement).toBe(current)
    expect(event.defaultPrevented).toBe(prevented)
    expect(digits.map((digit) => digit.element.value)).toEqual(['1', '2', '3', '4', '', ''])
    expect(input.emitted('update:modelValue')).toBeUndefined()
  })

  it('moves between digits with plain arrows and clears the previous digit with Backspace', async () => {
    const input = render('1234')
    const digits = input.findAll('input')
    digits[4]!.element.focus()

    await digits[4]!.trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(digits[3]!.element)
    await digits[3]!.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(digits[4]!.element)
    await digits[4]!.trigger('keydown', { key: 'Backspace' })
    expect(document.activeElement).toBe(digits[3]!.element)
    expect(digits[3]!.element.value).toBe('')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['123'])
  })

  it('updates incomplete values and completes only after the final digit', async () => {
    const input = render()
    const digits = input.findAll('input')
    await digits[0]!.setValue('1')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['1'])
    expect(document.activeElement).toBe(digits[1]!.element)
    expect(input.emitted('complete')).toBeUndefined()

    for (let i = 1; i < digits.length; i++) await digits[i]!.setValue(String(i + 1))
    expect(input.emitted('complete')).toEqual([['123456']])
    await digits[5]!.setValue('')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['12345'])
    expect(input.emitted('complete')).toHaveLength(1)
  })

  it.each([0, 5])('fills the entire code received through input at digit %s', async (index) => {
    const input = render()
    const digits = input.findAll('input')
    await digits[index]!.setValue('123456')

    expect(digits.map((digit) => digit.element.value)).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['123456'])
    expect(input.emitted('complete')).toEqual([['123456']])
    expect(document.activeElement).toBe(digits[5]!.element)
  })

  it('normalizes an autofilled code to the configured length', async () => {
    const input = render()
    await input.setProps({ length: 4 })
    await input.get('input').setValue('98 76-54')

    expect(input.findAll('input').map((digit) => digit.element.value)).toEqual(['9', '8', '7', '6'])
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['9876'])
    expect(input.emitted('complete')).toEqual([['9876']])
  })

  it('moves to the next empty digit after a partial autofill without completing', async () => {
    const input = render('987654')
    await input.get('input').setValue('12')
    const digits = input.findAll('input')

    expect(digits.map((digit) => digit.element.value)).toEqual(['1', '2', '', '', '', ''])
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['12'])
    expect(input.emitted('complete')).toBeUndefined()
    expect(document.activeElement).toBe(digits[2]!.element)
  })

  it('keeps replacement input when an earlier error reset is pending', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    await input.setProps({ error: true })
    await vi.advanceTimersByTimeAsync(200)
    await input.findAll('input')[0]!.setValue('9')
    await vi.advanceTimersByTimeAsync(600)

    expect(
      input
        .findAll('input')
        .map((digit) => digit.element.value)
        .join('')
    ).toBe('923456')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['923456'])
  })

  it.each([
    { name: 'composition start', isComposing: undefined },
    { name: 'composing input flag', isComposing: true },
    { name: 'element composition state', isComposing: false },
  ])('preserves a correction from $name while an error reset is pending', async (options) => {
    vi.useFakeTimers()
    const input = render('123456')
    const digits = input.findAll('input')
    const current = digits[2]!.element
    current.focus()
    await input.vm.$nextTick()
    await input.setProps({ error: true })
    await vi.advanceTimersByTimeAsync(200)

    current.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    if (options.isComposing !== undefined) {
      current.value = '9'
      current.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          data: '9',
          inputType: 'insertCompositionText',
          isComposing: options.isComposing,
        })
      )
    }
    await input.vm.$nextTick()
    await vi.advanceTimersByTimeAsync(600)

    expect(document.activeElement).toBe(current)
    expect(digits.map((digit) => digit.element.value)).toEqual([
      '1',
      '2',
      options.isComposing === undefined ? '3' : '9',
      '4',
      '5',
      '6',
    ])
    expect(input.emitted('update:modelValue')).toBeUndefined()
    expect(input.emitted('complete')).toBeUndefined()

    current.value = '9'
    current.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '9' }))
    await input.vm.$nextTick()

    expect(digits.map((digit) => digit.element.value)).toEqual(['1', '2', '9', '4', '5', '6'])
    expect(input.emitted('update:modelValue')).toEqual([['129456']])
    expect(input.emitted('complete')).toEqual([['129456']])
    expect(document.activeElement).toBe(digits[3]!.element)
  })

  it('cancels an error reset when the error is cleared', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    await input.setProps({ error: true })
    await input.setProps({ error: false })
    await vi.advanceTimersByTimeAsync(600)

    expect(
      input
        .findAll('input')
        .map((digit) => digit.element.value)
        .join('')
    ).toBe('123456')
    expect(input.emitted('update:modelValue')).toBeUndefined()
  })

  it('does not erase a replacement received from the parent during an error reset', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    await input.setProps({ error: true })
    await vi.advanceTimersByTimeAsync(200)
    await input.setProps({ modelValue: '987654' })
    await vi.advanceTimersByTimeAsync(600)
    expect(
      input
        .findAll('input')
        .map((digit) => digit.element.value)
        .join('')
    ).toBe('987654')
    expect(input.emitted('update:modelValue')).toBeUndefined()
  })

  it('keeps a pasted replacement and emits its normalized complete value', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    await input.setProps({ error: true })
    await input.get('input').trigger('paste', {
      clipboardData: { getData: () => '98 76-54' },
    })
    await vi.advanceTimersByTimeAsync(600)

    expect(
      input
        .findAll('input')
        .map((digit) => digit.element.value)
        .join('')
    ).toBe('987654')
    expect(input.emitted('complete')).toEqual([['987654']])
  })

  it('preserves a keyboard correction while an error reset is pending', async () => {
    vi.useFakeTimers()
    const input = render('12345')
    await input.setProps({ error: true })
    const digits = input.findAll('input')
    await digits[5]!.trigger('keydown', { key: 'Backspace' })
    await vi.advanceTimersByTimeAsync(600)

    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['1234'])
    expect(digits[0]!.element.value).toBe('1')
    expect(document.activeElement).toBe(digits[4]!.element)
  })

  it('clears the digits after an unchanged error', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    await input.setProps({ error: true })
    await vi.advanceTimersByTimeAsync(600)
    expect(input.findAll('input').every((digit) => digit.element.value === '')).toBe(true)
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual([''])
  })

  it.each(['before reset', 'before the focus tick'])(
    'preserves focus moved outside %s',
    async (timing) => {
      vi.useFakeTimers()
      const input = render('123456')
      const outside = document.createElement('input')
      document.body.append(outside)
      try {
        input.findAll('input')[5]!.element.focus()
        await input.setProps({ error: true })
        if (timing === 'before reset') outside.focus()
        vi.advanceTimersByTime(600)
        if (timing === 'before the focus tick') outside.focus()
        await input.vm.$nextTick()

        expect(input.findAll('input').every((digit) => digit.element.value === '')).toBe(true)
        expect(input.emitted('update:modelValue')?.at(-1)).toEqual([''])
        expect(document.activeElement).toBe(outside)
      } finally {
        outside.remove()
      }
    }
  )

  it('returns to the first digit after an error while focus remains in the code', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    input.findAll('input')[5]!.element.focus()
    await input.setProps({ error: true })
    await vi.advanceTimersByTimeAsync(600)

    expect(document.activeElement).toBe(input.get('input').element)
    expect(input.findAll('input').every((digit) => digit.element.value === '')).toBe(true)
  })

  it('restores keyboard entry after verification disables the focused digit and fails', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    const lastDigit = input.findAll('input')[5]!.element
    lastDigit.focus()
    await input.setProps({ disabled: true })
    // Browsers blur disabled inputs; the DOM test environment keeps them focused.
    lastDigit.blur()
    expect(document.activeElement).toBe(document.body)

    await input.setProps({ disabled: false, error: true })
    await vi.advanceTimersByTimeAsync(600)

    expect(document.activeElement).toBe(input.get('input').element)
    expect(input.findAll('input').every((digit) => digit.element.value === '')).toBe(true)
    await input.get('input').setValue('9')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['9'])
  })

  it.each(['before enabling', 'before the focus tick'])(
    'does not reclaim verification focus moved outside %s',
    async (timing) => {
      const input = render('123456')
      const outside = document.createElement('button')
      document.body.append(outside)
      try {
        const lastDigit = input.findAll('input')[5]!.element
        lastDigit.focus()
        await input.setProps({ disabled: true })
        lastDigit.blur()
        if (timing === 'before enabling') outside.focus()
        input.vm.$watch(
          () => input.props('disabled'),
          (disabled) => {
            if (!disabled && timing === 'before the focus tick') outside.focus()
          },
          { flush: 'post' }
        )
        await input.setProps({ disabled: false })
        await input.vm.$nextTick()

        expect(document.activeElement).toBe(outside)
      } finally {
        outside.remove()
      }
    }
  )

  it('does not claim focus when the code was not focused before verification', async () => {
    const input = render('123456')
    await input.setProps({ disabled: true })
    await input.setProps({ disabled: false })
    await input.vm.$nextTick()

    expect(document.activeElement).toBe(document.body)
  })

  it('restores the previous digit when verification ends without an error', async () => {
    const input = render('123456')
    const current = input.findAll('input')[2]!.element
    current.focus()
    await input.setProps({ disabled: true })
    current.blur()
    await input.setProps({ disabled: false })
    await input.vm.$nextTick()

    expect(document.activeElement).toBe(current)
    expect(current.value).toBe('3')
  })

  it('removes a pending error reset on unmount', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    await input.setProps({ error: true })
    input.unmount()
    wrapper = undefined
    expect(vi.getTimerCount()).toBe(0)
  })
})
