import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import type { GooglePopupMessage } from '@/services/googleAuthService'
import type { AuthFlowResult } from '@/stores/auth'
import LoginPage from '@/views/LoginPage.vue'
import RegisterPage from '@/views/RegisterPage.vue'

const mocks = vi.hoisted(() => ({
  route: { query: { redirect: '/favorites' } },
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  authStore: {
    isAuthenticated: false,
    isLoading: false,
    login: vi.fn(),
    register: vi.fn(),
    startGoogleAuth: vi.fn(),
    completeGoogleAuth: vi.fn(),
    fetchCurrentUser: vi.fn(),
    verifyRiskLogin: vi.fn(),
    completeMfaLogin: vi.fn(),
    beginWebAuthnLogin: vi.fn(),
    finishWebAuthnLogin: vi.fn(),
    beginPasswordlessLogin: vi.fn(),
    finishPasswordlessLogin: vi.fn(),
    beginRiskWebAuthnLogin: vi.fn(),
    finishRiskWebAuthnLogin: vi.fn(),
  },
  toastStore: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  api: { sendRegistrationCode: vi.fn(), restoreAccount: vi.fn(), getStatus: vi.fn() },
  verifyClient: vi.fn(),
  google: { openPopup: vi.fn(), prepareHandoff: vi.fn() },
  webauthn: {
    getWebAuthnAssertion: vi.fn(),
    serializePublicKeyCredential: vi.fn(),
  },
  turnstile: { execute: vi.fn(), reset: vi.fn() },
  turnstileEnabled: false,
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => mocks.router,
  RouterLink: { props: ['to'], template: '<a><slot /></a>' },
}))
vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  const { toRef } = await vi.importActual<typeof import('vue')>('vue')
  return {
    ...actual,
    storeToRefs: (store: { isAuthenticated: boolean; isLoading: boolean }) => ({
      isAuthenticated: toRef(store, 'isAuthenticated'),
      isLoading: toRef(store, 'isLoading'),
    }),
  }
})
vi.mock('@/stores', async () => {
  const { reactive } = await vi.importActual<typeof import('vue')>('vue')
  const authStore = reactive(mocks.authStore)
  return { useAuthStore: () => authStore, useToastStore: () => mocks.toastStore }
})
vi.mock('@/stores/auth', async () => {
  const { reactive } = await vi.importActual<typeof import('vue')>('vue')
  const authStore = reactive(mocks.authStore)
  return { useAuthStore: () => authStore }
})
vi.mock('@/api', () => ({
  authService: { sendRegistrationCode: mocks.api.sendRegistrationCode },
  userService: { restoreAccount: mocks.api.restoreAccount },
  twoFactorService: { getStatus: mocks.api.getStatus },
  ApiError: class MockApiError extends Error {},
}))
vi.mock('@/api/clientSecurityService', () => ({
  clientSecurityService: { verify: mocks.verifyClient },
}))
vi.mock('@/composables/useTurnstileConfig', async () => {
  const { ref } = await vi.importActual<typeof import('vue')>('vue')
  return {
    useTurnstileConfig: () => ({
      turnstileSiteKey: ref(mocks.turnstileEnabled ? 'site-key-fixture' : ''),
      turnstileEnabled: ref(mocks.turnstileEnabled),
    }),
  }
})
vi.mock('@/services/googleAuthService', () => ({
  prefersGoogleAuthPopup: () => true,
  openGoogleAuthPopupFlow: mocks.google.openPopup,
  prepareGoogleAuthHandoff: mocks.google.prepareHandoff,
  mapGooglePopupError: () => 'auth.error.googleLoginFailed',
  resolveGoogleAuthSecurityError: () => ({
    messageKey: 'auth.error.googleLoginFailed',
    detail: '',
  }),
}))
vi.mock('@/utils/webauthn', () => ({
  ...mocks.webauthn,
  isWebAuthnSupported: () => true,
  isConditionalMediationAvailable: async () => false,
}))

const TurnstileFixture = defineComponent({
  setup(_props, { expose }) {
    expose({ execute: mocks.turnstile.execute, reset: mocks.turnstile.reset })
    return () => h('div', { class: 'turnstile-fixture' })
  },
})
const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type EntryPage = 'login' | 'register'
type ErrorKey =
  | 'codeRequired'
  | 'riskVerificationInvalid'
  | 'turnstileRequired'
  | 'turnstileFailed'
  | 'webauthnLoginFailed'
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const pendingToken = 'risk-token-fixture'
const codeDraft = '12345678'
const serverInstruction = 'Server supplied risk instruction'
const riskChallenge: AuthFlowResult = {
  status: 'risk-verification',
  pendingToken,
  methods: ['email', 'webauthn'],
  expiresIn: 300,
  message: serverInstruction,
  redirectTo: '/favorites',
}
const returnedError: AuthFlowResult = {
  status: 'error',
  error: 'auth.error.riskVerificationInvalid',
}
const requests = [
  ...Object.values(mocks.authStore).filter((value) => typeof value !== 'boolean'),
  ...Object.values(mocks.api),
  mocks.verifyClient,
  ...Object.values(mocks.google),
  ...Object.values(mocks.webauthn),
]

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  transitionAuthSessionScope(null)
  sessionStorage.clear()
  localStorage.clear()
  mocks.authStore.isAuthenticated = false
  mocks.authStore.isLoading = false
  mocks.turnstileEnabled = false
  for (const request of requests) {
    request.mockRejectedValue(new Error('Unexpected authentication request'))
  }
  mocks.turnstile.execute.mockRejectedValue(new Error('Unexpected challenge execution'))
  mocks.router.replace.mockResolvedValue(undefined)
  mocks.router.push.mockResolvedValue(undefined)
  mocks.google.prepareHandoff.mockImplementation(async (handoffCode: string) => ({
    status: 'ready',
    handoffCode,
  }))
  mocks.authStore.completeGoogleAuth.mockResolvedValue(riskChallenge)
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

function button(wrapper: VueWrapper, label: string) {
  const result = wrapper.findAll<HTMLButtonElement>('button').find((node) => node.text() === label)
  if (!result) throw new Error('Missing button ' + label)
  return result
}

function riskInput(wrapper: VueWrapper, page: EntryPage) {
  return wrapper.get<HTMLInputElement>(page === 'login' ? '#risk-code' : '#register-risk-code')
}

function riskErrorId(page: EntryPage) {
  return page === 'login' ? 'risk-code-error' : 'register-risk-code-error'
}

function expectNoRiskErrorAnnouncement(wrapper: VueWrapper, page: EntryPage) {
  const errorId = riskErrorId(page)
  expect.soft(wrapper.findAll('[id="' + errorId + '"]')).toHaveLength(0)
  expect.soft(wrapper.findAll('[role="alert"]')).toHaveLength(0)
  expect.soft(wrapper.find('[aria-describedby~="' + errorId + '"]').exists()).toBe(false)
  for (const input of wrapper.findAll('#risk-code, #register-risk-code')) {
    expect.soft(input.attributes('aria-describedby')).toBeUndefined()
  }
}

function expectRiskErrorAnnouncement(wrapper: VueWrapper, page: EntryPage, expectedText: string) {
  const error = wrapper.get('form.auth-form .field-error')
  const errorId = riskErrorId(page)
  const input = riskInput(wrapper, page)
  const matchingAlerts = wrapper
    .findAll('[role="alert"]')
    .filter((node) => node.text() === expectedText)
  const duplicateText = wrapper
    .findAll('*')
    .filter(
      (node) =>
        node.text() === expectedText &&
        !node.element.contains(error.element) &&
        !error.element.contains(node.element)
    )

  expect.soft(error.attributes()).toMatchObject({ id: errorId, role: 'alert' })
  expect.soft(matchingAlerts.map((node) => node.element)).toEqual([error.element])
  expect
    .soft(wrapper.findAll('[id="' + errorId + '"]').map((node) => node.element))
    .toEqual([error.element])
  expect.soft(input.attributes('aria-describedby')).toBe(errorId)
  expect.soft(input.attributes('aria-invalid')).not.toBe('true')
  expect.soft(input.classes()).not.toContain('ui-input--error')
  expect.soft(duplicateText).toHaveLength(0)
}

function expectNoSideEffects() {
  for (const action of [...Object.values(mocks.router), ...Object.values(mocks.toastStore)]) {
    expect(action).not.toHaveBeenCalled()
  }
}

async function enterRisk(wrapper: VueWrapper, page: EntryPage) {
  const popupResult = deferred<GooglePopupMessage>()
  const requestCount = mocks.google.openPopup.mock.calls.length + 1
  mocks.google.openPopup.mockReturnValueOnce({
    status: 'opened',
    popup: { closed: false, close: vi.fn() },
    requestId: 'risk-popup-fixture',
    dispose: vi.fn(),
    promise: popupResult.promise,
  })
  await button(
    wrapper,
    page === 'login' ? ja.auth.googleLoginButton : ja.auth.googleRegisterButton
  ).trigger('click')
  popupResult.resolve({
    type: 'google-auth-result',
    requestId: 'risk-popup-fixture',
    status: 'success',
    handoffCode: 'risk-handoff-fixture',
    redirectTo: '/favorites',
  })
  await flushPromises()

  expect(mocks.google.openPopup).toHaveBeenCalledTimes(requestCount)
  expect(mocks.google.openPopup).toHaveBeenLastCalledWith(page, '/favorites', {
    timeoutMs: 4 * 60 * 1000,
  })
  expect(mocks.google.prepareHandoff).toHaveBeenCalledTimes(requestCount)
  expect(mocks.google.prepareHandoff).toHaveBeenLastCalledWith(
    'risk-handoff-fixture',
    mocks.turnstileEnabled ? 'site-key-fixture' : '',
    { signal: expect.any(AbortSignal) }
  )
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledTimes(requestCount)
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenLastCalledWith('risk-handoff-fixture', {
    signal: expect.any(AbortSignal),
  })
  expect(riskInput(wrapper, page).element.value).toBe('')
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expectNoRiskErrorAnnouncement(wrapper, page)
  expectNoSideEffects()
}

async function mountRisk(page: EntryPage) {
  const i18n = createTestI18n()
  const wrapper = mount(page === 'login' ? LoginPage : RegisterPage, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        AuthEntryShell: { template: '<section><slot /><slot name="footer" /></section>' },
        TurnstileWidget: TurnstileFixture,
        EmailCodeInput: true,
      },
    },
  })
  await flushPromises()
  await enterRisk(wrapper, page)
  return { wrapper, i18n }
}

async function switchErrorLanguages({
  wrapper,
  i18n,
  page,
  errorKey,
}: {
  wrapper: VueWrapper
  i18n: ReturnType<typeof createTestI18n>
  page: EntryPage
  errorKey: ErrorKey
}) {
  const form = wrapper.get('form.auth-form')
  const error = form.get('.field-error')
  const input = riskInput(wrapper, page)
  const verify = form.get<HTMLButtonElement>('button[type="submit"]')
  const back = button(
    wrapper,
    page === 'login' ? ja.auth.returnToCredentials : ja.auth.stepRegister
  )
  const passkey = page === 'login' ? button(wrapper, ja.auth.mfa.passkeyAction) : null
  const focusTargets = [input.element, verify.element, back.element]
  if (passkey) focusTargets.push(passkey.element)
  const requestCounts = requests.map((request) => request.mock.calls.length)
  const executions = mocks.turnstile.execute.mock.calls.length
  const resets = mocks.turnstile.reset.mock.calls.length
  expect(error.text()).toBe(ja.auth.error[errorKey])
  expect(input.element.value).toBe(codeDraft)
  expectRiskErrorAnnouncement(wrapper, page, ja.auth.error[errorKey])

  for (const [index, locale] of languageChanges.entries()) {
    const focused = focusTargets[index % focusTargets.length]!
    focused.focus()
    expect(document.activeElement).toBe(focused)
    i18n.global.locale.value = locale
    await nextTick()

    expect(wrapper.get('form.auth-form').element).toBe(form.element)
    expect(form.get('.field-error').element).toBe(error.element)
    expect(riskInput(wrapper, page).element).toBe(input.element)
    expect(input.element.value).toBe(codeDraft)
    expect(input.element.disabled).toBe(false)
    expect(input.attributes('inputmode')).toBe('numeric')
    expect(input.attributes('autocomplete')).toBe('one-time-code')
    expect(form.get('label').text()).toBe(translations[locale].auth.riskVerificationCode)
    expect(form.get('.auth-helper').text()).toBe(translations[locale].auth.riskVerificationHint)
    expect(form.get('.auth-helper--emphasis').text()).toBe(serverInstruction)
    expect(form.findAll('.auth-helper')[2]?.text()).toBe(
      i18n.global.t('auth.riskVerificationExpiresIn', { seconds: 300 })
    )
    expect(form.get('button[type="submit"]').element).toBe(verify.element)
    expect(verify.text()).toBe(translations[locale].auth.verifyButton)
    expect(verify.element.disabled).toBe(false)
    expect(back.text()).toBe(
      page === 'login'
        ? translations[locale].auth.returnToCredentials
        : translations[locale].auth.stepRegister
    )
    if (passkey) {
      expect(button(wrapper, translations[locale].auth.mfa.passkeyAction).element).toBe(
        passkey.element
      )
      expect(passkey.element.disabled).toBe(false)
    }
    expect(document.activeElement).toBe(focused)
    for (const [requestIndex, request] of requests.entries()) {
      expect(request).toHaveBeenCalledTimes(requestCounts[requestIndex]!)
    }
    expect(mocks.turnstile.execute).toHaveBeenCalledTimes(executions)
    expect(mocks.turnstile.reset).toHaveBeenCalledTimes(resets)
    expectNoSideEffects()
    expectRiskErrorAnnouncement(wrapper, page, translations[locale].auth.error[errorKey])
    expect.soft(error.text()).toBe(translations[locale].auth.error[errorKey])
  }
}

async function returnAndReenter(wrapper: VueWrapper, page: EntryPage) {
  await button(
    wrapper,
    page === 'login' ? ja.auth.returnToCredentials : ja.auth.stepRegister
  ).trigger('click')
  await flushPromises()
  expect(wrapper.find(page === 'login' ? '#risk-code' : '#register-risk-code').exists()).toBe(false)
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expectNoRiskErrorAnnouncement(wrapper, page)
  expect(wrapper.text()).not.toContain(serverInstruction)
  expectNoSideEffects()

  mocks.authStore.completeGoogleAuth.mockResolvedValueOnce({
    status: 'risk-verification',
    pendingToken: 'replacement-risk-token-fixture',
    methods: ['email'],
    message: 'Replacement risk instruction',
    redirectTo: '/favorites',
  } satisfies AuthFlowResult)
  await enterRisk(wrapper, page)
  expect(wrapper.get('.auth-helper--emphasis').text()).toBe('Replacement risk instruction')
  expect(wrapper.findAll('.auth-helper')).toHaveLength(2)
  expect(wrapper.findAll('button').some((node) => node.text() === ja.auth.mfa.passkeyAction)).toBe(
    false
  )
}

async function retryCode(wrapper: VueWrapper, page: EntryPage, challengeToken?: string) {
  const retry = deferred<AuthFlowResult>()
  const requestCount = mocks.authStore.verifyRiskLogin.mock.calls.length + 1
  mocks.authStore.verifyRiskLogin.mockReturnValueOnce(retry.promise)
  if (challengeToken) mocks.turnstile.execute.mockResolvedValueOnce(challengeToken)
  await wrapper.get('form.auth-form button[type="submit"]').trigger('click')
  await flushPromises()
  expect(mocks.authStore.verifyRiskLogin).toHaveBeenCalledTimes(requestCount)
  expect(mocks.authStore.verifyRiskLogin).toHaveBeenLastCalledWith(
    pendingToken,
    codeDraft,
    challengeToken,
    { signal: expect.any(AbortSignal) }
  )
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expectNoRiskErrorAnnouncement(wrapper, page)
  expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
  expect(wrapper.get('button[type="submit"]').attributes('aria-busy')).toBe('true')
  expect(riskInput(wrapper, page).element.value).toBe(codeDraft)
  expectNoSideEffects()

  retry.resolve(returnedError)
  await flushPromises()
  expect(wrapper.get('.field-error').text()).toBe(ja.auth.error.riskVerificationInvalid)
  expectRiskErrorAnnouncement(wrapper, page, ja.auth.error.riskVerificationInvalid)
  expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false)
  expect(mocks.authStore.verifyRiskLogin).toHaveBeenCalledTimes(requestCount)
  await returnAndReenter(wrapper, page)
}

describe.each(['login', 'register'] as const)('%s risk persistent error language', (page) => {
  it('updates a local empty-code error without submitting and permits an explicit retry', async () => {
    const { wrapper, i18n } = await mountRisk(page)
    await wrapper.get('form.auth-form button[type="submit"]').trigger('click')
    await flushPromises()
    expect(mocks.authStore.verifyRiskLogin).not.toHaveBeenCalled()
    await riskInput(wrapper, page).setValue(codeDraft)

    await switchErrorLanguages({ wrapper, i18n, page, errorKey: 'codeRequired' })
    await retryCode(wrapper, page)
  })

  it('updates a returned error without resubmitting and permits an explicit retry', async () => {
    mocks.authStore.verifyRiskLogin.mockResolvedValueOnce(returnedError)
    const { wrapper, i18n } = await mountRisk(page)
    await riskInput(wrapper, page).setValue(codeDraft)
    await wrapper.get('form.auth-form button[type="submit"]').trigger('click')
    await flushPromises()
    expect(mocks.authStore.verifyRiskLogin).toHaveBeenCalledExactlyOnceWith(
      pendingToken,
      codeDraft,
      undefined,
      { signal: expect.any(AbortSignal) }
    )

    await switchErrorLanguages({ wrapper, i18n, page, errorKey: 'riskVerificationInvalid' })
    await retryCode(wrapper, page)
  })

  it.each(['missing', 'failed'] as const)(
    'updates a %s challenge error without executing again and permits an explicit retry',
    async (failure) => {
      mocks.turnstileEnabled = true
      if (failure === 'missing') mocks.turnstile.execute.mockResolvedValueOnce('')
      else mocks.turnstile.execute.mockRejectedValueOnce(new Error('Challenge could not complete'))
      const { wrapper, i18n } = await mountRisk(page)
      await riskInput(wrapper, page).setValue(codeDraft)
      await wrapper.get('form.auth-form button[type="submit"]').trigger('click')
      await flushPromises()
      expect(mocks.turnstile.execute).toHaveBeenCalledOnce()
      expect(mocks.authStore.verifyRiskLogin).not.toHaveBeenCalled()

      await switchErrorLanguages({
        wrapper,
        i18n,
        page,
        errorKey: failure === 'missing' ? 'turnstileRequired' : 'turnstileFailed',
      })
      await retryCode(wrapper, page, 'challenge-token-fixture')
      expect(mocks.turnstile.execute).toHaveBeenCalledTimes(2)
    }
  )
})

describe('login risk passkey persistent error language', () => {
  it.each(['returned', 'assertion'] as const)(
    'updates the %s passkey error without requesting again and permits an explicit retry',
    async (failure) => {
      const options = { challenge: 'challenge-fixture' }
      if (failure === 'returned') {
        mocks.authStore.beginRiskWebAuthnLogin.mockResolvedValueOnce({
          status: 'error',
          error: 'auth.error.webauthnLoginFailed',
        })
      } else {
        mocks.authStore.beginRiskWebAuthnLogin.mockResolvedValueOnce({
          status: 'success',
          ceremonyId: 'risk-ceremony-fixture',
          options,
        })
        mocks.webauthn.getWebAuthnAssertion.mockRejectedValueOnce(
          new Error('Passkey request could not complete')
        )
      }
      const { wrapper, i18n } = await mountRisk('login')
      await riskInput(wrapper, 'login').setValue(codeDraft)
      await button(wrapper, ja.auth.mfa.passkeyAction).trigger('click')
      await flushPromises()
      expect(mocks.authStore.beginRiskWebAuthnLogin).toHaveBeenCalledExactlyOnceWith(pendingToken, {
        signal: expect.any(AbortSignal),
      })
      const assertionArgs = [options, { signal: expect.any(AbortSignal) }]
      expect(mocks.webauthn.getWebAuthnAssertion.mock.calls).toEqual(
        failure === 'assertion' ? [assertionArgs] : []
      )
      expect(mocks.authStore.finishRiskWebAuthnLogin).not.toHaveBeenCalled()
      expect(mocks.authStore.verifyRiskLogin).not.toHaveBeenCalled()

      await switchErrorLanguages({ wrapper, i18n, page: 'login', errorKey: 'webauthnLoginFailed' })
      const retry = deferred<{ status: 'error'; error: string }>()
      mocks.authStore.beginRiskWebAuthnLogin.mockReturnValueOnce(retry.promise)
      await button(wrapper, ja.auth.mfa.passkeyAction).trigger('click')
      await flushPromises()
      expect(mocks.authStore.beginRiskWebAuthnLogin).toHaveBeenCalledTimes(2)
      expect(mocks.authStore.beginRiskWebAuthnLogin).toHaveBeenLastCalledWith(pendingToken, {
        signal: expect.any(AbortSignal),
      })
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expectNoRiskErrorAnnouncement(wrapper, 'login')
      expect(button(wrapper, ja.auth.mfa.passkeyAction).element.disabled).toBe(true)
      expect(riskInput(wrapper, 'login').element.value).toBe(codeDraft)
      expectNoSideEffects()
      retry.resolve({ status: 'error', error: 'auth.error.webauthnLoginFailed' })
      await flushPromises()
      expect(wrapper.get('.field-error').text()).toBe(ja.auth.error.webauthnLoginFailed)
      expectRiskErrorAnnouncement(wrapper, 'login', ja.auth.error.webauthnLoginFailed)
      expect(mocks.authStore.finishRiskWebAuthnLogin).not.toHaveBeenCalled()
      expect(mocks.authStore.verifyRiskLogin).not.toHaveBeenCalled()
      await returnAndReenter(wrapper, 'login')
    }
  )
})
