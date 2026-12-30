import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { homeSectionAnchors } from '@/config/homeSections'
import HomeQuickNav from '../HomeQuickNav.vue'

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

function dispatch(target: Element, type: string, properties: Record<string, unknown>) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  for (const [key, value] of Object.entries(properties)) {
    Object.defineProperty(event, key, { value })
  }
  target.dispatchEvent(event)
}

describe('HomeQuickNav', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', originalMatchMedia)
    } else {
      Reflect.deleteProperty(window, 'matchMedia')
    }
  })

  it('cancels a drag without changing the dock side', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: true })),
    })
    const wrapper = mount(HomeQuickNav, {
      props: {
        anchors: homeSectionAnchors,
        activeId: 'home-fold',
        side: 'right',
      },
      global: { mocks: { $t: (key: string) => key } },
    })
    const nav = wrapper.get('.home-quick-nav').element

    dispatch(nav, 'pointerdown', {
      button: 0,
      pointerId: 7,
      pointerType: 'touch',
      clientX: 300,
      clientY: 120,
    })
    dispatch(nav, 'pointermove', {
      pointerId: 7,
      clientX: 50,
      clientY: 120,
    })
    await nextTick()
    expect(wrapper.classes()).toContain('is-dragging')

    dispatch(nav, 'pointercancel', {
      pointerId: 7,
      clientX: 100,
      clientY: 120,
    })
    await nextTick()

    expect(wrapper.emitted('update:side')).toBeUndefined()
    expect(wrapper.classes()).not.toContain('is-dragging')
    dispatch(wrapper.get('button').element, 'click', {})
    expect(wrapper.emitted('navigate')).toEqual([['home-fold']])
    wrapper.unmount()
  })
})
