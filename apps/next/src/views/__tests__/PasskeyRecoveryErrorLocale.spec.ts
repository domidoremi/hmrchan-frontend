import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, type Component } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import PasskeyRecoveryPage from '@/views/PasskeyRecoveryPage.vue'
import PasskeyRecoveryStatusPage from '@/views/PasskeyRecoveryStatusPage.vue'

const mocks = vi.hoisted(() => ({
  route: { params: { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001' } },
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  authStore: { clearLocalSession: vi.fn() },
  toastStore: { success: vi.fn() },
  api: {
    startPasskeyRecovery: vi.fn(),
    verifyPasskeyRecovery: vi.fn(),
    getPasskeyRecoveryStatus: vi.fn(),
    beginRecoveryPasskeyRegistration: vi.fn(),
    finishRecoveryPasskeyRegistration: vi.fn(),
  },
  webauthn: {
    createWebAuthnCredential: vi.fn(),
    serializePublicKeyCredential: vi.fn(),
  },
}))

vi.mock('@/api', () => ({
  authService: mocks.api,
  ApiError: class MockApiError extends Error {
    status: number

    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  },
}))
vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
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
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.authStore,
  useToastStore: () => mocks.toastStore,
}))
vi.mock('@/utils/device', () => ({
  getDeviceInfo: () => ({ device_name: 'Browser on desktop', device_type: 'desktop' }),
}))
vi.mock('@/utils/webauthn', () => mocks.webauthn)

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type TestLocale = keyof typeof translations
type FailureKind = 'ordinary Error' | 'custom ApiError'
type ErrorKey = 'unknown' | 'webauthnRegistrationFailed'
const failureKinds: FailureKind[] = ['ordinary Error', 'custom ApiError']
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const customMessage = 'Recovery service response — 保留原文'
const emailDraft = 'tester@example.com'
const codeDraft = ' 123456 '
const optionalDraft = 'local optional draft'
const deviceDraft = '  Personal laptop  '
const readyStatus = {
  status: 'approved',
  approval_status: 'approved',
  cooldown_until: null,
  expires_at: '2026-04-25T00:00:00Z',
  can_register: true,
}
const requests = [...Object.values(mocks.api), ...Object.values(mocks.webauthn)]

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())
beforeEach(() => {
  vi.resetAllMocks()
  transitionAuthSessionScope(null)
  for (const request of requests) {
    request.mockRejectedValue(new Error('Unexpected recovery request'))
  }
  mocks.router.push.mockResolvedValue(undefined)
  mocks.router.replace.mockResolvedValue(undefined)

  class BrowserPublicKeyCredential {
    id = 'credential-fixture'
    type = 'public-key'
  }
  vi.stubGlobal('PublicKeyCredential', BrowserPublicKeyCredential)
  mocks.webauthn.createWebAuthnCredential.mockResolvedValue(new BrowserPublicKeyCredential())
  mocks.webauthn.serializePublicKeyCredential.mockReturnValue({ id: 'credential-fixture' })
  mocks.api.finishRecoveryPasskeyRegistration.mockResolvedValue({ success: true })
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

function mountPage(component: Component) {
  const i18n = createTestI18n()
  const wrapper = mount(component, {
    attachTo: document.body,
    global: { plugins: [i18n] },
  })
  return { wrapper, i18n }
}

function failureFor(kind: FailureKind) {
  return kind === 'custom ApiError'
    ? new ApiError(customMessage, 422)
    : new Error('Local transport failure')
}

function messageFor(kind: FailureKind, key: ErrorKey) {
  return (locale: TestLocale) =>
    kind === 'custom ApiError' ? customMessage : translations[locale].auth.error[key]
}

function expectNoSideEffects() {
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.replace).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
  expect(mocks.authStore.clearLocalSession).not.toHaveBeenCalled()
  expect(mocks.toastStore.success).not.toHaveBeenCalled()
}

async function submitValidForm(wrapper: VueWrapper) {
  const form = wrapper.get<HTMLFormElement>('form').element
  expect(form.checkValidity()).toBe(true)
  form.requestSubmit(wrapper.get<HTMLButtonElement>('button[type="submit"]').element)
  await nextTick()
}

async function switchErrorLanguages({
  wrapper,
  i18n,
  expectedMessage,
  heading,
  inputSelectors,
  focusSelectors,
}: {
  wrapper: VueWrapper
  i18n: ReturnType<typeof createTestI18n>
  expectedMessage: (locale: TestLocale) => string
  heading: 'title' | 'verifyTitle' | 'statusTitle'
  inputSelectors: readonly string[]
  focusSelectors: readonly string[]
}) {
  const error = wrapper.get('.field-error')
  expect(error.text()).toBe(expectedMessage('ja'))
  const inputs = inputSelectors.map((selector) => {
    const element = wrapper.get<HTMLInputElement>(selector).element
    return { selector, element, value: element.value, disabled: element.disabled }
  })
  const focusTargets = focusSelectors.map((selector) => ({
    selector,
    element: wrapper.get<HTMLElement>(selector).element,
  }))
  const requestCounts = requests.map((request) => request.mock.calls.length)

  for (const [index, locale] of languageChanges.entries()) {
    const focused = focusTargets[index % focusTargets.length]!
    focused.element.focus()
    expect(document.activeElement).toBe(focused.element)
    i18n.global.locale.value = locale
    await nextTick()

    expect(wrapper.get('h1').text()).toBe(translations[locale].auth.passkeyRecovery[heading])
    expect(wrapper.get('.field-error').element).toBe(error.element)
    for (const input of inputs) {
      expect(wrapper.get(input.selector).element).toBe(input.element)
      expect(input.element.value).toBe(input.value)
      expect(input.element.disabled).toBe(input.disabled)
    }
    expect(wrapper.get(focused.selector).element).toBe(focused.element)
    expect(document.activeElement).toBe(focused.element)
    for (const [requestIndex, request] of requests.entries()) {
      expect(request).toHaveBeenCalledTimes(requestCounts[requestIndex]!)
    }
    expectNoSideEffects()
    expect.soft(error.text()).toBe(expectedMessage(locale))
  }
}

describe('Passkey recovery persistent error language', () => {
  it.each(failureKinds)(
    'keeps start failure from %s and permits an explicit retry',
    async (kind) => {
      const retry = deferred<{ success: boolean }>()
      mocks.api.startPasskeyRecovery
        .mockRejectedValueOnce(failureFor(kind))
        .mockReturnValueOnce(retry.promise)
      const { wrapper, i18n } = mountPage(PasskeyRecoveryPage)
      await wrapper.get('#recovery-email').setValue(emailDraft)
      await submitValidForm(wrapper)
      await flushPromises()

      expect(mocks.api.startPasskeyRecovery).toHaveBeenCalledExactlyOnceWith(
        { identifier: emailDraft },
        { signal: expect.any(AbortSignal) }
      )
      expect(wrapper.find('#recovery-code').exists()).toBe(false)
      await switchErrorLanguages({
        wrapper,
        i18n,
        expectedMessage: messageFor(kind, 'unknown'),
        heading: 'title',
        inputSelectors: ['#recovery-email'],
        focusSelectors: ['#recovery-email', 'button[type="submit"]'],
      })

      await submitValidForm(wrapper)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
      expect(mocks.api.startPasskeyRecovery).toHaveBeenCalledTimes(2)
      retry.resolve({ success: true })
      await flushPromises()

      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get('.auth-helper--emphasis').text()).toBe(ja.auth.passkeyRecovery.codeSent)
      expect(wrapper.get<HTMLInputElement>('#recovery-email').element.value).toBe(emailDraft)
      expect(wrapper.get<HTMLInputElement>('#recovery-email').element.disabled).toBe(true)
      expect(wrapper.find('#recovery-code').exists()).toBe(true)
      expect(mocks.api.verifyPasskeyRecovery).not.toHaveBeenCalled()
      expectNoSideEffects()
    }
  )

  it.each(failureKinds)(
    'keeps verify failure from %s and permits an explicit retry',
    async (kind) => {
      const retry = deferred<{ recovery_id: string }>()
      mocks.api.startPasskeyRecovery.mockResolvedValueOnce({ success: true })
      mocks.api.verifyPasskeyRecovery
        .mockRejectedValueOnce(failureFor(kind))
        .mockReturnValueOnce(retry.promise)
      const { wrapper, i18n } = mountPage(PasskeyRecoveryPage)
      await wrapper.get('#recovery-email').setValue(emailDraft)
      await submitValidForm(wrapper)
      await flushPromises()
      await wrapper.get('#recovery-code').setValue(codeDraft)
      await wrapper.get('#recovery-password').setValue(optionalDraft)
      await submitValidForm(wrapper)
      await flushPromises()

      expect(mocks.api.verifyPasskeyRecovery).toHaveBeenCalledExactlyOnceWith(
        {
          identifier: emailDraft,
          verification_code: codeDraft.trim(),
          password: optionalDraft,
        },
        { signal: expect.any(AbortSignal) }
      )
      await switchErrorLanguages({
        wrapper,
        i18n,
        expectedMessage: messageFor(kind, 'unknown'),
        heading: 'verifyTitle',
        inputSelectors: ['#recovery-email', '#recovery-code', '#recovery-password'],
        focusSelectors: ['#recovery-code', '#recovery-password'],
      })

      await submitValidForm(wrapper)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(mocks.api.startPasskeyRecovery).toHaveBeenCalledOnce()
      expect(mocks.api.verifyPasskeyRecovery).toHaveBeenCalledTimes(2)
      expect(mocks.api.verifyPasskeyRecovery.mock.calls[1]![0]).toEqual({
        identifier: emailDraft,
        verification_code: codeDraft.trim(),
        password: optionalDraft,
      })
      expectNoSideEffects()
      retry.resolve({ recovery_id: mocks.route.params.id })
      await flushPromises()

      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith({
        name: 'passkey-recovery-detail',
        params: { id: mocks.route.params.id },
      })
      expect(mocks.router.replace).not.toHaveBeenCalled()
      expect(mocks.router.back).not.toHaveBeenCalled()
      expect(mocks.authStore.clearLocalSession).not.toHaveBeenCalled()
      expect(mocks.toastStore.success).not.toHaveBeenCalled()
    }
  )

  it.each(failureKinds)(
    'keeps status read failure from %s and permits an explicit refresh',
    async (kind) => {
      const retry = deferred<typeof readyStatus>()
      mocks.api.getPasskeyRecoveryStatus
        .mockResolvedValueOnce(readyStatus)
        .mockRejectedValueOnce(failureFor(kind))
        .mockReturnValueOnce(retry.promise)
      const { wrapper, i18n } = mountPage(PasskeyRecoveryStatusPage)
      await flushPromises()
      await wrapper.get('#recovery-device-name').setValue(deviceDraft)
      const refreshSelector = '.action-group button:not(.recovery-register-btn)'
      await wrapper.get(refreshSelector).trigger('click')
      await flushPromises()

      expect(mocks.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(2)
      expect(mocks.api.getPasskeyRecoveryStatus.mock.calls[1]).toEqual([
        mocks.route.params.id,
        { signal: expect.any(AbortSignal) },
      ])
      await switchErrorLanguages({
        wrapper,
        i18n,
        expectedMessage: messageFor(kind, 'unknown'),
        heading: 'statusTitle',
        inputSelectors: ['#recovery-device-name'],
        focusSelectors: ['#recovery-device-name', refreshSelector],
      })

      await wrapper.get(refreshSelector).trigger('click')
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get<HTMLButtonElement>(refreshSelector).element.disabled).toBe(true)
      expect(mocks.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(3)
      retry.resolve(readyStatus)
      await flushPromises()

      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get('.auth-helper--emphasis').text()).toBe(ja.auth.passkeyRecovery.readyHint)
      expect(wrapper.get<HTMLInputElement>('#recovery-device-name').element.value).toBe(deviceDraft)
      expect(mocks.api.beginRecoveryPasskeyRegistration).not.toHaveBeenCalled()
      expectNoSideEffects()
    }
  )

  it.each(failureKinds)(
    'keeps registration failure from %s and permits an explicit retry',
    async (kind) => {
      const retry = deferred<{ ceremony_id: string; options: { challenge: string } }>()
      mocks.api.getPasskeyRecoveryStatus.mockResolvedValueOnce(readyStatus)
      mocks.api.beginRecoveryPasskeyRegistration
        .mockRejectedValueOnce(failureFor(kind))
        .mockReturnValueOnce(retry.promise)
      const { wrapper, i18n } = mountPage(PasskeyRecoveryStatusPage)
      await flushPromises()
      await wrapper.get('#recovery-device-name').setValue(deviceDraft)
      await wrapper.get('.recovery-register-btn').trigger('click')
      await flushPromises()

      expect(mocks.api.beginRecoveryPasskeyRegistration).toHaveBeenCalledExactlyOnceWith(
        { recovery_id: mocks.route.params.id, device_name: deviceDraft.trim() },
        { signal: expect.any(AbortSignal) }
      )
      await switchErrorLanguages({
        wrapper,
        i18n,
        expectedMessage: messageFor(kind, 'webauthnRegistrationFailed'),
        heading: 'statusTitle',
        inputSelectors: ['#recovery-device-name'],
        focusSelectors: ['#recovery-device-name', '.recovery-register-btn'],
      })

      await wrapper.get('.recovery-register-btn').trigger('click')
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get<HTMLInputElement>('#recovery-device-name').element.disabled).toBe(true)
      expect(mocks.api.beginRecoveryPasskeyRegistration).toHaveBeenCalledTimes(2)
      expectNoSideEffects()
      retry.resolve({ ceremony_id: 'ceremony-fixture', options: { challenge: 'fixture' } })
      await flushPromises()

      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(mocks.api.getPasskeyRecoveryStatus).toHaveBeenCalledOnce()
      expect(mocks.webauthn.createWebAuthnCredential).toHaveBeenCalledOnce()
      expect(mocks.webauthn.serializePublicKeyCredential).toHaveBeenCalledOnce()
      expect(mocks.api.finishRecoveryPasskeyRegistration).toHaveBeenCalledExactlyOnceWith(
        mocks.route.params.id,
        'ceremony-fixture',
        { id: 'credential-fixture' },
        deviceDraft.trim(),
        { signal: expect.any(AbortSignal) }
      )
      expect(mocks.toastStore.success).toHaveBeenCalledExactlyOnceWith(
        ja.auth.passkeyRecovery.registerSuccess
      )
      expect(mocks.authStore.clearLocalSession).toHaveBeenCalledExactlyOnceWith({
        navigateToLogin: true,
      })
      expect(mocks.router.push).not.toHaveBeenCalled()
      expect(mocks.router.replace).not.toHaveBeenCalled()
      expect(mocks.router.back).not.toHaveBeenCalled()
    }
  )

  it('retranslates the local whitespace-code error after native validation accepts the form', async () => {
    const retry = deferred<{ recovery_id: string }>()
    mocks.api.startPasskeyRecovery.mockResolvedValueOnce({ success: true })
    mocks.api.verifyPasskeyRecovery.mockReturnValueOnce(retry.promise)
    const { wrapper, i18n } = mountPage(PasskeyRecoveryPage)
    await wrapper.get('#recovery-email').setValue(emailDraft)
    await submitValidForm(wrapper)
    await flushPromises()
    // Native required validation accepts spaces; the page rejects the trimmed empty code.
    await wrapper.get('#recovery-code').setValue('   ')
    await wrapper.get('#recovery-password').setValue(optionalDraft)
    await submitValidForm(wrapper)
    await flushPromises()

    expect(mocks.api.verifyPasskeyRecovery).not.toHaveBeenCalled()
    await switchErrorLanguages({
      wrapper,
      i18n,
      expectedMessage: (locale) => translations[locale].auth.error.codeRequired,
      heading: 'verifyTitle',
      inputSelectors: ['#recovery-email', '#recovery-code', '#recovery-password'],
      focusSelectors: ['#recovery-code', '#recovery-password'],
    })

    await wrapper.get('#recovery-code').setValue(codeDraft)
    await submitValidForm(wrapper)
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(mocks.api.verifyPasskeyRecovery).toHaveBeenCalledOnce()
    expectNoSideEffects()
    retry.resolve({ recovery_id: mocks.route.params.id })
    await flushPromises()

    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith({
      name: 'passkey-recovery-detail',
      params: { id: mocks.route.params.id },
    })
    expect(mocks.authStore.clearLocalSession).not.toHaveBeenCalled()
  })
})
