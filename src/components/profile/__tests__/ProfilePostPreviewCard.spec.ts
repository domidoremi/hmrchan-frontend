import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import ProfilePostPreviewCard from '../ProfilePostPreviewCard.vue'
import type { PostPreviewModel } from '../postPreview'

const preview: PostPreviewModel = {
  id: 'preview-1',
  postId: 'post-1',
  title: 'Example post',
  thumbnailUrl: '/images/preview-a.jpg',
  target: '/post/post-1',
}

describe('ProfilePostPreviewCard', () => {
  it('shows the placeholder when the post has no thumbnail', () => {
    const wrapper = mount(ProfilePostPreviewCard, {
      props: { preview: { ...preview, thumbnailUrl: null } },
    })

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('.post-preview-card__placeholder-label').text()).toBe('No preview')
    expect(wrapper.get('.post-preview-card__placeholder-hint').text()).toBe(
      'This item has no media thumbnail yet.'
    )
  })

  it('shows the supplied placeholder after an image error and keeps the card selectable', async () => {
    const wrapper = mount(ProfilePostPreviewCard, {
      props: {
        preview,
        emptyLabel: 'Preview unavailable',
        emptyHint: 'Open the post to see more.',
      },
      slots: { badge: '<span class="saved-badge">Saved</span>' },
    })

    await wrapper.get('img').trigger('error')

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('.post-preview-card__placeholder-label').text()).toBe('Preview unavailable')
    expect(wrapper.get('.post-preview-card__placeholder-hint').text()).toBe(
      'Open the post to see more.'
    )
    expect(wrapper.get('.saved-badge').text()).toBe('Saved')

    await wrapper.get('article').trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('select')).toEqual([[preview]])
  })

  it('renders a new thumbnail after the previous source failed', async () => {
    const wrapper = mount(ProfilePostPreviewCard, { props: { preview } })

    await wrapper.get('img').trigger('error')

    expect(wrapper.find('.post-preview-card__placeholder').exists()).toBe(true)

    await wrapper.setProps({ preview: { ...preview, thumbnailUrl: '/images/preview-b.jpg' } })

    expect(wrapper.get('img').attributes('src')).toBe('/images/preview-b.jpg')
    expect(wrapper.find('.post-preview-card__placeholder').exists()).toBe(false)
  })
})
