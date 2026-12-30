import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import PasskeyRecoveryPage from '@/views/PasskeyRecoveryPage.vue'

const mocks = vi.hoisted(() => ({
  startPasskeyRecovery: vi.fn(),
  verifyPasskeyRecovery: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
}))

vi.mock('@/api', () => ({
  authService: {
    startPasskeyRecovery: mocks.startPasskeyRecovery,
    verifyPasskeyRecovery: mocks.verifyPasskeyRecovery,
  },
  ApiError: class MockApiError extends Error {},
}))
vi.mock('vue-router', () => ({
  useRouter: () => mocks.router,
  RouterLink: { props: ['to'], template: '<a href="/login"><slot /></a>' },
}))
vi.mock('@/components/auth/entry', () => ({
  AuthEntryShell: {
    props: ['title', 'subtitle'],
    template:
      '<section><h1>{{ title }}</h1><p>{{ subtitle }}</p><slot /><slot name="footer" /></section>',
  },
}))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const successSelector = '.auth-helper--emphasis'

enableAutoUnmount(afterEach)
beforeEach(() => {
  mocks.startPasskeyRecovery
    .mockReset()
    .mockRejectedValue(new Error('Unexpected recovery start request'))
  mocks.verifyPasskeyRecovery
    .mockReset()
    .mockRejectedValue(new Error('Unexpected recovery verification request'))
  mocks.router.push.mockReset().mockResolvedValue(undefined)
  mocks.router.replace.mockReset().mockResolvedValue(undefined)
  mocks.router.back.mockReset()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function mountRecovery() {
  const i18n = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    messages: translations,
  })
  const wrapper = mount(PasskeyRecoveryPage, {
    attachTo: document.body,
    global: { plugins: [i18n] },
  })
  return { wrapper, i18n }
}

async function submitValidForm(wrapper: VueWrapper) {
  const form = wrapper.get<HTMLFormElement>('form').element
  expect(form.checkValidity()).toBe(true)
  form.requestSubmit(wrapper.get<HTMLButtonElement>('button[type="submit"]').element)
  await nextTick()
}

function expectNoNavigation() {
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.replace).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
}

describe('Passkey recovery success language', () => {
  it('retranslates the sent-code message without replacing focused draft inputs or resending', async () => {
    mocks.startPasskeyRecovery.mockResolvedValueOnce({ success: true })
    const verification = deferred<{ recovery_id: string }>()
    mocks.verifyPasskeyRecovery.mockReturnValueOnce(verification.promise)
    const { wrapper, i18n } = mountRecovery()
    const email = wrapper.get<HTMLInputElement>('#recovery-email')
    const emailDraft = 'tester@example.com'
    const codeDraft = ' 123456 '
    const optionalDraft = 'local optional draft'

    await email.setValue(emailDraft)
    await submitValidForm(wrapper)
    await flushPromises()

    expect(mocks.startPasskeyRecovery).toHaveBeenCalledExactlyOnceWith(
      { identifier: emailDraft },
      { signal: expect.any(AbortSignal) }
    )
    const startSignal = mocks.startPasskeyRecovery.mock.calls[0]![1].signal as AbortSignal
    const message = wrapper.get(successSelector)
    expect(message.text()).toBe(ja.auth.passkeyRecovery.codeSent)
    const code = wrapper.get<HTMLInputElement>('#recovery-code')
    const optional = wrapper.get<HTMLInputElement>('#recovery-password')
    await code.setValue(codeDraft)
    await optional.setValue(optionalDraft)

    for (const [index, locale] of languageChanges.entries()) {
      const focused = index % 2 === 0 ? code : optional
      focused.element.focus()
      i18n.global.locale.value = locale
      await nextTick()

      expect(wrapper.get('#recovery-email').element).toBe(email.element)
      expect(wrapper.get('#recovery-code').element).toBe(code.element)
      expect(wrapper.get('#recovery-password').element).toBe(optional.element)
      expect(wrapper.get(successSelector).element).toBe(message.element)
      expect(email.element.value).toBe(emailDraft)
      expect(email.element.disabled).toBe(true)
      expect(code.element.value).toBe(codeDraft)
      expect(optional.element.value).toBe(optionalDraft)
      expect(document.activeElement).toBe(focused.element)
      expect(wrapper.get('h1').text()).toBe(translations[locale].auth.passkeyRecovery.verifyTitle)
      expect(wrapper.get('button[type="submit"]').text()).toBe(
        translations[locale].auth.passkeyRecovery.verifyAction
      )
      expect(startSignal.aborted).toBe(false)
      expect(mocks.startPasskeyRecovery).toHaveBeenCalledOnce()
      expect(mocks.verifyPasskeyRecovery).not.toHaveBeenCalled()
      expectNoNavigation()
      expect.soft(message.text()).toBe(translations[locale].auth.passkeyRecovery.codeSent)
    }

    await submitValidForm(wrapper)
    expect(wrapper.find(successSelector).exists()).toBe(false)
    expect(mocks.startPasskeyRecovery).toHaveBeenCalledOnce()
    expect(mocks.verifyPasskeyRecovery).toHaveBeenCalledExactlyOnceWith(
      {
        identifier: emailDraft,
        verification_code: codeDraft.trim(),
        password: optionalDraft,
      },
      { signal: expect.any(AbortSignal) }
    )
    expectNoNavigation()

    const recoveryId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a001'
    verification.resolve({ recovery_id: recoveryId })
    await flushPromises()
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith({
      name: 'passkey-recovery-detail',
      params: { id: recoveryId },
    })
    expect(mocks.router.replace).not.toHaveBeenCalled()
    expect(mocks.router.back).not.toHaveBeenCalled()
  })

  it('uses the response-time language and keeps existing reset, resubmit, and email-edit clearing', async () => {
    const firstStart = deferred<{ success: boolean }>()
    const secondStart = deferred<{ success: boolean }>()
    mocks.startPasskeyRecovery
      .mockReturnValueOnce(firstStart.promise)
      .mockReturnValueOnce(secondStart.promise)
    const { wrapper, i18n } = mountRecovery()
    const email = wrapper.get<HTMLInputElement>('#recovery-email')
    const submit = wrapper.get<HTMLButtonElement>('button[type="submit"]')
    const emailDraft = 'tester@example.com'
    await email.setValue(emailDraft)
    await submitValidForm(wrapper)
    const startSignal = mocks.startPasskeyRecovery.mock.calls[0]![1].signal as AbortSignal
    expect(submit.element.disabled).toBe(true)

    const login = wrapper.get<HTMLAnchorElement>('.auth-footer a')
    login.element.focus()
    for (const locale of ['en', 'zh-TW'] as const) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.get('#recovery-email').element).toBe(email.element)
      expect(wrapper.get('button[type="submit"]').element).toBe(submit.element)
      expect(document.activeElement).toBe(login.element)
      expect(email.element.value).toBe(emailDraft)
      expect(email.element.disabled).toBe(true)
      expect(submit.element.disabled).toBe(true)
      expect(wrapper.get('h1').text()).toBe(translations[locale].auth.passkeyRecovery.title)
      expect(wrapper.find(successSelector).exists()).toBe(false)
      expect(wrapper.find('#recovery-code').exists()).toBe(false)
      expect(startSignal.aborted).toBe(false)
      expect(mocks.startPasskeyRecovery).toHaveBeenCalledOnce()
      expect(mocks.verifyPasskeyRecovery).not.toHaveBeenCalled()
      expectNoNavigation()
    }

    firstStart.resolve({ success: true })
    await flushPromises()
    const message = wrapper.get(successSelector)
    expect(message.text()).toBe(zhTW.auth.passkeyRecovery.codeSent)
    expect(submit.element.disabled).toBe(false)
    await wrapper.get('#recovery-code').setValue('654321')
    await wrapper.get('#recovery-password').setValue('first optional draft')
    await wrapper.get('form button[type="button"]').trigger('click')

    expect(wrapper.get(successSelector).element).toBe(message.element)
    expect(message.text()).toBe(zhTW.auth.passkeyRecovery.codeSent)
    expect(wrapper.get('#recovery-email').element).toBe(email.element)
    expect(email.element.value).toBe(emailDraft)
    expect(email.element.disabled).toBe(false)
    expect(wrapper.find('#recovery-code').exists()).toBe(false)
    expect(wrapper.find('#recovery-password').exists()).toBe(false)
    expect(mocks.startPasskeyRecovery).toHaveBeenCalledOnce()

    await submitValidForm(wrapper)
    expect(wrapper.find(successSelector).exists()).toBe(false)
    expect(submit.element.disabled).toBe(true)
    expect(mocks.startPasskeyRecovery).toHaveBeenCalledTimes(2)
    expect(mocks.startPasskeyRecovery).toHaveBeenNthCalledWith(
      2,
      { identifier: emailDraft },
      { signal: expect.any(AbortSignal) }
    )
    secondStart.resolve({ success: true })
    await flushPromises()
    expect(wrapper.get(successSelector).text()).toBe(zhTW.auth.passkeyRecovery.codeSent)
    expect(wrapper.get<HTMLInputElement>('#recovery-code').element.value).toBe('')
    expect(wrapper.get<HTMLInputElement>('#recovery-password').element.value).toBe('')

    const secondMessage = wrapper.get(successSelector)
    await wrapper.get('form button[type="button"]').trigger('click')
    expect(wrapper.get(successSelector).element).toBe(secondMessage.element)
    await email.setValue('next@example.com')
    expect(wrapper.find(successSelector).exists()).toBe(false)
    expect(email.element.value).toBe('next@example.com')
    expect(mocks.startPasskeyRecovery).toHaveBeenCalledTimes(2)
    expect(mocks.verifyPasskeyRecovery).not.toHaveBeenCalled()
    expectNoNavigation()
  })
})
