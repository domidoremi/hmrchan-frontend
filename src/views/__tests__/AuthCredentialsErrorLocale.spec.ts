import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import type {
  GoogleAuthHandoffPreparationResult,
  GooglePopupMessage,
} from '@/services/googleAuthService'
import type { AuthFlowResult } from '@/stores/auth'
import LoginPage from '@/views/LoginPage.vue'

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
  turnstileEnabled: true,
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
  isWebAuthnSupported: () => false,
  isConditionalMediationAvailable: async () => false,
}))

const TurnstileFixture = defineComponent({
  setup(_props, { expose }) {
    expose({ execute: mocks.turnstile.execute, reset: mocks.turnstile.reset })
    return () => h('div', { class: 'turnstile-fixture' })
  },
})
const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type Locale = keyof typeof translations
type ErrorKind =
  'invalidCredentials' | 'fieldsRequired' | 'passwordLoginUnavailable' | 'turnstileFailed'
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const identifierDraft = ' fixture@example.com '
const secretDraft = 'Credential-fixture-123'
const user = { id: 'fixture', username: 'fixture', email: 'fixture@example.com', created_at: '' }
const success: AuthFlowResult = { status: 'success', user, redirectTo: '/favorites' }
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
  mocks.turnstileEnabled = true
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

function credentials(wrapper: VueWrapper) {
  const form = wrapper.get<HTMLFormElement>('form.auth-form')
  return {
    form,
    identifier: form.get<HTMLInputElement>('#login-identifier'),
    secret: form.get<HTMLInputElement>('input[autocomplete^="current-"]'),
    submit: form.get<HTMLButtonElement>('button[type="submit"]'),
  }
}

function button(wrapper: VueWrapper, label: string) {
  const result = wrapper.findAll<HTMLButtonElement>('button').find((node) => node.text() === label)
  if (!result) throw new Error('Missing button ' + label)
  return result
}

function errorText(locale: Locale, kind: ErrorKind) {
  const auth = translations[locale].auth
  return kind === 'invalidCredentials' ? auth.invalidCredentials : auth.error[kind]
}

function expectNoSideEffects() {
  for (const action of [...Object.values(mocks.router), ...Object.values(mocks.toastStore)]) {
    expect(action).not.toHaveBeenCalled()
  }
}

function expectNoChallenge(wrapper: VueWrapper) {
  expect(wrapper.find('.turnstile-fixture').exists()).toBe(false)
  expect(mocks.turnstile.execute).not.toHaveBeenCalled()
  expect(mocks.turnstile.reset).not.toHaveBeenCalled()
}

function expectUnusedRequests(allowed: (typeof requests)[number][]) {
  for (const request of requests) {
    if (!allowed.includes(request)) expect(request).not.toHaveBeenCalled()
  }
}

function expectSuccessfulLogin(wrapper: VueWrapper) {
  expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith('/favorites')
  expect(mocks.toastStore.success).toHaveBeenCalledExactlyOnceWith(ja.auth.loginSuccess)
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
  expect(mocks.toastStore.error).not.toHaveBeenCalled()
  expect(mocks.toastStore.warning).not.toHaveBeenCalled()
  expect(mocks.toastStore.info).not.toHaveBeenCalled()
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expectNoChallenge(wrapper)
}

async function mountCredentials() {
  const i18n = createTestI18n()
  const wrapper = mount(LoginPage, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        AuthEntryShell: { template: '<section><slot /><slot name="footer" /></section>' },
        TurnstileWidget: TurnstileFixture,
      },
    },
  })
  await flushPromises()
  const { identifier, secret, submit } = credentials(wrapper)
  expect(wrapper.findAllComponents(Input).map((node) => node.element)).toEqual([
    identifier.element,
    secret.element,
  ])
  expect(wrapper.getComponent(Button).element).toBe(submit.element)
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expectUnusedRequests([])
  expectNoChallenge(wrapper)
  expectNoSideEffects()
  return { wrapper, i18n }
}

async function fillDraft(wrapper: VueWrapper, identifier = identifierDraft) {
  const fields = credentials(wrapper)
  await fields.identifier.setValue(identifier)
  await fields.secret.setValue(secretDraft)
  expect(fields.form.element.checkValidity()).toBe(true)
}

async function switchErrorLanguages({
  wrapper,
  i18n,
  kind,
  unavailable = false,
  preparationError = false,
}: {
  wrapper: VueWrapper
  i18n: ReturnType<typeof createTestI18n>
  kind: ErrorKind
  unavailable?: boolean
  preparationError?: boolean
}) {
  const { form, identifier, secret, submit } = credentials(wrapper)
  const error = form.get('.field-error')
  const toggle = form.get<HTMLButtonElement>('button[aria-label]')
  const notice = unavailable ? form.get('.auth-inline-state--warning') : null
  const popupError = preparationError ? form.get('.auth-inline-state--error') : null
  const googleActions = form
    .findAll<HTMLButtonElement>('button')
    .filter((node) => node.text() === ja.auth.googleLoginButton)
  const focusTargets = [identifier.element, secret.element, submit.element, toggle.element]
  const requestCounts = requests.map((request) => request.mock.calls.length)
  const secretType = secret.element.type
  expect(error.text()).toBe(errorText('ja', kind))
  expect(identifier.element.value).toBe(identifierDraft)
  expect(secret.element.value).toBe(secretDraft)
  expect(googleActions).toHaveLength(unavailable ? 2 : 1)

  for (const [index, locale] of languageChanges.entries()) {
    const focused = focusTargets[index % focusTargets.length]!
    focused.focus()
    expect(document.activeElement).toBe(focused)
    i18n.global.locale.value = locale
    await nextTick()

    const current = credentials(wrapper)
    const auth = translations[locale].auth
    expect(current.form.element).toBe(form.element)
    expect(form.get('.field-error').element).toBe(error.element)
    expect(current.identifier.element).toBe(identifier.element)
    expect(current.secret.element).toBe(secret.element)
    expect(current.submit.element).toBe(submit.element)
    expect(identifier.element.value).toBe(identifierDraft)
    expect(secret.element.value).toBe(secretDraft)
    expect(identifier.element.disabled).toBe(false)
    expect(secret.element.disabled).toBe(false)
    expect(identifier.element.required).toBe(true)
    expect(secret.element.required).toBe(true)
    expect(secret.element.type).toBe(secretType)
    expect(form.get('label[for="login-identifier"]').text()).toBe(auth.usernameOrEmail)
    expect(identifier.attributes('placeholder')).toBe(auth.usernameOrEmailPlaceholder)
    expect(secret.attributes('placeholder')).toBe(auth.passwordPlaceholder)
    expect(submit.text()).toBe(auth.loginButton)
    expect(submit.element.disabled).toBe(false)
    expect(toggle.attributes('aria-label')).toBe(translations[locale].common.show)
    expect(document.activeElement).toBe(focused)
    expect(
      form
        .findAll('button')
        .filter((node) => node.text() === auth.googleLoginButton)
        .map((node) => node.element)
    ).toEqual(googleActions.map((node) => node.element))
    if (notice) {
      expect(form.get('.auth-inline-state--warning').element).toBe(notice.element)
      expect(notice.get('.auth-restore__title').text()).toBe(auth.passwordLoginUnavailableTitle)
      expect(notice.get('.auth-inline-state__copy').text()).toBe(auth.passwordLoginUnavailableHint)
      expect(notice.get('.auth-link').text()).toBe(auth.passwordLoginUnavailableResetAction)
    }
    if (popupError) {
      expect(form.get('.auth-inline-state--error').element).toBe(popupError.element)
      expect(popupError.get('.auth-inline-state__copy').text()).toBe(errorText(locale, kind))
    }
    for (const [requestIndex, request] of requests.entries()) {
      expect(request).toHaveBeenCalledTimes(requestCounts[requestIndex]!)
    }
    expectNoChallenge(wrapper)
    expectNoSideEffects()
    expect.soft(error.text()).toBe(errorText(locale, kind))
  }
}

async function retryCredentialsSuccessfully(wrapper: VueWrapper, requestCount: number) {
  const retry = deferred<AuthFlowResult>()
  mocks.authStore.login.mockReturnValueOnce(retry.promise)
  const { identifier, secret, submit } = credentials(wrapper)
  await submit.trigger('click')
  await flushPromises()
  expect(mocks.authStore.login).toHaveBeenCalledTimes(requestCount)
  expect(mocks.authStore.login).toHaveBeenLastCalledWith(
    identifierDraft.trim(),
    secretDraft,
    undefined,
    { signal: expect.any(AbortSignal) }
  )
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expect(wrapper.find('.auth-inline-state--warning').exists()).toBe(false)
  expect(identifier.element.value).toBe(identifierDraft)
  expect(secret.element.value).toBe(secretDraft)
  expect(submit.element.disabled).toBe(true)
  expect(submit.attributes('aria-busy')).toBe('true')
  expectUnusedRequests([mocks.authStore.login])
  expectNoChallenge(wrapper)
  expectNoSideEffects()

  retry.resolve(success)
  await flushPromises()
  expect(mocks.authStore.login).toHaveBeenCalledTimes(requestCount)
  expect(submit.element.disabled).toBe(false)
  expectSuccessfulLogin(wrapper)
  expectUnusedRequests([mocks.authStore.login])
}

async function clickGoogle(wrapper: VueWrapper, requestId: string) {
  const outcome = deferred<GooglePopupMessage>()
  mocks.google.openPopup.mockReturnValueOnce({
    status: 'opened',
    popup: { closed: false, close: vi.fn() },
    requestId,
    dispose: vi.fn(),
    promise: outcome.promise,
  })
  await button(wrapper, ja.auth.googleLoginButton).trigger('click')
  await flushPromises()
  expect(mocks.google.openPopup).toHaveBeenLastCalledWith('login', '/favorites', {
    timeoutMs: 4 * 60 * 1000,
  })
  return outcome
}

describe('login credentials persistent error language', () => {
  it('translates returned invalid credentials without resubmitting and allows retry', async () => {
    mocks.authStore.login.mockResolvedValueOnce({
      status: 'error',
      error: 'auth.invalidCredentials',
    } satisfies AuthFlowResult)
    const { wrapper, i18n } = await mountCredentials()
    await fillDraft(wrapper)
    await credentials(wrapper).submit.trigger('click')
    await flushPromises()
    expect(mocks.authStore.login).toHaveBeenCalledExactlyOnceWith(
      identifierDraft.trim(),
      secretDraft,
      undefined,
      { signal: expect.any(AbortSignal) }
    )

    await switchErrorLanguages({ wrapper, i18n, kind: 'invalidCredentials' })
    await retryCredentialsSuccessfully(wrapper, 2)
  })

  it('translates a local empty identifier without requesting and allows retry', async () => {
    const { wrapper, i18n } = await mountCredentials()
    // A nonempty whitespace identifier passes required, then fails the normal trim validation.
    await fillDraft(wrapper, '   ')
    await credentials(wrapper).submit.trigger('click')
    await flushPromises()
    expect(mocks.authStore.login).not.toHaveBeenCalled()
    expect(wrapper.get('.field-error').text()).toBe(ja.auth.error.fieldsRequired)
    await credentials(wrapper).identifier.setValue(identifierDraft)

    await switchErrorLanguages({ wrapper, i18n, kind: 'fieldsRequired' })
    await retryCredentialsSuccessfully(wrapper, 1)
  })

  it('preserves the unavailable-sign-in notice while translating its returned error', async () => {
    mocks.authStore.login.mockResolvedValueOnce({
      status: 'error',
      error: 'auth.error.passwordLoginUnavailable',
      code: 'password_login_unavailable',
    } satisfies AuthFlowResult)
    const { wrapper, i18n } = await mountCredentials()
    await fillDraft(wrapper)
    await credentials(wrapper).submit.trigger('click')
    await flushPromises()
    expect(mocks.authStore.login).toHaveBeenCalledOnce()

    await switchErrorLanguages({
      wrapper,
      i18n,
      kind: 'passwordLoginUnavailable',
      unavailable: true,
    })
    await retryCredentialsSuccessfully(wrapper, 2)
  })

  it('translates a handoff preparation error without reopening and allows retry', async () => {
    mocks.turnstileEnabled = false
    mocks.google.prepareHandoff.mockResolvedValueOnce({
      status: 'error',
      messageKey: 'auth.error.turnstileFailed',
      detail: 'Handoff preparation fixture failure',
    } satisfies GoogleAuthHandoffPreparationResult)
    const { wrapper, i18n } = await mountCredentials()
    await fillDraft(wrapper)
    const first = await clickGoogle(wrapper, 'credentials-popup-fixture')
    first.resolve({
      type: 'google-auth-result',
      requestId: 'credentials-popup-fixture',
      status: 'success',
      handoffCode: 'credentials-handoff-fixture',
      redirectTo: '/favorites',
    })
    await flushPromises()
    expect(mocks.google.openPopup).toHaveBeenCalledOnce()
    expect(mocks.google.prepareHandoff).toHaveBeenCalledExactlyOnceWith(
      'credentials-handoff-fixture',
      '',
      { signal: expect.any(AbortSignal) }
    )
    expectUnusedRequests([mocks.google.openPopup, mocks.google.prepareHandoff])

    await switchErrorLanguages({ wrapper, i18n, kind: 'turnstileFailed', preparationError: true })
    const retry = deferred<AuthFlowResult>()
    mocks.authStore.completeGoogleAuth.mockReturnValueOnce(retry.promise)
    const second = await clickGoogle(wrapper, 'retry-credentials-popup-fixture')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.find('.auth-inline-state--error').exists()).toBe(false)
    expect(credentials(wrapper).identifier.element.value).toBe(identifierDraft)
    expect(credentials(wrapper).secret.element.value).toBe(secretDraft)
    expect(mocks.google.openPopup).toHaveBeenCalledTimes(2)
    expect(mocks.google.prepareHandoff).toHaveBeenCalledOnce()
    expect(mocks.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expectNoSideEffects()

    second.resolve({
      type: 'google-auth-result',
      requestId: 'retry-credentials-popup-fixture',
      status: 'success',
      handoffCode: 'retry-credentials-handoff-fixture',
      redirectTo: '/favorites',
    })
    await flushPromises()
    expect(mocks.google.prepareHandoff).toHaveBeenCalledTimes(2)
    expect(mocks.google.prepareHandoff).toHaveBeenLastCalledWith(
      'retry-credentials-handoff-fixture',
      '',
      { signal: expect.any(AbortSignal) }
    )
    expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledExactlyOnceWith(
      'retry-credentials-handoff-fixture',
      { signal: expect.any(AbortSignal) }
    )
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expectNoChallenge(wrapper)
    expectNoSideEffects()

    retry.resolve(success)
    await flushPromises()
    expectSuccessfulLogin(wrapper)
    expect(mocks.google.openPopup).toHaveBeenCalledTimes(2)
    expect(mocks.google.prepareHandoff).toHaveBeenCalledTimes(2)
    expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledOnce()
    expectUnusedRequests([
      mocks.google.openPopup,
      mocks.google.prepareHandoff,
      mocks.authStore.completeGoogleAuth,
    ])
  })
})
