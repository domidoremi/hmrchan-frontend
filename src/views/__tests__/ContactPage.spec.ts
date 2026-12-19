import {
  enableAutoUnmount,
  flushPromises,
  mount,
  RouterLinkStub,
  type VueWrapper,
} from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import messages from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import ContactPage from '../ContactPage.vue'

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn() }))
vi.mock('@/api/contactService', () => ({ contactService: { sendMessage: mocks.sendMessage } }))
enableAutoUnmount(afterEach)
const setup = (attachTo?: HTMLElement) =>
  mount(ContactPage, {
    ...(attachTo ? { attachTo } : {}),
    global: {
      plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': messages } })],
      stubs: { RouterLink: RouterLinkStub },
    },
  })
function setupCached() {
  const visible = ref(true)
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(ContactPage) : null) }),
    }),
    {
      global: {
        plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': messages } })],
        stubs: { RouterLink: RouterLinkStub },
      },
    }
  )
  return { wrapper, visible }
}
async function fill(wrapper: VueWrapper) {
  await wrapper.get('#contact-name').setValue('Test reader')
  await wrapper.get('#contact-email').setValue('reader@example.invalid')
  await wrapper.get('#contact-subject').setValue('Image display')
  await wrapper.get('#contact-message').setValue('A photo does not load.')
  await wrapper.get('input[value="bug"]').setValue(true)
}
beforeEach(() => vi.resetAllMocks())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
describe('ContactPage', () => {
  it('reveals the whole message field after native focus scrolling', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback)
    )
    const wrapper = setup(document.body)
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
  it('does not scroll when the field has no visible focus ring', () => {
    const frame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)
    const wrapper = setup(document.body)
    const textarea = wrapper.get<HTMLTextAreaElement>('#contact-message').element
    const matches = vi.spyOn(textarea, 'matches').mockReturnValue(false)
    textarea.scrollIntoView = vi.fn()
    textarea.focus()
    expect(frame).not.toHaveBeenCalled()
    expect(textarea.scrollIntoView).not.toHaveBeenCalled()
    matches.mockRestore()
    wrapper.unmount()
  })
  it('does not scroll a stale field after focus moves or the page unmounts', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback)
    )
    const wrapper = setup(document.body)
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
    const wrapper = setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      {
        name: 'Test reader',
        email: 'reader@example.invalid',
        subject: '问题反馈｜Image display',
        message: 'A photo does not load.',
      },
      { signal: expect.any(AbortSignal) }
    )
    expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)
    expect((wrapper.get('#contact-message').element as HTMLTextAreaElement).value).toBe('')
    wrapper.unmount()
  })
  it.each([
    { field: 'name', selector: '#contact-name', value: 'Another reader' },
    { field: 'email', selector: '#contact-email', value: 'another@example.invalid' },
    { field: 'subject', selector: '#contact-subject', value: 'Another question' },
    { field: 'message', selector: '#contact-message', value: 'A new unsent message.' },
    { field: 'topic', selector: 'input[value="feature"]', value: true },
  ])(
    'clears the previous success when the next draft changes $field',
    async ({ selector, value }) => {
      mocks.sendMessage.mockResolvedValue({ success: true })
      const wrapper = setup()
      await fill(wrapper)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)

      await wrapper.get(selector).setValue(value)

      expect(wrapper.find('[role="status"]').exists()).toBe(false)
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(mocks.sendMessage).toHaveBeenCalledOnce()
      wrapper.unmount()
    }
  )
  it('retains the message and exposes a retryable error when submission fails', async () => {
    mocks.sendMessage.mockRejectedValue(new Error('unavailable'))
    const wrapper = setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(messages.contact.error)
    expect((wrapper.get('#contact-message').element as HTMLTextAreaElement).value).toBe(
      'A photo does not load.'
    )
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    wrapper.unmount()
  })
  it('keeps the message when the server declines submission', async () => {
    mocks.sendMessage.mockResolvedValue({ success: false })
    const wrapper = setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toBe(messages.contact.error)
    expect((wrapper.get('#contact-message').element as HTMLTextAreaElement).value).toBe(
      'A photo does not load.'
    )
    wrapper.unmount()
  })
  it.each(['rejected', 'declined'] as const)(
    'retranslates a %s submission failure without changing the draft, focus or request',
    async (outcome) => {
      const pending = Promise.withResolvers<{ success: boolean }>()
      mocks.sendMessage.mockReturnValueOnce(pending.promise)
      const translations = { en, ja, 'zh-CN': messages, 'zh-TW': zhTW }
      const i18n = createI18n({ legacy: false, locale: 'en', messages: translations })
      const wrapper = mount(ContactPage, {
        attachTo: document.body,
        global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
      })
      await fill(wrapper)
      await wrapper.get('form').trigger('submit')
      i18n.global.locale.value = 'ja'
      await nextTick()
      if (outcome === 'rejected') pending.reject(new Error('unavailable'))
      else pending.resolve({ success: false })
      await flushPromises()
      const alert = wrapper.get('[role="alert"]')
      expect(alert.text()).toBe(ja.contact.error)
      const subject = wrapper.get<HTMLInputElement>('#contact-subject').element
      subject.focus()
      for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja', 'en'] as const) {
        i18n.global.locale.value = locale
        await nextTick()
        expect(wrapper.get('[role="alert"]').element).toBe(alert.element)
        expect(alert.text()).toBe(translations[locale].contact.error)
        expect(document.activeElement).toBe(subject)
      }
      expect(wrapper.get<HTMLInputElement>('#contact-name').element.value).toBe('Test reader')
      expect(wrapper.get<HTMLInputElement>('#contact-email').element.value).toBe(
        'reader@example.invalid'
      )
      expect(subject.value).toBe('Image display')
      expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe(
        'A photo does not load.'
      )
      expect(wrapper.get<HTMLInputElement>('input[value="bug"]').element.checked).toBe(true)
      expect(mocks.sendMessage).toHaveBeenCalledOnce()
      mocks.sendMessage.mockResolvedValueOnce({ success: true })
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.get('[role="status"]').text()).toBe(en.contact.success)
      expect(mocks.sendMessage).toHaveBeenCalledTimes(2)
      wrapper.unmount()
    }
  )
  it('prevents duplicate requests while a submission is pending', async () => {
    let finish: ((value: { success: boolean }) => void) | undefined
    mocks.sendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const wrapper = setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    finish?.({ success: true })
    await flushPromises()
    wrapper.unmount()
  })
  it.each(['resolve', 'reject'] as const)(
    'keeps the draft and replacement submission after a deactivated request settles with %s',
    async (outcome) => {
      const old = Promise.withResolvers<{ success: boolean }>()
      const current = Promise.withResolvers<{ success: boolean }>()
      mocks.sendMessage.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
      const { wrapper, visible } = setupCached()
      try {
        await fill(wrapper)
        await wrapper.get('form').trigger('submit')
        const signal = mocks.sendMessage.mock.calls[0]?.[1]?.signal

        visible.value = false
        await nextTick()
        expect(signal?.aborted).toBe(true)
        visible.value = true
        await nextTick()
        expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe(
          'A photo does not load.'
        )
        expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()

        await wrapper.get('#contact-message').setValue('A replacement draft.')
        await wrapper.get('form').trigger('submit')
        expect(mocks.sendMessage).toHaveBeenCalledTimes(2)
        if (outcome === 'resolve') old.resolve({ success: true })
        else old.reject(new Error('Old request failed'))
        await flushPromises()

        expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe(
          'A replacement draft.'
        )
        expect(wrapper.find('[role="status"]').exists()).toBe(false)
        expect(wrapper.find('[role="alert"]').exists()).toBe(false)
        expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()

        current.resolve({ success: true })
        await flushPromises()
        expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)
        expect(wrapper.get<HTMLTextAreaElement>('#contact-message').element.value).toBe('')
      } finally {
        wrapper.unmount()
      }
    }
  )
  it.each([
    ['button[type="submit"]', 'rejected'],
    ['button[type="submit"]', 'declined'],
    ['#contact-subject', 'rejected'],
    ['#contact-subject', 'declined'],
  ])('restores %s after a %s submission so the draft can be retried', async (selector, outcome) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const pending = Promise.withResolvers<{ success: boolean }>()
    mocks.sendMessage.mockReturnValueOnce(pending.promise)
    const wrapper = setup(document.body)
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
      expect(wrapper.get('[role="alert"]').text()).toBe(messages.contact.error)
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
      const wrapper = setup(document.body)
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
        expect(wrapper.get('[role="alert"]').text()).toBe(messages.contact.error)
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
    const wrapper = setup(document.body)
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
    const wrapper = setup(document.body)
    await fill(wrapper)
    const control = wrapper.get<HTMLButtonElement>('button[type="submit"]').element
    const restore = vi.spyOn(control, 'focus')
    control.focus()
    await wrapper.get('form').trigger('submit')
    const signal = mocks.sendMessage.mock.calls[0]?.[1]?.signal
    control.blur()
    restore.mockClear()
    wrapper.unmount()
    expect(signal?.aborted).toBe(true)
    pending.reject(new Error('unavailable'))
    await flushPromises()
    expect(restore).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })
})
