import { defineComponent, h, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { useJournalDirectory } from '../useJournalDirectory'

let wrapper: VueWrapper
let menu: ReturnType<typeof useJournalDirectory>
let desktop: MediaQueryList
let resize: () => void

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  desktop = {
    matches: false,
    addEventListener: vi.fn((_name, listener) => {
      resize = listener
    }),
    removeEventListener: vi.fn(),
  } as unknown as MediaQueryList
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => desktop)
  )
  wrapper = mount(
    defineComponent({
      setup() {
        menu = useJournalDirectory()
        return () =>
          h('div', [
            h('header', { ref: 'desktopHeader' }, [
              h('a', { id: 'brand', href: '/' }, 'Home'),
              h('div', { class: 'desktop-navigation' }, [
                h('a', { id: 'desktop-content', href: '#content' }, 'Content'),
                h('a', { id: 'current', href: '#current', 'aria-current': 'page' }, 'Current'),
              ]),
              h('div', { class: 'header-actions' }, [
                h('button', { id: 'search', 'data-action': 'search' }, 'Search'),
                h('button', { id: 'appearance', class: 'appearance-trigger' }, 'Appearance'),
              ]),
            ]),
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
            menu.menuOpen.value
              ? h('nav', { ref: menu.directory }, [
                  h('a', { href: '#content' }, 'Content'),
                  h('a', { href: '#mobile-only' }, 'Mobile only'),
                  h('button', { 'data-action': 'search' }, 'Search'),
                  h('button', { class: 'appearance-trigger' }, 'Appearance'),
                ])
              : null,
            h('button', { id: 'content' }, 'Outside'),
          ])
      },
    }),
    { attachTo: document.body }
  )
})
afterEach(() => {
  wrapper?.unmount()
  unlockBodyScroll()
  unlockBodyScroll()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
async function openMenu() {
  await wrapper.get('#trigger').trigger('click')
  wrapper.get<HTMLAnchorElement>('nav a').element.focus()
  expect(menu.menuOpen.value).toBe(true)
}

describe('mobile directory', () => {
  it('returns focus to the trigger on Escape and unlocks scrolling', async () => {
    await openMenu()
    expect(document.body.classList.contains('journal-directory-open')).toBe(true)
    expect(document.documentElement.style.overflow).toBe('hidden')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(document.activeElement?.id).toBe('trigger')
    expect(wrapper.find('nav').exists()).toBe(false)
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
    expect(document.documentElement.style.overflow).toBe('')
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
    await wrapper.get('nav a').trigger('pointerdown')
    expect(menu.menuOpen.value).toBe(true)
    await wrapper.get('#content').trigger('pointerdown')
    expect(menu.menuOpen.value).toBe(false)
  })
  it('closes at the desktop breakpoint and cleans up on unmount', async () => {
    await openMenu()
    Object.assign(desktop, { matches: true })
    resize()
    await nextTick()
    expect(menu.menuOpen.value).toBe(false)
    expect(document.activeElement?.id).toBe('desktop-content')
    Object.assign(desktop, { matches: false })
    await openMenu()
    wrapper.unmount()
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
    expect(document.documentElement.style.overflow).toBe('')
    expect(desktop.removeEventListener).toHaveBeenCalledWith('change', resize)
  })
  it.each([
    ['nav [data-action="search"]', 'search'],
    ['nav .appearance-trigger', 'appearance'],
    ['#trigger', 'current'],
    ['nav a[href="#mobile-only"]', 'current'],
  ] as const)(
    'moves focus from %s even if CSS hides it before the media event',
    async (selector, destination) => {
      await openMenu()
      const source = wrapper.get<HTMLElement>(selector).element
      source.focus()
      Object.assign(desktop, { matches: true })
      source.blur()
      resize()
      await nextTick()
      expect(menu.menuOpen.value).toBe(false)
      expect(document.activeElement?.id).toBe(destination)
      expect(document.documentElement.style.overflow).toBe('')
    }
  )
  it('does not take focus back when the user blurred the menu before resizing', async () => {
    await openMenu()
    wrapper.get<HTMLElement>('nav a').element.blur()
    Object.assign(desktop, { matches: true })
    resize()
    await nextTick()
    expect(menu.menuOpen.value).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })
  it('respects an explicit focus destination during the breakpoint change', async () => {
    await openMenu()
    Object.assign(desktop, { matches: true })
    wrapper.get<HTMLElement>('#content').element.focus()
    resize()
    await nextTick()
    expect(menu.menuOpen.value).toBe(false)
    expect(document.activeElement?.id).toBe('content')
  })
  it.each(['before-open', 'while-open'] as const)(
    'preserves another overlay lock acquired %s when closed and unmounted',
    async (when) => {
      if (when === 'before-open') lockBodyScroll()
      await openMenu()
      if (when === 'while-open') lockBodyScroll()
      await wrapper.get('#trigger').trigger('click')
      expect(document.documentElement.style.overflow).toBe('hidden')
      wrapper.unmount()
      expect(document.documentElement.style.overflow).toBe('hidden')
      unlockBodyScroll()
      expect(document.documentElement.style.overflow).toBe('')
    }
  )
  it('does not release another overlay lock when unmounted without opening', () => {
    lockBodyScroll()
    wrapper.unmount()
    expect(document.documentElement.style.overflow).toBe('hidden')
    unlockBodyScroll()
    expect(document.documentElement.style.overflow).toBe('')
  })
  it('releases only its own lock when unmounted with an open menu', async () => {
    await openMenu()
    lockBodyScroll()
    wrapper.unmount()
    expect(document.documentElement.style.overflow).toBe('hidden')
    unlockBodyScroll()
    expect(document.documentElement.style.overflow).toBe('')
  })
  it('restores the original scroll position and inline styles after closing', async () => {
    document.documentElement.style.overflow = 'clip'
    document.body.style.paddingRight = '3px'
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(640)
    try {
      await openMenu()
      expect(document.body.style.position).toBe('fixed')
      expect(document.body.style.top).toBe('-640px')
      await wrapper.get('#trigger').trigger('click')
      expect(document.documentElement.style.overflow).toBe('clip')
      expect(document.body.style.position).toBe('')
      expect(document.body.style.paddingRight).toBe('3px')
      expect(window.scrollTo).toHaveBeenCalledWith({ left: 0, top: 640, behavior: 'instant' })
    } finally {
      document.documentElement.style.overflow = ''
      document.body.style.paddingRight = ''
    }
  })
})
