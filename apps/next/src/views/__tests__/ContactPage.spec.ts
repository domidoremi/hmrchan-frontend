import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import messages from '@/i18n/locales/zh-CN.json'
import ContactPage from '@/views/ContactPage.vue'

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn() }))
vi.mock('@/api/contactService', () => ({ contactService: { sendMessage: mocks.sendMessage } }))
async function setup(attachTo?: HTMLElement) {
  const otherPage = { template: '<p>Another page</p>' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: otherPage },
      { path: '/contact', component: ContactPage },
      { path: '/community', component: otherPage },
    ],
  })
  await router.push('/contact')
  const wrapper = mount(
    {
      components: { RouterView },
      template:
        '<RouterView v-slot="{ Component }"><KeepAlive><component :is="Component" /></KeepAlive></RouterView>',
    },
    {
      ...(attachTo ? { attachTo } : {}),
      global: {
        plugins: [
          router,
          createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': messages } }),
        ],
      },
    }
  )
  return { router, wrapper }
}
async function fill(wrapper: Awaited<ReturnType<typeof setup>>['wrapper']) {
  await wrapper.get('#contact-name').setValue('Test reader')
  await wrapper.get('#contact-email').setValue('reader@example.invalid')
  await wrapper.get('#contact-subject').setValue('Image display')
  await wrapper.get('#contact-message').setValue('A photo does not load.')
  await wrapper.get('input[value="bug"]').setValue(true)
}
function attemptUnload() {
  return window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
}
beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
describe('ContactPage', () => {
  it('reveals the whole message field after native focus scrolling', async () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback)
    )
    const { wrapper } = await setup(document.body)
    const textarea = wrapper.get<HTMLTextAreaElement>('#contact-message').element
    textarea.scrollIntoView = vi.fn()
    textarea.focus()
    expect(textarea.matches(':focus-visible')).toBe(true)
    expect(textarea.scrollIntoView).not.toHaveBeenCalled()
    frames.forEach((callback) => callback(0))
    expect(textarea.scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest',
      inline: 'nearest',
      behavior: 'instant',
    })
    wrapper.unmount()
  })
  it('does not scroll when the field has no visible focus ring', async () => {
    const frame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)
    const { wrapper } = await setup(document.body)
    const textarea = wrapper.get<HTMLTextAreaElement>('#contact-message').element
    const matches = vi.spyOn(textarea, 'matches').mockReturnValue(false)
    textarea.scrollIntoView = vi.fn()
    textarea.focus()
    expect(frame).not.toHaveBeenCalled()
    expect(textarea.scrollIntoView).not.toHaveBeenCalled()
    matches.mockRestore()
    wrapper.unmount()
  })
  it('does not scroll a stale field after focus moves or the page unmounts', async () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback)
    )
    const { wrapper } = await setup(document.body)
    const textarea = wrapper.get<HTMLTextAreaElement>('#contact-message').element
    textarea.scrollIntoView = vi.fn()
    textarea.focus()
    wrapper.get<HTMLInputElement>('#contact-subject').element.focus()
    frames.splice(0).forEach((callback) => callback(0))
    expect(textarea.scrollIntoView).not.toHaveBeenCalled()
    textarea.focus()
    wrapper.unmount()
    frames.splice(0).forEach((callback) => callback(0))
    expect(textarea.scrollIntoView).not.toHaveBeenCalled()
  })
  it('submits the selected category and message, then confirms success', async () => {
    mocks.sendMessage.mockResolvedValue({ success: true })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { router, wrapper } = await setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.sendMessage).toHaveBeenCalledWith({
      name: 'Test reader',
      email: 'reader@example.invalid',
      subject: '问题反馈｜Image display',
      message: 'A photo does not load.',
    })
    expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)
    expect((wrapper.get('#contact-message').element as HTMLTextAreaElement).value).toBe('')
    expect(attemptUnload()).toBe(true)
    await router.push('/community')
    expect(router.currentRoute.value.path).toBe('/community')
    expect(confirm).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('retains the message when a transport error leaves delivery unconfirmed', async () => {
    mocks.sendMessage.mockRejectedValue(new Error('unavailable'))
    const { wrapper } = await setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(messages.contact.unconfirmed)
    expect((wrapper.get('#contact-message').element as HTMLTextAreaElement).value).toBe(
      'A photo does not load.'
    )
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    wrapper.unmount()
  })
  it.each([{ success: false }, { success: 'false' }, { success: 1 }, {}, undefined])(
    'keeps every field when the server does not confirm submission: %j',
    async (receipt) => {
      mocks.sendMessage.mockResolvedValue(receipt)
      const { wrapper } = await setup()
      try {
        await fill(wrapper)
        await wrapper.get('form').trigger('submit')
        await flushPromises()
        expect(wrapper.find('[role="status"]').exists()).toBe(false)
        expect(wrapper.get('[role="alert"]').text()).toBe(
          receipt && 'success' in receipt && receipt.success === false
            ? messages.contact.error
            : messages.contact.unconfirmed
        )
        expect(wrapper.get<HTMLInputElement>('#contact-name').element.value).toBe('Test reader')
        expect(wrapper.get<HTMLInputElement>('#contact-email').element.value).toBe(
          'reader@example.invalid'
        )
        expect(wrapper.get<HTMLInputElement>('#contact-subject').element.value).toBe(
          'Image display'
        )
        expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe(
          'A photo does not load.'
        )
        expect(wrapper.get<HTMLInputElement>('input[value="bug"]').element.checked).toBe(true)
        expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
        expect(attemptUnload()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )
  it('allows leaving a fresh form or a form whose inputs were cleared', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { router, wrapper } = await setup()
    try {
      expect(attemptUnload()).toBe(true)
      await router.push('/community')
      expect(router.currentRoute.value.path).toBe('/community')
      await router.push('/contact')
      const subject = wrapper.get('#contact-subject')
      await subject.setValue('Unsent draft')
      expect(attemptUnload()).toBe(false)
      await subject.setValue('')
      expect(attemptUnload()).toBe(true)
      await router.push('/community')
      expect(router.currentRoute.value.path).toBe('/community')
      expect(confirm).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })
  it('keeps the draft on canceled navigation and only guards the active contact page', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    const { router, wrapper } = await setup()
    try {
      await fill(wrapper)
      await router.push('/community')
      expect(router.currentRoute.value.path).toBe('/contact')
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe(
        'A photo does not load.'
      )
      expect(attemptUnload()).toBe(false)
      await router.push('/community')
      expect(router.currentRoute.value.path).toBe('/community')
      expect(attemptUnload()).toBe(true)
      await router.push('/')
      expect(confirm).toHaveBeenCalledTimes(2)
      await router.push('/contact')
      expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe(
        'A photo does not load.'
      )
      expect(attemptUnload()).toBe(false)
    } finally {
      wrapper.unmount()
    }
    expect(attemptUnload()).toBe(true)
  })
  it('prevents duplicate requests while a submission is pending', async () => {
    let finish: ((value: { success: boolean }) => void) | undefined
    mocks.sendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const { wrapper } = await setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    finish?.({ success: true })
    await flushPromises()
    wrapper.unmount()
  })
  it.each([
    ['button[type="submit"]', 'rejected'],
    ['button[type="submit"]', 'declined'],
    ['#contact-subject', 'rejected'],
    ['#contact-subject', 'declined'],
  ])('restores %s after a %s submission so the draft can be retried', async (selector, outcome) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const pending = Promise.withResolvers<{ success: boolean }>()
    mocks.sendMessage.mockReturnValueOnce(pending.promise)
    const { wrapper } = await setup(document.body)
    try {
      await fill(wrapper)
      const control = wrapper.get<HTMLElement>(selector).element
      control.focus()
      await wrapper.get('form').trigger('submit')
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      // jsdom keeps focus when a fieldset is disabled; Chromium blurs it to body.
      control.blur()
      expect(document.activeElement).toBe(document.body)
      if (outcome === 'rejected') pending.reject(new Error('unavailable'))
      else pending.resolve({ success: false })
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toBe(
        outcome === 'declined' ? messages.contact.error : messages.contact.unconfirmed
      )
      expect(document.activeElement).toBe(control)
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe(
        'A photo does not load.'
      )
      mocks.sendMessage.mockResolvedValueOnce({ success: true })
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(mocks.sendMessage).toHaveBeenCalledTimes(2)
      expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)
    } finally {
      wrapper.unmount()
    }
  })
  it.each(['focus', 'pointer', 'keyboard', 'window'])(
    'does not restore form focus after the user moves away with %s',
    async (interaction) => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      const pending = Promise.withResolvers<{ success: boolean }>()
      mocks.sendMessage.mockReturnValueOnce(pending.promise)
      const { wrapper } = await setup(document.body)
      try {
        await fill(wrapper)
        const control = wrapper.get<HTMLButtonElement>('button[type="submit"]').element
        const restore = vi.spyOn(control, 'focus')
        control.focus()
        await wrapper.get('form').trigger('submit')
        control.blur()
        restore.mockClear()
        if (interaction === 'focus') {
          const link = wrapper.get<HTMLAnchorElement>('a[href="/.well-known/security.txt"]').element
          link.focus()
          link.blur()
        } else if (interaction === 'pointer') {
          document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
        } else if (interaction === 'keyboard') {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
        } else {
          window.dispatchEvent(new Event('blur'))
        }
        pending.reject(new Error('unavailable'))
        await flushPromises()
        expect(wrapper.get('[role="alert"]').text()).toBe(messages.contact.unconfirmed)
        expect(restore).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(document.body)
      } finally {
        wrapper.unmount()
      }
    }
  )
  it('does not restore focus after a successful submission', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const pending = Promise.withResolvers<{ success: boolean }>()
    mocks.sendMessage.mockReturnValueOnce(pending.promise)
    const { wrapper } = await setup(document.body)
    try {
      await fill(wrapper)
      const control = wrapper.get<HTMLButtonElement>('button[type="submit"]').element
      const restore = vi.spyOn(control, 'focus')
      control.focus()
      await wrapper.get('form').trigger('submit')
      control.blur()
      restore.mockClear()
      pending.resolve({ success: true })
      await flushPromises()
      expect(restore).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(document.body)
      expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)
    } finally {
      wrapper.unmount()
    }
  })
  it('does not restore focus after the page unmounts', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const pending = Promise.withResolvers<{ success: boolean }>()
    mocks.sendMessage.mockReturnValueOnce(pending.promise)
    const { wrapper } = await setup(document.body)
    await fill(wrapper)
    const control = wrapper.get<HTMLButtonElement>('button[type="submit"]').element
    const restore = vi.spyOn(control, 'focus')
    control.focus()
    await wrapper.get('form').trigger('submit')
    control.blur()
    restore.mockClear()
    wrapper.unmount()
    pending.reject(new Error('unavailable'))
    await flushPromises()
    expect(restore).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })
})
