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

  it.each([
    { key: 'ArrowRight', initial: 0, expected: 1 },
    { key: 'ArrowLeft', initial: 0, expected: 4 },
    { key: 'Home', initial: 2, expected: 0 },
    { key: 'End', initial: 0, expected: 4 },
  ])('moves focus with the current card on $key', async ({ key, initial, expected }) => {
    const wrapper = mount(SpatialGallery, {
      attachTo: document.body,
      props: { items, animated: true },
    })
    try {
      if (initial) await wrapper.findAll('.spatial-gallery__card')[initial]!.trigger('click')
      const previous = wrapper.get<HTMLButtonElement>('.is-current')
      previous.element.focus()
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })

      previous.element.dispatchEvent(event)
      await nextTick()

      const current = wrapper.get<HTMLButtonElement>('.is-current')
      expect(current.attributes('aria-label')).toBe(`Photo ${expected}`)
      expect(event.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(current.element)
      expect(current.element.tabIndex).toBe(0)
      expect(previous.element.tabIndex).toBe(-1)
      current.element.click()
      expect(wrapper.emitted('select')).toEqual([[expected]])
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps focus on the stage when browsing without a focused card', async () => {
    const wrapper = mount(SpatialGallery, {
      attachTo: document.body,
      props: { items, animated: false },
    })
    try {
      const stage = wrapper.get<HTMLElement>('.spatial-gallery__stage')
      stage.element.focus()
      await stage.trigger('keydown', { key: 'ArrowRight' })
      await nextTick()

      expect(wrapper.get('.is-current').attributes('aria-label')).toBe('Photo 1')
      expect(document.activeElement).toBe(stage.element)
    } finally {
      wrapper.unmount()
    }
  })

  it('does not reclaim focus after the user moves away during a keyboard update', async () => {
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    const wrapper = mount(SpatialGallery, {
      attachTo: document.body,
      props: { items, animated: true },
    })
    try {
      const card = wrapper.get<HTMLButtonElement>('.is-current')
      card.element.focus()
      card.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
      outside.focus()
      await nextTick()

      expect(wrapper.get('.is-current').attributes('aria-label')).toBe('Photo 4')
      expect(document.activeElement).toBe(outside)
    } finally {
      wrapper.unmount()
      outside.remove()
    }
  })

  describe.each(['ArrowLeft', 'ArrowRight', 'Home', 'End'])('input method %s', (key) => {
    it.each([
      { isComposing: true, keyCode: 0 },
      { isComposing: false, keyCode: 229 },
    ])('preserves selection and default behavior ($isComposing, $keyCode)', async (composition) => {
      const wrapper = mount(SpatialGallery, { props: { items, animated: true } })
      try {
        await wrapper.findAll('.spatial-gallery__card')[2]!.trigger('click')
        const event = new KeyboardEvent('keydown', {
          key,
          ...composition,
          bubbles: true,
          cancelable: true,
        })
        wrapper.get('.is-current').element.dispatchEvent(event)
        await nextTick()

        expect(wrapper.get('.is-current').attributes('aria-label')).toBe('Photo 2')
        expect(event.defaultPrevented).toBe(false)
        expect(wrapper.emitted('select')).toBeUndefined()
      } finally {
        wrapper.unmount()
      }
    })
  })

  it.each([
    ['lostpointercapture', 11],
    ['pointerup', 12],
    ['pointercancel', 12],
    ['lostpointercapture', 12],
  ] as const)('continues dragging after %s on pointer %i', async (type, pointerId) => {
    const wrapper = mount(SpatialGallery, { props: { items, animated: true } })
    const stage = wrapper.find('.spatial-gallery__stage')
    const element = stage.element as HTMLElement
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
    dispatch(pointerId === 11 ? wrapper.get('.is-current').element : element, type, { pointerId })
    expect(element.releasePointerCapture).not.toHaveBeenCalled()
    dispatch(element, 'pointermove', { pointerId: 11, clientX: 100, clientY: 100 })
    dispatch(element, 'pointerup', { pointerId: 11 })
    await nextTick()
    expect(wrapper.find('.is-current').attributes('aria-label')).toBe('Photo 1')
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
    wrapper.get('.is-current').element.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })
  it.each(['pointercancel', 'pointerup', 'lostpointercapture'])(
    'allows keyboard activation after a horizontal drag ends with %s',
    async (type) => {
      const wrapper = mount(SpatialGallery, { props: { items, animated: true } })
      const stage = wrapper.get('.spatial-gallery__stage').element as HTMLElement
      stage.setPointerCapture = vi.fn()
      stage.hasPointerCapture = vi.fn(() => true)
      stage.releasePointerCapture = vi.fn()
      const dispatch = (target: Element, type: string, properties: Record<string, unknown>) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        for (const [key, value] of Object.entries(properties)) {
          Object.defineProperty(event, key, { value })
        }
        target.dispatchEvent(event)
      }
      const card = wrapper.get('.is-current').element
      dispatch(card, 'pointerdown', {
        isPrimary: true,
        button: 0,
        pointerId: 12,
        clientX: 200,
        clientY: 100,
      })
      dispatch(stage, 'pointermove', { pointerId: 12, clientX: 160, clientY: 100 })
      dispatch(stage, type, { pointerId: 12 })
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }))
      expect(wrapper.emitted('select')).toEqual([[0]])
      wrapper.unmount()
    }
  )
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
