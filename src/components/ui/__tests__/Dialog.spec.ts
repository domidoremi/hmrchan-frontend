import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import Dialog from '../Dialog.vue'

enableAutoUnmount(afterEach)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: {
        close: 'Close',
      },
    },
  },
})

function createWrapper(props: Record<string, unknown>, content = '') {
  return mount(Dialog, {
    attachTo: document.body,
    props,
    slots: { default: content },
    global: {
      plugins: [i18n],
      stubs: {
        teleport: true,
        transition: false,
        AnimatedIcon: {
          template: '<span aria-hidden="true" />',
        },
      },
    },
  })
}

function dispatchTouchEvent(
  target: Element,
  type: string,
  touches: Array<{ clientX: number; clientY: number }>
) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', { value: touches })
  target.dispatchEvent(event)
}

async function flushAnimationFrame() {
  await vi.runAllTimersAsync()
}

describe('Dialog', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      return window.setTimeout(() => cb(performance.now()), 16)
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      clearTimeout(id)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('renders description-only header when close button is hidden', async () => {
    const wrapper = createWrapper({
      isOpen: true,
      description: 'Dialog description',
      showClose: false,
    })

    await flushAnimationFrame()

    expect(wrapper.find('.ui-dialog__header').exists()).toBe(true)
    expect(wrapper.find('.ui-dialog__description').text()).toBe('Dialog description')
    expect(wrapper.find('.ui-dialog').attributes('aria-labelledby')).toBeUndefined()
    expect(wrapper.find('.ui-dialog').attributes('aria-describedby')).toContain('description')
  })

  it('activates focus trap for initially open dialogs and closes on Escape', async () => {
    const wrapper = createWrapper({
      isOpen: true,
      title: 'Dialog title',
      closeOnEscape: true,
      showClose: false,
    })

    await flushAnimationFrame()

    const dialog = wrapper.find('.ui-dialog')
    expect(dialog.exists()).toBe(true)
    expect(document.activeElement).toBe(dialog.element)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(wrapper.emitted('close')).toBeTruthy()
    expect(wrapper.emitted('update:isOpen')?.[0]).toEqual([false])
  })

  it('keeps focus in the top dialog and returns it to each opener in order', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const outer = createWrapper({ isOpen: true }, '<button>Open details</button>')
    await flushAnimationFrame()
    const details = outer.get<HTMLButtonElement>('.ui-dialog__content button').element
    details.focus()
    const inner = createWrapper({ isOpen: true })
    await vi.advanceTimersByTimeAsync(32)
    expect(document.activeElement).toBe(inner.get('.ui-dialog__close').element)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(inner.emitted('close')).toHaveLength(1)
    expect(outer.emitted('close')).toBeUndefined()
    await inner.setProps({ isOpen: false })
    await flushAnimationFrame()
    expect(document.activeElement).toBe(details)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(outer.emitted('close')).toHaveLength(1)
    await outer.setProps({ isOpen: false })
    await flushAnimationFrame()
    expect(document.activeElement).toBe(opener)
  })

  it('does not pass Tab or a disabled Escape down to a covered dialog', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.parentElement
    })
    const outer = createWrapper({ isOpen: true })
    await flushAnimationFrame()
    const inner = createWrapper({ isOpen: true, closeOnEscape: false }, '<input>')
    await vi.advanceTimersByTimeAsync(16)

    const tab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
    document.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(outer.emitted('close')).toBeUndefined()
    expect(inner.emitted('close')).toBeUndefined()
  })

  it('retains the page opener when the covered dialog unmounts first', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const outer = createWrapper({ isOpen: true })
    await flushAnimationFrame()
    const inner = createWrapper({ isOpen: true })
    await vi.advanceTimersByTimeAsync(16)

    outer.unmount()
    await flushAnimationFrame()
    expect(document.activeElement).toBe(inner.get('.ui-dialog__close').element)
    inner.unmount()
    await flushAnimationFrame()
    expect(document.activeElement).toBe(opener)
  })

  it('focuses the remaining dialog when both open before the same animation frame', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const outer = createWrapper({ isOpen: true })
    const inner = createWrapper({ isOpen: true })
    await flushAnimationFrame()
    expect(document.activeElement).toBe(inner.get('.ui-dialog__close').element)

    inner.unmount()
    await flushAnimationFrame()
    expect(document.activeElement).toBe(outer.get('.ui-dialog__close').element)
    outer.unmount()
    await flushAnimationFrame()
    expect(document.activeElement).toBe(opener)
  })

  it('clears the drag state when a touch gesture is cancelled', async () => {
    const wrapper = createWrapper({ isOpen: true })
    const dialog = wrapper.get('.ui-dialog')
    const point = (clientY: number) => [{ clientX: 20, clientY }]

    dispatchTouchEvent(dialog.element, 'touchstart', point(100))
    dispatchTouchEvent(dialog.element, 'touchmove', point(110))
    dispatchTouchEvent(dialog.element, 'touchmove', point(140))
    await wrapper.vm.$nextTick()

    expect(dialog.attributes('style')).toContain('translateY(40px)')

    dispatchTouchEvent(dialog.element, 'touchcancel', [])
    await wrapper.vm.$nextTick()

    expect(dialog.attributes('style')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('update:isOpen')).toBeUndefined()
  })

  it.each([false, true])(
    'uses the current closeOnEscape value after it changes from %s',
    async (initialValue) => {
      const wrapper = createWrapper({
        isOpen: true,
        closeOnEscape: initialValue,
      })
      await flushAnimationFrame()
      await wrapper.setProps({ closeOnEscape: !initialValue })

      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      document.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(!initialValue)
      expect(wrapper.emitted('close')?.length ?? 0).toBe(initialValue ? 0 : 1)
      expect(wrapper.emitted('update:isOpen') ?? []).toEqual(initialValue ? [] : [[false]])
    }
  )

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'keeps Escape in the input method while composing (%j)',
    async (composition) => {
      const wrapper = createWrapper({ isOpen: true }, '<textarea aria-label="Description" />')
      await flushAnimationFrame()
      const input = wrapper.get<HTMLTextAreaElement>('textarea').element
      input.focus()

      const event = new KeyboardEvent('keydown', {
        ...composition,
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      input.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(false)
      expect(wrapper.emitted('close')).toBeUndefined()
      expect(document.activeElement).toBe(input)

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(wrapper.emitted('close')).toHaveLength(1)
    }
  )
})
