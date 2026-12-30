import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { getPendingGoogleAuthRequest } from '@/services/googleAuthService'
import AuthCallbackPage from '../AuthCallbackPage.vue'

enableAutoUnmount(afterEach)

const testLocale = ref('default')
function translate(key: string) {
  return testLocale.value === 'default' ? key : `${testLocale.value}:${key}`
}

const testState = vi.hoisted(() => ({
  route: { query: {} as Record<string, unknown> },
  routerReplace: vi.fn(),
  api: {
    authService: {
      getTurnstileConfig: vi.fn(),
    },
    clientSecurityService: {
      init: vi.fn(),
      verify: vi.fn(),
    },
  },
  turnstile: {
    siteKey: '',
    enabled: false,
  },
  getPendingGoogleAuthRequest: vi.fn<typeof getPendingGoogleAuthRequest>(),
  authStore: {
    isLoading: false,
    completeGoogleAuth: vi.fn(),
    verifyRiskLogin: vi.fn(),
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('vue-router', () => ({
  useRoute: () => testState.route,
  useRouter: () => ({
    replace: testState.routerReplace,
  }),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: translate,
    }),
  }
})

vi.mock('@/stores', async () => {
  const { reactive, ref } = await vi.importActual<typeof import('vue')>('vue')
  const authStore = reactive({
    isLoading: ref(false),
    completeGoogleAuth: (...args: unknown[]) => testState.authStore.completeGoogleAuth(...args),
    verifyRiskLogin: (...args: unknown[]) => testState.authStore.verifyRiskLogin(...args),
  })
  return {
    useAuthStore: () => authStore,
    useToastStore: () => testState.toastStore,
  }
})

vi.mock('@/api', () => ({
  authService: testState.api.authService,
}))

vi.mock('@/api/clientSecurityService', () => ({
  clientSecurityService: testState.api.clientSecurityService,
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
    getPendingGoogleAuthRequest: testState.getPendingGoogleAuthRequest,
  }
})

const globalConfig = {
  mocks: {
    $t: translate,
  },
  stubs: {
    AuthEntryShell: {
      template: '<div><slot name="eyebrow" /><slot /><slot name="footer" /></div>',
    },
    Button: {
      template: '<button><slot /></button>',
    },
    Input: {
      template: '<input />',
    },
    TurnstileWidget: defineComponent({
      name: 'TurnstileWidget',
      emits: ['verify', 'expire', 'error'],
      setup(_, { expose }) {
        expose({
          reset: vi.fn(),
          execute: vi.fn(),
        })
        return {}
      },
      template: '<div class="turnstile-widget-stub" />',
    }),
    AuthMfaStep: true,
  },
}

async function openClientChallenge() {
  testState.route.query = { handoff_code: 'redirect-handoff' }
  window.history.replaceState({}, '', '/auth/callback?handoff_code=redirect-handoff')
  testState.getPendingGoogleAuthRequest.mockReturnValue({
    requestId: 'redirect-language',
    mode: 'redirect',
    intent: 'login',
    redirectTo: '/profile',
    createdAt: Date.now(),
  })
  testState.api.clientSecurityService.init.mockResolvedValueOnce({
    trust_level: 'untrusted',
    challenge_required: true,
    client_token: 'challenge-token',
    turnstile_site_key: 'site-key',
  })
  Object.defineProperty(window, 'opener', { configurable: true, value: undefined })
  const wrapper = mount(AuthCallbackPage, { global: globalConfig })
  await flushPromises()
  return wrapper
}

describe('AuthCallbackPage', () => {
  beforeEach(() => {
    testLocale.value = 'default'
    Object.defineProperty(window, 'name', {
      configurable: true,
      value: '',
      writable: true,
    })
    testState.route.query = { handoff_code: 'popup-handoff' }
    window.history.replaceState({}, '', '/auth/callback?handoff_code=popup-handoff')
    testState.routerReplace.mockReset()
    testState.api.authService.getTurnstileConfig.mockReset()
    testState.api.clientSecurityService.init.mockReset()
    testState.api.clientSecurityService.verify.mockReset()
    testState.api.authService.getTurnstileConfig.mockResolvedValue({
      enabled: true,
      site_key: 'site-key',
    })
    testState.api.clientSecurityService.init.mockResolvedValue({
      trust_level: 'basic',
      challenge_required: false,
    })
    testState.api.clientSecurityService.verify.mockResolvedValue({
      success: true,
      trust_level: 'basic',
    })
    testState.turnstile.siteKey = 'site-key'
    testState.turnstile.enabled = true
    testState.getPendingGoogleAuthRequest.mockReset().mockReturnValue({
      requestId: 'popup-request-1',
      mode: 'popup',
      intent: 'login',
      redirectTo: '/profile',
      createdAt: Date.now(),
    })
    testState.authStore.completeGoogleAuth = vi.fn()
    testState.authStore.verifyRiskLogin = vi.fn()
    testState.toastStore.success.mockReset()
    testState.toastStore.error.mockReset()
    localStorage.clear()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it('bridges popup results back to the opener and closes the window', async () => {
    vi.stubEnv('VITE_FRONTEND_ORIGIN', 'http://127.0.0.1:4173')
    const postMessage = vi.fn()
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined)

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: { postMessage },
    })

    mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()
    vi.advanceTimersByTime(400)

    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'google-auth-result',
        requestId: 'popup-request-1',
        status: 'success',
        handoffCode: 'popup-handoff',
        redirectTo: '/profile',
        intent: 'login',
      }),
      window.location.origin
    )
    expect(localStorage.getItem('__momi_google_auth_popup_result__')).toContain('popup-handoff')
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(closeSpy).toHaveBeenCalled()
  })

  it('bridges popup results from the bound window name when popup session state is missing', async () => {
    const postMessage = vi.fn()
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined)

    testState.getPendingGoogleAuthRequest.mockReturnValue(null)
    window.name = 'momi-google-auth:popup-request-recovered'

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: { postMessage },
    })

    mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()
    vi.advanceTimersByTime(400)

    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'google-auth-result',
        requestId: 'popup-request-recovered',
        status: 'success',
        handoffCode: 'popup-handoff',
      }),
      window.location.origin
    )
    expect(localStorage.getItem('__momi_google_auth_popup_result__')).toContain('popup-handoff')
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(closeSpy).toHaveBeenCalled()
  })

  it('uses popup relay mode without opener and does not exchange in the popup', async () => {
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined)

    Object.defineProperty(window, 'name', {
      configurable: true,
      value: 'momi-google-auth:popup-request-1',
      writable: true,
    })
    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()
    vi.advanceTimersByTime(400)

    expect(localStorage.getItem('__momi_google_auth_popup_result__')).toContain('popup-handoff')
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(closeSpy).toHaveBeenCalled()
  })

  it('clears popup bridge timers when the callback page unmounts', async () => {
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined)
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout')

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: { postMessage: vi.fn() },
    })

    const wrapper = mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()
    wrapper.unmount()
    vi.advanceTimersByTime(1000)

    expect(clearTimeoutSpy).toHaveBeenCalledTimes(2)
    expect(closeSpy).not.toHaveBeenCalled()
  })

  it('does not call google exchange when callback contains an OAuth error', async () => {
    testState.route.query = { error: 'access_denied' }
    window.history.replaceState({}, '', '/auth/callback?error=access_denied')
    testState.getPendingGoogleAuthRequest.mockReturnValue({
      requestId: 'redirect-error-1',
      mode: 'redirect',
      intent: 'login',
      redirectTo: '/profile',
      createdAt: Date.now(),
    })
    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    const wrapper = mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()

    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(testState.api.clientSecurityService.init).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('auth.error.googleAccessDenied')

    testLocale.value = 'translated'
    await flushPromises()

    expect(wrapper.get('.field-error').text()).toBe('translated:auth.error.googleAccessDenied')
    expect(wrapper.get('.auth-helper').text()).toBe('access_denied')
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(testState.api.clientSecurityService.init).not.toHaveBeenCalled()
  })

  it('treats a callback without error or handoff code as invalid and does not start bootstrap', async () => {
    testState.route.query = {}
    window.history.replaceState({}, '', '/auth/callback')
    testState.getPendingGoogleAuthRequest.mockReturnValue({
      requestId: 'redirect-invalid-1',
      mode: 'redirect',
      intent: 'login',
      redirectTo: '/profile',
      createdAt: Date.now(),
    })

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    const wrapper = mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()

    expect(testState.api.authService.getTurnstileConfig).not.toHaveBeenCalled()
    expect(testState.api.clientSecurityService.init).not.toHaveBeenCalled()
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('auth.error.callbackMissingHandoffCode')

    testLocale.value = 'translated'
    await flushPromises()

    expect(wrapper.get('.field-error').text()).toBe(
      'translated:auth.error.callbackMissingHandoffCode'
    )
    expect(wrapper.get('.auth-helper').text()).toBe(
      'Invalid Google callback: missing handoff_code and error.'
    )
    expect(testState.api.authService.getTurnstileConfig).not.toHaveBeenCalled()
    expect(testState.api.clientSecurityService.init).not.toHaveBeenCalled()
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
  })

  it('prioritizes callback error over handoff code and skips exchange', async () => {
    testState.route.query = { error: 'server_error', handoff_code: 'redirect-handoff' }
    window.history.replaceState(
      {},
      '',
      '/auth/callback?error=server_error&handoff_code=redirect-handoff'
    )
    testState.getPendingGoogleAuthRequest.mockReturnValue({
      requestId: 'redirect-error-2',
      mode: 'redirect',
      intent: 'login',
      redirectTo: '/profile',
      createdAt: Date.now(),
    })

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    const wrapper = mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()

    expect(testState.api.authService.getTurnstileConfig).not.toHaveBeenCalled()
    expect(testState.api.clientSecurityService.init).not.toHaveBeenCalled()
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('auth.error.googleLoginFailed')
  })

  it('continues full-page exchange when the pending auth mode is redirect', async () => {
    testState.route.query = { handoff_code: 'redirect-handoff' }
    window.history.replaceState({}, '', '/auth/callback?handoff_code=redirect-handoff')
    testState.getPendingGoogleAuthRequest.mockReturnValue({
      requestId: 'redirect-request-1',
      mode: 'redirect',
      intent: 'login',
      redirectTo: '/profile',
      createdAt: Date.now(),
    })
    testState.authStore.completeGoogleAuth = vi.fn().mockResolvedValue({
      status: 'success',
      redirectTo: '/profile',
      user: {
        id: 'user-1',
      },
    })

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()

    expect(localStorage.getItem('__momi_google_auth_popup_result__')).toBeNull()
    expect(testState.api.authService.getTurnstileConfig).not.toHaveBeenCalled()
    expect(testState.api.clientSecurityService.init).toHaveBeenCalledWith(false, {
      promptChallenge: false,
    })
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledWith('redirect-handoff', {
      signal: expect.any(AbortSignal),
    })
  })

  it('shows an inline client challenge step before exchange when client init requires verification', async () => {
    testState.route.query = { handoff_code: 'redirect-handoff' }
    window.history.replaceState({}, '', '/auth/callback?handoff_code=redirect-handoff')
    testState.getPendingGoogleAuthRequest.mockReturnValue({
      requestId: 'redirect-request-1',
      mode: 'redirect',
      intent: 'login',
      redirectTo: '/profile',
      createdAt: Date.now(),
    })
    testState.api.clientSecurityService.init.mockResolvedValueOnce({
      trust_level: 'untrusted',
      challenge_required: true,
      client_token: 'challenge-token',
      turnstile_site_key: 'site-key',
    })

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    const wrapper = mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()

    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('auth.clientChallengeHint')
    expect(wrapper.text()).toContain('auth.verifyTitle')
    expect(wrapper.find('.turnstile-widget-stub').exists()).toBe(true)
  })

  it('verifies the inline client challenge before exchanging the Google handoff', async () => {
    testState.route.query = { handoff_code: 'redirect-handoff' }
    window.history.replaceState({}, '', '/auth/callback?handoff_code=redirect-handoff')
    testState.getPendingGoogleAuthRequest.mockReturnValue({
      requestId: 'redirect-request-1',
      mode: 'redirect',
      intent: 'login',
      redirectTo: '/profile',
      createdAt: Date.now(),
    })
    testState.api.clientSecurityService.init.mockResolvedValueOnce({
      trust_level: 'untrusted',
      challenge_required: true,
      client_token: 'challenge-token',
      turnstile_site_key: 'site-key',
    })
    testState.authStore.completeGoogleAuth = vi.fn().mockResolvedValue({
      status: 'success',
      redirectTo: '/profile',
      user: {
        id: 'user-1',
      },
    })

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    const wrapper = mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()
    await wrapper.findComponent({ name: 'TurnstileWidget' }).vm.$emit('verify', 'turnstile-token')
    await flushPromises()

    expect(testState.api.clientSecurityService.verify).toHaveBeenCalledWith('turnstile-token', {
      diagnosticsContext: 'google-auth',
      signal: expect.any(AbortSignal),
    })
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledWith('redirect-handoff', {
      signal: expect.any(AbortSignal),
    })
  })

  it.each([
    { event: 'expire', errorKey: 'auth.error.turnstileRequired', detail: '' },
    { event: 'error', errorKey: 'auth.error.turnstileFailed', detail: 'Widget could not finish.' },
  ] as const)(
    'retranslates a challenge widget $event without remounting or requesting again',
    async ({ event, errorKey, detail }) => {
      const wrapper = await openClientChallenge()
      const widget = wrapper.getComponent({ name: 'TurnstileWidget' })
      const widgetElement = widget.element
      if (event === 'error') widget.vm.$emit(event, new Error(detail))
      else widget.vm.$emit(event)
      await flushPromises()
      const status = wrapper.getComponent({ name: 'AuthTurnstileStatus' })
      expect(status.get('.field-error').text()).toBe(errorKey)
      expect(status.props('detail')).toBe(detail)

      testLocale.value = 'translated'
      await flushPromises()

      expect(wrapper.getComponent({ name: 'TurnstileWidget' }).element).toBe(widgetElement)
      expect(status.props('detail')).toBe(detail)
      expect(testState.api.clientSecurityService.init).toHaveBeenCalledOnce()
      expect(testState.api.clientSecurityService.verify).not.toHaveBeenCalled()
      expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
      expect(status.get('.field-error').text()).toBe('translated:' + errorKey)
    }
  )

  it('retranslates a challenge exchange error while retaining the widget and raw detail', async () => {
    const detail = 'Server verification detail remains unchanged.'
    testState.authStore.completeGoogleAuth.mockResolvedValueOnce({
      status: 'error',
      error: 'auth.error.turnstileRequired',
      code: 'TURNSTILE_REQUIRED',
      detail,
    })
    const wrapper = await openClientChallenge()
    wrapper.getComponent({ name: 'TurnstileWidget' }).vm.$emit('verify', 'turnstile-token')
    await flushPromises()
    const widgetElement = wrapper.getComponent({ name: 'TurnstileWidget' }).element
    const status = wrapper.getComponent({ name: 'AuthTurnstileStatus' })
    expect(status.get('.field-error').text()).toBe('auth.error.turnstileRequired')
    expect(status.props('detail')).toBe(detail)

    testLocale.value = 'translated'
    await flushPromises()

    expect(wrapper.getComponent({ name: 'TurnstileWidget' }).element).toBe(widgetElement)
    expect(status.props('detail')).toBe(detail)
    expect(testState.api.clientSecurityService.init).toHaveBeenCalledOnce()
    expect(testState.api.clientSecurityService.verify).toHaveBeenCalledOnce()
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledOnce()
    expect(status.get('.field-error').text()).toBe('translated:auth.error.turnstileRequired')
  })

  it('retranslates a challenge verification exception while keeping its raw detail', async () => {
    const detail = 'Verification service could not finish.'
    testState.api.clientSecurityService.verify.mockRejectedValueOnce(new Error(detail))
    const wrapper = await openClientChallenge()
    const widget = wrapper.getComponent({ name: 'TurnstileWidget' })
    const widgetElement = widget.element
    widget.vm.$emit('verify', 'turnstile-token')
    await flushPromises()
    const status = wrapper.getComponent({ name: 'AuthTurnstileStatus' })
    expect(status.get('.field-error').text()).toBe('auth.error.turnstileFailed')
    expect(status.props('detail')).toBe(detail)

    testLocale.value = 'translated'
    await flushPromises()

    expect(wrapper.getComponent({ name: 'TurnstileWidget' }).element).toBe(widgetElement)
    expect(status.props('detail')).toBe(detail)
    expect(testState.api.clientSecurityService.init).toHaveBeenCalledOnce()
    expect(testState.api.clientSecurityService.verify).toHaveBeenCalledOnce()
    expect(testState.authStore.completeGoogleAuth).not.toHaveBeenCalled()
    expect(status.get('.field-error').text()).toBe('translated:auth.error.turnstileFailed')
  })

  it('exits the callback client challenge step when the Google handoff has expired', async () => {
    testState.route.query = { handoff_code: 'redirect-handoff' }
    window.history.replaceState({}, '', '/auth/callback?handoff_code=redirect-handoff')
    testState.getPendingGoogleAuthRequest.mockReturnValue({
      requestId: 'redirect-request-1',
      mode: 'redirect',
      intent: 'login',
      redirectTo: '/profile/favorites?from=offline#saved',
      createdAt: Date.now(),
    })
    testState.api.clientSecurityService.init.mockResolvedValueOnce({
      trust_level: 'untrusted',
      challenge_required: true,
      client_token: 'challenge-token',
      turnstile_site_key: 'site-key',
    })
    testState.authStore.completeGoogleAuth = vi.fn().mockResolvedValue({
      status: 'error',
      error: 'auth.error.googleLoginExpired',
      code: 'invalid_google_handoff',
      detail: 'Invalid or expired Google handoff code',
    })

    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: undefined,
    })

    const wrapper = mount(AuthCallbackPage, {
      global: globalConfig,
    })

    await flushPromises()
    await wrapper.findComponent({ name: 'TurnstileWidget' }).vm.$emit('verify', 'turnstile-token')
    await flushPromises()

    expect(wrapper.text()).toContain('auth.error.googleLoginExpired')
    expect(wrapper.text()).not.toContain('auth.clientChallengeHint')
    expect(wrapper.findComponent({ name: 'TurnstileWidget' }).exists()).toBe(false)
    expect(testState.routerReplace).not.toHaveBeenCalled()

    testLocale.value = 'translated'
    await flushPromises()

    expect(wrapper.get('.field-error').text()).toBe('translated:auth.error.googleLoginExpired')
    expect(wrapper.get('.auth-helper').text()).toBe('Invalid or expired Google handoff code')
    expect(testState.api.clientSecurityService.init).toHaveBeenCalledOnce()
    expect(testState.api.clientSecurityService.verify).toHaveBeenCalledExactlyOnceWith(
      'turnstile-token',
      {
        diagnosticsContext: 'google-auth',
        signal: expect.any(AbortSignal),
      }
    )
    expect(testState.authStore.completeGoogleAuth).toHaveBeenCalledOnce()
    expect(wrapper.findComponent({ name: 'TurnstileWidget' }).exists()).toBe(false)

    const backToLogin = wrapper
      .findAll('button')
      .find((button) => button.text() === 'translated:auth.backToLogin')
    expect(backToLogin?.isVisible()).toBe(true)
    await backToLogin?.trigger('click')

    expect(testState.routerReplace).toHaveBeenCalledExactlyOnceWith(
      '/login?redirect=%2Fprofile%2Ffavorites%3Ffrom%3Doffline%23saved'
    )
  })
})
