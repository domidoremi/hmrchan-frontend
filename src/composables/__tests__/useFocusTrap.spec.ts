import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFocusTrap } from '../useFocusTrap'

const wrappers: VueWrapper[] = []

async function setup(content: string, active = ref(true)) {
  const wrapper = mount(
    defineComponent({
      setup() {
        const container = ref<HTMLElement | null>(null)
        useFocusTrap(container, active)
        return { container }
      },
      template: `<div ref="container" tabindex="-1">${content}</div>`,
    }),
    { attachTo: document.body }
  )
  wrappers.push(wrapper)
  await vi.runAllTimersAsync()
  return wrapper
}

function pressTab(shiftKey = false) {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  })
  document.activeElement?.dispatchEvent(event)
  return event
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 16)
  )
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.parentElement
  })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.clearAllTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('useFocusTrap focus restoration', () => {
  it.each(['inside', 'body', 'outside'] as const)(
    'restores the appropriate opener after reactivating with focus %s before the restore frame',
    async (location) => {
      const opener = document.createElement('button')
      const nextOpener = document.createElement('button')
      document.body.append(opener, nextOpener)
      opener.focus()
      const active = ref(true)
      const wrapper = await setup('<button id="first">First</button>', active)
      const first = wrapper.get<HTMLButtonElement>('#first').element

      active.value = false
      await nextTick()
      if (location === 'body') first.blur()
      if (location === 'outside') nextOpener.focus()
      active.value = true
      await nextTick()
      await vi.runAllTimersAsync()
      expect(document.activeElement).toBe(first)

      active.value = false
      await nextTick()
      await vi.runAllTimersAsync()
      expect(document.activeElement).toBe(location === 'outside' ? nextOpener : opener)
    }
  )

  it('captures a new opener after the previous restoration has completed', async () => {
    const opener = document.createElement('button')
    const nextOpener = document.createElement('button')
    document.body.append(opener, nextOpener)
    opener.focus()
    const active = ref(true)
    await setup('<button>First</button>', active)

    active.value = false
    await nextTick()
    await vi.runAllTimersAsync()
    expect(document.activeElement).toBe(opener)

    nextOpener.focus()
    active.value = true
    await nextTick()
    await vi.runAllTimersAsync()
    active.value = false
    await nextTick()
    await vi.runAllTimersAsync()
    expect(document.activeElement).toBe(nextOpener)
  })
})

describe('useFocusTrap keyboard navigation', () => {
  it('skips controls with negative tabindex when focusing and wrapping', async () => {
    const wrapper = await setup(`
      <button tabindex="-1">Unselected tab</button>
      <button id="first">Selected tab</button>
      <button id="last">Save</button>
      <input tabindex="-2" aria-label="Programmatic focus only">
    `)
    const first = wrapper.get<HTMLButtonElement>('#first').element
    const last = wrapper.get<HTMLButtonElement>('#last').element

    expect(document.activeElement).toBe(first)
    expect(pressTab(true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(first)
  })

  it.each([
    '<button disabled tabindex="0">Unavailable</button>',
    '<fieldset disabled><button>Unavailable</button></fieldset>',
    '<div inert><button>Unavailable</button></div>',
  ])('does not count unavailable controls in the Tab boundary: %s', async (unavailable) => {
    const wrapper = await setup(`<button id="available">Available</button>${unavailable}`)
    const available = wrapper.get<HTMLButtonElement>('#available').element

    expect(document.activeElement).toBe(available)
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(available)
    expect(pressTab(true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(available)
  })

  it.each([false, true])(
    'moves from the dialog container to the correct Tab boundary (shift=%s)',
    async (shiftKey) => {
      const wrapper = await setup(`
        <button id="first">First</button>
        <button id="last">Last</button>
      `)
      const container = wrapper.element as HTMLElement
      container.focus()

      expect(pressTab(shiftKey).defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(wrapper.get(shiftKey ? '#last' : '#first').element)
    }
  )

  it('leaves normal Tab movement between controls to the browser', async () => {
    await setup('<button>First</button><button>Last</button>')

    expect(pressTab().defaultPrevented).toBe(false)
  })

  it.each([
    { ctrlKey: true },
    { ctrlKey: true, shiftKey: true },
    { metaKey: true },
    { altKey: true },
    { prevented: true },
  ])('preserves focus for a modified or already handled Tab (%j)', async (shortcut) => {
    const wrapper = await setup('<button id="first">First</button><button id="last">Last</button>')
    const reverse = 'shiftKey' in shortcut
    const boundary = wrapper.get<HTMLButtonElement>(reverse ? '#first' : '#last').element
    boundary.focus()
    const event = new KeyboardEvent('keydown', {
      ...shortcut,
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    })
    const prevented = 'prevented' in shortcut
    if (prevented) event.preventDefault()
    boundary.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(prevented)
    expect(document.activeElement).toBe(boundary)
    expect(pressTab(reverse).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(wrapper.get(reverse ? '#last' : '#first').element)
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'leaves Tab in the input method while composing (%j)',
    async (composition) => {
      const wrapper = await setup('<button id="first">First</button><input aria-label="Name">')
      const input = wrapper.get<HTMLInputElement>('input').element
      input.focus()

      const event = new KeyboardEvent('keydown', {
        ...composition,
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      })
      input.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(input)

      expect(pressTab().defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(wrapper.get('#first').element)
    }
  )
})
