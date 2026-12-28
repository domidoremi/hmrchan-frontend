import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContactMessageResponse } from '@/api/contactService'
import englishMessages from '@/i18n/locales/en.json'
import messages from '@/i18n/locales/zh-CN.json'
import {
  getActiveUpdateBlockerIds,
  resetUpdateBlockersForTest,
} from '@/utils/app-update/updateBlockers'
import ContactPage from '../ContactPage.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn() }))
vi.mock('@/api/contactService', () => ({ contactService: { sendMessage: mocks.sendMessage } }))
const createTestI18n = () =>
  createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': messages, en: englishMessages },
  })
const globalOptions = (i18n = createTestI18n()) => ({
  plugins: [i18n],
  stubs: { RouterLink: RouterLinkStub },
})
const setup = (i18n = createTestI18n()) =>
  mount(ContactPage, {
    global: globalOptions(i18n),
  })
const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
function setupCached() {
  const visible = ref(true)
  const otherPage = defineComponent({ render: () => h('div', 'Other page') })
  const host = defineComponent({
    setup: () => () => h(KeepAlive, () => h(visible.value ? ContactPage : otherPage)),
  })
  const wrapper = mount(host, { global: globalOptions() })
  return { wrapper, visible, page: () => wrapper.getComponent(ContactPage) }
}
function deferred() {
  let resolve!: (value: ContactMessageResponse) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<ContactMessageResponse>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
async function fill(wrapper: ReturnType<typeof setup>) {
  await wrapper.get('#contact-name').setValue('Test reader')
  await wrapper.get('#contact-email').setValue('reader@example.invalid')
  await wrapper.get('#contact-subject').setValue('Image display')
  await wrapper.get('#contact-message').setValue('A photo does not load.')
  await wrapper.get('input[value="bug"]').setValue(true)
}
beforeEach(() => {
  vi.clearAllMocks()
  resetUpdateBlockersForTest()
})
describe('ContactPage', () => {
  it.each(['name', 'email', 'subject', 'message'] as const)(
    'protects a draft in %s until the field is cleared',
    async (field) => {
      const wrapper = setup()
      expect(getActiveUpdateBlockerIds()).toEqual([])
      await wrapper.get('input[value="bug"]').setValue(true)
      expect(getActiveUpdateBlockerIds()).toEqual([])
      expect(canUnload()).toBe(true)

      const input = wrapper.get(`#contact-${field}`)
      await input.setValue('   ')
      expect(getActiveUpdateBlockerIds()).toEqual([])
      expect(canUnload()).toBe(true)
      await input.setValue(field === 'email' ? 'reader@example.invalid' : 'Unsent draft')
      expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
      expect(canUnload()).toBe(false)
      await input.setValue('')
      expect(getActiveUpdateBlockerIds()).toEqual([])
      expect(canUnload()).toBe(true)
    }
  )

  it('preserves a cached draft blocker until the page unmounts', async () => {
    const { wrapper, visible, page } = setupCached()
    await fill(page())
    expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])

    visible.value = false
    await nextTick()
    expect(wrapper.text()).toBe('Other page')
    expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
    expect(canUnload()).toBe(false)

    visible.value = true
    await nextTick()
    expect(page().get('#contact-message').element).toHaveProperty('value', 'A photo does not load.')
    expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
    visible.value = false
    await nextTick()
    wrapper.unmount()
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(canUnload()).toBe(true)
  })

  it('submits the selected category and message, then confirms success', async () => {
    mocks.sendMessage.mockResolvedValue({ success: true })
    const wrapper = setup()
    await fill(wrapper)
    expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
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
    expect(wrapper.get('input[value="bug"]').element).toHaveProperty('checked', true)
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(canUnload()).toBe(true)

    const message = wrapper.get('#contact-message')
    await message.setValue('A second message')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(message.element).toHaveProperty('value', 'A second message')
    expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
    expect(canUnload()).toBe(false)
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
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
    expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
    expect(canUnload()).toBe(false)

    const topic = wrapper.get('input[value="feature"]')
    await topic.setValue(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(topic.element).toHaveProperty('checked', true)
    expect(wrapper.get('#contact-message').element).toHaveProperty(
      'value',
      'A photo does not load.'
    )
    expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
  it.each([false, 'false', 1, undefined])(
    'keeps all fields until retry when success is %j',
    async (success) => {
      mocks.sendMessage.mockResolvedValue({ success })
      const wrapper = setup()
      await fill(wrapper)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper.find('[role="status"]').exists()).toBe(false)
      expect(wrapper.get('[role="alert"]').text()).toBe(messages.contact.error)
      expect(wrapper.get('#contact-name').element).toHaveProperty('value', 'Test reader')
      expect(wrapper.get('#contact-email').element).toHaveProperty(
        'value',
        'reader@example.invalid'
      )
      expect(wrapper.get('#contact-subject').element).toHaveProperty('value', 'Image display')
      expect(wrapper.get('#contact-message').element).toHaveProperty(
        'value',
        'A photo does not load.'
      )
      expect(wrapper.get('input[value="bug"]').element).toHaveProperty('checked', true)
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      expect(getActiveUpdateBlockerIds()).toEqual(['contact-form'])
      expect(mocks.sendMessage).toHaveBeenCalledOnce()

      mocks.sendMessage.mockResolvedValue({ success: true })
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(mocks.sendMessage).toHaveBeenCalledTimes(2)
      expect(mocks.sendMessage.mock.calls[1]?.[0]).toEqual(mocks.sendMessage.mock.calls[0]?.[0])
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.get('[role="status"]').text()).toBe(messages.contact.success)
      expect(wrapper.get('#contact-message').element).toHaveProperty('value', '')
      expect(getActiveUpdateBlockerIds()).toEqual([])
      wrapper.unmount()
    }
  )
  it.each(['rejected request', 'declined response'] as const)(
    'updates the existing error after a locale change for a %s without resubmitting',
    async (outcome) => {
      if (outcome === 'rejected request') {
        mocks.sendMessage.mockRejectedValue(new Error('unavailable'))
      } else {
        mocks.sendMessage.mockResolvedValue({ success: false })
      }
      const i18n = createTestI18n()
      const wrapper = setup(i18n)
      await fill(wrapper)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      const alert = wrapper.get('[role="alert"]')
      expect(alert.text()).toBe(messages.contact.error)

      i18n.global.locale.value = 'en'
      await nextTick()

      expect(wrapper.get('[role="alert"]').element).toBe(alert.element)
      expect(wrapper.get('[role="alert"]').text()).toBe(englishMessages.contact.error)
      expect(wrapper.get('#contact-name').element).toHaveProperty('value', 'Test reader')
      expect(wrapper.get('#contact-email').element).toHaveProperty(
        'value',
        'reader@example.invalid'
      )
      expect(wrapper.get('#contact-subject').element).toHaveProperty('value', 'Image display')
      expect(wrapper.get('#contact-message').element).toHaveProperty(
        'value',
        'A photo does not load.'
      )
      expect(wrapper.get('input[value="bug"]').element).toHaveProperty('checked', true)
      expect(wrapper.find('[role="status"]').exists()).toBe(false)
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      expect(mocks.sendMessage).toHaveBeenCalledTimes(1)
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
    expect(canUnload()).toBe(false)
    finish?.({ success: true })
    await flushPromises()
    expect(canUnload()).toBe(true)
    wrapper.unmount()
  })

  it('cancels submission when the page unmounts', async () => {
    const pending = deferred()
    mocks.sendMessage.mockReturnValueOnce(pending.promise)
    const wrapper = setup()
    await fill(wrapper)
    await wrapper.get('form').trigger('submit')
    const signal = mocks.sendMessage.mock.calls[0]?.[1]?.signal as AbortSignal | undefined

    expect(signal?.aborted).toBe(false)
    wrapper.unmount()
    expect(signal?.aborted).toBe(true)
    pending.reject(new Error('cancelled'))
    await flushPromises()
  })

  it.each(['success', 'failure'] as const)(
    'preserves the cached draft after an inactive submission returns %s',
    async (outcome) => {
      const pending = deferred()
      mocks.sendMessage.mockReturnValueOnce(pending.promise)
      const { visible, page } = setupCached()
      const contact = page()
      await fill(contact)
      await contact.get('form').trigger('submit')
      const signal = mocks.sendMessage.mock.calls[0]?.[1]?.signal as AbortSignal | undefined

      visible.value = false
      await nextTick()
      expect(signal?.aborted).toBe(true)
      if (outcome === 'success') pending.resolve({ success: true })
      else pending.reject(new Error('late error'))
      await flushPromises()
      visible.value = true
      await nextTick()

      expect(page().get('#contact-message').element).toHaveProperty(
        'value',
        'A photo does not load.'
      )
      expect(page().find('[role="status"]').exists()).toBe(false)
      expect(page().find('[role="alert"]').exists()).toBe(false)
      expect(page().get('button[type="submit"]').attributes('disabled')).toBeUndefined()
    }
  )

  it.each(['success', 'failure'] as const)(
    'keeps a new submission pending when the previous page request returns %s',
    async (outcome) => {
      const previous = deferred()
      const current = deferred()
      mocks.sendMessage.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
      const { visible, page } = setupCached()
      await fill(page())
      await page().get('form').trigger('submit')
      visible.value = false
      await nextTick()
      visible.value = true
      await nextTick()
      await page().get('#contact-message').setValue('Updated message')
      await page().get('form').trigger('submit')

      expect(mocks.sendMessage).toHaveBeenCalledTimes(2)
      if (outcome === 'success') previous.resolve({ success: true })
      else previous.reject(new Error('late error'))
      await flushPromises()

      expect(page().get('#contact-message').element).toHaveProperty('value', 'Updated message')
      expect(page().find('[role="status"]').exists()).toBe(false)
      expect(page().find('[role="alert"]').exists()).toBe(false)
      expect(page().get('button[type="submit"]').attributes('disabled')).toBeDefined()
      current.resolve({ success: true })
      await flushPromises()
      expect(page().get('[role="status"]').text()).toBe(messages.contact.success)
      expect(page().get('button[type="submit"]').attributes('disabled')).toBeUndefined()
    }
  )
})
