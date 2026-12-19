import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import AuthMfaStep from '@/components/auth/AuthMfaStep.vue'
import AuthTurnstileStatus from '@/components/auth/AuthTurnstileStatus.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import type { getPendingGoogleAuthRequest } from '@/services/googleAuthService'
import type { AuthFlowResult } from '@/stores/auth'
import AuthCallbackPage from '@/views/AuthCallbackPage.vue'

const mocks = vi.hoisted(() => ({
  route: { query: {} as Record<string, string> },
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  authStore: {
    isLoading: false,
    completeGoogleAuth: vi.fn(),
    verifyRiskLogin: vi.fn(),
    completeMfaLogin: vi.fn(),
    beginWebAuthnLogin: vi.fn(),
    finishWebAuthnLogin: vi.fn(),
  },
  toastStore: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  google: {
    pending: vi.fn<typeof getPendingGoogleAuthRequest>(),
    prepare: vi.fn(),
    redirect: vi.fn(),
  },
  verifyClient: vi.fn(),
  turnstile: { execute: vi.fn(), reset: vi.fn() },
  widgetToken: 'client-challenge-token-fixture',
}))

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  const { reactive } = await vi.importActual<typeof import('vue')>('vue')
  const route = reactive(mocks.route)
  return { ...actual, useRoute: () => route, useRouter: () => mocks.router }
})
vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  const { toRef } = await vi.importActual<typeof import('vue')>('vue')
  return {
    ...actual,
    storeToRefs: (store: { isLoading: boolean }) => ({ isLoading: toRef(store, 'isLoading') }),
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
  getPendingGoogleAuthRequest: mocks.google.pending,
  prepareGoogleAuthHandoff: mocks.google.prepare,
  startGoogleAuthRedirect: mocks.google.redirect,
}))
vi.mock('@/utils/webauthn', async () => ({
  ...(await vi.importActual<typeof import('@/utils/webauthn')>('@/utils/webauthn')),
  isWebAuthnSupported: () => false,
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
type Channel = 'fatal' | 'client' | 'risk' | 'mfa'
type ErrorKey =
  | 'googleAccessDenied'
  | 'turnstileFailed'
  | 'turnstileRequired'
  | 'codeRequired'
  | 'riskVerificationInvalid'
  | 'twoFactorInvalid'
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const handoffCode = 'callback-handoff-fixture'
const riskPendingToken = 'callback-risk-token-fixture'
const pendingMfaLoginToken = 'callback-mfa-token-fixture'
const riskDraft = '12345678'
const mfaDraft = ' 12345678 '
const riskInstruction = '  auth.error.googleLoginFailed  '
const mfaInstruction = '  auth.error.codeRequired  '
const preparationDetail = '  auth.error.googleAccessDenied  '
const verificationDetail = '  error.server.invalidClientToken  '
const methods = ['totp', 'backup_code']
const user = { id: 'fixture', username: 'fixture', email: 'fixture@example.com', created_at: '' }
const success: AuthFlowResult = { status: 'success', user, redirectTo: '/favorites' }
const riskChallenge: AuthFlowResult = {
  status: 'risk-verification',
  pendingToken: riskPendingToken,
  methods: ['email'],
  expiresIn: 300,
  message: riskInstruction,
  redirectTo: '/favorites',
}
const mfaChallenge: AuthFlowResult = {
  status: 'mfa',
  pendingMfaLoginToken,
  methods,
  message: mfaInstruction,
  redirectTo: '/favorites',
}
const requests = [
  ...Object.values(mocks.authStore).filter((value) => typeof value !== 'boolean'),
  mocks.google.prepare,
  mocks.verifyClient,
]
const observedActions = [
  ...requests,
  mocks.google.pending,
  mocks.google.redirect,
  mocks.turnstile.execute,
  mocks.turnstile.reset,
]

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  transitionAuthSessionScope(null)
  sessionStorage.clear()
  localStorage.clear()
  window.name = ''
  Object.defineProperty(window, 'opener', { configurable: true, value: null })
  mocks.route.query = { handoff_code: handoffCode, redirect: '/favorites' }
  window.history.replaceState({}, '', '/auth/callback?handoff_code=' + handoffCode)
  mocks.authStore.isLoading = false
  mocks.widgetToken = 'client-challenge-token-fixture'
  for (const request of requests) {
    request.mockRejectedValue(new Error('Unexpected callback request'))
  }
  mocks.google.pending.mockReturnValue({
    requestId: 'callback-request-fixture',
    mode: 'redirect',
    intent: 'login',
    redirectTo: '/favorites',
    createdAt: Date.now(),
  })
  mocks.google.prepare.mockImplementation(async (code: string) => ({
    status: 'ready',
    handoffCode: code,
  }))
  mocks.verifyClient.mockResolvedValue({ success: true })
  mocks.turnstile.execute.mockResolvedValue('risk-challenge-token-fixture')
  mocks.router.replace.mockResolvedValue(undefined)
  mocks.router.push.mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())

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

function clientWidget(wrapper: VueWrapper) {
  return wrapper.get('[data-action="google-exchange"]')
}

function expectNoSideEffects() {
  for (const action of [...Object.values(mocks.router), ...Object.values(mocks.toastStore)]) {
    expect(action).not.toHaveBeenCalled()
  }
  expect(mocks.google.redirect).not.toHaveBeenCalled()
}

function expectSuccessfulLogin() {
  expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith('/favorites')
  expect(mocks.toastStore.success).toHaveBeenCalledExactlyOnceWith(ja.auth.loginSuccess)
  for (const action of [
    mocks.router.push,
    mocks.router.back,
    mocks.toastStore.error,
    mocks.toastStore.warning,
    mocks.toastStore.info,
  ]) {
    expect(action).not.toHaveBeenCalled()
  }
  expect(mocks.google.redirect).not.toHaveBeenCalled()
}

async function mountCallback() {
  const i18n = createTestI18n()
  const wrapper = mount(AuthCallbackPage, {
    attachTo: document.body,
    global: { plugins: [i18n], stubs: { TurnstileWidget: TurnstileFixture } },
  })
  await flushPromises()
  expect(wrapper.find('.auth-shell').exists()).toBe(true)
  expect(mocks.google.pending).toHaveBeenCalledOnce()
  expectNoSideEffects()
  return { wrapper, i18n }
}

async function switchErrorLanguages({
  wrapper,
  i18n,
  channel,
  errorKey,
  detail = '',
}: {
  wrapper: VueWrapper
  i18n: ReturnType<typeof createTestI18n>
  channel: Channel
  errorKey: ErrorKey
  detail?: string
}) {
  const selector = {
    fatal: '.auth-callback-card',
    client: '.auth-form',
    risk: 'form.auth-form',
    mfa: '.auth-mfa-step',
  }[channel]
  const panel = wrapper.get(selector)
  const error = panel.get('.field-error')
  const inputs = panel.findAll<HTMLInputElement>('input')
  const drafts = inputs.map((input) => input.element.value)
  const buttons = panel.findAll<HTMLButtonElement>('button')
  const focusTargets = [
    ...inputs.map((input) => input.element),
    ...buttons.map((node) => node.element),
  ]
  const requestCounts = observedActions.map((action) => action.mock.calls.length)
  const historyReplace = vi.spyOn(window.history, 'replaceState')
  const status = channel === 'client' ? wrapper.getComponent(AuthTurnstileStatus) : null
  const widget = channel === 'client' || channel === 'risk' ? panel.get('.turnstile-fixture') : null
  const initialStatus = status?.props('status')
  const mfa = channel === 'mfa' ? wrapper.getComponent(AuthMfaStep) : null
  const selected = mfa?.get('[role="tab"][aria-selected="true"]')
  expect(error.text()).toBe(ja.auth.error[errorKey])

  for (const [index, locale] of languageChanges.entries()) {
    const focused = focusTargets[index % focusTargets.length]!
    focused.focus()
    expect(document.activeElement).toBe(focused)
    i18n.global.locale.value = locale
    await nextTick()

    const auth = translations[locale].auth
    const title = {
      fatal: auth.callback.errorTitle,
      client: auth.verifyTitle,
      risk: auth.riskVerificationTitle,
      mfa: auth.mfa.title,
    }[channel]
    expect(wrapper.get('h1.auth-title').text()).toBe(title)
    expect(wrapper.get(selector).element).toBe(panel.element)
    expect(panel.get('.field-error').element).toBe(error.element)
    for (const [inputIndex, input] of inputs.entries()) {
      expect(panel.findAll('input')[inputIndex]?.element).toBe(input.element)
      expect(input.element.value).toBe(drafts[inputIndex])
      expect(input.element.disabled).toBe(false)
    }
    for (const [buttonIndex, node] of buttons.entries()) {
      expect(panel.findAll('button')[buttonIndex]?.element).toBe(node.element)
      expect(node.element.disabled).toBe(false)
    }
    if (widget) expect(panel.get('.turnstile-fixture').element).toBe(widget.element)
    if (channel === 'fatal') {
      expect(panel.get('.auth-helper').element.textContent).toBe(detail)
      expect(button(wrapper, auth.callback.retryAction).element).toBe(buttons[0]?.element)
    }
    if (status) {
      expect(status.props('status')).toBe(initialStatus)
      expect(status.props('detail')).toBe(detail)
      expect(status.get('.auth-turnstile-status__copy .turnstile-hint').element.textContent).toBe(
        detail || auth.verifyHint
      )
    }
    if (channel === 'risk') {
      expect(panel.getComponent(Input).element).toBe(inputs[0]?.element)
      expect
        .soft(error.attributes())
        .toMatchObject({ id: 'callback-risk-code-error', role: 'alert' })
      expect
        .soft(wrapper.findAll('#callback-risk-code-error').map((node) => node.element))
        .toEqual([error.element])
      expect
        .soft(wrapper.findAll('[role="alert"]').map((node) => node.element))
        .toEqual([error.element])
      expect.soft(inputs[0]?.attributes('aria-describedby')).toBe('callback-risk-code-error')
      expect.soft(inputs[0]?.attributes('aria-invalid')).toBeUndefined()
      expect(panel.get('label').text()).toBe(auth.riskVerificationCode)
      expect(panel.get('.auth-helper--emphasis').element.textContent).toBe(riskInstruction)
      expect(panel.get('input').attributes('maxlength')).toBe('8')
      expect(panel.get('input').attributes('inputmode')).toBe('numeric')
      expect(panel.get('button[type="submit"]').text()).toBe(auth.verifyButton)
    }
    if (mfa && selected) {
      expect(mfa.props('pendingMfaLoginToken')).toBe(pendingMfaLoginToken)
      expect(mfa.props('methods')).toEqual(methods)
      expect(mfa.props('message')).toBe(mfaInstruction)
      expect(mfa.get('.auth-helper--emphasis').element.textContent).toBe(mfaInstruction)
      expect(mfa.get('[role="tab"][aria-selected="true"]').element).toBe(selected.element)
      expect(selected.text()).toBe(translations[locale].profile.mfaMethodBackupCode)
      expect(inputs[0]?.attributes('inputmode')).toBe('text')
      expect(inputs[0]?.attributes('aria-invalid')).toBe('true')
    }
    expect(document.activeElement).toBe(focused)
    for (const [actionIndex, action] of observedActions.entries()) {
      expect(action).toHaveBeenCalledTimes(requestCounts[actionIndex]!)
    }
    expect(historyReplace).not.toHaveBeenCalled()
    expectNoSideEffects()
    expect.soft(error.text()).toBe(auth.error[errorKey])
  }
}

async function retryFatal(wrapper: VueWrapper, detail: string) {
  const error = wrapper.get('.field-error')
  const initialText = error.text()
  const preparations = mocks.google.prepare.mock.calls.length
  const signal = mocks.google.prepare.mock.lastCall?.[2].signal as AbortSignal | undefined
  await button(wrapper, ja.auth.callback.retryAction).trigger('click')
  await flushPromises()
  expect(mocks.google.redirect).toHaveBeenCalledExactlyOnceWith('login', '/favorites')
  expect(mocks.google.prepare).toHaveBeenCalledTimes(preparations)
  expect(wrapper.get('.field-error').element).toBe(error.element)
  expect(error.text()).toBe(initialText)
  expect(wrapper.get('.auth-callback-card .auth-helper').element.textContent).toBe(detail)
  if (signal) expect(signal.aborted).toBe(true)
  for (const action of [...Object.values(mocks.router), ...Object.values(mocks.toastStore)]) {
    expect(action).not.toHaveBeenCalled()
  }
}

async function retryClientSuccessfully(wrapper: VueWrapper) {
  const pending = deferred<{ success: boolean }>()
  const verifications = mocks.verifyClient.mock.calls.length
  const resets = mocks.turnstile.reset.mock.calls.length
  mocks.verifyClient.mockReturnValueOnce(pending.promise)
  mocks.authStore.completeGoogleAuth.mockResolvedValueOnce(success)
  mocks.widgetToken = 'retry-client-token-fixture'
  await clientWidget(wrapper).get('[data-challenge-verify]').trigger('click')
  await flushPromises()

  const status = wrapper.getComponent(AuthTurnstileStatus)
  expect(status.props()).toMatchObject({ errorMessage: '', detail: '' })
  expect(status.find('.field-error').exists()).toBe(false)
  expect(button(wrapper, ja.auth.backToLogin).element.disabled).toBe(true)
  expect(mocks.verifyClient).toHaveBeenCalledTimes(verifications + 1)
  expect(mocks.verifyClient).toHaveBeenLastCalledWith('retry-client-token-fixture', {
    diagnosticsContext: 'google-auth',
    signal: mocks.google.prepare.mock.lastCall?.[2].signal,
  })
  expect(mocks.authStore.completeGoogleAuth).not.toHaveBeenCalled()
  expectNoSideEffects()
  pending.resolve({ success: true })
  await flushPromises()
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledExactlyOnceWith(handoffCode, {
    signal: mocks.google.prepare.mock.lastCall?.[2].signal,
  })
  expect(wrapper.find('[data-action="google-exchange"]').exists()).toBe(false)
  expect(mocks.turnstile.reset).toHaveBeenCalledTimes(resets)
  expectSuccessfulLogin()
}

async function retryRiskSuccessfully(wrapper: VueWrapper, previousRequests: number) {
  const retry = deferred<AuthFlowResult>()
  const executions = mocks.turnstile.execute.mock.calls.length
  const resets = mocks.turnstile.reset.mock.calls.length
  const input = wrapper.get<HTMLInputElement>('#callback-risk-code')
  mocks.authStore.verifyRiskLogin.mockReturnValueOnce(retry.promise)
  await wrapper.get('form button[type="submit"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('.field-error').exists()).toBe(false)
  expect(wrapper.find('#callback-risk-code-error').exists()).toBe(false)
  expect(input.attributes('aria-describedby')).toBeUndefined()
  expect(input.attributes('aria-invalid')).toBeUndefined()
  expect(input.element.value).toBe(riskDraft)
  expect(wrapper.get<HTMLButtonElement>('form button[type="submit"]').element.disabled).toBe(true)
  expect(mocks.turnstile.execute).toHaveBeenCalledTimes(executions + 1)
  expect(mocks.authStore.verifyRiskLogin).toHaveBeenCalledTimes(previousRequests + 1)
  expect(mocks.authStore.verifyRiskLogin).toHaveBeenLastCalledWith(
    riskPendingToken,
    riskDraft,
    'risk-challenge-token-fixture',
    { signal: mocks.google.prepare.mock.lastCall?.[2].signal }
  )
  expect(mocks.turnstile.reset).toHaveBeenCalledTimes(resets)
  expectNoSideEffects()
  retry.resolve(success)
  await flushPromises()
  expect(mocks.turnstile.reset).toHaveBeenCalledTimes(resets + 1)
  expect(mocks.turnstile.reset).toHaveBeenLastCalledWith('risk-login')
  expect(mocks.authStore.completeGoogleAuth).toHaveBeenCalledOnce()
  expectSuccessfulLogin()
}

describe('callback persistent error language', () => {
  it('translates an access-denied callback error and preserves redirect retry behavior', async () => {
    mocks.route.query = { error: 'access_denied', redirect: '/favorites' }
    window.history.replaceState({}, '', '/auth/callback?error=access_denied')
    const { wrapper, i18n } = await mountCallback()
    expect(mocks.google.prepare).not.toHaveBeenCalled()
    expect(mocks.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    await switchErrorLanguages({
      wrapper,
      i18n,
      channel: 'fatal',
      errorKey: 'googleAccessDenied',
      detail: 'access_denied',
    })
    await retryFatal(wrapper, 'access_denied')
  })

  it('translates preparation errors without translating their detail or restarting exchange', async () => {
    mocks.google.prepare.mockResolvedValueOnce({
      status: 'error',
      messageKey: 'auth.error.turnstileFailed',
      detail: preparationDetail,
    })
    const { wrapper, i18n } = await mountCallback()
    expect(mocks.google.prepare).toHaveBeenCalledExactlyOnceWith(handoffCode, 'site-key-fixture', {
      signal: expect.any(AbortSignal),
    })
    expect(mocks.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    await switchErrorLanguages({
      wrapper,
      i18n,
      channel: 'fatal',
      errorKey: 'turnstileFailed',
      detail: preparationDetail,
    })
    await retryFatal(wrapper, preparationDetail)
  })

  it.each(['expired', 'verification'] as const)(
    'translates a client %s error and clears it only on an explicit verification retry',
    async (source) => {
      mocks.google.prepare.mockResolvedValueOnce({
        status: 'challenge-required',
        handoffCode,
        siteKey: 'client-site-key-fixture',
      })
      if (source === 'verification') {
        mocks.verifyClient.mockRejectedValueOnce(
          new ApiError(verificationDetail, 403, 'TURNSTILE_VERIFICATION_FAILED')
        )
      }
      const { wrapper, i18n } = await mountCallback()
      const event = source === 'expired' ? '[data-challenge-expire]' : '[data-challenge-verify]'
      await clientWidget(wrapper).get(event).trigger('click')
      await flushPromises()
      expect(mocks.verifyClient).toHaveBeenCalledTimes(source === 'expired' ? 0 : 1)
      expect(mocks.turnstile.reset.mock.calls).toEqual(
        source === 'verification' ? [['google-exchange']] : []
      )
      await switchErrorLanguages({
        wrapper,
        i18n,
        channel: 'client',
        errorKey: source === 'expired' ? 'turnstileRequired' : 'turnstileFailed',
        detail: source === 'expired' ? '' : verificationDetail,
      })
      await retryClientSuccessfully(wrapper)
    }
  )

  it.each(['local', 'returned', 'challenge'] as const)(
    'translates a %s risk-code error without discarding its pending token or draft',
    async (source) => {
      mocks.authStore.completeGoogleAuth.mockResolvedValueOnce(riskChallenge)
      if (source === 'returned') {
        mocks.authStore.verifyRiskLogin.mockResolvedValueOnce({
          status: 'error',
          error: 'auth.error.riskVerificationInvalid',
        } satisfies AuthFlowResult)
      }
      if (source === 'challenge') mocks.turnstile.execute.mockResolvedValueOnce('')
      const { wrapper, i18n } = await mountCallback()
      const input = wrapper.get<HTMLInputElement>('#callback-risk-code')
      expect(input.attributes('aria-describedby')).toBeUndefined()
      expect(input.attributes('aria-invalid')).toBeUndefined()
      expect(wrapper.find('#callback-risk-code-error').exists()).toBe(false)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      if (source !== 'local') await input.setValue(riskDraft)
      await wrapper.get('form button[type="submit"]').trigger('click')
      await flushPromises()
      expect(mocks.authStore.verifyRiskLogin).toHaveBeenCalledTimes(source === 'returned' ? 1 : 0)
      expect(mocks.turnstile.execute).toHaveBeenCalledTimes(source === 'local' ? 0 : 1)
      if (source === 'local') await input.setValue(riskDraft)
      await switchErrorLanguages({
        wrapper,
        i18n,
        channel: 'risk',
        errorKey:
          source === 'local'
            ? 'codeRequired'
            : source === 'challenge'
              ? 'turnstileRequired'
              : 'riskVerificationInvalid',
      })
      await retryRiskSuccessfully(wrapper, source === 'returned' ? 1 : 0)
    }
  )

  it('translates a real MFA result while retaining the selected method and pending draft', async () => {
    mocks.authStore.completeGoogleAuth.mockResolvedValueOnce(mfaChallenge)
    mocks.authStore.completeMfaLogin.mockResolvedValueOnce({
      status: 'error',
      error: 'auth.error.twoFactorInvalid',
    } satisfies AuthFlowResult)
    const { wrapper, i18n } = await mountCallback()
    const mfa = wrapper.getComponent(AuthMfaStep)
    await mfa.get('[role="tab"][id$="-backup_code"]').trigger('click')
    const input = mfa.get<HTMLInputElement>('input')
    await input.setValue(mfaDraft)
    const submit = mfa.get<HTMLButtonElement>('.action-group button')
    expect(mfa.getComponent(Input).element).toBe(input.element)
    expect(mfa.getComponent(Button).element).toBe(submit.element)
    await submit.trigger('click')
    await flushPromises()
    expect(mocks.authStore.completeMfaLogin).toHaveBeenCalledExactlyOnceWith(
      pendingMfaLoginToken,
      mfaDraft.trim(),
      { signal: expect.any(AbortSignal) }
    )
    await switchErrorLanguages({ wrapper, i18n, channel: 'mfa', errorKey: 'twoFactorInvalid' })

    const retry = deferred<AuthFlowResult>()
    mocks.authStore.completeMfaLogin.mockReturnValueOnce(retry.promise)
    const error = mfa.get('[role="alert"]')
    await submit.trigger('click')
    await flushPromises()
    // The component keeps the previous parent error until a new result arrives.
    expect(mfa.get('[role="alert"]').element).toBe(error.element)
    expect(error.text()).toBe(ja.auth.error.twoFactorInvalid)
    expect(input.element.value).toBe(mfaDraft)
    expect(input.element.disabled).toBe(true)
    expect(mocks.authStore.completeMfaLogin).toHaveBeenCalledTimes(2)
    expect(mocks.authStore.completeMfaLogin).toHaveBeenLastCalledWith(
      pendingMfaLoginToken,
      mfaDraft.trim(),
      { signal: expect.any(AbortSignal) }
    )
    expectNoSideEffects()
    retry.resolve(success)
    await flushPromises()
    expect(input.element.value).toBe('')
    expect(mocks.turnstile.execute).not.toHaveBeenCalled()
    expect(mocks.turnstile.reset).not.toHaveBeenCalled()
    expectSuccessfulLogin()
  })
})
