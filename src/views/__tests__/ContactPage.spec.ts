import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import messages from '@/i18n/locales/zh-CN.json'
import ContactPage from '../ContactPage.vue'

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn() }))
vi.mock('@/api/contactService', () => ({ contactService: { sendMessage: mocks.sendMessage } }))
const setup = (attachTo?: HTMLElement) =>
  mount(ContactPage, {
    ...(attachTo ? { attachTo } : {}),
    global: {
      plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': messages } })],
      stubs: { RouterLink: RouterLinkStub },
    },
  })
async function fill(wrapper: ReturnType<typeof setup>) {
  await wrapper.get('#contact-name').setValue('Test reader')
  await wrapper.get('#contact-email').setValue('reader@example.invalid')
  await wrapper.get('#contact-subject').setValue('Image display')
  await wrapper.get('#contact-message').setValue('A photo does not load.')
  await wrapper.get('input[value="bug"]').setValue(true)
}
beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())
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
    expect(mocks.sendMessage).toHaveBeenCalledWith({
      name: 'Test reader',
      email: 'reader@example.invalid',
      subject: '问题反馈｜Image display',
      message: 'A photo does not load.',
    })
    expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)
    expect((wrapper.get('#contact-message').element as HTMLTextAreaElement).value).toBe('')
    wrapper.unmount()
  })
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
})
