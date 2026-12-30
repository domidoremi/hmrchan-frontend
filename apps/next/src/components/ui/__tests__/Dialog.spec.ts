import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref, type Component } from 'vue'
import { createI18n } from 'vue-i18n'
import ConfirmDialog from '../ConfirmDialog.vue'
import Dialog from '../Dialog.vue'

enableAutoUnmount(afterEach)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: {
        close: 'Close',
        confirm: 'Confirm',
        cancel: 'Cancel',
      },
    },
  },
})

function createWrapper(props: Record<string, unknown>, content = '', { teleport = false } = {}) {
  return mount(Dialog, {
    attachTo: document.body,
    props,
    slots: { default: content },
    global: {
      plugins: [i18n],
      stubs: {
        teleport: !teleport,
        transition: false,
        AnimatedIcon: {
          template: '<span aria-hidden="true" />',
        },
      },
    },
  })
}

function createConfirmWrapper(props: Record<string, unknown> = {}, { teleport = false } = {}) {
  return mount(ConfirmDialog, {
    attachTo: document.body,
    props: { isOpen: true, message: 'Delete item?', ...props },
    global: {
      plugins: [i18n],
      stubs: { teleport: !teleport, transition: false, AnimatedIcon: true },
    },
  })
}

function createKeptAliveWrapper(component: Component, props: Record<string, unknown>) {
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body)
  const active = ref(true)
  const isOpen = ref(true)
  const updateOpen = vi.fn()
  const dismiss = vi.fn()
  const Page = defineComponent({
    setup: () => () =>
      h(component, {
        ...props,
        isOpen: isOpen.value,
        'onUpdate:isOpen': updateOpen,
        ...(component === Dialog ? { onClose: dismiss } : { onCancel: dismiss }),
      }),
  })
  const wrapper = mount(
    defineComponent({
      setup: () => () => h(KeepAlive, null, { default: () => (active.value ? h(Page) : null) }),
    }),
    {
      attachTo: document.body,
      global: {
        plugins: [i18n],
        stubs: { teleport: false, transition: false, AnimatedIcon: true },
      },
    }
  )
  return { wrapper, active, isOpen, updateOpen, dismiss }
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

function dispatchPointerEvent(target: Element, type: string) {
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0 })
  )
}

function dispatchClick(target: Element, detail = 1) {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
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
    expect(wrapper.find('.ui-dialog').attributes('data-lenis-prevent')).toBeDefined()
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

  it.each([
    { start: '.ui-dialog__content', end: '.ui-dialog-overlay' },
    { start: '.ui-dialog-overlay', end: '.ui-dialog__content' },
  ])('keeps the dialog open for a pointer gesture from $start to $end', async ({ start, end }) => {
    const wrapper = createWrapper({ isOpen: true }, '<textarea>Unsaved notes</textarea>')
    await flushAnimationFrame()
    const overlay = wrapper.get('.ui-dialog-overlay')
    dispatchPointerEvent(wrapper.get(start).element, 'pointerdown')
    dispatchPointerEvent(wrapper.get(end).element, 'pointerup')
    // Uncaptured clicks target the common ancestor of the down and up targets.
    dispatchClick(overlay.element)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('update:isOpen')).toBeUndefined()

    dispatchPointerEvent(overlay.element, 'pointerdown')
    dispatchPointerEvent(overlay.element, 'pointerup')
    dispatchClick(overlay.element)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
  })

  it('preserves non-pointer backdrop activation and the closeOnOverlay option', async () => {
    const wrapper = createWrapper({ isOpen: true, closeOnOverlay: false })
    const overlay = wrapper.get('.ui-dialog-overlay')
    dispatchPointerEvent(overlay.element, 'pointerdown')
    dispatchPointerEvent(overlay.element, 'pointerup')
    dispatchClick(overlay.element)
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ closeOnOverlay: true })
    dispatchPointerEvent(wrapper.get('.ui-dialog__content').element, 'pointerdown')
    dispatchClick(overlay.element, 0)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('discards interrupted pointer gestures on cancellation and reopening', async () => {
    const wrapper = createWrapper({ isOpen: true })
    dispatchPointerEvent(wrapper.get('.ui-dialog__content').element, 'pointerdown')
    dispatchPointerEvent(wrapper.get('.ui-dialog-overlay').element, 'pointercancel')
    dispatchClick(wrapper.get('.ui-dialog-overlay').element)
    expect(wrapper.emitted('close')).toHaveLength(1)

    dispatchPointerEvent(wrapper.get('.ui-dialog__content').element, 'pointerdown')
    await wrapper.setProps({ isOpen: false })
    await wrapper.setProps({ isOpen: true })
    dispatchClick(wrapper.get('.ui-dialog-overlay').element)
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('only dismisses the inner teleported dialog for a complete backdrop click', async () => {
    const outer = createWrapper({ isOpen: true }, '<button>Open details</button>', {
      teleport: true,
    })
    await flushAnimationFrame()
    const inner = createWrapper({ isOpen: true }, '<textarea>Unsaved notes</textarea>', {
      teleport: true,
    })
    await flushAnimationFrame()
    const page = new DOMWrapper(document.body)
    const overlay = page.findAll('.ui-dialog-overlay')[1]!
    dispatchPointerEvent(overlay.get('.ui-dialog__content').element, 'pointerdown')
    dispatchPointerEvent(overlay.element, 'pointerup')
    dispatchClick(overlay.element)
    expect(inner.emitted('close')).toBeUndefined()
    expect(outer.emitted('close')).toBeUndefined()

    dispatchPointerEvent(overlay.element, 'pointerdown')
    dispatchPointerEvent(overlay.element, 'pointerup')
    dispatchClick(overlay.element)
    expect(inner.emitted('close')).toHaveLength(1)
    expect(outer.emitted('close')).toBeUndefined()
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

  it.each([
    { action: 'close', selector: '.ui-dialog__close' },
    { action: 'cancel', selector: '.confirm-dialog__btn:first-child' },
    { action: 'confirm', selector: '.confirm-dialog__btn:last-child' },
  ])(
    'prevents held Enter from triggering $action but allows a fresh press',
    async ({ action, selector }) => {
      vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body)
      const wrapper = action === 'close' ? createWrapper({ isOpen: true }) : createConfirmWrapper()
      await flushAnimationFrame()
      const button = wrapper.get<HTMLButtonElement>(selector).element
      if (action === 'confirm') button.focus()
      expect(document.activeElement).toBe(button)

      const pressEnter = (repeat: boolean) => {
        const event = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
          repeat,
        })
        // jsdom does not synthesize the native button click for an uncancelled Enter.
        if (button.dispatchEvent(event)) button.click()
      }
      pressEnter(true)
      expect(wrapper.emitted(action)).toBeUndefined()
      expect(wrapper.emitted('update:isOpen')).toBeUndefined()
      pressEnter(false)
      expect(wrapper.emitted(action)).toHaveLength(1)
      expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
    }
  )

  it.each([false, true])(
    'keeps the outer dialog focused on held Escape (opener disabled: %s)',
    async (disabled) => {
      vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body)
      const outer = createWrapper({ isOpen: true }, '<button>Delete item</button>')
      await flushAnimationFrame()
      const opener = outer.get<HTMLButtonElement>('.ui-dialog__content button').element
      opener.focus()
      const confirmation = createConfirmWrapper()
      await flushAnimationFrame()
      const pressEscape = (repeat: boolean) =>
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, repeat })
        )

      opener.disabled = disabled
      const expectedFocus = disabled ? outer.get('.ui-dialog__close').element : opener
      pressEscape(false)
      expect(confirmation.emitted('cancel')).toHaveLength(1)
      await confirmation.setProps({ isOpen: false })
      await flushAnimationFrame()
      expect(document.activeElement).toBe(expectedFocus)
      pressEscape(true)
      expect(outer.emitted('close')).toBeUndefined()
      expect(outer.emitted('update:isOpen')).toBeUndefined()
      expect(document.activeElement).toBe(expectedFocus)
      pressEscape(false)
      expect(outer.emitted('close')).toHaveLength(1)
    }
  )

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

  it('disables the departing slot and ignores extra close clicks until reopened', async () => {
    const wrapper = createWrapper({ isOpen: true }, '<button>Save</button>', { teleport: true })
    const page = new DOMWrapper(document.body)
    await wrapper.setProps({ isOpen: false })
    await page.get('.ui-dialog-overlay').trigger('click')
    await page.get('.ui-dialog__close').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('update:isOpen')).toBeUndefined()
    expect(page.get('.ui-dialog__content button').element.closest('[inert]')).toBeTruthy()

    await wrapper.setProps({ isOpen: true })
    expect(page.get('.ui-dialog__content button').element.closest('[inert]')).toBeNull()
    await page.get('.ui-dialog-overlay').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
  })

  it.each([
    { start: '.confirm-dialog__message', end: '.confirm-dialog-overlay' },
    { start: '.confirm-dialog-overlay', end: '.confirm-dialog__message' },
  ])(
    'keeps the confirmation open for a pointer gesture from $start to $end',
    async ({ start, end }) => {
      const confirmation = createConfirmWrapper()
      await flushAnimationFrame()
      const overlay = confirmation.get('.confirm-dialog-overlay')
      dispatchPointerEvent(confirmation.get(start).element, 'pointerdown')
      dispatchPointerEvent(confirmation.get(end).element, 'pointerup')
      dispatchClick(overlay.element)
      expect(confirmation.emitted('cancel')).toBeUndefined()
      expect(confirmation.emitted('update:isOpen')).toBeUndefined()

      dispatchPointerEvent(overlay.element, 'pointerdown')
      dispatchPointerEvent(overlay.element, 'pointerup')
      dispatchClick(overlay.element)
      expect(confirmation.emitted('cancel')).toHaveLength(1)
      expect(confirmation.emitted('update:isOpen')).toEqual([[false]])
    }
  )

  it.each([{ closeOnBackdrop: false }, { loading: true }])(
    'preserves confirmation backdrop guards for %j and non-pointer activation',
    async (props) => {
      const confirmation = createConfirmWrapper(props)
      const overlay = confirmation.get('.confirm-dialog-overlay')
      dispatchPointerEvent(overlay.element, 'pointerdown')
      dispatchPointerEvent(overlay.element, 'pointerup')
      dispatchClick(overlay.element)
      dispatchClick(overlay.element, 0)
      expect(confirmation.emitted('cancel')).toBeUndefined()
      expect(confirmation.emitted('update:isOpen')).toBeUndefined()

      await confirmation.setProps({ closeOnBackdrop: true, loading: false })
      dispatchPointerEvent(confirmation.get('.confirm-dialog__message').element, 'pointerdown')
      dispatchClick(overlay.element, 0)
      expect(confirmation.emitted('cancel')).toHaveLength(1)
      expect(confirmation.emitted('update:isOpen')).toEqual([[false]])
    }
  )

  it('discards interrupted confirmation pointer gestures on cancellation and reopening', async () => {
    const confirmation = createConfirmWrapper()
    dispatchPointerEvent(confirmation.get('.confirm-dialog__message').element, 'pointerdown')
    dispatchPointerEvent(confirmation.get('.confirm-dialog-overlay').element, 'pointercancel')
    dispatchClick(confirmation.get('.confirm-dialog-overlay').element)
    expect(confirmation.emitted('cancel')).toHaveLength(1)

    dispatchPointerEvent(confirmation.get('.confirm-dialog__message').element, 'pointerdown')
    await confirmation.setProps({ isOpen: false })
    await confirmation.setProps({ isOpen: true })
    dispatchClick(confirmation.get('.confirm-dialog-overlay').element)
    expect(confirmation.emitted('cancel')).toHaveLength(2)
    expect(confirmation.emitted('update:isOpen')).toEqual([[false], [false]])
  })

  it('only cancels the inner confirmation for a complete teleported backdrop click', async () => {
    const outer = createWrapper({ isOpen: true }, '<button>Delete</button>', { teleport: true })
    await flushAnimationFrame()
    const confirmation = createConfirmWrapper({}, { teleport: true })
    await flushAnimationFrame()
    const page = new DOMWrapper(document.body)
    const overlay = page.get('.confirm-dialog-overlay')
    dispatchPointerEvent(page.get('.confirm-dialog__message').element, 'pointerdown')
    dispatchPointerEvent(overlay.element, 'pointerup')
    dispatchClick(overlay.element)
    expect(confirmation.emitted('cancel')).toBeUndefined()
    expect(outer.emitted('close')).toBeUndefined()

    dispatchPointerEvent(overlay.element, 'pointerdown')
    dispatchPointerEvent(overlay.element, 'pointerup')
    dispatchClick(overlay.element)
    expect(confirmation.emitted('cancel')).toHaveLength(1)
    expect(confirmation.emitted('update:isOpen')).toEqual([[false]])
    expect(outer.emitted('close')).toBeUndefined()
  })

  it('keeps a fading confirmation from cancelling twice and returns focus to its opener', async () => {
    const outer = createWrapper({ isOpen: true }, '<button>Delete</button>')
    await flushAnimationFrame()
    const opener = outer.get<HTMLButtonElement>('.ui-dialog__content button').element
    opener.focus()
    const confirmation = mount(ConfirmDialog, {
      attachTo: document.body,
      props: { isOpen: true, message: 'Delete item?' },
      global: { plugins: [i18n], stubs: { transition: false, AnimatedIcon: true } },
    })
    const page = new DOMWrapper(document.body)
    await flushAnimationFrame()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await confirmation.setProps({ isOpen: false })
    await page.get('.confirm-dialog-overlay').trigger('click')
    expect(confirmation.emitted('cancel')).toHaveLength(1)
    expect(confirmation.emitted('update:isOpen')).toEqual([[false]])
    expect(page.get('.confirm-dialog').attributes('inert')).toBeDefined()
    await flushAnimationFrame()
    expect(document.activeElement).toBe(opener)

    await confirmation.setProps({ isOpen: true })
    expect(page.get('.confirm-dialog').attributes('inert')).toBeUndefined()
    await page.get('.confirm-dialog__btn:last-child').trigger('click')
    expect(confirmation.emitted('confirm')).toHaveLength(1)
  })

  it('keeps a scroll gesture in the content even after it reaches the top', async () => {
    const wrapper = createWrapper({ isOpen: true }, '<p>Long content</p>')
    const content = wrapper.get('.ui-dialog__content').element
    const target = wrapper.get('p').element
    content.scrollTop = 60
    dispatchTouchEvent(target, 'touchstart', [{ clientX: 20, clientY: 100 }])
    dispatchTouchEvent(target, 'touchmove', [{ clientX: 20, clientY: 120 }])
    content.scrollTop = 0
    dispatchTouchEvent(target, 'touchmove', [{ clientX: 20, clientY: 270 }])
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.ui-dialog').attributes('style')).toBeUndefined()
    dispatchTouchEvent(target, 'touchend', [])
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('update:isOpen')).toBeUndefined()
  })

  it.each(['textarea', 'input', 'select', 'button span'])(
    'leaves gestures starting on %s to the control',
    (selector) => {
      const wrapper = createWrapper(
        { isOpen: true },
        '<textarea></textarea><input><select></select><button><span>Save</span></button>'
      )
      const target = wrapper.get(selector).element
      dispatchTouchEvent(target, 'touchstart', [{ clientX: 20, clientY: 100 }])
      dispatchTouchEvent(target, 'touchmove', [{ clientX: 20, clientY: 120 }])
      dispatchTouchEvent(target, 'touchmove', [{ clientX: 20, clientY: 270 }])
      dispatchTouchEvent(target, 'touchend', [])
      expect(wrapper.emitted('close')).toBeUndefined()
    }
  )

  it('cancels a drag when another finger joins and accepts the next single-finger swipe', async () => {
    const wrapper = createWrapper({ isOpen: true, title: 'Title' })
    const target = wrapper.get('.ui-dialog__title').element
    const point = (clientY: number) => ({ clientX: 20, clientY })
    const other = { clientX: 80, clientY: 230 }
    dispatchTouchEvent(target, 'touchstart', [point(100)])
    dispatchTouchEvent(target, 'touchmove', [point(120)])
    dispatchTouchEvent(target, 'touchmove', [point(230)])
    dispatchTouchEvent(target, 'touchstart', [point(230), other])
    dispatchTouchEvent(target, 'touchmove', [point(245), other])
    dispatchTouchEvent(target, 'touchmove', [point(390), other])
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.ui-dialog').attributes('style')).toBeUndefined()
    dispatchTouchEvent(target, 'touchend', [point(390)])
    dispatchTouchEvent(target, 'touchmove', [point(410)])
    dispatchTouchEvent(target, 'touchmove', [point(540)])
    dispatchTouchEvent(target, 'touchend', [])
    expect(wrapper.emitted('close')).toBeUndefined()

    dispatchTouchEvent(target, 'touchstart', [point(100)])
    dispatchTouchEvent(target, 'touchmove', [point(120)])
    dispatchTouchEvent(target, 'touchmove', [point(230)])
    dispatchTouchEvent(target, 'touchend', [])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
  })

  it.each([
    ['horizontal', 60, 110, 270],
    ['upward', 20, 70, 270],
    ['at the threshold', 20, 120, 220],
  ] as const)('does not dismiss a swipe that starts or ends %s', (_, x, y, endY) => {
    const wrapper = createWrapper({ isOpen: true })
    const target = wrapper.get('.ui-dialog__content').element
    dispatchTouchEvent(target, 'touchstart', [{ clientX: 20, clientY: 100 }])
    dispatchTouchEvent(target, 'touchmove', [{ clientX: x, clientY: y }])
    dispatchTouchEvent(target, 'touchmove', [{ clientX: 20, clientY: endY }])
    dispatchTouchEvent(target, 'touchend', [])
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('drops an interrupted drag when the dialog closes before touchend', async () => {
    const wrapper = createWrapper({ isOpen: true })
    const dialog = wrapper.get('.ui-dialog')
    const point = (clientY: number) => [{ clientX: 20, clientY }]
    dispatchTouchEvent(dialog.element, 'touchstart', point(100))
    dispatchTouchEvent(dialog.element, 'touchmove', point(110))
    dispatchTouchEvent(dialog.element, 'touchmove', point(185))
    await wrapper.vm.$nextTick()
    expect(dialog.attributes('style')).toContain('translateY(85px)')

    await wrapper.setProps({ isOpen: false })
    await wrapper.setProps({ isOpen: true })
    expect(wrapper.get('.ui-dialog').attributes('style')).toBeUndefined()
    expect(wrapper.get('.ui-dialog-overlay').attributes('style')).toBeUndefined()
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
    'uses the current closeOnEscape value after it changes from %s while retaining Escape ownership',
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

      expect(event.defaultPrevented).toBe(true)
      expect(wrapper.emitted('close')?.length ?? 0).toBe(initialValue ? 0 : 1)
      expect(wrapper.emitted('update:isOpen') ?? []).toEqual(initialValue ? [] : [[false]])
    }
  )

  it.each([
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { prevented: true },
  ])('keeps the dialog open for a modified or already handled Escape (%j)', async (shortcut) => {
    const wrapper = createWrapper({ isOpen: true }, '<textarea aria-label="Description" />')
    await flushAnimationFrame()
    const input = wrapper.get<HTMLTextAreaElement>('textarea').element
    input.focus()
    const event = new KeyboardEvent('keydown', {
      ...shortcut,
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    const prevented = 'prevented' in shortcut
    if (prevented) event.preventDefault()
    input.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(prevented)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('update:isOpen')).toBeUndefined()
    expect(document.activeElement).toBe(input)

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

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

  describe.each([
    { name: 'Dialog', component: Dialog, props: { title: 'Details' }, selector: '.ui-dialog' },
    {
      name: 'ConfirmDialog',
      component: ConfirmDialog,
      props: { message: 'Delete item?' },
      selector: '.confirm-dialog',
    },
  ])('$name in a cached page', ({ component, props, selector }) => {
    it.each([false, true])(
      'suspends the modal and restores it on activation (focus already set: %s)',
      async (focusAlreadySet) => {
        const pageButton = document.createElement('button')
        document.body.append(pageButton)
        pageButton.focus()
        const { active, isOpen, updateOpen, dismiss } = createKeptAliveWrapper(component, props)
        const originalDialog = document.querySelector(selector)
        expect(originalDialog).not.toBeNull()
        expect(document.body.style.position).toBe('fixed')
        if (focusAlreadySet) await flushAnimationFrame()

        active.value = false
        await nextTick()
        await flushAnimationFrame()

        expect.soft(document.querySelector(selector)).toBeNull()
        expect.soft(document.body.style.position).toBe('')
        pageButton.focus()
        const escape = new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        })
        pageButton.dispatchEvent(escape)
        await flushAnimationFrame()
        expect.soft(escape.defaultPrevented).toBe(false)
        expect.soft(document.activeElement).toBe(pageButton)
        expect.soft(updateOpen).not.toHaveBeenCalled()
        expect.soft(dismiss).not.toHaveBeenCalled()
        expect.soft(isOpen.value).toBe(true)

        active.value = true
        await nextTick()
        await flushAnimationFrame()
        expect(document.querySelector(selector)).toBe(originalDialog)
        expect(originalDialog?.hasAttribute('inert')).toBe(false)
        expect(document.body.style.position).toBe('fixed')

        active.value = false
        await nextTick()
        isOpen.value = false
        await nextTick()
        isOpen.value = true
        await nextTick()
        await flushAnimationFrame()
        expect.soft(document.querySelector(selector)).toBeNull()
        expect.soft(document.body.style.position).toBe('')
        expect.soft(document.activeElement).toBe(pageButton)

        active.value = true
        await nextTick()
        await flushAnimationFrame()
        const dialog = document.querySelector<HTMLElement>(selector)
        expect(dialog).not.toBeNull()
        expect(dialog?.contains(document.activeElement)).toBe(true)
        expect(document.body.style.position).toBe('fixed')
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        expect(updateOpen).toHaveBeenCalledExactlyOnceWith(false)
        expect(dismiss).toHaveBeenCalledOnce()

        isOpen.value = false
        await nextTick()
        await flushAnimationFrame()
        expect(document.body.style.position).toBe('')
      }
    )

    it('does not release another modal lock when a cached page closes or unmounts', async () => {
      const { wrapper, active, isOpen } = createKeptAliveWrapper(component, props)
      await flushAnimationFrame()
      active.value = false
      await nextTick()
      await flushAnimationFrame()
      const nextDialog = createWrapper({ isOpen: true }, '', { teleport: true })
      await flushAnimationFrame()

      isOpen.value = false
      await nextTick()
      wrapper.unmount()
      expect(document.body.style.position).toBe('fixed')

      await nextDialog.setProps({ isOpen: false })
      await flushAnimationFrame()
      expect(document.body.style.position).toBe('')
    })
  })
})
