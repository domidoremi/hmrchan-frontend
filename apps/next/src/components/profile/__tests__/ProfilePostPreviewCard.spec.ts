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
  it('shows the existing placeholder icon and copy when a thumbnail fails to load', async () => {
    const wrapper = mount(ProfilePostPreviewCard, {
      props: {
        preview: {
          ...preview,
          thumbnailUrl: '/api/v1/media/first/thumbnail?size=medium',
        },
        emptyLabel: 'Preview unavailable',
        emptyHint: 'Open this item to read it.',
      },
    })

    await wrapper.get('img').trigger('error')

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('.post-preview-card__placeholder-icon svg').exists()).toBe(true)
    expect(wrapper.get('.post-preview-card__placeholder-label').text()).toBe('Preview unavailable')
    expect(wrapper.get('.post-preview-card__placeholder-hint').text()).toBe(
      'Open this item to read it.'
    )
  })

  it('shows a replacement thumbnail after the previous source failed', async () => {
    const wrapper = mount(ProfilePostPreviewCard, {
      props: {
        preview: {
          ...preview,
          thumbnailUrl: '/api/v1/media/first/thumbnail?size=medium',
        },
      },
    })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('.post-preview-card__placeholder').exists()).toBe(true)

    await wrapper.setProps({
      preview: {
        ...preview,
        thumbnailUrl: '/api/v1/media/second/thumbnail?size=medium',
      },
    })

    expect(wrapper.get('img').attributes('src')).toContain('/second/thumbnail?size=medium')
    expect(wrapper.find('.post-preview-card__placeholder').exists()).toBe(false)
  })

  it.each(['Enter', ' '])('selects the focused card once per press of %s', (key) => {
    const wrapper = mount(ProfilePostPreviewCard, { props: { preview } })
    function keydown(repeat = false) {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })
      wrapper.element.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }

    keydown()
    expect(wrapper.emitted('select')).toEqual([[preview]])
    keydown(true)
    expect(wrapper.emitted('select')).toHaveLength(1)
    keydown()
    expect(wrapper.emitted('select')).toEqual([[preview], [preview]])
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
