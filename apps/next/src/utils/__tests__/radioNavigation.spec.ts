import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleRadioGroupKeydown } from '../radioNavigation'

afterEach(() => document.body.replaceChildren())

function createGroup(direction = 'ltr') {
  const group = document.createElement('div')
  group.setAttribute('role', 'radiogroup')
  group.style.direction = direction
  group.innerHTML =
    '<button role="radio">One</button><button role="radio" disabled>Two</button><button role="radio" aria-disabled="true">Three</button><button role="radio">Four</button>'
  group.addEventListener('keydown', handleRadioGroupKeydown)
  document.body.append(group)
  const radios = Array.from(group.querySelectorAll('button'))
  const onSelect = vi.fn()
  group.addEventListener('click', onSelect)
  radios[0]!.focus()
  return { radios, onSelect }
}

function press(options: KeyboardEventInit, alreadyHandled = false) {
  const event = new KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true })
  if (alreadyHandled) event.preventDefault()
  document.activeElement?.dispatchEvent(event)
  return event
}

describe('radio keyboard navigation', () => {
  it('wraps focus and selection while skipping unavailable choices', () => {
    const { radios, onSelect } = createGroup()

    expect(press({ key: 'ArrowRight' }).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(radios[3])
    expect(onSelect).toHaveBeenCalledTimes(1)
    press({ key: 'ArrowDown' })
    expect(document.activeElement).toBe(radios[0])
    press({ key: 'ArrowLeft' })
    expect(document.activeElement).toBe(radios[3])
    press({ key: 'Home' })
    expect(document.activeElement).toBe(radios[0])
    press({ key: 'End' })
    expect(document.activeElement).toBe(radios[3])
    press({ key: 'ArrowUp' })
    expect(document.activeElement).toBe(radios[0])
  })

  it('reverses horizontal movement in right to left groups', () => {
    const { radios } = createGroup('rtl')
    radios[1]!.disabled = false
    radios[2]!.removeAttribute('aria-disabled')

    press({ key: 'ArrowRight' })
    expect(document.activeElement).toBe(radios[3])
    press({ key: 'ArrowLeft' })
    expect(document.activeElement).toBe(radios[0])
    press({ key: 'ArrowDown' })
    expect(document.activeElement).toBe(radios[1])
    press({ key: 'ArrowUp' })
    expect(document.activeElement).toBe(radios[0])
  })

  it.each([
    { name: 'Alt+ArrowLeft', options: { key: 'ArrowLeft', altKey: true }, handled: false },
    { name: 'Ctrl+Home', options: { key: 'Home', ctrlKey: true }, handled: false },
    { name: 'Meta+ArrowRight', options: { key: 'ArrowRight', metaKey: true }, handled: false },
    { name: 'an already handled key', options: { key: 'End' }, handled: true },
    { name: 'Tab', options: { key: 'Tab' }, handled: false },
  ])('preserves $name without changing the selection', ({ options, handled }) => {
    const { radios, onSelect } = createGroup()

    const event = press(options, handled)

    expect(document.activeElement).toBe(radios[0])
    expect(onSelect).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(handled)
  })
})
