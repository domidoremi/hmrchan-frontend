import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { useFocusTrap, type UseFocusTrapOptions } from '../useFocusTrap'

const mounted = new Set<VueWrapper>()
const frames = new Map<number, FrameRequestCallback>()
let frameId = 0

async function flushFrame() {
  await nextTick()
  for (const [id, callback] of [...frames]) {
    if (frames.delete(id)) callback(0)
  }
  await nextTick()
}

function createTrap(options: UseFocusTrapOptions = {}) {
  const active = ref(true)
  let controls: ReturnType<typeof useFocusTrap> | undefined
  const wrapper = mount(
    defineComponent({
      setup() {
        const container = ref<HTMLElement | null>(null)
        controls = useFocusTrap(container, active, options)
        return () =>
          h('section', { ref: container, class: 'test-trap', tabindex: -1 }, [
            h('button', { 'data-first': '' }, 'First'),
            h('button', { 'data-last': '' }, 'Last'),
          ])
      },
    }),
    { attachTo: document.body }
  )
  mounted.add(wrapper)
  if (!controls) throw new Error('Focus trap was not initialized')
  return {
    active,
    controls,
    container: wrapper.get<HTMLElement>('.test-trap').element,
    first: wrapper.get<HTMLButtonElement>('[data-first]').element,
    last: wrapper.get<HTMLButtonElement>('[data-last]').element,
    unmount() {
      wrapper.unmount()
      mounted.delete(wrapper)
    },
  }
}

function createTrigger() {
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  return trigger
}

function pressKey(key: string, options: boolean | KeyboardEventInit = false) {
  const event = new KeyboardEvent('keydown', {
    key,
    ...(typeof options === 'boolean' ? { shiftKey: options } : options),
    bubbles: true,
    cancelable: true,
  })
  document.activeElement?.dispatchEvent(event)
  return event
}

describe('useFocusTrap', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback)
      return frameId
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.isConnected ? this.parentElement : null
    })
  })

  afterEach(async () => {
    for (const wrapper of [...mounted].reverse()) wrapper.unmount()
    mounted.clear()
    await flushFrame()
    frames.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('supports the container itself as the initial focus target', async () => {
    const trap = createTrap({ initialFocus: '.test-trap' })
    await flushFrame()

    expect(document.activeElement).toBe(trap.container)
    trap.controls.focusLast()
    expect(document.activeElement).toBe(trap.last)
  })

  it('delivers Escape only to the top trap even when its callback disposes synchronously', async () => {
    const closeBottom = vi.fn()
    const bottom = createTrap({ onEscape: closeBottom })
    await flushFrame()
    const closeTop = vi.fn()
    const top = createTrap({ onEscape: closeTop })
    closeTop.mockImplementation(top.controls.dispose)
    await flushFrame()

    expect(pressKey('Escape').defaultPrevented).toBe(true)
    expect(closeTop).toHaveBeenCalledTimes(1)
    expect(closeBottom).not.toHaveBeenCalled()
    await flushFrame()
    expect(document.activeElement).toBe(bottom.first)

    pressKey('Escape')
    expect(closeBottom).toHaveBeenCalledTimes(1)
  })

  it('cycles Tab and Shift+Tab within only the top trap', async () => {
    const bottom = createTrap()
    await flushFrame()
    const top = createTrap()
    await flushFrame()

    top.last.focus()
    expect(pressKey('Tab').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(top.first)
    expect(pressKey('Tab', true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(top.last)
    bottom.controls.focusFirst()
    bottom.controls.focusLast()
    expect(document.activeElement).toBe(top.last)
  })

  it.each([
    { key: 'Escape', isComposing: true, keyCode: 27 },
    { key: 'Escape', isComposing: false, keyCode: 229 },
    { key: 'Tab', isComposing: true, keyCode: 9 },
    { key: 'Tab', isComposing: false, keyCode: 229 },
  ])('leaves $key to the input method ($isComposing, $keyCode)', async (eventInit) => {
    const onEscape = vi.fn()
    const trap = createTrap({ onEscape })
    await flushFrame()
    trap.last.focus()
    const event = new KeyboardEvent('keydown', {
      ...eventInit,
      bubbles: true,
      cancelable: true,
    })

    trap.last.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(onEscape).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(trap.last)

    expect(pressKey(eventInit.key).defaultPrevented).toBe(true)
    expect(onEscape).toHaveBeenCalledTimes(eventInit.key === 'Escape' ? 1 : 0)
    expect(document.activeElement).toBe(eventInit.key === 'Escape' ? trap.last : trap.first)
  })

  it('wraps Shift+Tab from the initial container to the last control', async () => {
    const trap = createTrap({ initialFocus: '.test-trap' })
    await flushFrame()

    expect(document.activeElement).toBe(trap.container)
    expect(pressKey('Tab', true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(trap.last)
  })

  it('keeps disabled and negative-tabindex controls out of the Tab boundary', async () => {
    const trap = createTrap()
    const disabled = document.createElement('button')
    disabled.disabled = true
    disabled.tabIndex = 0
    trap.container.prepend(disabled)
    const programmatic = document.createElement('button')
    programmatic.tabIndex = -1
    trap.container.append(programmatic)
    const negative = document.createElement('button')
    negative.tabIndex = -2
    trap.container.append(negative)
    await flushFrame()

    expect(trap.controls.getFocusableElements()).toEqual([trap.first, trap.last])
    expect(document.activeElement).toBe(trap.first)
    expect(pressKey('Tab', true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(trap.last)
    expect(pressKey('Tab').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(trap.first)
  })

  it('excludes descendants of inert sections and disabled fieldsets from focus boundaries', async () => {
    const trap = createTrap()
    const inert = document.createElement('section')
    inert.setAttribute('inert', '')
    inert.innerHTML = '<button>Inert control</button>'
    trap.container.prepend(inert)
    const fieldset = document.createElement('fieldset')
    fieldset.disabled = true
    fieldset.innerHTML = '<button>Disabled descendant</button>'
    trap.container.append(fieldset)
    await flushFrame()

    expect(trap.controls.getFocusableElements()).toEqual([trap.first, trap.last])
    trap.last.focus()
    expect(pressKey('Tab').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(trap.first)
  })

  it.each(['altKey', 'ctrlKey', 'metaKey'] as const)(
    'leaves modified keys to their existing handlers (%s)',
    async (modifier) => {
      const onEscape = vi.fn()
      const trap = createTrap({ onEscape })
      await flushFrame()
      trap.last.focus()

      expect(pressKey('Tab', { [modifier]: true }).defaultPrevented).toBe(false)
      expect(pressKey('Escape', { [modifier]: true }).defaultPrevented).toBe(false)
      expect(onEscape).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(trap.last)
    }
  )

  it('does not consume an already-handled key or Shift+Escape', async () => {
    const onEscape = vi.fn()
    const trap = createTrap({ onEscape })
    await flushFrame()
    const handled = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    handled.preventDefault()
    trap.first.dispatchEvent(handled)

    expect(onEscape).not.toHaveBeenCalled()
    expect(pressKey('Escape', true).defaultPrevented).toBe(false)
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('reads reactive Escape permission and consumes repeat without closing twice', async () => {
    const escapeDeactivates = ref(false)
    const onEscape = vi.fn()
    createTrap({ escapeDeactivates, onEscape })
    await flushFrame()

    expect(pressKey('Escape').defaultPrevented).toBe(false)
    escapeDeactivates.value = true
    expect(pressKey('Escape').defaultPrevented).toBe(true)
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(pressKey('Escape', { repeat: true }).defaultPrevented).toBe(true)
    expect(onEscape).toHaveBeenCalledTimes(1)
    escapeDeactivates.value = false
    expect(pressKey('Escape').defaultPrevented).toBe(false)
  })

  it('keeps focus selected inside the opening trap before its autofocus frame', async () => {
    const trap = createTrap()
    trap.last.focus()
    await flushFrame()

    expect(document.activeElement).toBe(trap.last)
  })

  it('does not restore over a user-selected external control after closing', async () => {
    createTrigger()
    const trap = createTrap()
    await flushFrame()
    trap.active.value = false
    await nextTick()
    const selected = createTrigger()
    await flushFrame()

    expect(document.activeElement).toBe(selected)
  })

  it('does not let pending lower autofocus or focusout work steal focus from a new trap', async () => {
    const trigger = createTrigger()
    const bottom = createTrap()
    const top = createTrap()
    await flushFrame()
    expect(document.activeElement).toBe(top.first)

    top.active.value = false
    await flushFrame()
    expect(document.activeElement).toBe(bottom.first)
    trigger.focus()
    top.active.value = true
    await flushFrame()
    expect(document.activeElement).toBe(top.first)
  })

  it.each(['connected', 'removed', 'disabled'])(
    'restores focus to the lower trap when its return target is %s',
    async (targetState) => {
      const bottom = createTrap()
      await flushFrame()
      bottom.last.focus()
      const top = createTrap()
      await flushFrame()
      if (targetState === 'removed') bottom.last.remove()
      if (targetState === 'disabled') bottom.last.disabled = true

      top.active.value = false
      await flushFrame()

      expect(document.activeElement).toBe(targetState === 'connected' ? bottom.last : bottom.first)
    }
  )

  it('preserves the external return target when a lower trap unmounts first', async () => {
    const trigger = createTrigger()
    const bottom = createTrap()
    await flushFrame()
    const top = createTrap()
    await flushFrame()

    bottom.unmount()
    await flushFrame()
    expect(document.activeElement).toBe(top.first)
    top.unmount()
    await flushFrame()
    expect(document.activeElement).toBe(trigger)
  })

  it.each(['replacement', 'reopen'])(
    'keeps focus and the external return target through a same-frame %s',
    async (mode) => {
      const trigger = createTrigger()
      const first = createTrap()
      await flushFrame()
      first.active.value = false
      await nextTick()
      const next = mode === 'replacement' ? createTrap() : first
      next.active.value = true
      await flushFrame()
      expect(document.activeElement).toBe(next.first)

      next.unmount()
      await flushFrame()
      expect(document.activeElement).toBe(trigger)
    }
  )

  it('respects disabled automatic and return focus, and releases keyboard handling on dispose', async () => {
    const trigger = createTrigger()
    const trap = createTrap({ autoFocus: false, restoreFocus: false })
    await flushFrame()
    expect(document.activeElement).toBe(trigger)

    expect(pressKey('Tab').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(trap.first)
    trap.unmount()
    await flushFrame()
    expect(document.activeElement).toBe(document.body)
    expect(pressKey('Tab').defaultPrevented).toBe(false)
    expect(pressKey('Escape').defaultPrevented).toBe(false)
    expect(frames.size).toBe(0)
  })
})
