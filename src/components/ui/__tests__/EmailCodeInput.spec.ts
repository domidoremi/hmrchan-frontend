import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import EmailCodeInput from '../EmailCodeInput.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.useRealTimers())

function mountInput(initialCode = '', attachTo?: HTMLElement) {
  const code = ref(initialCode)
  const error = ref(false)
  const complete = vi.fn()
  const host = mount(
    defineComponent({
      components: { EmailCodeInput },
      setup: () => ({ code, error, complete }),
      template:
        '<EmailCodeInput v-model="code" :error="error" @complete="complete" /><button type="button">Resend code</button>',
    }),
    { ...(attachTo ? { attachTo } : {}), global: { mocks: { $t: (key: string) => key } } }
  )
  return { host, code, error, complete, input: host.getComponent(EmailCodeInput) }
}

describe('EmailCodeInput model synchronization', () => {
  it('resizes the visible code and model together when the requested length changes', async () => {
    const code = ref('123456')
    const length = ref(6)
    const host = mount(
      defineComponent({
        components: { EmailCodeInput },
        setup: () => ({ code, length }),
        template: '<EmailCodeInput v-model="code" :length="length" />',
      }),
      { global: { mocks: { $t: (key: string) => key } } }
    )
    length.value = 4
    await nextTick()
    expect(host.findAll('input')).toHaveLength(4)
    expect(code.value).toBe('1234')
    length.value = 6
    await nextTick()
    expect(host.findAll('input').map(({ element }) => element.value)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '',
      '',
    ])
    expect(code.value).toBe('1234')
  })

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const)(
    'leaves modified editing keys alone with %s',
    async (modifier) => {
      const { input, code } = mountInput('12345', document.body)
      const digit = input.findAll('input')[5]!
      digit.element.focus()
      const event = new KeyboardEvent('keydown', {
        key: 'Backspace',
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      })
      digit.element.dispatchEvent(event)
      await nextTick()
      expect(event.defaultPrevented).toBe(false)
      expect(code.value).toBe('12345')
      expect(document.activeElement).toBe(digit.element)
    }
  )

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

  it.each([0, 3])(
    'distributes a full code autofilled into input %i before completion',
    async (index) => {
      const { input, code, complete } = mountInput()
      const completedModels: string[] = []
      complete.mockImplementation(() => completedModels.push(code.value))
      await input.findAll('input')[index]!.setValue('123456')

      expect(code.value).toBe('123456')
      expect(input.findAll('input').map((node) => node.element.value)).toEqual([
        '1',
        '2',
        '3',
        '4',
        '5',
        '6',
      ])
      expect(input.findAll('input')[index]!.attributes('maxlength')).toBe('6')
      expect(complete).toHaveBeenCalledExactlyOnceWith('123456')
      expect(completedModels).toEqual(['123456'])
    }
  )

  it('keeps a partial multi-digit input available without completing the code', async () => {
    const { input, code, complete } = mountInput()
    await input.get('input').setValue('12')

    expect(code.value).toBe('12')
    expect(input.findAll('input').map((node) => node.element.value)).toEqual([
      '1',
      '2',
      '',
      '',
      '',
      '',
    ])
    expect(complete).not.toHaveBeenCalled()
  })

  describe.each([
    { index: 3, expectedCode: '123956', nextIndex: 4 },
    { index: 5, expectedCode: '123459', nextIndex: 5 },
  ])('typing a new digit in input $index', ({ index, expectedCode, nextIndex }) => {
    it.each([
      { position: 'before the existing digit', start: 0, end: 0 },
      { position: 'after the existing digit', start: 1, end: 1 },
      { position: 'over the selected digit', start: 0, end: 1 },
    ])(
      'uses the new character $position and preserves the other digits',
      async ({ start, end }) => {
        const { input, code, complete } = mountInput('123456', document.body)
        const completedModels: string[] = []
        complete.mockImplementation(() => completedModels.push(code.value))
        const fields = input.findAll('input')
        const field = fields[index]!.element
        field.focus()
        await nextTick()
        field.setRangeText('9', start, end, 'end')
        field.dispatchEvent(
          new InputEvent('input', { data: '9', inputType: 'insertText', bubbles: true })
        )
        await nextTick()

        expect(code.value).toBe(expectedCode)
        expect(field.value).toBe('9')
        expect(fields.map((node) => node.element.value)).toEqual(expectedCode.split(''))
        expect(complete).toHaveBeenCalledExactlyOnceWith(expectedCode)
        expect(completedModels).toEqual([expectedCode])
        expect(document.activeElement).toBe(fields[nextIndex]!.element)
      }
    )
  })

  it('clears a non-numeric character inserted before an existing digit without completing', async () => {
    const { input, code, complete } = mountInput('123456', document.body)
    const fields = input.findAll('input')
    const field = fields[3]!.element
    field.focus()
    await nextTick()
    field.setRangeText('x', 0, 0, 'end')
    field.dispatchEvent(
      new InputEvent('input', { data: 'x', inputType: 'insertText', bubbles: true })
    )
    await nextTick()

    expect(code.value).toBe('12356')
    expect(fields.map((node) => node.element.value)).toEqual(['1', '2', '3', '', '5', '6'])
    expect(complete).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
  })

  it.each(['compositionend', 'change'] as const)(
    'waits for %s before completing a code entered with an input method',
    async (confirmation) => {
      const { input, code, complete } = mountInput('123456', document.body)
      const digit = input.get('input')
      digit.element.focus()
      await digit.trigger('compositionstart')
      digit.element.value = '9'
      digit.element.dispatchEvent(
        new InputEvent('input', {
          data: '9',
          inputType: 'insertCompositionText',
          isComposing: true,
          bubbles: true,
        })
      )
      await nextTick()

      expect(code.value).toBe('123456')
      expect(complete).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(digit.element)

      await digit.trigger(confirmation)

      expect(code.value).toBe('923456')
      expect(complete).toHaveBeenCalledExactlyOnceWith('923456')
      expect(document.activeElement).toBe(input.findAll('input')[1]!.element)
    }
  )

  describe.each([
    { key: 'Backspace', index: 5 },
    { key: 'ArrowLeft', index: 5 },
    { key: 'ArrowRight', index: 0 },
  ])('while confirming an input method with $key', ({ key, index }) => {
    it.each([{ isComposing: true }, { keyCode: 229 }])(
      'preserves the digits and focus for %j',
      async (composition) => {
        const { input, code, complete } = mountInput('12345', document.body)
        const digit = input.findAll('input')[index]!
        digit.element.focus()

        const event = new KeyboardEvent('keydown', {
          key,
          ...composition,
          bubbles: true,
          cancelable: true,
        })
        digit.element.dispatchEvent(event)
        await nextTick()

        expect(code.value).toBe('12345')
        expect(document.activeElement).toBe(digit.element)
        expect(event.defaultPrevented).toBe(false)
        expect(complete).not.toHaveBeenCalled()
      }
    )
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

  it.each(['another digit', 'resend', 'the page'] as const)(
    'respects focus moved to %s before the delayed error reset',
    async (destination) => {
      vi.useFakeTimers()
      const { host, input, code, error } = mountInput('123456', document.body)
      const first = input.get('input').element
      first.focus()
      error.value = true
      await nextTick()
      await vi.advanceTimersByTimeAsync(100)
      const target =
        destination === 'another digit'
          ? input.findAll('input')[5]!.element
          : destination === 'resend'
            ? host.get('button').element
            : document.body
      if (target === document.body) first.blur()
      else target.focus()
      expect(document.activeElement).toBe(target)

      await vi.advanceTimersByTimeAsync(500)

      expect(code.value).toBe('')
      expect(input.findAll('input').every((node) => node.element.value === '')).toBe(true)
      expect(document.activeElement).toBe(destination === 'resend' ? target : first)
    }
  )

  it('focuses the first digit when reset is explicitly requested', async () => {
    const { host, input, code } = mountInput('123456', document.body)
    host.get('button').element.focus()

    input.vm.reset()
    await nextTick()

    expect(code.value).toBe('')
    expect(document.activeElement).toBe(input.get('input').element)
  })

  it.each([
    ['input', '923456'],
    ['autofill', '987654'],
    ['paste', '654321'],
    ['backspace', '1234'],
  ] as const)(
    'keeps a correction made by %s when the previous error reset expires',
    async (method, expected) => {
      vi.useFakeTimers()
      const { input, code, error } = mountInput(method === 'backspace' ? '12345' : '123456')
      error.value = true
      await nextTick()
      await vi.advanceTimersByTimeAsync(100)
      if (method === 'input') await input.get('input').setValue('9')
      else if (method === 'autofill') await input.get('input').setValue('987654')
      else if (method === 'backspace') {
        await input.findAll('input')[5]!.trigger('keydown', { key: 'Backspace' })
      } else {
        await input.get('input').trigger('paste', {
          clipboardData: { getData: () => '654321' },
        })
      }
      await vi.advanceTimersByTimeAsync(600)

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
