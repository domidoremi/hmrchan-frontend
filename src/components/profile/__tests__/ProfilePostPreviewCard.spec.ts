import { enableAutoUnmount, mount } from '@vue/test-utils'
import { h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ControlButton from '@/components/appearance/ControlButton.vue'
import ProfilePostPreviewCard from '../ProfilePostPreviewCard.vue'

enableAutoUnmount(afterEach)

const preview = {
  id: 'favorite-1',
  postId: 'post-1',
  title: 'Saved post',
  target: '/post/post-1',
  thumbnailUrl: null,
}

describe('ProfilePostPreviewCard', () => {
  it.each(['Enter', ' '])('selects the focused card with %s', (key) => {
    const wrapper = mount(ProfilePostPreviewCard, { props: { preview } })
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })

    wrapper.element.dispatchEvent(event)

    expect(wrapper.emitted('select')).toEqual([[preview]])
    expect(event.defaultPrevented).toBe(true)
  })

  it.each(['Enter', ' '])('preserves the slotted action button keyboard behavior for %s', (key) => {
    const onAction = vi.fn()
    const wrapper = mount(ProfilePostPreviewCard, {
      props: { preview },
      slots: {
        actions: () =>
          h(
            ControlButton,
            {
              onClick: (event: MouseEvent) => {
                event.stopPropagation()
                onAction()
              },
            },
            () => 'Edit favorite'
          ),
      },
    })
    const action = wrapper.get('button')
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })

    action.element.dispatchEvent(event)

    expect(wrapper.emitted('select')).toBeUndefined()
    expect(event.defaultPrevented).toBe(false)

    action.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onAction).toHaveBeenCalledOnce()
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('selects the card when its content is clicked', async () => {
    const wrapper = mount(ProfilePostPreviewCard, { props: { preview } })

    await wrapper.get('.post-preview-card__title').trigger('click')

    expect(wrapper.emitted('select')).toEqual([[preview]])
  })
})
