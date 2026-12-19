import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { clearAuthRuntimeSession } from '@/api/client/auth-runtime'
import { clientSecurityManager } from '@/api/clientSecurityService'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { useAuthStore, useToastStore } from '@/stores'
import RegisterPage from '@/views/RegisterPage.vue'

const transport = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }))
const navigation = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }))
const boundary = vi.hoisted(() => ({
  sendCode: vi.fn(),
  register: vi.fn(),
  execute: vi.fn(),
  reset: vi.fn(),
}))

vi.mock('@/api/client', async () => ({
  ...(await vi.importActual<typeof import('@/api/client')>('@/api/client')),
  apiClient: transport,
}))
vi.mock('vue-router', async () => ({
  ...(await vi.importActual<typeof import('vue-router')>('vue-router')),
  useRoute: () => ({ query: { redirect: '/profile/security#passkeys' } }),
  useRouter: () => navigation,
  RouterLink: { props: ['to'], template: '<a><slot /></a>' },
}))
vi.mock('@/utils/device', () => ({
  getDeviceInfo: () => ({ device_name: 'Fixture', device_type: 'desktop' }),
  getScreenResolution: () => '1440x900',
  getTimezone: () => 'Asia/Taipei',
}))
vi.mock('@/utils/fingerprint', () => ({
  getDeviceFingerprint: async () => 'fixture',
  getDeviceFingerprintMetadata: async () => ({
    value: 'fixture',
    source: 'oss_browser',
    componentsVersion: 'fixture',
  }),
}))
vi.mock('@/composables/useTurnstileConfig', async () => {
  const { ref } = await vi.importActual<typeof import('vue')>('vue')
  return {
    useTurnstileConfig: () => ({
      turnstileSiteKey: ref('site-key-fixture'),
      turnstileEnabled: ref(true),
    }),
  }
})

const TurnstileFixture = defineComponent({
  name: 'TurnstileFixture',
  emits: ['verify', 'expire', 'error', 'status'],
  setup(_props, { expose }) {
    expose({ execute: boundary.execute, reset: boundary.reset })
    return () => h('div', { class: 'turnstile-fixture' })
  },
})
const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type Locale = keyof typeof translations
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const emailDraft = 'fixture@gmail.com'.toUpperCase()
const normalizedEmail = emailDraft.toLowerCase()
const challengeToken = 'challenge-token-fixture'
const secretDraft = 'Fixture-Password-42!'
const sent = { message: 'sent', register_token: 'registration-token-fixture', expires_in: 300 }
const user = { id: 'fixture', username: 'fixture', email: normalizedEmail, created_at: '' }
const recordedActions = [
  transport.post,
  transport.get,
  boundary.sendCode,
  boundary.register,
  boundary.execute,
  boundary.reset,
]
let pinia: Pinia

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  pinia = createPinia()
  setActivePinia(pinia)
  clearAuthRuntimeSession()
  clientSecurityManager.clear()
  transitionAuthSessionScope(null)
  localStorage.clear()
  sessionStorage.clear()
  navigation.replace.mockResolvedValue(undefined)
  navigation.push.mockResolvedValue(undefined)
  boundary.execute.mockResolvedValue(challengeToken)
  boundary.sendCode.mockRejectedValue(new Error('Unexpected email request'))
  boundary.register.mockRejectedValue(new Error('Unexpected registration request'))
  transport.get.mockRejectedValue(new Error('Unexpected GET request'))
  transport.post.mockImplementation(async (path: string, data: unknown, options: unknown) => {
    if (path === '/client/verify') return { success: true, trust_level: 'verified' }
    if (path === '/email/send-registration-code') return boundary.sendCode(data, options)
    if (path === '/auth/register') return boundary.register(data, options)
    throw new Error('Unexpected transport ' + path)
  })
})
afterEach(() => {
  disposePinia(pinia)
  clearAuthRuntimeSession()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    messages: translations,
  })
}

function emailFields(wrapper: VueWrapper) {
  const form = wrapper.get<HTMLFormElement>('form.auth-form')
  return {
    form,
    input: form.get<HTMLInputElement>('#reg-email'),
    submit: form.get<HTMLButtonElement>('button[type="submit"]'),
  }
}

function expectNoSideEffects() {
  expect(useToastStore().toasts).toHaveLength(0)
  for (const action of Object.values(navigation)) expect(action).not.toHaveBeenCalled()
}

function expectEmailErrorCleared(wrapper: VueWrapper) {
  const { input } = emailFields(wrapper)
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expect(input.classes()).not.toContain('ui-input--error')
  expect(input.attributes('aria-invalid')).toBeUndefined()
}

function expectCodeRequest(index: number, email: string) {
  const verify = transport.post.mock.calls[index * 2]
  const send = transport.post.mock.calls[index * 2 + 1]
  expect(verify).toEqual([
    '/client/verify',
    { turnstile_token: challengeToken },
    { signal: expect.any(AbortSignal), skipAuth: true, skipErrorToast: true },
  ])
  expect(send).toEqual([
    '/email/send-registration-code',
    { email, turnstile_token: challengeToken },
    {
      signal: verify?.[2].signal,
      skipAuth: true,
      skipErrorToast: true,
      skipChallengeRetry: true,
    },
  ])
  expect(verify?.[2].signal.aborted).toBe(false)
}

async function mountEmail() {
  const i18n = createTestI18n()
  const wrapper = mount(RegisterPage, {
    attachTo: document.body,
    global: {
      plugins: [pinia, i18n],
      stubs: {
        AuthEntryShell: { template: '<section><slot /><slot name="footer" /></section>' },
        TurnstileWidget: TurnstileFixture,
      },
    },
  })
  await flushPromises()
  const { input, submit } = emailFields(wrapper)
  expect(wrapper.getComponent(Input).element).toBe(input.element)
  expect(wrapper.getComponent(Button).element).toBe(submit.element)
  expect(wrapper.getComponent(TurnstileFixture).attributes('site-key')).toBe('site-key-fixture')
  expect(submit.element.disabled).toBe(true)
  for (const action of recordedActions) expect(action).not.toHaveBeenCalled()
  expectEmailErrorCleared(wrapper)
  expectNoSideEffects()
  return { wrapper, i18n }
}

async function submitEmail(wrapper: VueWrapper, email: string) {
  const { form, input, submit } = emailFields(wrapper)
  await input.setValue(email)
  expect(input.element.type).toBe('email')
  expect(form.element.checkValidity()).toBe(true)
  expect(submit.element.disabled).toBe(false)
  await submit.trigger('click')
  await flushPromises()
}

async function switchErrorLanguages({
  wrapper,
  i18n,
  email,
  expectedText,
}: {
  wrapper: VueWrapper
  i18n: ReturnType<typeof createTestI18n>
  email: string
  expectedText: (locale: Locale) => string
}) {
  const { form, input, submit } = emailFields(wrapper)
  const error = form.get('.field-error')
  const challenge = wrapper.get('.turnstile-fixture')
  const requestCounts = recordedActions.map((action) => action.mock.calls.length)
  expect(input.element.value).toBe(email)

  for (const [index, locale] of languageChanges.entries()) {
    const focused = index % 2 === 0 ? input.element : submit.element
    focused.focus()
    expect(document.activeElement).toBe(focused)
    i18n.global.locale.value = locale
    await nextTick()

    const current = emailFields(wrapper)
    expect(current.form.element).toBe(form.element)
    expect(current.input.element).toBe(input.element)
    expect(current.submit.element).toBe(submit.element)
    expect(form.get('.field-error').element).toBe(error.element)
    expect(wrapper.get('.turnstile-fixture').element).toBe(challenge.element)
    expect(input.element.value).toBe(email)
    expect(input.element.type).toBe('email')
    expect(input.element.required).toBe(true)
    expect(input.element.disabled).toBe(false)
    expect(input.classes()).toContain('ui-input--error')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(form.get('label').text()).toBe(translations[locale].auth.email)
    expect(input.attributes('placeholder')).toBe(translations[locale].auth.emailPlaceholder)
    expect(form.get('.auth-helper').text()).toBe(translations[locale].auth.registerEmailHint)
    expect(submit.text()).toBe(translations[locale].auth.sendCodeButton)
    expect(submit.element.disabled).toBe(false)
    expect(document.activeElement).toBe(focused)
    for (const [actionIndex, action] of recordedActions.entries()) {
      expect(action).toHaveBeenCalledTimes(requestCounts[actionIndex]!)
    }
    expectNoSideEffects()
    // textContent preserves server whitespace that DOMWrapper.text() would trim.
    expect.soft(error.element.textContent).toBe(expectedText(locale))
  }
}

async function retryToCodeStep(wrapper: VueWrapper) {
  const pending = deferred<typeof sent>()
  const sendCount = boundary.sendCode.mock.calls.length
  const executionCount = boundary.execute.mock.calls.length
  const resetCount = boundary.reset.mock.calls.length
  boundary.sendCode.mockReturnValueOnce(pending.promise)
  const { input, submit } = emailFields(wrapper)
  await submit.trigger('click')
  await flushPromises()

  expectEmailErrorCleared(wrapper)
  expect(input.element.value).toBe(normalizedEmail)
  expect(submit.element.disabled).toBe(true)
  expect(submit.attributes('aria-busy')).toBe('true')
  expect(boundary.execute).toHaveBeenCalledTimes(executionCount + 1)
  expect(boundary.reset).toHaveBeenCalledTimes(resetCount)
  expect(boundary.sendCode).toHaveBeenCalledTimes(sendCount + 1)
  expect(transport.post).toHaveBeenCalledTimes((sendCount + 1) * 2)
  expectCodeRequest(sendCount, normalizedEmail)
  expect(transport.get).not.toHaveBeenCalled()
  expect(boundary.register).not.toHaveBeenCalled()
  expectNoSideEffects()

  pending.resolve(sent)
  await flushPromises()
  expect(wrapper.find('#reg-email').exists()).toBe(false)
  expect(wrapper.find('#reg-username').exists()).toBe(true)
  expect(wrapper.findAll('.code-digit')).toHaveLength(6)
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expect(wrapper.get<HTMLButtonElement>('.resend-btn').element.disabled).toBe(true)
  expect(boundary.execute).toHaveBeenCalledTimes(executionCount + 1)
  expect(boundary.reset).toHaveBeenCalledTimes(resetCount + 1)
  expect(boundary.sendCode).toHaveBeenCalledTimes(sendCount + 1)
  expect(transport.post).toHaveBeenCalledTimes((sendCount + 1) * 2)
  expect(useToastStore().toasts.map(({ type, message }) => ({ type, message }))).toEqual([
    { type: 'success', message: ja.emailCode.codeSent },
  ])
  for (const action of Object.values(navigation)) expect(action).not.toHaveBeenCalled()
}

async function completeRegistrationWithToken(wrapper: VueWrapper) {
  const executions = boundary.execute.mock.calls.length
  const resets = boundary.reset.mock.calls.length
  const requests = transport.post.mock.calls.length
  boundary.register.mockResolvedValueOnce({ user, message: 'registered' })
  await wrapper.get('#reg-username').setValue('fixture')
  const secretInputs = wrapper.findAll('input[autocomplete^="new-"]')
  expect(secretInputs).toHaveLength(2)
  for (const input of secretInputs) await input.setValue(secretDraft)
  await wrapper.get('.code-digit').trigger('paste', {
    clipboardData: { getData: () => '123456' },
  })
  const form = wrapper.get<HTMLFormElement>('form.auth-form')
  expect(form.element.checkValidity()).toBe(true)
  expect(form.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false)
  await form.get('button[type="submit"]').trigger('click')
  await flushPromises()

  expect(transport.post).toHaveBeenCalledTimes(requests + 1)
  expect(transport.post).toHaveBeenLastCalledWith(
    '/auth/register',
    {
      username: 'fixture',
      email: normalizedEmail,
      password: secretDraft,
      verification_code: '123456',
      register_token: sent.register_token,
    },
    {
      signal: expect.any(AbortSignal),
      skipAuth: true,
      skipErrorToast: true,
      skipChallengeRetry: true,
    }
  )
  expect(boundary.execute).toHaveBeenCalledTimes(executions)
  expect(boundary.reset).toHaveBeenCalledTimes(resets)
  expect(useAuthStore().isAuthenticated).toBe(false)
  expect(navigation.replace).toHaveBeenCalledExactlyOnceWith(
    '/login?redirect=%2Fprofile%2Fsecurity%23passkeys'
  )
  expect(navigation.push).not.toHaveBeenCalled()
  expect(navigation.back).not.toHaveBeenCalled()
  expect(useToastStore().toasts.map(({ type, message }) => ({ type, message }))).toEqual([
    { type: 'success', message: ja.emailCode.codeSent },
    { type: 'success', message: ja.auth.registerSuccess },
  ])
}

async function returnedEmailError(error: ApiError) {
  boundary.sendCode.mockRejectedValueOnce(error)
  const mounted = await mountEmail()
  await submitEmail(mounted.wrapper, emailDraft)
  expectCodeRequest(0, normalizedEmail)
  expect(transport.post).toHaveBeenCalledTimes(2)
  expect(boundary.sendCode).toHaveBeenCalledOnce()
  expect(boundary.execute).toHaveBeenCalledOnce()
  expect(boundary.reset).toHaveBeenCalledOnce()
  expect(transport.get).not.toHaveBeenCalled()
  expectNoSideEffects()
  return mounted
}

describe('registration email persistent error language', () => {
  it('translates a local domain error, clears it on edit and retains the retry token', async () => {
    const { wrapper, i18n } = await mountEmail()
    const unsupported = 'fixture@unlisted.example'
    await submitEmail(wrapper, unsupported)
    for (const action of recordedActions) expect(action).not.toHaveBeenCalled()
    expect(wrapper.get('.field-error').element.textContent).toBe(ja.auth.error.mainstreamEmailOnly)

    await switchErrorLanguages({
      wrapper,
      i18n,
      email: unsupported,
      expectedText: (locale) => translations[locale].auth.error.mainstreamEmailOnly,
    })
    await emailFields(wrapper).input.setValue(emailDraft)
    expectEmailErrorCleared(wrapper)
    for (const action of recordedActions) expect(action).not.toHaveBeenCalled()
    expectNoSideEffects()
    await retryToCodeStep(wrapper)
    await completeRegistrationWithToken(wrapper)
  })

  it.each([
    { status: 409, code: 'CONFLICT' },
    { status: 400, code: 'EMAIL_EXISTS' },
  ])('translates $status/$code email errors without retrying', async ({ status, code }) => {
    const error = new ApiError('Server conflict', status, code)
    const { wrapper, i18n } = await returnedEmailError(error)
    expect(wrapper.get('.field-error').element.textContent).toBe(ja.auth.error.emailExists)
    await switchErrorLanguages({
      wrapper,
      i18n,
      email: normalizedEmail,
      expectedText: (locale) => translations[locale].auth.error.emailExists,
    })
    await retryToCodeStep(wrapper)
  })

  it.each([
    { name: 'ordinary', message: '  Address requires review.  ' },
    { name: 'translation-key-shaped', message: 'auth.error.emailExists' },
    { name: 'whitespace', message: '   ' },
  ])('preserves a $name 400 message verbatim across languages', async ({ message }) => {
    const { wrapper, i18n } = await returnedEmailError(new ApiError(message, 400, 'BAD_REQUEST'))
    expect(wrapper.get('.field-error').element.textContent).toBe(message)
    await switchErrorLanguages({
      wrapper,
      i18n,
      email: normalizedEmail,
      expectedText: () => message,
    })
    await retryToCodeStep(wrapper)
  })

  it('translates the empty-message 400 fallback without issuing another request', async () => {
    const { wrapper, i18n } = await returnedEmailError(new ApiError('', 400, 'BAD_REQUEST'))
    expect(wrapper.get('.field-error').element.textContent).toBe(ja.error.badRequest)
    await switchErrorLanguages({
      wrapper,
      i18n,
      email: normalizedEmail,
      expectedText: (locale) => translations[locale].error.badRequest,
    })
    await retryToCodeStep(wrapper)
  })
})
