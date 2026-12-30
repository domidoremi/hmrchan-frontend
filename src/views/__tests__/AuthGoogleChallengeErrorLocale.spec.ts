import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import AuthTurnstileStatus from '@/components/auth/AuthTurnstileStatus.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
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
  widgetToken: 'challenge-token-fixture',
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
vi.mock('@/api', async () => ({
  authService: { sendRegistrationCode: mocks.api.sendRegistrationCode },
  userService: { restoreAccount: mocks.api.restoreAccount },
  twoFactorService: { getStatus: mocks.api.getStatus },
  ApiError: (await vi.importActual<typeof import('@/api/client')>('@/api/client')).ApiError,
}))
vi.mock('@/api/clientSecurityService', () => ({
  clientSecurityService: { verify: mocks.verifyClient },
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
vi.mock('@/services/googleAuthService', async () => ({
  ...(await vi.importActual<typeof import('@/services/googleAuthService')>(
    '@/services/googleAuthService'
  )),
  prefersGoogleAuthPopup: () => true,
  openGoogleAuthPopupFlow: mocks.google.openPopup,
  prepareGoogleAuthHandoff: mocks.google.prepareHandoff,
}))
vi.mock('@/utils/webauthn', () => ({
  ...mocks.webauthn,
  isWebAuthnSupported: () => false,
  isConditionalMediationAvailable: async () => false,
}))

const TurnstileFixture = defineComponent({
  name: 'TurnstileFixture',
  props: { action: { type: String, required: true }, siteKey: String },
  emits: ['verify', 'expire', 'error', 'status'],
  setup(props, { emit, expose }) {
    expose({
      execute: () => mocks.turnstile.execute(props.action),
      reset: () => {
        mocks.turnstile.reset(props.action)
        emit('status', 'idle')
      },
    })
    return () =>
      h('div', { class: 'turnstile-fixture', 'data-action': props.action }, [
        h(
          'button',
          {
            type: 'button',
            'data-challenge-verify': '',
            onClick: () => {
              emit('status', 'verified')
              emit('verify', mocks.widgetToken)
            },
          },
          'Complete fixture challenge'
        ),
        h(
          'button',
          {
            type: 'button',
            'data-challenge-expire': '',
            onClick: () => {
              emit('status', 'expired')
              emit('expire')
            },
          },
          'Expire fixture challenge'
        ),
      ])
  },
})
const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type EntryPage = 'login' | 'register'
type ErrorSource = 'expired' | 'exchange' | 'verification'
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const errorKeys = {
  expired: 'turnstileRequired',
  exchange: 'googleLoginFailed',
  verification: 'turnstileFailed',
} as const
const details = {
  expired: '',
  exchange: '  auth.error.turnstileFailed  ',
  verification: '  Verification service asks to retry.  ',
}
const handoffCode = 'google-challenge-handoff-fixture'
const identifierDraft = 'fixture@example.com'
const secretDraft = 'Credential-fixture-123'
const emailDraft = 'fixture@gmail.com'
const user = { id: 'fixture', username: 'fixture', email: identifierDraft, created_at: '' }
const success: AuthFlowResult = { status: 'success', user, redirectTo: '/favorites' }
const requests = [
  ...Object.values(mocks.authStore).filter((value) => typeof value !== 'boolean'),
  ...Object.values(mocks.api),
  mocks.verifyClient,
  mocks.google.prepareHandoff,
  ...Object.values(mocks.webauthn),
]
const observedActions = [
  ...requests,
  mocks.google.openPopup,
  mocks.turnstile.execute,
  mocks.turnstile.reset,
]

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  transitionAuthSessionScope(null)
  sessionStorage.clear()
  localStorage.clear()
  mocks.authStore.isAuthenticated = false
  mocks.authStore.isLoading = false
  mocks.widgetToken = 'challenge-token-fixture'
  for (const request of requests) {
    request.mockRejectedValue(new Error('Unexpected authentication request'))
  }
  mocks.google.openPopup.mockImplementation(() => {
    throw new Error('Unexpected popup request')
  })
  mocks.turnstile.execute.mockRejectedValue(new Error('Unexpected challenge execution'))
  mocks.router.replace.mockResolvedValue(undefined)
  mocks.router.push.mockResolvedValue(undefined)
  mocks.verifyClient.mockResolvedValue({ success: true })
  mocks.google.prepareHandoff.mockResolvedValue({
    status: 'challenge-required',
    handoffCode,
    siteKey: 'google-challenge-site-key-fixture',
  })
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

function googleButton(wrapper: VueWrapper, page: EntryPage) {
  const label = page === 'login' ? ja.auth.googleLoginButton : ja.auth.googleRegisterButton
  const result = wrapper.findAll<HTMLButtonElement>('button').find((node) => node.text() === label)
  if (!result) throw new Error('Missing Google entry button')
  return result
}

function challengeStatus(wrapper: VueWrapper) {
  const status = wrapper
    .findAllComponents(AuthTurnstileStatus)
    .find((node) => node.find('[data-action="google-exchange"]').exists())
  if (!status) throw new Error('Missing Google challenge status')
  return status
}

function challengeWidget(wrapper: VueWrapper) {
  return wrapper.get('[data-action="google-exchange"]')
}

function expectNoSideEffects() {
  for (const action of [...Object.values(mocks.router), ...Object.values(mocks.toastStore)]) {
    expect(action).not.toHaveBeenCalled()
  }
}

async function mountChallenge(page: EntryPage) {
  const popup = deferred<GooglePopupMessage>()
  mocks.google.openPopup.mockReturnValueOnce({
    status: 'opened',
    popup: { closed: false, close: vi.fn() },
    requestId: 'google-challenge-popup-fixture',
    dispose: vi.fn(),
    promise: popup.promise,
  })
  const i18n = createTestI18n()
  const wrapper = mount(page === 'login' ? LoginPage : RegisterPage, {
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
  const form = wrapper.get('form.auth-form')
  const drafts: Array<readonly [string, string]> =
    page === 'login'
      ? [
          ['#login-identifier', identifierDraft],
          ['input[autocomplete^="current-"]', secretDraft],
        ]
      : [['#reg-email', emailDraft]]
  for (const [selector, value] of drafts) await form.get(selector).setValue(value)
  expect(wrapper.findAllComponents(Input).map((node) => node.element)).toEqual(
    form.findAll('input').map((node) => node.element)
  )
  expect(wrapper.getComponent(Button).element).toBe(form.get('button[type="submit"]').element)
  await googleButton(wrapper, page).trigger('click')
  popup.resolve({
    type: 'google-auth-result',
    requestId: 'google-challenge-popup-fixture',
    status: 'success',
    handoffCode,
    redirectTo: '/favorites',
  })
  await flushPromises()

  expect(mocks.google.openPopup).toHaveBeenCalledExactlyOnceWith(page, '/favorites', {
    timeoutMs: 4 * 60 * 1000,
  })
  expect(mocks.google.prepareHandoff).toHaveBeenCalledExactlyOnceWith(
    handoffCode,
    'site-key-fixture',
    { signal: expect.any(AbortSignal) }
  )
  const status = challengeStatus(wrapper)
  expect(status.props()).toMatchObject({ errorMessage: '', detail: '', status: 'idle' })
  expect(status.find('.field-error').exists()).toBe(false)
  expect(mocks.authStore.completeGoogleAuth).not.toHaveBeenCalled()
  expect(mocks.verifyClient).not.toHaveBeenCalled()
  expect(mocks.turnstile.reset).not.toHaveBeenCalled()
  expectNoSideEffects()
  return { wrapper, i18n }
}

async function switchErrorLanguages({
  wrapper,
  i18n,
  page,
  source,
}: {
  wrapper: VueWrapper
  i18n: ReturnType<typeof createTestI18n>
  page: EntryPage
  source: ErrorSource
}) {
  const form = wrapper.get('form.auth-form')
  const status = challengeStatus(wrapper)
  const widget = challengeWidget(wrapper)
  const error = status.get('.field-error')
  const inputs = form.findAll<HTMLInputElement>('input')
  const drafts = inputs.map((input) => input.element.value)
  const provider = googleButton(wrapper, page)
  const submit = form.get<HTMLButtonElement>('button[type="submit"]')
  const verify = widget.get<HTMLButtonElement>('[data-challenge-verify]')
  const focusTargets = [...inputs.map((input) => input.element), submit.element, verify.element]
  const requestCounts = observedActions.map((action) => action.mock.calls.length)
  const widgetStatus = status.props('status')

  for (const [index, locale] of languageChanges.entries()) {
    const focused = focusTargets[index % focusTargets.length]!
    focused.focus()
    expect(document.activeElement).toBe(focused)
    i18n.global.locale.value = locale
    await nextTick()

    const auth = translations[locale].auth
    expect(wrapper.get('form.auth-form').element).toBe(form.element)
    expect(challengeStatus(wrapper).element).toBe(status.element)
    expect(challengeWidget(wrapper).element).toBe(widget.element)
    expect(status.get('.field-error').element).toBe(error.element)
    expect(status.props('status')).toBe(widgetStatus)
    expect(status.props('detail')).toBe(details[source])
    expect(status.get('.auth-turnstile-status__copy .turnstile-hint').element.textContent).toBe(
      details[source] || auth.verifyHint
    )
    for (const [inputIndex, input] of inputs.entries()) {
      expect(form.findAll('input')[inputIndex]?.element).toBe(input.element)
      expect(input.element.value).toBe(drafts[inputIndex])
      expect(input.element.disabled).toBe(false)
    }
    expect(form.get('label').text()).toBe(page === 'login' ? auth.usernameOrEmail : auth.email)
    expect(submit.text()).toBe(page === 'login' ? auth.loginButton : auth.sendCodeButton)
    expect(submit.element.disabled).toBe(false)
    expect(provider.text()).toBe(
      page === 'login' ? auth.googleLoginButton : auth.googleRegisterButton
    )
    expect(provider.element.disabled).toBe(true)
    expect(widget.get('[data-challenge-verify]').element).toBe(verify.element)
    expect(document.activeElement).toBe(focused)
    for (const [actionIndex, action] of observedActions.entries()) {
      expect(action).toHaveBeenCalledTimes(requestCounts[actionIndex]!)
    }
    expectNoSideEffects()
    expect.soft(error.element.textContent).toBe(auth.error[errorKeys[source]])
    expect.soft(status.props('errorMessage')).toBe(auth.error[errorKeys[source]])
  }
}

async function retrySuccessfully(wrapper: VueWrapper, page: EntryPage) {
  const verification = deferred<{ success: boolean }>()
  const exchange = deferred<AuthFlowResult>()
  const verificationCount = mocks.verifyClient.mock.calls.length
  const exchangeCount = mocks.authStore.completeGoogleAuth.mock.calls.length
  const resets = mocks.turnstile.reset.mock.calls.length
  const status = challengeStatus(wrapper)
  mocks.widgetToken = 'retry-challenge-token-fixture'
  mocks.verifyClient.mockReturnValueOnce(verification.promise)
  mocks.authStore.completeGoogleAuth.mockReturnValueOnce(exchange.promise)
  await challengeWidget(wrapper).get('[data-challenge-verify]').trigger('click')
  await flushPromises()

  expect(challengeStatus(wrapper).element).toBe(status.element)
  expect(status.props()).toMatchObject({ errorMessage: '', detail: '' })
  expect(status.find('.field-error').exists()).toBe(false)
  expect(status.get('.auth-turnstile-status__copy .turnstile-hint').text()).toBe(
    ja.auth.turnstileStatusVerifiedHint
  )
  expect(mocks.verifyClient).toHaveBeenCalledTimes(verificationCount + 1)
  expect(mocks.verifyClient).toHaveBeenLastCalledWith('retry-challenge-token-fixture', {
    diagnosticsContext: 'google-auth',
    signal: expect.any(AbortSignal),
  })
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledTimes(exchangeCount)
  expect(mocks.turnstile.reset).toHaveBeenCalledTimes(resets)
  expectNoSideEffects()

  verification.resolve({ success: true })
  await flushPromises()
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledTimes(exchangeCount + 1)
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenLastCalledWith(handoffCode, {
    signal: mocks.verifyClient.mock.lastCall?.[1].signal,
  })
  expect(status.find('.field-error').exists()).toBe(false)
  expectNoSideEffects()
  exchange.resolve(success)
  await flushPromises()

  expect(wrapper.find('[data-action="google-exchange"]').exists()).toBe(false)
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith('/favorites')
  expect(mocks.toastStore.success).toHaveBeenCalledExactlyOnceWith(
    page === 'login' ? ja.auth.loginSuccess : ja.auth.registerSuccess
  )
  for (const action of [
    mocks.router.push,
    mocks.router.back,
    mocks.toastStore.error,
    mocks.toastStore.warning,
    mocks.toastStore.info,
  ]) {
    expect(action).not.toHaveBeenCalled()
  }
  expect(mocks.google.openPopup).toHaveBeenCalledOnce()
  expect(mocks.google.prepareHandoff).toHaveBeenCalledOnce()
  expect(mocks.verifyClient).toHaveBeenCalledTimes(verificationCount + 1)
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledTimes(exchangeCount + 1)
  expect(mocks.turnstile.reset).toHaveBeenCalledTimes(resets + 1)
  expect(mocks.turnstile.reset).toHaveBeenLastCalledWith('google-exchange')
  expect(mocks.turnstile.execute).not.toHaveBeenCalled()
}

describe.each(['login', 'register'] as const)(
  '%s Google challenge persistent error language',
  (page) => {
    it.each(['expired', 'exchange', 'verification'] as const)(
      'translates a %s error without requesting again and permits an explicit retry',
      async (source) => {
        if (source === 'exchange') {
          mocks.authStore.completeGoogleAuth.mockResolvedValueOnce({
            status: 'error',
            error: 'auth.error.googleLoginFailed',
            code: 'google_login_completion_failed',
            detail: details.exchange,
          } satisfies AuthFlowResult)
        } else if (source === 'verification') {
          mocks.verifyClient.mockRejectedValueOnce(
            new ApiError(details.verification, 403, 'TURNSTILE_VERIFICATION_FAILED')
          )
        }
        const { wrapper, i18n } = await mountChallenge(page)
        const event = source === 'expired' ? '[data-challenge-expire]' : '[data-challenge-verify]'
        await challengeWidget(wrapper).get(event).trigger('click')
        await flushPromises()

        expect(challengeStatus(wrapper).get('.field-error').text()).toBe(
          ja.auth.error[errorKeys[source]]
        )
        expect(challengeStatus(wrapper).props('detail')).toBe(details[source])
        expect(mocks.verifyClient).toHaveBeenCalledTimes(source === 'expired' ? 0 : 1)
        expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledTimes(
          source === 'exchange' ? 1 : 0
        )
        expect(mocks.turnstile.reset.mock.calls).toEqual(
          source === 'verification' ? [['google-exchange']] : []
        )
        await switchErrorLanguages({ wrapper, i18n, page, source })
        await retrySuccessfully(wrapper, page)
      }
    )
  }
)
