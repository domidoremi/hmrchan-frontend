import { defineComponent, h, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useJournalDirectory } from '../useJournalDirectory'

let wrapper: VueWrapper
let menu: ReturnType<typeof useJournalDirectory>
let desktop: MediaQueryList
let resize: () => void
let setViewportWidth: (width: number) => void

beforeEach(() => {
  let viewportWidth = 799
  desktop = {
    matches: false,
    addEventListener: vi.fn((_name, listener) => {
      resize = listener
    }),
    removeEventListener: vi.fn(),
  } as unknown as MediaQueryList
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => {
      const parsed = /^\((min-width:|width\s*>)\s*(\d+(?:\.\d+)?)(px|rem)\)$/.exec(query)
      if (!parsed) throw new Error(`Unsupported media query: ${query}`)
      const breakpoint = Number(parsed[2]) * (parsed[3] === 'rem' ? 16 : 1)
      const matches = () =>
        parsed[1] === 'min-width:' ? viewportWidth >= breakpoint : viewportWidth > breakpoint
      Object.assign(desktop, { matches: matches() })
      setViewportWidth = (width) => {
        viewportWidth = width
        const nextMatches = matches()
        if (nextMatches === desktop.matches) return
        Object.assign(desktop, { matches: nextMatches })
        resize()
      }
      return desktop
    })
  )
  wrapper = mountDirectory()
})
function mountDirectory(desktopQuery?: string) {
  return mount(
    defineComponent({
      setup() {
        menu = useJournalDirectory(desktopQuery)
        return () =>
          h('div', [
            h('header', { ref: menu.header }, [
              h('a', { href: '/', id: 'brand' }, 'MomiChan'),
              h('a', { href: '/schedule', id: 'desktop-schedule' }, 'Schedule'),
              h('a', { href: '/profile', id: 'desktop-account' }, 'Account'),
              h('button', { 'data-action': 'search', id: 'desktop-search' }, 'Search'),
              h('button', { 'data-action': 'notifications', id: 'desktop-reminders' }, 'Reminders'),
              h('button', { class: 'appearance-trigger', id: 'desktop-appearance' }, 'Appearance'),
              h(
                'button',
                {
                  ref: menu.menuButton,
                  id: 'trigger',
                  onClick: () => {
                    menu.menuOpen.value = !menu.menuOpen.value
                  },
                },
                'Menu'
              ),
            ]),
            menu.menuOpen.value
              ? h('nav', { ref: menu.directory }, [
                  h('a', { href: '/schedule', id: 'menu-schedule' }, 'Schedule'),
                  h('a', { href: '/profile', id: 'menu-account' }, 'Account'),
                  h('a', { href: 'https://momichan.com', id: 'menu-external' }, 'Journal'),
                  h('button', { 'data-action': 'search', id: 'menu-search' }, 'Search'),
                  h(
                    'button',
                    { 'data-action': 'notifications', id: 'menu-reminders' },
                    'Reminders'
                  ),
                  h('button', { class: 'appearance-trigger', id: 'menu-appearance' }, 'Appearance'),
                ])
              : null,
            h('button', { id: 'content' }, 'Outside'),
          ])
      },
    }),
    { attachTo: document.body }
  )
}
afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
async function openMenu() {
  await wrapper.get('#trigger').trigger('click')
  wrapper.get<HTMLAnchorElement>('#menu-schedule').element.focus()
  expect(menu.menuOpen.value).toBe(true)
}

describe('mobile directory', () => {
  it('returns focus to the trigger on Escape and unlocks scrolling', async () => {
    await openMenu()
    expect(document.body.classList.contains('journal-directory-open')).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(document.activeElement?.id).toBe('trigger')
    expect(wrapper.find('nav').exists()).toBe(false)
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
  })
  it('closes when focus leaves without stealing the destination focus', async () => {
    await openMenu()
    wrapper.get<HTMLButtonElement>('#content').element.focus()
    await nextTick()
    expect(wrapper.find('nav').exists()).toBe(false)
    expect(document.activeElement?.id).toBe('content')
  })
  it('keeps inside clicks open and dismisses outside pointer presses', async () => {
    await openMenu()
    await wrapper.get('#menu-schedule').trigger('pointerdown')
    expect(menu.menuOpen.value).toBe(true)
    await wrapper.get('#content').trigger('pointerdown')
    expect(menu.menuOpen.value).toBe(false)
  })
  it.each([
    ['menu-schedule', 'desktop-schedule'],
    ['menu-account', 'desktop-account'],
    ['menu-search', 'desktop-search'],
    ['menu-reminders', 'desktop-reminders'],
    ['menu-appearance', 'desktop-appearance'],
    ['menu-external', 'brand'],
    ['trigger', 'brand'],
  ])('moves focus from %s to %s when the mobile menu disappears', async (source, destination) => {
    await openMenu()
    wrapper.get<HTMLElement>(`#${source}`).element.focus()
    Object.assign(desktop, { matches: true })
    resize()
    await nextTick()

    expect(document.activeElement?.id).toBe(destination)
    expect(menu.menuOpen.value).toBe(false)
    expect(wrapper.find('nav').exists()).toBe(false)
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
  })
  it('preserves focus when the closed menu trigger becomes hidden on desktop', async () => {
    wrapper.get<HTMLButtonElement>('#trigger').element.focus()
    Object.assign(desktop, { matches: true })
    resize()
    await nextTick()

    expect(document.activeElement?.id).toBe('brand')
    expect(menu.menuOpen.value).toBe(false)
  })
  it('keeps outside focus when crossing the desktop breakpoint', async () => {
    await openMenu()
    wrapper.get<HTMLButtonElement>('#content').element.focus()
    Object.assign(desktop, { matches: true })
    resize()
    await nextTick()

    expect(document.activeElement?.id).toBe('content')
  })
  it('keeps the archive menu at 59rem and hands focus over above that breakpoint', async () => {
    wrapper.unmount()
    wrapper = mountDirectory('(width > 59rem)')
    await openMenu()
    expect(window.matchMedia).toHaveBeenLastCalledWith('(width > 59rem)')

    setViewportWidth(944)
    await nextTick()
    expect(menu.menuOpen.value).toBe(true)
    expect(document.activeElement?.id).toBe('menu-schedule')

    setViewportWidth(944.5)
    await nextTick()
    expect(menu.menuOpen.value).toBe(false)
    expect(document.activeElement?.id).toBe('desktop-schedule')
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
  })
  it('closes at the desktop breakpoint and cleans up on unmount', async () => {
    await openMenu()
    Object.assign(desktop, { matches: true })
    resize()
    await nextTick()
    expect(menu.menuOpen.value).toBe(false)
    await openMenu()
    wrapper.unmount()
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
    expect(desktop.removeEventListener).toHaveBeenCalledWith('change', resize)
  })
})
