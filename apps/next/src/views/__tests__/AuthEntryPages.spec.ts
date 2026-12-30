import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api'
import ForgotPasswordPage from '../ForgotPasswordPage.vue'
import LoginPage from '../LoginPage.vue'
import RegisterPage from '../RegisterPage.vue'
import ResetPasswordPage from '../ResetPasswordPage.vue'

const testState = vi.hoisted(() => ({
  locale: { value: 'en' },
  route: { query: {} as Record<string, unknown> },
  routerReplace: vi.fn(),
  routerBack: vi.fn(),
  routerPush: vi.fn(),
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
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
  api: {
    authService: {
      sendRegistrationCode: vi.fn(),
      requestPasswordReset: vi.fn(),
    },
    userService: {
      restoreAccount: vi.fn(),
    },
    twoFactorService: {
      getStatus: vi.fn(),
    },
  },
  clientSecurity: {
    verify: vi.fn(),
  },
  turnstile: {
    siteKey: '',
    enabled: false,
    executeToken: null as string | null,
  },
  googleAuth: {
    prepareGoogleAuthHandoff: vi.fn(),
    resolveGoogleAuthSecurityError: vi.fn(),
  },
}))

vi.mock('vue-router', () => ({
  useRoute: () => testState.route,
  useRouter: () => ({
    replace: testState.routerReplace,
    back: testState.routerBack,
    push: testState.routerPush,
  }),
  RouterLink: {
    template: '<a><slot /></a>',
  },
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  const { ref } = await vi.importActual<typeof import('vue')>('vue')
  const locale = ref('en')
  testState.locale = locale
  return {
    ...actual,
    useI18n: () => ({
      locale,
      t: (key: string) => (locale.value === 'en' ? key : `${locale.value}:${key}`),
    }),
  }
})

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
  const authStore = reactive(testState.authStore)
  return {
    useAuthStore: () => authStore,
    useToastStore: () => testState.toastStore,
  }
})

vi.mock('@/api', () => ({
  authService: testState.api.authService,
  userService: testState.api.userService,
  twoFactorService: testState.api.twoFactorService,
  ApiError: class ApiError extends Error {
    status: number
    code: string | undefined

    constructor(message: string, status: number, code?: string) {
      super(message)
      this.status = status
      this.code = code
    }
  },
}))

vi.mock('@/api/clientSecurityService', () => ({
  clientSecurityService: {
    verify: testState.clientSecurity.verify,
  },
}))

vi.mock('@/composables/useTurnstileConfig', async () => {
  const { computed, ref, watch } = await vi.importActual<typeof import('vue')>('vue')

  return {
    useTurnstileConfig: () => {
      const turnstileSiteKey = ref(testState.turnstile.siteKey)
      watch(
        () => testState.turnstile.siteKey,
        (nextValue) => {
          turnstileSiteKey.value = nextValue
        }
      )

      return {
        turnstileSiteKey,
        turnstileEnabled: computed(() => testState.turnstile.enabled),
      }
    },
  }
})

vi.mock('@/services/googleAuthService', async () => {
  const actual = await vi.importActual<typeof import('@/services/googleAuthService')>(
    '@/services/googleAuthService'
  )

  return {
    ...actual,
    prepareGoogleAuthHandoff: testState.googleAuth.prepareGoogleAuthHandoff,
    resolveGoogleAuthSecurityError: testState.googleAuth.resolveGoogleAuthSecurityError,
  }
})

const globalConfig = {
  mocks: {
    $t: (key: string) =>
      testState.locale.value === 'en' ? key : `${testState.locale.value}:${key}`,
  },
  stubs: {
    TurnstileWidget: defineComponent({
      name: 'TurnstileWidget',
      props: ['size'],
      setup(_, { expose }) {
        expose({
          reset: vi.fn(),
          getResponse: vi.fn(),
          rerender: vi.fn(),
          execute: vi.fn(async () => testState.turnstile.executeToken ?? ''),
        })
        return {}
      },
      template: '<div class="turnstile-widget-stub" :data-size="size" />',
    }),
    AuthMfaStep: true,
    EmailCodeInput: {
      name: 'EmailCodeInput',
      emits: ['complete'],
      template: '<div class="email-code-input-stub" />',
    },
  },
}

async function submitLoginCredentials(wrapper: VueWrapper, identifier = 'tester') {
  await wrapper.get('#login-identifier').setValue(identifier)
  await wrapper.get('#login-password').setValue('locale-fixture')
  await wrapper.get('form.auth-form').trigger('submit.prevent')
  await flushPromises()
}

function dispatchGooglePopupSuccess(popup: Window, handoffCode = 'popup-handoff') {
  const pending = JSON.parse(
    window.sessionStorage.getItem('momi_google_auth_request') ?? 'null'
  ) as { requestId?: unknown } | null
  if (typeof pending?.requestId !== 'string') {
    throw new Error('Expected a pending Google popup request id')
  }

  window.dispatchEvent(
    new MessageEvent('message', {
      origin: window.location.origin,
      source: popup,
      data: {
        type: 'google-auth-result',
        requestId: pending.requestId,
        status: 'success',
        handoffCode,
      },
    })
  )
}

async function openGooglePopup(page: 'login' | 'register') {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  )
  const popup = { closed: false, focus: vi.fn(), close: vi.fn() } as unknown as Window
  vi.spyOn(window, 'open').mockReturnValue(popup)
  const wrapper = mount(page === 'login' ? LoginPage : RegisterPage, { global: globalConfig })
  const label = page === 'login' ? 'auth.googleLoginButton' : 'auth.googleRegisterButton'
  const googleButton = wrapper.findAll('button').find((button) => button.text().includes(label))
  if (!googleButton) throw new Error(`Missing Google ${page} button`)
  await googleButton.trigger('click')
  dispatchGooglePopupSuccess(popup)
  await flushPromises()
  await nextTick()
  return wrapper
}

describe('Auth entry pages', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    testState.locale.value = 'en'
    window.localStorage.clear()
    window.sessionStorage.clear()
    testState.route.query = {}
    testState.routerReplace.mockReset()
    testState.routerBack.mockReset()
    testState.routerPush.mockReset()

    testState.authStore.isAuthenticated = false
    testState.authStore.isLoading = false
    testState.authStore.login = vi.fn()
    testState.authStore.register = vi.fn()
    testState.authStore.startGoogleAuth = vi.fn().mockResolvedValue({ status: 'success' })
    testState.authStore.completeGoogleAuth = vi.fn().mockResolvedValue({
      status: 'success',
      user: {
        id: 'user-1',
        username: 'tester',
        email: 'tester@example.com',
        created_at: '2024-01-01T00:00:00Z',
      },
      redirectTo: '/feed',
    })
    testState.authStore.fetchCurrentUser = vi.fn().mockResolvedValue(null)
    testState.authStore.verifyRiskLogin = vi.fn()
    testState.authStore.completeMfaLogin = vi.fn()
    testState.authStore.beginWebAuthnLogin = vi.fn()
    testState.authStore.finishWebAuthnLogin = vi.fn()
    testState.authStore.beginPasswordlessLogin = vi.fn().mockResolvedValue({
      status: 'error',
      error: 'auth.error.webauthnLoginFailed',
    })
    testState.authStore.finishPasswordlessLogin = vi.fn()

    testState.api.authService.sendRegistrationCode.mockReset()
    testState.api.authService.requestPasswordReset.mockReset()
    testState.api.userService.restoreAccount.mockReset()
    testState.api.twoFactorService.getStatus.mockReset()
    testState.api.twoFactorService.getStatus.mockResolvedValue({
      enabled: false,
      totp_enabled: false,
      totp_pending_setup: false,
      has_backup_codes: false,
      methods: [],
      webauthn_credentials: [],
    })
    testState.clientSecurity.verify.mockReset()
    testState.clientSecurity.verify.mockResolvedValue({
      success: true,
      trust_level: 'basic',
    })

    testState.toastStore.success.mockReset()
    testState.toastStore.error.mockReset()
    testState.toastStore.warning.mockReset()
    testState.toastStore.info.mockReset()
    testState.turnstile.siteKey = ''
    testState.turnstile.enabled = false
    testState.turnstile.executeToken = null
    testState.googleAuth.prepareGoogleAuthHandoff.mockReset()
    testState.googleAuth.prepareGoogleAuthHandoff.mockImplementation(
      async (handoffCode: string) => ({
        status: 'ready',
        handoffCode,
      })
    )
    testState.googleAuth.resolveGoogleAuthSecurityError.mockReset()
    testState.googleAuth.resolveGoogleAuthSecurityError.mockReturnValue({
      messageKey: 'auth.error.turnstileFailed',
      detail: 'turnstile failed',
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('renders the open login composition, forgot password, and Google entry', () => {
    testState.turnstile.siteKey = 'site-key'
    testState.turnstile.enabled = true

    const wrapper = mount(LoginPage, {
      global: globalConfig,
    })

    expect(wrapper.find('.auth-shell--split').exists()).toBe(true)
    expect(wrapper.find('.auth-tab-nav').exists()).toBe(false)
    expect(wrapper.text()).toContain('auth.forgotPassword')
    expect(wrapper.text()).toContain('auth.googleDivider')
    expect(wrapper.text()).toContain('auth.googleLoginButton')
    expect(wrapper.find('.turnstile-widget-stub').exists()).toBe(false)
  })

  it('retranslates the local login error without replacing the form or submitting again', async () => {
    const wrapper = mount(LoginPage, { global: globalConfig })
    const instance = wrapper.vm
    const form = wrapper.get<HTMLFormElement>('form.auth-form').element
    await wrapper.get('#login-identifier').setValue('   ')
    await wrapper.get('#login-password').setValue('locale-fixture')
    expect(form.checkValidity()).toBe(true)
    await wrapper.get('form.auth-form').trigger('submit.prevent')
    expect(wrapper.get('.field-error').text()).toBe('auth.error.fieldsRequired')

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.vm).toBe(instance)
    expect(wrapper.get('form.auth-form').element).toBe(form)
    expect(wrapper.get<HTMLInputElement>('#login-identifier').element.value).toBe('   ')
    expect(wrapper.get<HTMLInputElement>('#login-password').element.value).toBe('locale-fixture')
    expect(testState.authStore.login).not.toHaveBeenCalled()
    expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
    expect(wrapper.get('label[for="login-identifier"]').text()).toBe('zh-CN:auth.usernameOrEmail')
    expect(wrapper.get('.field-error').text()).toBe('zh-CN:auth.error.fieldsRequired')
  })

  it('retranslates a failed login result without sending another login request', async () => {
    testState.authStore.login.mockResolvedValue({ status: 'error', error: 'auth.error.unknown' })
    const wrapper = mount(LoginPage, { global: globalConfig })
    await submitLoginCredentials(wrapper)
    expect(wrapper.get('.field-error').text()).toBe('auth.error.unknown')
    expect(testState.authStore.login).toHaveBeenCalledOnce()

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(testState.authStore.login).toHaveBeenCalledOnce()
    expect(testState.authStore.verifyRiskLogin).not.toHaveBeenCalled()
    expect(wrapper.get('.field-error').text()).toBe('zh-CN:auth.error.unknown')
  })

  it('retranslates the local risk-code error while preserving the current verification form', async () => {
    testState.authStore.login.mockResolvedValue({
      status: 'risk-verification',
      pendingToken: 'risk-token',
      methods: ['email'],
    })
    const wrapper = mount(LoginPage, { global: globalConfig })
    await submitLoginCredentials(wrapper)
    const instance = wrapper.vm
    const form = wrapper.get('form.auth-form').element
    await wrapper.get('#risk-code').setValue('   ')
    await wrapper.get('form.auth-form').trigger('submit.prevent')
    expect(wrapper.get('.field-error').text()).toBe('auth.error.codeRequired')

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.vm).toBe(instance)
    expect(wrapper.get('form.auth-form').element).toBe(form)
    expect(wrapper.get<HTMLInputElement>('#risk-code').element.value).toBe('   ')
    expect(testState.authStore.login).toHaveBeenCalledOnce()
    expect(testState.authStore.verifyRiskLogin).not.toHaveBeenCalled()
    expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
    expect(wrapper.get('label[for="risk-code"]').text()).toBe('zh-CN:auth.riskVerificationCode')
    expect(wrapper.get('.field-error').text()).toBe('zh-CN:auth.error.codeRequired')
  })

  it('retranslates a resolved MFA error at the child-props boundary without retrying', async () => {
    testState.authStore.login.mockResolvedValue({
      status: 'mfa',
      pendingMfaLoginToken: 'mfa-token',
      methods: ['totp'],
    })
    const wrapper = mount(LoginPage, { global: globalConfig })
    await submitLoginCredentials(wrapper)
    const mfa = wrapper.getComponent({ name: 'AuthMfaStep' })
    const instance = mfa.vm
    expect(mfa.props('pendingMfaLoginToken')).toBe('mfa-token')
    mfa.vm.$emit('resolved', { status: 'error', error: 'auth.error.unknown' })
    await flushPromises()
    expect(mfa.props('errorMessage')).toBe('auth.error.unknown')

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.getComponent({ name: 'AuthMfaStep' }).vm).toBe(instance)
    expect(testState.authStore.login).toHaveBeenCalledOnce()
    expect(testState.authStore.completeMfaLogin).not.toHaveBeenCalled()
    expect(mfa.props('pendingMfaLoginToken')).toBe('mfa-token')
    expect(mfa.props('errorMessage')).toBe('zh-CN:auth.error.unknown')
  })

  it('reveals the login Turnstile widget only after a challenge-required response', async () => {
    testState.turnstile.siteKey = 'site-key'
    testState.turnstile.enabled = true
    testState.authStore.login = vi.fn().mockResolvedValue({
      status: 'error',
      error: 'auth.error.turnstileRequired',
      code: 'CHALLENGE_REQUIRED',
    })

    const wrapper = mount(LoginPage, {
      global: globalConfig,
    })

    await wrapper.find('#login-identifier').setValue('tester@example.com')
    await wrapper.find('#login-password').setValue('password123')
    await wrapper.find('form.auth-form').trigger('submit.prevent')
    await flushPromises()

    expect(testState.authStore.login).toHaveBeenCalled()
    expect(wrapper.find('.turnstile-widget-stub').attributes('data-size')).toBe('compact')
  })

  it('keeps the sensitive reauth login form mounted for already authenticated users', () => {
    testState.route.query = { redirect: '/profile/security', reauth: 'sensitive' }
    testState.authStore.isAuthenticated = true

    mount(LoginPage, {
      global: globalConfig,
    })

    expect(testState.routerReplace).not.toHaveBeenCalled()
  })

  it('renders the shared shell, Google provider, and silent Turnstile mount on the register page', () => {
    testState.turnstile.siteKey = 'site-key'
    testState.turnstile.enabled = true
    const wrapper = mount(RegisterPage, {
      global: globalConfig,
    })

    expect(wrapper.find('.auth-shell--split').exists()).toBe(true)
    expect(wrapper.find('.auth-tab-nav').exists()).toBe(true)
    expect(wrapper.text()).toContain('auth.googleDivider')
    expect(wrapper.text()).toContain('auth.googleRegisterButton')
    expect(wrapper.text()).toContain('nav.login')
    expect(wrapper.find('.turnstile-widget-stub').attributes('data-size')).toBe('compact')
  })

  it('retranslates the local registration domain error while keeping the email and form', async () => {
    const wrapper = mount(RegisterPage, { global: globalConfig })
    const instance = wrapper.vm
    const form = wrapper.get<HTMLFormElement>('form.auth-form').element
    await wrapper.get('#reg-email').setValue('tester@example.com')
    expect(form.checkValidity()).toBe(true)
    await wrapper.get('form.auth-form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.get('.field-error').text()).toBe('auth.error.mainstreamEmailOnly')

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.vm).toBe(instance)
    expect(wrapper.get('form.auth-form').element).toBe(form)
    expect(wrapper.get<HTMLInputElement>('#reg-email').element.value).toBe('tester@example.com')
    expect(testState.api.authService.sendRegistrationCode).not.toHaveBeenCalled()
    expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
    expect(wrapper.get('label[for="reg-email"]').text()).toBe('zh-CN:auth.email')
    expect(wrapper.get('.field-error').text()).toBe('zh-CN:auth.error.mainstreamEmailOnly')
  })

  it('retranslates the registration risk-code error without losing its input or server message', async () => {
    const message = 'Check the mailbox you registered with.'
    testState.authStore.completeGoogleAuth.mockResolvedValueOnce({
      status: 'risk-verification',
      pendingToken: 'register-risk-token',
      methods: ['email'],
      message,
    })
    const wrapper = await openGooglePopup('register')
    const instance = wrapper.vm
    const form = wrapper.get('form.auth-form').element
    await wrapper.get('#register-risk-code').setValue('   ')
    await wrapper.get('form.auth-form').trigger('submit.prevent')
    expect(wrapper.get('.field-error').text()).toBe('auth.error.codeRequired')
    expect(wrapper.get('.auth-helper--emphasis').text()).toBe(message)

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.vm).toBe(instance)
    expect(wrapper.get('form.auth-form').element).toBe(form)
    expect(wrapper.get<HTMLInputElement>('#register-risk-code').element.value).toBe('   ')
    expect(wrapper.get('.auth-helper--emphasis').text()).toBe(message)
    expect(testState.googleAuth.prepareGoogleAuthHandoff).toHaveBeenCalledOnce()
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledOnce()
    expect(testState.authStore.verifyRiskLogin).not.toHaveBeenCalled()
    expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
    expect(testState.api.authService.sendRegistrationCode).not.toHaveBeenCalled()
    expect(wrapper.get('.field-error').text()).toBe('zh-CN:auth.error.codeRequired')
  })

  it('retranslates the registration MFA error while keeping its child and server message', async () => {
    const message = 'Use the authenticator configured for this account.'
    testState.authStore.completeGoogleAuth.mockResolvedValueOnce({
      status: 'mfa',
      pendingMfaLoginToken: 'register-mfa-token',
      methods: ['totp'],
      message,
    })
    const wrapper = await openGooglePopup('register')
    const instance = wrapper.vm
    const mfa = wrapper.getComponent({ name: 'AuthMfaStep' })
    const child = mfa.vm
    expect(mfa.props('message')).toBe(message)
    mfa.vm.$emit('resolved', { status: 'error', error: 'auth.error.codeRequired' })
    await flushPromises()
    expect(mfa.props('errorMessage')).toBe('auth.error.codeRequired')

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.vm).toBe(instance)
    expect(wrapper.getComponent({ name: 'AuthMfaStep' }).vm).toBe(child)
    expect(mfa.props('pendingMfaLoginToken')).toBe('register-mfa-token')
    expect(mfa.props('methods')).toEqual(['totp'])
    expect(mfa.props('message')).toBe(message)
    expect(testState.googleAuth.prepareGoogleAuthHandoff).toHaveBeenCalledOnce()
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledOnce()
    expect(testState.authStore.completeMfaLogin).not.toHaveBeenCalled()
    expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
    expect(testState.api.authService.sendRegistrationCode).not.toHaveBeenCalled()
    expect(mfa.props('errorMessage')).toBe('zh-CN:auth.error.codeRequired')
  })

  it('retranslates a registration email conflict without requesting another code', async () => {
    testState.api.authService.sendRegistrationCode.mockRejectedValueOnce(
      new ApiError('Address already exists', 409)
    )
    const wrapper = mount(RegisterPage, { global: globalConfig })
    await wrapper.get('#reg-email').setValue('locale-tester@gmail.com')
    await wrapper.get('form.auth-form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.get('.field-error').text()).toBe('auth.error.emailExists')
    expect(testState.api.authService.sendRegistrationCode).toHaveBeenCalledOnce()

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(testState.api.authService.sendRegistrationCode).toHaveBeenCalledOnce()
    expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLInputElement>('#reg-email').element.value).toBe(
      'locale-tester@gmail.com'
    )
    expect(wrapper.get('.field-error').text()).toBe('zh-CN:auth.error.emailExists')
  })

  it.each([
    {
      kind: 'server message',
      message: 'Please use another mailbox.',
      initial: 'Please use another mailbox.',
      localized: 'Please use another mailbox.',
    },
    {
      kind: 'empty-message fallback',
      message: '',
      initial: 'error.badRequest',
      localized: 'zh-CN:error.badRequest',
    },
  ])('keeps registration API 400 $kind correct after changing language', async (feedback) => {
    testState.api.authService.sendRegistrationCode.mockRejectedValueOnce(
      new ApiError(feedback.message, 400)
    )
    const wrapper = mount(RegisterPage, { global: globalConfig })
    await wrapper.get('#reg-email').setValue('locale-tester@gmail.com')
    await wrapper.get('form.auth-form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.get('.field-error').text()).toBe(feedback.initial)
    expect(testState.api.authService.sendRegistrationCode).toHaveBeenCalledOnce()

    testState.locale.value = 'zh-CN'
    await nextTick()

    expect(testState.api.authService.sendRegistrationCode).toHaveBeenCalledOnce()
    expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
    expect(wrapper.get('.field-error').text()).toBe(feedback.localized)
  })

  it('pre-verifies client trust before sending a registration code on the first attempt', async () => {
    testState.turnstile.siteKey = 'site-key'
    testState.turnstile.enabled = true
    testState.turnstile.executeToken = 'turnstile-token'
    testState.api.authService.sendRegistrationCode.mockResolvedValueOnce({
      message: 'sent',
      register_token: 'register-token',
      expires_in: 300,
    })

    const wrapper = mount(RegisterPage, {
      global: globalConfig,
    })

    await wrapper.find('#reg-email').setValue('tester@gmail.com')
    await wrapper.find('form.auth-form').trigger('submit.prevent')
    await flushPromises()

    expect(testState.clientSecurity.verify).toHaveBeenCalledWith('turnstile-token', {
      signal: expect.any(AbortSignal),
    })
    expect(testState.api.authService.sendRegistrationCode).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'tester@gmail.com',
        turnstile_token: 'turnstile-token',
      }),
      expect.any(Object)
    )
  })

  it.each(['forgot', 'reset'] as const)(
    'returns the %s form to login with only forward history',
    async (page) => {
      vi.spyOn(window.history, 'length', 'get').mockReturnValue(2)
      vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: null, forward: '/login' })
      const wrapper = mount(page === 'forgot' ? ForgotPasswordPage : ResetPasswordPage, {
        global: globalConfig,
      })

      await wrapper.get('.auth-shell__back').trigger('click')

      expect(testState.routerReplace).toHaveBeenCalledExactlyOnceWith('/login')
      expect(testState.routerBack).not.toHaveBeenCalled()
    }
  )

  it('keeps the previous login route when going back from the forgot form', async () => {
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(2)
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: '/login?redirect=/profile' })
    const wrapper = mount(ForgotPasswordPage, { global: globalConfig })

    await wrapper.get('.auth-shell__back').trigger('click')

    expect(testState.routerBack).toHaveBeenCalledOnce()
    expect(testState.routerReplace).not.toHaveBeenCalled()
  })

  it('reuses the split auth shell on forgot and reset password pages', () => {
    const forgotWrapper = mount(ForgotPasswordPage, {
      global: globalConfig,
    })

    testState.route.query = { token: 'reset-token' }
    const resetWrapper = mount(ResetPasswordPage, {
      global: globalConfig,
    })

    expect(forgotWrapper.find('.auth-shell--split').exists()).toBe(true)
    expect(resetWrapper.find('.auth-shell--split').exists()).toBe(true)
    expect(resetWrapper.text()).toContain('email.resetPasswordButton')
  })

  it('pre-verifies client trust before requesting a password reset with an inline challenge token', async () => {
    testState.turnstile.siteKey = 'site-key'
    testState.turnstile.enabled = true
    testState.api.authService.requestPasswordReset.mockRejectedValueOnce(
      new ApiError('Challenge required', 403, 'CHALLENGE_REQUIRED')
    )
    testState.api.authService.requestPasswordReset.mockResolvedValueOnce({
      message: 'sent',
    })

    const wrapper = mount(ForgotPasswordPage, {
      global: globalConfig,
    })

    await wrapper.find('#email').setValue('tester@example.com')
    await wrapper.find('form.auth-form').trigger('submit.prevent')
    await flushPromises()

    const widget = wrapper.findComponent({ name: 'TurnstileWidget' })
    widget.vm.$emit('verify', 'turnstile-token')
    await flushPromises()

    await wrapper.find('form.auth-form').trigger('submit.prevent')
    await flushPromises()

    expect(testState.clientSecurity.verify).toHaveBeenCalledWith('turnstile-token', {
      signal: expect.any(AbortSignal),
    })
    expect(testState.api.authService.requestPasswordReset).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'tester@example.com',
        turnstile_token: 'turnstile-token',
      }),
      { signal: expect.any(AbortSignal) }
    )
  })

  it('completes Google popup auth on the login page without leaving the current tab', async () => {
    const popup = {
      closed: false,
      focus: vi.fn(),
      close: vi.fn(),
    } as unknown as Window

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )
    vi.spyOn(window, 'open').mockReturnValue(popup)

    const wrapper = mount(LoginPage, {
      global: globalConfig,
    })

    const googleButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('auth.googleLoginButton'))

    expect(googleButton).toBeDefined()

    await googleButton!.trigger('click')

    dispatchGooglePopupSuccess(popup as unknown as Window)

    await flushPromises()

    expect(testState.googleAuth.prepareGoogleAuthHandoff).toHaveBeenCalledWith(
      'popup-handoff',
      '',
      { signal: expect.any(AbortSignal) }
    )
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledWith('popup-handoff', {
      signal: expect.any(AbortSignal),
    })
    expect(testState.routerReplace).toHaveBeenCalledWith('/feed')
  })

  it.each(['login', 'register'] as const)(
    'allows retrying %s Google popup auth after an exchange failure without a client challenge',
    async (page) => {
      testState.turnstile.siteKey = 'site-key'
      const firstPopup = {
        closed: false,
        focus: vi.fn(),
        close: vi.fn(),
      } as unknown as Window
      const retryPopup = {
        closed: false,
        focus: vi.fn(),
        close: vi.fn(),
      } as unknown as Window

      vi.stubGlobal(
        'matchMedia',
        vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }))
      )
      const openPopup = vi
        .spyOn(window, 'open')
        .mockReturnValueOnce(firstPopup)
        .mockReturnValueOnce(retryPopup)
      testState.authStore.completeGoogleAuth.mockResolvedValueOnce({
        status: 'error',
        error: 'auth.error.googleLoginFailed',
        code: 'google_login_completion_failed',
        detail: 'Failed to complete Google login',
      })

      const wrapper = mount(page === 'login' ? LoginPage : RegisterPage, {
        global: globalConfig,
      })
      const buttonLabel = page === 'login' ? 'auth.googleLoginButton' : 'auth.googleRegisterButton'
      const getGoogleButton = () =>
        wrapper.findAll('button').find((button) => button.text().includes(buttonLabel))
      const googleButton = getGoogleButton()
      expect(googleButton).toBeDefined()

      await googleButton!.trigger('click')
      dispatchGooglePopupSuccess(firstPopup)
      await flushPromises()

      expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledTimes(1)
      expect(wrapper.text()).toContain('auth.error.googleLoginFailed')
      expect(wrapper.text()).not.toContain('auth.verifyTitle')
      expect(getGoogleButton()?.attributes('disabled')).toBeUndefined()

      await getGoogleButton()!.trigger('click')
      expect(openPopup).toHaveBeenCalledTimes(2)
      dispatchGooglePopupSuccess(retryPopup, 'retry-handoff')
      await flushPromises()

      expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledTimes(2)
      expect(testState.authStore.completeGoogleAuth).toHaveBeenLastCalledWith('retry-handoff', {
        signal: expect.any(AbortSignal),
      })
      expect(testState.routerReplace).toHaveBeenCalledWith('/feed')
    }
  )

  it('keeps login popup auth waiting after 30 seconds without switching to current-page flow', async () => {
    vi.useFakeTimers()
    testState.route.query = { redirect: '/feed' }

    const popup = {
      closed: false,
      focus: vi.fn(),
      close: vi.fn(),
    } as { closed: boolean; focus: () => void; close: () => void }

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)

    const wrapper = mount(LoginPage, {
      global: globalConfig,
    })

    const googleButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('auth.googleLoginButton'))

    await googleButton!.trigger('click')

    vi.advanceTimersByTime(30_000)
    await flushPromises()

    expect(testState.authStore.startGoogleAuth).not.toHaveBeenCalled()
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(popup.close).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('auth.googlePopupWaitingTitle')
  })

  it('keeps register popup auth waiting after 30 seconds without switching to current-page flow', async () => {
    vi.useFakeTimers()
    testState.route.query = { redirect: '/welcome' }

    const popup = {
      closed: false,
      focus: vi.fn(),
      close: vi.fn(),
    } as { closed: boolean; focus: () => void; close: () => void }

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)

    const wrapper = mount(RegisterPage, {
      global: globalConfig,
    })

    const googleButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('auth.googleRegisterButton'))

    await googleButton!.trigger('click')

    vi.advanceTimersByTime(30_000)
    await flushPromises()

    expect(testState.authStore.startGoogleAuth).not.toHaveBeenCalled()
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(popup.close).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('auth.googlePopupWaitingTitle')
  })

  it('allows manually continuing login Google auth while popup is still waiting', async () => {
    testState.route.query = { redirect: '/feed' }

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )
    const popup = {
      closed: false,
      focus: vi.fn(),
      close: vi.fn(),
    } as unknown as Window
    vi.spyOn(window, 'open').mockReturnValue(popup)

    const wrapper = mount(LoginPage, {
      global: globalConfig,
    })

    const googleButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('auth.googleLoginButton'))

    await googleButton!.trigger('click')
    await flushPromises()

    const continueButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('auth.googlePopupFallbackAction'))

    expect(continueButton).toBeDefined()

    await continueButton!.trigger('click')
    await flushPromises()

    expect(testState.authStore.startGoogleAuth).toHaveBeenCalledWith('login', '/feed')
  })

  it.each(['login', 'register'] as const)(
    'retranslates the %s Google exchange error while preserving its original detail',
    async (page) => {
      const detail = 'Failed to complete Google login'
      testState.googleAuth.prepareGoogleAuthHandoff.mockResolvedValueOnce({
        status: 'challenge-required',
        handoffCode: 'popup-handoff',
        siteKey: 'site-key',
      })
      testState.authStore.completeGoogleAuth.mockResolvedValueOnce({
        status: 'error',
        error: 'auth.error.googleLoginFailed',
        code: 'google_login_completion_failed',
        detail,
      })
      const wrapper = await openGooglePopup(page)
      const instance = wrapper.vm
      wrapper.getComponent({ name: 'TurnstileWidget' }).vm.$emit('verify', 'verified-token')
      await flushPromises()
      const status = wrapper.getComponent({ name: 'AuthTurnstileStatus' })
      const element = status.element
      expect(testState.clientSecurity.verify).toHaveBeenCalledExactlyOnceWith('verified-token', {
        diagnosticsContext: 'google-auth',
        signal: expect.any(AbortSignal),
      })
      expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledExactlyOnceWith(
        'popup-handoff',
        {
          signal: expect.any(AbortSignal),
        }
      )
      expect(status.get('.field-error').text()).toBe('auth.error.googleLoginFailed')
      expect(status.get('.turnstile-hint').text()).toBe(detail)

      testState.locale.value = 'zh-CN'
      await nextTick()

      expect(wrapper.vm).toBe(instance)
      expect(wrapper.getComponent({ name: 'AuthTurnstileStatus' }).element).toBe(element)
      expect(testState.googleAuth.prepareGoogleAuthHandoff).toHaveBeenCalledOnce()
      expect(testState.clientSecurity.verify).toHaveBeenCalledOnce()
      expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledOnce()
      expect(status.props('detail')).toBe(detail)
      expect(status.get('.turnstile-hint').text()).toBe(detail)
      expect(status.get('.field-error').text()).toBe('zh-CN:auth.error.googleLoginFailed')
    }
  )

  it.each(['login', 'register'] as const)(
    'retranslates the %s Google challenge expiry error without another request',
    async (page) => {
      testState.googleAuth.prepareGoogleAuthHandoff.mockResolvedValueOnce({
        status: 'challenge-required',
        handoffCode: 'popup-handoff',
        siteKey: 'site-key',
      })
      const wrapper = await openGooglePopup(page)
      const widget = wrapper.getComponent({ name: 'TurnstileWidget' })
      const element = widget.element
      widget.vm.$emit('expire')
      await nextTick()
      const status = wrapper.getComponent({ name: 'AuthTurnstileStatus' })
      expect(status.get('.field-error').text()).toBe('auth.error.turnstileRequired')
      expect(status.props('detail')).toBe('')

      testState.locale.value = 'zh-CN'
      await nextTick()

      expect(wrapper.getComponent({ name: 'TurnstileWidget' }).element).toBe(element)
      expect(testState.googleAuth.prepareGoogleAuthHandoff).toHaveBeenCalledOnce()
      expect(testState.clientSecurity.verify).not.toHaveBeenCalled()
      expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
      expect(status.props('detail')).toBe('')
      expect(status.get('.field-error').text()).toBe('zh-CN:auth.error.turnstileRequired')
    }
  )

  it.each(['login', 'register'] as const)(
    'retranslates the %s Google verification exception while keeping mapped detail unchanged',
    async (page) => {
      const failure = new Error('Controlled verification failure')
      const detail = 'Verification service could not finish.'
      testState.googleAuth.prepareGoogleAuthHandoff.mockResolvedValueOnce({
        status: 'challenge-required',
        handoffCode: 'popup-handoff',
        siteKey: 'site-key',
      })
      testState.clientSecurity.verify.mockRejectedValueOnce(failure)
      testState.googleAuth.resolveGoogleAuthSecurityError.mockReturnValueOnce({
        messageKey: 'auth.error.unknown',
        detail,
      })
      const wrapper = await openGooglePopup(page)
      const widget = wrapper.getComponent({ name: 'TurnstileWidget' })
      const element = widget.element
      widget.vm.$emit('verify', 'verified-token')
      await flushPromises()
      const status = wrapper.getComponent({ name: 'AuthTurnstileStatus' })
      expect(testState.googleAuth.resolveGoogleAuthSecurityError).toHaveBeenCalledExactlyOnceWith(
        failure
      )
      expect(status.get('.field-error').text()).toBe('auth.error.unknown')
      expect(status.get('.turnstile-hint').text()).toBe(detail)

      testState.locale.value = 'zh-CN'
      await nextTick()

      expect(wrapper.getComponent({ name: 'TurnstileWidget' }).element).toBe(element)
      expect(testState.googleAuth.prepareGoogleAuthHandoff).toHaveBeenCalledOnce()
      expect(testState.clientSecurity.verify).toHaveBeenCalledOnce()
      expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
      expect(testState.googleAuth.resolveGoogleAuthSecurityError).toHaveBeenCalledOnce()
      expect(status.props('detail')).toBe(detail)
      expect(status.get('.turnstile-hint').text()).toBe(detail)
      expect(status.get('.field-error').text()).toBe('zh-CN:auth.error.unknown')
    }
  )

  it('exits the login Google challenge state when the handoff has expired', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )
    const popup = {
      closed: false,
      focus: vi.fn(),
      close: vi.fn(),
    } as unknown as Window
    vi.spyOn(window, 'open').mockReturnValue(popup)

    testState.googleAuth.prepareGoogleAuthHandoff.mockResolvedValueOnce({
      status: 'challenge-required',
      handoffCode: 'popup-handoff',
      siteKey: 'site-key',
    })
    testState.authStore.completeGoogleAuth = vi.fn().mockResolvedValue({
      status: 'error',
      error: 'auth.error.googleLoginExpired',
      code: 'invalid_google_handoff',
      detail: 'Invalid or expired Google handoff code',
    })

    const wrapper = mount(LoginPage, {
      global: globalConfig,
    })

    const googleButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('auth.googleLoginButton'))

    await googleButton!.trigger('click')

    dispatchGooglePopupSuccess(popup)
    await flushPromises()
    await nextTick()

    const turnstileWidgets = wrapper.findAllComponents({ name: 'TurnstileWidget' })
    expect(turnstileWidgets.length).toBeGreaterThan(0)
    turnstileWidgets.at(-1)!.vm.$emit('verify', 'verified-token')
    await flushPromises()

    expect(wrapper.text()).toContain('auth.error.googleLoginExpired')
    expect(wrapper.text()).not.toContain('auth.clientChallengeHint')
  })

  it('exits the register Google challenge state when the handoff has expired', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )
    const popup = {
      closed: false,
      focus: vi.fn(),
      close: vi.fn(),
    } as unknown as Window
    vi.spyOn(window, 'open').mockReturnValue(popup)

    testState.googleAuth.prepareGoogleAuthHandoff.mockResolvedValueOnce({
      status: 'challenge-required',
      handoffCode: 'popup-handoff',
      siteKey: 'site-key',
    })
    testState.authStore.completeGoogleAuth = vi.fn().mockResolvedValue({
      status: 'error',
      error: 'auth.error.googleLoginExpired',
      code: 'invalid_google_handoff',
      detail: 'Invalid or expired Google handoff code',
    })

    const wrapper = mount(RegisterPage, {
      global: globalConfig,
    })

    const googleButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('auth.googleRegisterButton'))

    await googleButton!.trigger('click')

    dispatchGooglePopupSuccess(popup)
    await flushPromises()
    await nextTick()

    const turnstileWidgets = wrapper.findAllComponents({ name: 'TurnstileWidget' })
    expect(turnstileWidgets.length).toBeGreaterThan(0)
    turnstileWidgets.at(-1)!.vm.$emit('verify', 'verified-token')
    await flushPromises()

    expect(wrapper.text()).toContain('auth.error.googleLoginExpired')
    expect(wrapper.text()).not.toContain('auth.clientChallengeHint')
  })
})
