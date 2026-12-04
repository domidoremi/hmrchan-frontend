import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SafeHtml from '../SafeHtml.vue'

describe('SafeHtml', () => {
  it('renders sanitized rich text both initially and when the HTML changes', async () => {
    const wrapper = mount(SafeHtml, {
      props: {
        as: 'span',
        html: '<em data-extra="omit">Subtitle</em>',
      },
    })

    expect(wrapper.element.tagName).toBe('SPAN')
    expect(wrapper.get('em').text()).toBe('Subtitle')
    expect(wrapper.get('em').attributes('data-extra')).toBeUndefined()

    await wrapper.setProps({ html: '<a href="https://example.com/schedule">Schedule</a>' })

    expect(wrapper.find('em').exists()).toBe(false)
    expect(wrapper.get('a').attributes('href')).toBe('https://example.com/schedule')
    expect(wrapper.get('a').attributes('rel')).toBe('noopener noreferrer nofollow')
  })
})
