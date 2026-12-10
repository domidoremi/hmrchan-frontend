import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import EmailCodeInput from '../EmailCodeInput.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.useRealTimers())

function mountInput(initialCode = '') {
  const code = ref(initialCode)
  const error = ref(false)
  const complete = vi.fn()
  const host = mount(
    defineComponent({
      components: { EmailCodeInput },
      setup: () => ({ code, error, complete }),
      template: '<EmailCodeInput v-model="code" :error="error" @complete="complete" />',
    }),
    { global: { mocks: { $t: (key: string) => key } } }
  )
  return { code, error, complete, input: host.getComponent(EmailCodeInput) }
}

describe('EmailCodeInput model synchronization', () => {
  it('clears a replaced non-numeric digit from the model as well as the visible input', async () => {
    const { input, code, complete } = mountInput('123456')
    await input.get('input').setValue('x')

    expect((input.get('input').element as HTMLInputElement).value).toBe('')
    expect(code.value).toBe('23456')
    expect(complete).not.toHaveBeenCalled()
  })

  it('publishes partial input and deletion without emitting completion', async () => {
    const { input, code, complete } = mountInput()
    const digits = input.findAll('input')
    await digits[0]!.setValue('1')
    await digits[1]!.setValue('2')
    expect(code.value).toBe('12')

    await digits[2]!.trigger('keydown', { key: 'Backspace' })
    expect(code.value).toBe('1')
    expect((digits[1]!.element as HTMLInputElement).value).toBe('')
    expect(complete).not.toHaveBeenCalled()
  })

  it('publishes a pasted code before notifying completion', async () => {
    const { input, code, complete } = mountInput()
    const completedModels: string[] = []
    complete.mockImplementation(() => completedModels.push(code.value))
    await input.get('input').trigger('paste', {
      clipboardData: { getData: () => '123 456' },
    })

    expect(code.value).toBe('123456')
    expect(complete).toHaveBeenCalledExactlyOnceWith('123456')
    expect(completedModels).toEqual(['123456'])
  })

  it('clears the parent model when the error reset clears the displayed digits', async () => {
    vi.useFakeTimers()
    const { input, code, error } = mountInput('123456')
    error.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(600)

    expect(code.value).toBe('')
    expect(input.findAll('input').every((node) => node.element.value === '')).toBe(true)
  })

  it.each(['input', 'paste', 'backspace'] as const)(
    'keeps a correction made by %s when the previous error reset expires',
    async (method) => {
      vi.useFakeTimers()
      const { input, code, error } = mountInput(method === 'backspace' ? '12345' : '123456')
      error.value = true
      await nextTick()
      await vi.advanceTimersByTimeAsync(100)
      if (method === 'input') await input.get('input').setValue('9')
      else if (method === 'backspace') {
        await input.findAll('input')[5]!.trigger('keydown', { key: 'Backspace' })
      } else {
        await input.get('input').trigger('paste', {
          clipboardData: { getData: () => '654321' },
        })
      }
      await vi.advanceTimersByTimeAsync(600)

      const expected = method === 'input' ? '923456' : method === 'paste' ? '654321' : '1234'
      expect(code.value).toBe(expected)
      expect(
        input
          .findAll('input')
          .map((node) => node.element.value)
          .join('')
      ).toBe(expected)
    }
  )

  it('cancels the pending error reset when the error is cleared', async () => {
    vi.useFakeTimers()
    const { input, code, error } = mountInput('123456')
    error.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(100)
    error.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(600)

    expect(code.value).toBe('123456')
    expect(
      input
        .findAll('input')
        .map((node) => node.element.value)
        .join('')
    ).toBe('123456')
  })

  it('keeps an externally replaced code after the old error timer expires', async () => {
    vi.useFakeTimers()
    const { input, code, error } = mountInput('123456')
    error.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(100)
    code.value = '654321'
    await nextTick()
    await vi.advanceTimersByTimeAsync(600)

    expect(code.value).toBe('654321')
    expect(
      input
        .findAll('input')
        .map((node) => node.element.value)
        .join('')
    ).toBe('654321')
  })
})
