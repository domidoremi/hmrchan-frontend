import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleTabListKeydown } from '../tabNavigation'

afterEach(() => document.body.replaceChildren())

describe('tab keyboard navigation', () => {
  it.each([
    { name: 'Alt+ArrowLeft', options: { key: 'ArrowLeft', altKey: true }, handled: false },
    { name: 'Ctrl+Home', options: { key: 'Home', ctrlKey: true }, handled: false },
    { name: 'Meta+ArrowRight', options: { key: 'ArrowRight', metaKey: true }, handled: false },
    { name: 'a previously handled key', options: { key: 'End' }, handled: true },
  ])('preserves $name without changing tabs', ({ options, handled }) => {
    const list = document.createElement('div')
    list.setAttribute('role', 'tablist')
    const first = document.createElement('button')
    const last = document.createElement('button')
    first.setAttribute('role', 'tab')
    last.setAttribute('role', 'tab')
    list.append(first, last)
    document.body.append(list)
    const onSelect = vi.fn()
    list.addEventListener('click', onSelect)
    list.addEventListener('keydown', handleTabListKeydown)
    first.focus()
    const event = new KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true })
    if (handled) event.preventDefault()

    first.dispatchEvent(event)

    expect(document.activeElement).toBe(first)
    expect(onSelect).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(handled)
  })

  it('moves focus and selection, wraps, and skips disabled tabs', () => {
    document.body.innerHTML =
      '<div role="tablist"><button role="tab">One</button><button role="tab" disabled>Two</button><button role="tab">Three</button></div>'
    const list = document.querySelector<HTMLElement>('[role="tablist"]')!
    list.addEventListener('keydown', handleTabListKeydown)
    const tabs = Array.from(list.querySelectorAll('button'))
    tabs.forEach((tab) =>
      tab.addEventListener('click', () => {
        tabs.forEach((item) => item.setAttribute('aria-selected', String(item === tab)))
      })
    )
    const press = (key: string) =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      )
    tabs[0]!.focus()
    press('ArrowRight')
    expect(document.activeElement).toBe(tabs[2])
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true')
    press('ArrowRight')
    expect(document.activeElement).toBe(tabs[0])
    press('End')
    expect(document.activeElement).toBe(tabs[2])
    press('Home')
    expect(document.activeElement).toBe(tabs[0])
    press('ArrowLeft')
    expect(document.activeElement).toBe(tabs[2])
    press('Tab')
    expect(document.activeElement).toBe(tabs[2])
  })
})
