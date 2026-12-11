import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api'
import ForgotPasswordPage from '../ForgotPasswordPage.vue'
import LoginPage from '../LoginPage.vue'
import RegisterPage from '../RegisterPage.vue'
import ResetPasswordPage from '../ResetPasswordPage.vue'

const testState = vi.hoisted(() => ({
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
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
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
    $t: (key: string) => key,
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

describe('Auth entry pages', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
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

  it('keeps Google challenge errors visible on the login page after verify succeeds but exchange fails', async () => {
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
      error: 'auth.error.googleLoginFailed',
      code: 'google_login_completion_failed',
      detail: 'Failed to complete Google login',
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

    expect(testState.clientSecurity.verify).toHaveBeenCalledWith('verified-token', {
      diagnosticsContext: 'google-auth',
      signal: expect.any(AbortSignal),
    })
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledWith('popup-handoff', {
      signal: expect.any(AbortSignal),
    })
    expect(wrapper.text()).toContain('auth.error.googleLoginFailed')
    expect(wrapper.text()).toContain('Failed to complete Google login')
  })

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
