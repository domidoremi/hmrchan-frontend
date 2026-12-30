import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleTabListKeydown } from '../tabNavigation'

afterEach(() => document.body.replaceChildren())

describe('tab keyboard navigation', () => {
  it.each([
    { key: 'ArrowLeft', altKey: true },
    { key: 'ArrowRight', altKey: true },
    { key: 'Home', ctrlKey: true },
    { key: 'End', metaKey: true },
    { key: 'ArrowRight', shiftKey: true },
    { key: 'ArrowRight', isComposing: true },
    { key: 'ArrowRight', keyCode: 229 },
    { key: 'ArrowRight', prevented: true },
  ])('preserves focus and selection for a reserved keyboard event: %j', (options) => {
    const list = document.createElement('div')
    list.setAttribute('role', 'tablist')
    const first = document.createElement('button')
    const second = document.createElement('button')
    for (const tab of [first, second]) tab.setAttribute('role', 'tab')
    list.append(first, second)
    document.body.append(list)
    list.addEventListener('keydown', handleTabListKeydown)
    const select = vi.fn()
    list.addEventListener('click', select)
    first.focus()
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...options })
    if ('prevented' in options) event.preventDefault()

    first.dispatchEvent(event)

    expect(document.activeElement).toBe(first)
    expect(select).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe('prevented' in options)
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
