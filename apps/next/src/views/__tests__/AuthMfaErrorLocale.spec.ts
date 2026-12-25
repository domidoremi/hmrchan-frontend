import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AuthMfaStep from '@/components/auth/AuthMfaStep.vue'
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
  },
  toastStore: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  api: { sendRegistrationCode: vi.fn(), restoreAccount: vi.fn(), getStatus: vi.fn() },
  verifyClient: vi.fn(),
  google: { openPopup: vi.fn(), prepareHandoff: vi.fn() },
  webauthn: {
    getWebAuthnAssertion: vi.fn(),
    serializePublicKeyCredential: vi.fn(),
  },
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
    useTurnstileConfig: () => ({ turnstileSiteKey: ref(''), turnstileEnabled: ref(false) }),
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

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type EntryPage = 'login' | 'register'
type ErrorKey = 'codeRequired' | 'twoFactorInvalid'
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const methods = ['totp', 'backup_code']
const pendingMfaLoginToken = 'pending-mfa-fixture'
const codeDraft = ' 12345678 '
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
  for (const request of requests) {
    request.mockRejectedValue(new Error('Unexpected authentication request'))
  }
  mocks.router.replace.mockResolvedValue(undefined)
  mocks.router.push.mockResolvedValue(undefined)
  mocks.google.prepareHandoff.mockImplementation(async (handoffCode: string) => ({
    status: 'ready',
    handoffCode,
  }))
  mocks.authStore.completeGoogleAuth.mockResolvedValue({
    status: 'mfa',
    pendingMfaLoginToken,
    methods,
    redirectTo: '/favorites',
  } satisfies AuthFlowResult)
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
  const result = wrapper.findAll('button').find((node) => node.text() === label)
  if (!result) throw new Error('Missing button ' + label)
  return result
}

function expectNoSideEffects() {
  for (const action of [...Object.values(mocks.router), ...Object.values(mocks.toastStore)]) {
    expect(action).not.toHaveBeenCalled()
  }
}

async function mountMfa(page: EntryPage) {
  const popupResult = deferred<GooglePopupMessage>()
  mocks.google.openPopup.mockReturnValue({
    status: 'opened',
    popup: { closed: false, close: vi.fn() },
    requestId: 'mfa-popup-fixture',
    dispose: vi.fn(),
    promise: popupResult.promise,
  })
  const i18n = createTestI18n()
  const wrapper = mount(page === 'login' ? LoginPage : RegisterPage, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        AuthEntryShell: { template: '<section><slot /><slot name="footer" /></section>' },
        TurnstileWidget: { template: '<div />' },
        EmailCodeInput: true,
      },
    },
  })
  await flushPromises()
  await button(
    wrapper,
    page === 'login' ? ja.auth.googleLoginButton : ja.auth.googleRegisterButton
  ).trigger('click')
  popupResult.resolve({
    type: 'google-auth-result',
    requestId: 'mfa-popup-fixture',
    status: 'success',
    handoffCode: 'mfa-handoff-fixture',
    redirectTo: '/favorites',
  })
  await flushPromises()

  expect(mocks.google.openPopup).toHaveBeenCalledExactlyOnceWith(page, '/favorites', {
    timeoutMs: 4 * 60 * 1000,
  })
  expect(mocks.google.prepareHandoff).toHaveBeenCalledExactlyOnceWith('mfa-handoff-fixture', '', {
    signal: expect.any(AbortSignal),
  })
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledExactlyOnceWith(
    'mfa-handoff-fixture',
    { signal: expect.any(AbortSignal) }
  )
  expect(wrapper.getComponent(AuthMfaStep).props('pendingMfaLoginToken')).toBe(pendingMfaLoginToken)
  await wrapper.get('[role="tab"][id$="-backup_code"]').trigger('click')
  expectNoSideEffects()
  return { wrapper, i18n }
}

async function switchErrorLanguages({
  wrapper,
  i18n,
  errorKey,
}: {
  wrapper: VueWrapper
  i18n: ReturnType<typeof createTestI18n>
  errorKey: ErrorKey
}) {
  const mfa = wrapper.getComponent(AuthMfaStep)
  const error = wrapper.get('.auth-mfa-step [role="alert"]')
  const input = wrapper.get<HTMLInputElement>('.auth-mfa-step input')
  const tabs = wrapper.findAll<HTMLButtonElement>('.auth-mfa-step [role="tab"]')
  const selected = wrapper.get<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
  const verify = wrapper.get<HTMLButtonElement>('.auth-mfa-step .action-group button')
  const focusTargets = [input.element, selected.element, verify.element]
  const requestCounts = requests.map((request) => request.mock.calls.length)
  expect(error.text()).toBe(ja.auth.error[errorKey])
  expect(input.element.value).toBe(codeDraft)
  expect(selected.attributes('id')).toMatch(/-backup_code$/)

  for (const [index, locale] of languageChanges.entries()) {
    const focused = focusTargets[index % focusTargets.length]!
    focused.focus()
    expect(document.activeElement).toBe(focused)
    i18n.global.locale.value = locale
    await nextTick()

    expect(wrapper.getComponent(AuthMfaStep).element).toBe(mfa.element)
    expect(wrapper.get('.auth-mfa-step h2').text()).toBe(translations[locale].auth.mfa.title)
    expect(wrapper.get('.auth-mfa-step [role="alert"]').element).toBe(error.element)
    expect(wrapper.get('.auth-mfa-step input').element).toBe(input.element)
    expect(input.element.value).toBe(codeDraft)
    expect(input.element.disabled).toBe(false)
    expect(input.attributes('inputmode')).toBe('text')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(input.attributes('aria-describedby')?.split(' ')).toContain(error.attributes('id'))
    expect(document.activeElement).toBe(focused)
    expect(wrapper.get('[role="tab"][aria-selected="true"]').element).toBe(selected.element)
    expect(selected.text()).toBe(translations[locale].profile.mfaMethodBackupCode)
    expect(verify.text()).toBe(translations[locale].auth.verifyButton)
    expect(mfa.props('pendingMfaLoginToken')).toBe(pendingMfaLoginToken)
    expect(mfa.props('methods')).toEqual(methods)
    for (const [tabIndex, tab] of tabs.entries()) {
      expect(wrapper.findAll('.auth-mfa-step [role="tab"]')[tabIndex]?.element).toBe(tab.element)
      expect(tab.element.disabled).toBe(false)
    }
    for (const [requestIndex, request] of requests.entries()) {
      expect(request).toHaveBeenCalledTimes(requestCounts[requestIndex]!)
    }
    expectNoSideEffects()
    expect.soft(error.text()).toBe(translations[locale].auth.error[errorKey])
  }
}

async function retrySuccessfully(
  wrapper: VueWrapper,
  page: EntryPage,
  retry: ReturnType<typeof deferred<AuthFlowResult>>,
  requestCount: number
) {
  await wrapper.get('.auth-mfa-step .action-group button').trigger('click')
  expect(mocks.authStore.completeMfaLogin).toHaveBeenCalledTimes(requestCount)
  expect(mocks.authStore.completeMfaLogin).toHaveBeenLastCalledWith(
    pendingMfaLoginToken,
    codeDraft.trim(),
    { signal: expect.any(AbortSignal) }
  )
  expect(wrapper.get<HTMLInputElement>('.auth-mfa-step input').element.disabled).toBe(true)
  expectNoSideEffects()

  retry.resolve(success)
  await flushPromises()
  expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith('/favorites')
  expect(mocks.toastStore.success).toHaveBeenCalledExactlyOnceWith(
    page === 'login' ? ja.auth.loginSuccess : ja.auth.registerSuccess
  )
  expect(wrapper.get<HTMLInputElement>('.auth-mfa-step input').element.value).toBe('')
  expect(mocks.authStore.completeMfaLogin).toHaveBeenCalledTimes(requestCount)
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
  expect(mocks.toastStore.error).not.toHaveBeenCalled()
  expect(mocks.toastStore.warning).not.toHaveBeenCalled()
  expect(mocks.toastStore.info).not.toHaveBeenCalled()
}

describe.each(['login', 'register'] as const)('%s MFA persistent error language', (page) => {
  it('updates a local empty-code error without submitting and permits an explicit retry', async () => {
    const retry = deferred<AuthFlowResult>()
    mocks.authStore.completeMfaLogin.mockReturnValueOnce(retry.promise)
    const { wrapper, i18n } = await mountMfa(page)
    await wrapper.get('.auth-mfa-step .action-group button').trigger('click')
    await flushPromises()
    expect(mocks.authStore.completeMfaLogin).not.toHaveBeenCalled()
    await wrapper.get('.auth-mfa-step input').setValue(codeDraft)

    await switchErrorLanguages({ wrapper, i18n, errorKey: 'codeRequired' })
    await retrySuccessfully(wrapper, page, retry, 1)
  })

  it('updates a returned error without resubmitting and permits an explicit retry', async () => {
    const retry = deferred<AuthFlowResult>()
    mocks.authStore.completeMfaLogin
      .mockResolvedValueOnce({ status: 'error', error: 'auth.error.twoFactorInvalid' })
      .mockReturnValueOnce(retry.promise)
    const { wrapper, i18n } = await mountMfa(page)
    await wrapper.get('.auth-mfa-step input').setValue(codeDraft)
    await wrapper.get('.auth-mfa-step .action-group button').trigger('click')
    await flushPromises()
    expect(mocks.authStore.completeMfaLogin).toHaveBeenCalledExactlyOnceWith(
      pendingMfaLoginToken,
      codeDraft.trim(),
      { signal: expect.any(AbortSignal) }
    )

    await switchErrorLanguages({ wrapper, i18n, errorKey: 'twoFactorInvalid' })
    await retrySuccessfully(wrapper, page, retry, 2)
  })
})
