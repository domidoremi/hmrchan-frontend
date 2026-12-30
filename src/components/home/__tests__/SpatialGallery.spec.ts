import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import SpatialGallery from '../SpatialGallery.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@vueuse/core', () => ({ useMediaQuery: () => ref(false) }))
const items = Array.from({ length: 5 }, (_, index) => ({
  id: String(index),
  title: `Photo ${index}`,
  author: 'Momi',
}))

describe('spatial gallery', () => {
  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'leaves composition navigation alone (%j)',
    async (composition) => {
      const wrapper = mount(SpatialGallery, { props: { items, animated: false } })
      try {
        await wrapper.get('.spatial-gallery__stage').trigger('keydown', {
          key: 'End',
          ...composition,
        })
        expect(wrapper.get('.is-current').attributes('aria-label')).toBe('Photo 0')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps keyboard focus on the current card across navigation and activates it once', async () => {
    const wrapper = mount(SpatialGallery, {
      attachTo: document.body,
      props: { items, animated: true },
    })
    try {
      const cards = wrapper.findAll<HTMLButtonElement>('.spatial-gallery__card')
      cards[0]!.element.focus()
      for (const [key, index] of [
        ['ArrowLeft', 4],
        ['ArrowRight', 0],
        ['ArrowRight', 1],
        ['End', 4],
        ['Home', 0],
        ['ArrowRight', 1],
      ] as const) {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        )
        await nextTick()
        expect(wrapper.find('.is-current').element).toBe(cards[index]!.element)
        expect(document.activeElement).toBe(cards[index]!.element)
        expect(cards.map((card) => card.element.tabIndex)).toEqual(
          cards.map((_, cardIndex) => (cardIndex === index ? 0 : -1))
        )
      }
      expect(wrapper.emitted('select')).toBeUndefined()
      ;(document.activeElement as HTMLButtonElement).click()
      await nextTick()
      expect(wrapper.emitted('select')).toEqual([[1]])
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps card identity across arrangements and supports keyboard browsing', async () => {
    const wrapper = mount(SpatialGallery, { props: { items, animated: true } })
    const card = wrapper.find('.spatial-gallery__card').element
    await wrapper.findAll('.spatial-gallery__modes button')[1]!.trigger('click')
    expect(wrapper.attributes('data-mode')).toBe('stack')
    expect(wrapper.find('.spatial-gallery__card').element).toBe(card)
    await wrapper.find('.spatial-gallery__stage').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 1')
    await wrapper.find('.is-current').trigger('click')
    expect(wrapper.emitted('select')).toEqual([[1]])
    await wrapper.find('.spatial-gallery__stage').trigger('keydown', { key: 'Home' })
    expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 0')
    wrapper.unmount()
  })

  it('preserves stage and footer focus when browsing without a focused card', async () => {
    const wrapper = mount(SpatialGallery, {
      attachTo: document.body,
      props: { items, animated: false },
    })
    try {
      const stage = wrapper.find<HTMLElement>('.spatial-gallery__stage')
      stage.element.focus()
      await stage.trigger('keydown', { key: 'ArrowRight' })
      expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 1')
      expect(document.activeElement).toBe(stage.element)

      const nextButton = wrapper.findAll<HTMLButtonElement>(
        '.spatial-gallery__pagination button'
      )[1]!
      nextButton.element.focus()
      await nextButton.trigger('click')
      expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 2')
      expect(document.activeElement).toBe(nextButton.element)

      wrapper
        .find('.spatial-gallery__card')
        .element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await nextTick()
      expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 0')
      expect(document.activeElement).toBe(nextButton.element)
      expect(wrapper.emitted('select')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['external-focus', 'unmount'] as const)(
    'does not restore queued card focus after %s',
    async (change) => {
      const external = document.createElement('button')
      document.body.append(external)
      const wrapper = mount(SpatialGallery, {
        attachTo: document.body,
        props: { items, animated: true },
      })
      const cards = wrapper.findAll<HTMLButtonElement>('.spatial-gallery__card')
      const focusNextCard = vi.spyOn(cards[1]!.element, 'focus')
      let mounted = true
      try {
        cards[0]!.element.focus()
        cards[0]!.element.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        )
        if (change === 'external-focus') external.focus()
        else {
          wrapper.unmount()
          mounted = false
        }
        await nextTick()
        expect(focusNextCard).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(change === 'external-focus' ? external : document.body)
      } finally {
        if (mounted) wrapper.unmount()
        focusNextCard.mockRestore()
        external.remove()
      }
    }
  )

  it('continues a touch drag when implicit card capture transfers to the stage', async () => {
    const wrapper = mount(SpatialGallery, {
      attachTo: document.body,
      props: { items, animated: true },
    })
    const stage = wrapper.find('.spatial-gallery__stage')
    const element = stage.element as HTMLElement
    element.focus()
    element.setPointerCapture = vi.fn()
    element.hasPointerCapture = vi.fn(() => true)
    element.releasePointerCapture = vi.fn()
    const dispatch = (target: Element, type: string, properties: Record<string, unknown>) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      for (const [key, value] of Object.entries(properties))
        Object.defineProperty(event, key, { value })
      target.dispatchEvent(event)
    }
    dispatch(wrapper.find('.is-current').element, 'pointerdown', {
      isPrimary: true,
      button: 0,
      pointerId: 11,
      pointerType: 'touch',
      clientX: 200,
      clientY: 100,
    })
    dispatch(element, 'pointermove', { pointerId: 11, clientX: 160, clientY: 100 })
    dispatch(wrapper.find('.is-current').element, 'lostpointercapture', { pointerId: 11 })
    dispatch(element, 'pointermove', { pointerId: 11, clientX: 100, clientY: 100 })
    dispatch(element, 'pointerup', { pointerId: 11 })
    await nextTick()
    expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 1')
    expect(document.activeElement).toBe(element)
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })
  it('ignores another pointer ending while a touch drag is active', async () => {
    const wrapper = mount(SpatialGallery, { props: { items, animated: true } })
    const stage = wrapper.find('.spatial-gallery__stage')
    const element = stage.element as HTMLElement
    element.setPointerCapture = vi.fn()
    element.hasPointerCapture = vi.fn(() => false)
    const dispatch = (target: Element, type: string, properties: Record<string, unknown>) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      for (const [key, value] of Object.entries(properties))
        Object.defineProperty(event, key, { value })
      target.dispatchEvent(event)
    }

    dispatch(wrapper.find('.is-current').element, 'pointerdown', {
      isPrimary: true,
      button: 0,
      pointerId: 11,
      pointerType: 'touch',
      clientX: 200,
      clientY: 100,
    })
    dispatch(element, 'pointermove', { pointerId: 11, clientX: 100, clientY: 100 })
    dispatch(element, 'pointerup', { pointerId: 12 })
    dispatch(element, 'lostpointercapture', { pointerId: 12 })
    await nextTick()
    expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 0')

    dispatch(element, 'pointerup', { pointerId: 11 })
    await nextTick()
    expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 1')
    wrapper.unmount()
  })

  it('does not suppress the next click after a pointer drag is cancelled', async () => {
    const wrapper = mount(SpatialGallery, { props: { items, animated: true } })
    const stage = wrapper.find('.spatial-gallery__stage')
    const element = stage.element as HTMLElement
    element.setPointerCapture = vi.fn()
    element.hasPointerCapture = vi.fn(() => false)
    const dispatch = (target: Element, type: string, properties: Record<string, unknown>) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      for (const [key, value] of Object.entries(properties))
        Object.defineProperty(event, key, { value })
      target.dispatchEvent(event)
    }
    const currentCard = wrapper.find('.is-current').element

    dispatch(currentCard, 'pointerdown', {
      isPrimary: true,
      button: 0,
      pointerId: 12,
      pointerType: 'touch',
      clientX: 200,
      clientY: 100,
    })
    dispatch(element, 'pointermove', { pointerId: 12, clientX: 160, clientY: 100 })
    dispatch(element, 'pointercancel', { pointerId: 12 })
    await nextTick()
    dispatch(currentCard, 'click', { detail: 0 })

    expect(wrapper.emitted('select')).toEqual([[0]])
    wrapper.unmount()
  })
  it('provides a static arrangement and recovers when data changes', async () => {
    const wrapper = mount(SpatialGallery, { props: { items, animated: false } })
    expect(wrapper.classes()).toContain('spatial-gallery--still')
    await wrapper.find('.spatial-gallery__stage').trigger('keydown', { key: 'End' })
    await wrapper.setProps({ items: items.slice(0, 1) })
    expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 0')
    expect(
      wrapper
        .findAll('.spatial-gallery__pagination button')
        .every((button) => button.attributes('disabled') !== undefined)
    ).toBe(true)
    wrapper.unmount()
  })
})
