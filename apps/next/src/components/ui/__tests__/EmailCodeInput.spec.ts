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
})
