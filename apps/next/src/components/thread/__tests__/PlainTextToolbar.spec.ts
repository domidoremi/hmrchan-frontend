import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import PlainTextToolbar from '../PlainTextToolbar.vue'

enableAutoUnmount(afterEach)

const mountTargets: HTMLElement[] = []

afterEach(() => {
  for (const target of mountTargets.splice(0)) target.remove()
})

function mountToolbar(props: { disabled?: boolean; showMediaAction?: boolean } = {}) {
  const target = document.createElement('div')
  document.body.append(target)
  mountTargets.push(target)
  return mount(PlainTextToolbar, {
    props,
    attachTo: target,
    shallow: true,
    global: { mocks: { $t: (key: string) => key } },
  })
}

describe('PlainTextToolbar keyboard navigation', () => {
  it('keeps one tab stop and remembers a tool focused by the user', async () => {
    const wrapper = mountToolbar()
    const first = wrapper.get<HTMLButtonElement>('[aria-label="comment.toolbar.emoji"]')
    const link = wrapper.get<HTMLButtonElement>('[aria-label="comment.toolbar.link"]')

    expect(wrapper.findAll('button[tabindex="0"]').map((button) => button.element)).toEqual([
      first.element,
    ])
    link.element.focus()
    await nextTick()

    expect(wrapper.findAll('button[tabindex="0"]').map((button) => button.element)).toEqual([
      link.element,
    ])
    expect(wrapper.emitted('action')).toBeUndefined()
  })

  it.each([
    { direction: 'ltr', key: 'ArrowRight', expected: 'mention' },
    { direction: 'ltr', key: 'ArrowLeft', expected: 'media' },
    { direction: 'rtl', key: 'ArrowRight', expected: 'media' },
    { direction: 'rtl', key: 'ArrowLeft', expected: 'mention' },
  ])(
    'moves and wraps with $key in $direction without inserting text',
    async ({ direction, key, expected }) => {
      const wrapper = mountToolbar({ showMediaAction: true })
      wrapper.element.style.direction = direction
      const first = wrapper.get<HTMLButtonElement>('[aria-label="comment.toolbar.emoji"]')
      first.element.focus()
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })

      first.element.dispatchEvent(event)
      await nextTick()

      const destination = wrapper.get<HTMLButtonElement>(
        `[aria-label="comment.toolbar.${expected}"]`
      )
      expect(document.activeElement).toBe(destination.element)
      expect(destination.attributes('tabindex')).toBe('0')
      expect(first.attributes('tabindex')).toBe('-1')
      expect(event.defaultPrevented).toBe(true)
      expect(wrapper.emitted('action')).toBeUndefined()
    }
  )

  it.each([
    { key: 'Home', expected: 'emoji' },
    { key: 'End', expected: 'code' },
  ])('moves to the visible $key tool without activating it', async ({ key, expected }) => {
    const wrapper = mountToolbar()
    const link = wrapper.get<HTMLButtonElement>('[aria-label="comment.toolbar.link"]')
    link.element.focus()

    await link.trigger('keydown', { key })

    expect(document.activeElement).toBe(
      wrapper.get(`[aria-label="comment.toolbar.${expected}"]`).element
    )
    expect(wrapper.emitted('action')).toBeUndefined()
  })

  it('restores a tab stop without moving focus when the optional media tool disappears', async () => {
    const wrapper = mountToolbar({ showMediaAction: true })
    wrapper.get<HTMLButtonElement>('[aria-label="comment.toolbar.media"]').element.focus()
    await nextTick()
    const outside = document.createElement('button')
    wrapper.element.parentElement?.append(outside)
    outside.focus()

    await wrapper.setProps({ showMediaAction: false })

    expect(wrapper.find('[aria-label="comment.toolbar.media"]').exists()).toBe(false)
    expect(wrapper.findAll('button[tabindex="0"]').map((button) => button.element)).toEqual([
      wrapper.get('[aria-label="comment.toolbar.emoji"]').element,
    ])
    expect(document.activeElement).toBe(outside)
  })

  it('does not navigate or activate tools while disabled', async () => {
    const wrapper = mountToolbar({ disabled: true })
    const first = wrapper.get<HTMLButtonElement>('button')
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    })

    first.element.dispatchEvent(event)
    first.element.click()
    await nextTick()

    expect(
      wrapper.findAll<HTMLButtonElement>('button').every((button) => button.element.disabled)
    ).toBe(true)
    expect(event.defaultPrevented).toBe(false)
    expect(document.activeElement).not.toBe(first.element)
    expect(wrapper.emitted('action')).toBeUndefined()
  })

  it.each([
    { key: 'Tab' },
    { key: 'Enter' },
    { key: ' ' },
    { key: 'ArrowRight', altKey: true },
    { key: 'ArrowRight', ctrlKey: true },
    { key: 'ArrowRight', metaKey: true },
    { key: 'ArrowRight', isComposing: true },
    { key: 'ArrowRight', keyCode: 229 },
  ])('preserves native keyboard handling for %j', async (keys) => {
    const wrapper = mountToolbar()
    const first = wrapper.get<HTMLButtonElement>('button')
    first.element.focus()
    const event = new KeyboardEvent('keydown', { ...keys, bubbles: true, cancelable: true })

    first.element.dispatchEvent(event)
    await nextTick()

    expect(document.activeElement).toBe(first.element)
    expect(event.defaultPrevented).toBe(false)
    expect(wrapper.emitted('action')).toBeUndefined()
  })

  it('emits the chosen action once when the focused tool is activated', async () => {
    const wrapper = mountToolbar({ showMediaAction: true })
    const media = wrapper.get<HTMLButtonElement>('[aria-label="comment.toolbar.media"]')
    media.element.focus()

    media.element.click()
    await nextTick()

    expect(wrapper.emitted('action')).toEqual([['media']])
  })
})
