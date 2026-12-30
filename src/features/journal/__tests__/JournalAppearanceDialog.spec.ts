import { createJournalTestI18n } from './journalTestI18n'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JournalAppearanceDialog from '../JournalAppearanceDialog.vue'

let wrapper: VueWrapper | undefined
let trigger: HTMLButtonElement
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')

function pointer(target: Element, type: string, clientX: number, clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  target.dispatchEvent(event)
}

beforeEach(() => {
  trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: vi.fn(function (this: HTMLDialogElement) {
        this.open = true
      }),
    },
    close: {
      configurable: true,
      value: vi.fn(function (this: HTMLDialogElement) {
        this.open = false
        this.dispatchEvent(new Event('close'))
      }),
    },
  })
  wrapper = mount(JournalAppearanceDialog, {
    attachTo: document.body,
    global: {
      plugins: [createJournalTestI18n()],
      stubs: { JournalDisplaySettings: true, JournalIcon: true },
    },
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  if (originalShowModal)
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

describe('JournalAppearanceDialog', () => {
  it('locks the page while open and restores focus and scrolling when removed', () => {
    expect(wrapper!.get('dialog').element.open).toBe(true)
    expect(document.body.classList.contains('journal-appearance-open')).toBe(true)
    wrapper!.get('button').element.focus()
    wrapper!.unmount()
    wrapper = undefined
    expect(document.body.classList.contains('journal-appearance-open')).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('notifies its owner when the native dialog closes', async () => {
    await wrapper!.get('button').trigger('click')
    expect(wrapper!.emitted('close')).toHaveLength(1)
    expect(wrapper!.get('dialog').element.open).toBe(false)
  })
  it('requests removal immediately when the native close event is delivered later', async () => {
    vi.mocked(HTMLDialogElement.prototype.close).mockImplementation(function (
      this: HTMLDialogElement
    ) {
      this.open = false
    })
    await wrapper!.get('footer button:last-child').trigger('click')
    expect(wrapper!.emitted('close')).toHaveLength(1)
    expect(wrapper!.get('dialog').element.open).toBe(false)
    await wrapper!.get('dialog').trigger('close')
    expect(wrapper!.emitted('close')).toHaveLength(1)
  })
  it('closes through the same owner request when Escape cancels the native dialog', async () => {
    await wrapper!.get('dialog').trigger('cancel')
    expect(wrapper!.emitted('close')).toHaveLength(1)
    expect(wrapper!.get('dialog').element.open).toBe(false)
  })

  it('distinguishes backdrop clicks from empty space inside the panel', async () => {
    const dialog = wrapper!.get('dialog')
    vi.spyOn(dialog.element, 'getBoundingClientRect').mockReturnValue({
      left: 20,
      right: 800,
      top: 20,
      bottom: 600,
    } as DOMRect)
    pointer(dialog.element, 'pointerdown', 30, 30)
    pointer(dialog.element, 'pointerup', 30, 30)
    await dialog.trigger('click', { clientX: 30, clientY: 30 })
    expect(wrapper!.emitted('close')).toBeUndefined()
    pointer(dialog.element, 'pointerdown', 5, 5)
    pointer(dialog.element, 'pointerup', 5, 5)
    await dialog.trigger('click', { clientX: 5, clientY: 5 })
    expect(wrapper!.emitted('close')).toHaveLength(1)
  })

  it.each(['journal-display-settings-stub', 'dialog'])(
    'keeps the dialog open when a gesture starts on %s and ends on the backdrop',
    async (selector) => {
      const dialog = wrapper!.get('dialog')
      vi.spyOn(dialog.element, 'getBoundingClientRect').mockReturnValue({
        left: 20,
        right: 800,
        top: 20,
        bottom: 600,
      } as DOMRect)

      pointer(wrapper!.get(selector).element, 'pointerdown', 30, 30)
      pointer(dialog.element, 'pointerup', 5, 5)
      await dialog.trigger('click', { clientX: 5, clientY: 5 })

      expect(wrapper!.emitted('close')).toBeUndefined()
      expect(dialog.element.open).toBe(true)
    }
  )

  it.each(['journal-display-settings-stub', 'dialog'])(
    'keeps the dialog open when a backdrop gesture ends on %s inside the panel',
    async (selector) => {
      const dialog = wrapper!.get('dialog')
      vi.spyOn(dialog.element, 'getBoundingClientRect').mockReturnValue({
        left: 20,
        right: 800,
        top: 20,
        bottom: 600,
      } as DOMRect)

      pointer(dialog.element, 'pointerdown', 5, 5)
      pointer(wrapper!.get(selector).element, 'pointerup', 30, 30)
      await dialog.trigger('click', { clientX: 30, clientY: 30 })

      expect(wrapper!.emitted('close')).toBeUndefined()
      expect(dialog.element.open).toBe(true)
    }
  )
})
