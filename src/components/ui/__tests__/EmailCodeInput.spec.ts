import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import EmailCodeInput from '../EmailCodeInput.vue'

let wrapper: VueWrapper | undefined

function render(code = '') {
  wrapper = mount(EmailCodeInput, {
    attachTo: document.body,
    props: {
      modelValue: code,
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
  it('clears an invalid replacement from both the visible digit and the form value', async () => {
    const input = render('123456')
    const digit = input.findAll('input')[2]!
    await digit.setValue('x')

    expect(digit.element.value).toBe('')
    expect(input.emitted('update:modelValue')?.at(-1)).toEqual(['12456'])
    expect(input.emitted('complete')).toBeUndefined()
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

  it('removes a pending error reset on unmount', async () => {
    vi.useFakeTimers()
    const input = render('123456')
    await input.setProps({ error: true })
    input.unmount()
    wrapper = undefined
    expect(vi.getTimerCount()).toBe(0)
  })
})
