import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { ApiError } from '@/api'
import PasskeyRecoveryPage from '../PasskeyRecoveryPage.vue'
import PasskeyRecoveryStatusPage from '../PasskeyRecoveryStatusPage.vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

function mountRecovery() {
  return mount(PasskeyRecoveryPage, {
    global: { mocks: { $t: (key: string) => key } },
  })
}

async function submitRecoveryVerification(wrapper: ReturnType<typeof mountRecovery>) {
  await wrapper.get('#recovery-email').setValue('tester@example.com')
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  await wrapper.get('#recovery-code').setValue('123456')
  await wrapper.get('form').trigger('submit.prevent')
}

function mountStatus() {
  const wrapper = mount(PasskeyRecoveryStatusPage, {
    global: { mocks: { $t: (key: string) => key } },
  })
  return wrapper
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const state = vi.hoisted(() => ({
  locale: { value: 'en-US' },
  route: {
    params: { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001' },
  },
  router: {
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
  },
  authStore: {
    clearLocalSession: vi.fn(),
  },
  toastStore: {
    success: vi.fn(),
  },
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

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  state.route = reactive(state.route)
  return {
    useRoute: () => state.route,
    useRouter: () => state.router,
    RouterLink: {
      template: '<a><slot /></a>',
    },
  }
})

vi.mock('vue-i18n', async () => {
  const { ref } = await import('vue')
  state.locale = ref('en-US')
  return {
    useI18n: () => ({
      t: (key: string) => (state.locale.value === 'en-US' ? key : `${state.locale.value}:${key}`),
      locale: state.locale,
    }),
  }
})

vi.mock('@/stores', () => ({
  useAuthStore: () => state.authStore,
  useToastStore: () => state.toastStore,
}))

vi.mock('@/api', () => ({
  authService: state.api,
  ApiError: class MockApiError extends Error {
    status: number

    constructor(message: string, status = 400) {
      super(message)
      this.status = status
    }
  },
}))

vi.mock('@/utils/device', () => ({
  getDeviceInfo: () => ({
    device_name: 'Chrome on macOS',
    device_type: 'desktop',
  }),
}))

vi.mock('@/utils/webauthn', () => ({
  createWebAuthnCredential: (...args: unknown[]) =>
    state.webauthn.createWebAuthnCredential(...args),
  serializePublicKeyCredential: (...args: unknown[]) =>
    state.webauthn.serializePublicKeyCredential(...args),
}))

describe('Passkey recovery pages', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.resetAllMocks()
    state.locale.value = 'en-US'
    state.route.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a001'
    state.api.startPasskeyRecovery.mockResolvedValue({ success: true })
    state.api.verifyPasskeyRecovery.mockResolvedValue({
      recovery_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
    })
    state.api.getPasskeyRecoveryStatus.mockResolvedValue({
      status: 'approved',
      approval_status: 'approved',
      cooldown_until: null,
      expires_at: '2026-04-25T00:00:00Z',
      can_register: true,
    })
    state.api.beginRecoveryPasskeyRegistration.mockResolvedValue({
      ceremony_id: 'ceremony-1',
      options: { challenge: 'abc' },
    })
    state.api.finishRecoveryPasskeyRegistration.mockResolvedValue({ success: true })
    class BrowserPublicKeyCredential {
      id = 'credential-1'
      type = 'public-key'
    }
    vi.stubGlobal('PublicKeyCredential', BrowserPublicKeyCredential)
    state.webauthn.createWebAuthnCredential.mockResolvedValue(new BrowserPublicKeyCredential())
    state.webauthn.serializePublicKeyCredential.mockReturnValue({ id: 'credential-1' })
  })

  it.each([
    { page: 'start', render: mountRecovery, target: '/login' },
    { page: 'status', render: mountStatus, target: '/auth/passkeys/recovery' },
  ])('uses the $page page fallback with only forward history', async ({ render, target }) => {
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(2)
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: null, forward: '/explore' })
    const wrapper = render()
    await flushPromises()

    await wrapper.get('.auth-shell__back').trigger('click')

    expect(state.router.replace).toHaveBeenCalledExactlyOnceWith(target)
    expect(state.router.back).not.toHaveBeenCalled()
  })

  it.each(['email', 'code'] as const)(
    'updates the %s validation feedback when the locale changes',
    async (field) => {
      const wrapper = mountRecovery()
      if (field === 'code') {
        await wrapper.get('#recovery-email').setValue('tester@example.com')
        await wrapper.get('form').trigger('submit.prevent')
        await flushPromises()
      }
      await wrapper.get('form').trigger('submit.prevent')
      await flushPromises()
      const key = field === 'email' ? 'auth.emailRequired' : 'auth.error.codeRequired'
      expect(wrapper.get('.field-error').text()).toBe(key)

      state.locale.value = 'zh-CN'
      await nextTick()

      expect(wrapper.get('.field-error').text()).toBe(`zh-CN:${key}`)
    }
  )

  it.each(['generic', 'api'] as const)(
    'updates recovery %s errors without translating backend messages',
    async (kind) => {
      const message = 'Recovery backend message'
      state.api.startPasskeyRecovery.mockRejectedValueOnce(
        kind === 'api' ? new ApiError(message, 500) : new Error('Request failed')
      )
      const wrapper = mountRecovery()
      await wrapper.get('#recovery-email').setValue('tester@example.com')
      await wrapper.get('form').trigger('submit.prevent')
      await flushPromises()
      expect(wrapper.get('.field-error').text()).toBe(
        kind === 'api' ? message : 'auth.error.unknown'
      )

      state.locale.value = 'zh-CN'
      await nextTick()

      expect(wrapper.get('.field-error').text()).toBe(
        kind === 'api' ? message : 'zh-CN:auth.error.unknown'
      )
      expect(state.api.startPasskeyRecovery).toHaveBeenCalledOnce()
    }
  )

  it('updates the sent-code confirmation when the locale changes', async () => {
    const wrapper = mountRecovery()
    await wrapper.get('#recovery-email').setValue('tester@example.com')
    await wrapper.get('form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.get('.auth-helper--emphasis').text()).toBe('auth.passkeyRecovery.codeSent')

    state.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.get('.auth-helper--emphasis').text()).toBe('zh-CN:auth.passkeyRecovery.codeSent')
    expect(state.api.startPasskeyRecovery).toHaveBeenCalledOnce()
  })

  it.each([
    ['load', 'generic'],
    ['load', 'api'],
    ['register', 'generic'],
    ['register', 'api'],
  ] as const)(
    'updates status-page %s %s errors without translating backend messages',
    async (phase, kind) => {
      const message = 'Status backend message'
      const request =
        phase === 'load'
          ? state.api.getPasskeyRecoveryStatus
          : state.api.beginRecoveryPasskeyRegistration
      request.mockRejectedValueOnce(
        kind === 'api' ? new ApiError(message, 500) : new Error('Request failed')
      )
      const wrapper = mountStatus()
      await flushPromises()
      if (phase === 'register') {
        await wrapper.get('.recovery-register-btn').trigger('click')
        await flushPromises()
      }
      const key = phase === 'load' ? 'auth.error.unknown' : 'auth.error.webauthnRegistrationFailed'
      expect(wrapper.get('.field-error').text()).toBe(kind === 'api' ? message : key)

      state.locale.value = 'zh-CN'
      await nextTick()

      expect(wrapper.get('.field-error').text()).toBe(kind === 'api' ? message : `zh-CN:${key}`)
      expect(request).toHaveBeenCalledOnce()
    }
  )

  it('starts recovery, verifies the code, and routes to the recovery status page', async () => {
    const wrapper = mount(PasskeyRecoveryPage, {
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })

    await wrapper.get('#recovery-email').setValue('tester@example.com')
    await wrapper.get('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.api.startPasskeyRecovery).toHaveBeenCalledWith(
      {
        identifier: 'tester@example.com',
      },
      { signal: expect.any(AbortSignal) }
    )
    expect(wrapper.text()).toContain('auth.passkeyRecovery.codeSent')

    await wrapper.get('#recovery-code').setValue('123456')
    await wrapper.get('#recovery-password').setValue('password123')
    await wrapper.get('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.api.verifyPasskeyRecovery).toHaveBeenCalledWith(
      {
        identifier: 'tester@example.com',
        verification_code: '123456',
        password: 'password123',
      },
      { signal: expect.any(AbortSignal) }
    )
    expect(state.router.push).toHaveBeenCalledWith({
      name: 'passkey-recovery-detail',
      params: { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001' },
    })
  })

  it('locks the email while sending a recovery code and unlocks it after failure', async () => {
    const request = deferred<{ success: boolean }>()
    state.api.startPasskeyRecovery.mockReturnValueOnce(request.promise)
    const wrapper = mountRecovery()

    await wrapper.get('#recovery-email').setValue('tester@example.com')
    await wrapper.get('form').trigger('submit.prevent')

    expect(state.api.startPasskeyRecovery).toHaveBeenCalledWith(
      {
        identifier: 'tester@example.com',
      },
      { signal: expect.any(AbortSignal) }
    )
    expect(wrapper.get<HTMLInputElement>('#recovery-email').element.disabled).toBe(true)

    request.reject(new Error('Code could not be sent'))
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#recovery-email').element.disabled).toBe(false)
    expect(wrapper.find('#recovery-code').exists()).toBe(false)
    expect(wrapper.text()).toContain('auth.error.unknown')
    await wrapper.get('#recovery-email').setValue('another@example.com')
    expect(wrapper.get<HTMLInputElement>('#recovery-email').element.value).toBe(
      'another@example.com'
    )
  })

  it.each(['success', 'failure'] as const)(
    'ignores a verification %s after going back to the recovery form',
    async (settlement) => {
      const request = deferred<{ recovery_id: string }>()
      state.api.verifyPasskeyRecovery.mockReturnValueOnce(request.promise)
      const wrapper = mountRecovery()
      await submitRecoveryVerification(wrapper)
      expect(state.api.verifyPasskeyRecovery).toHaveBeenCalledOnce()

      await wrapper.get('.auth-shell__back').trigger('click')
      expect(wrapper.find('#recovery-code').exists()).toBe(false)

      if (settlement === 'success') request.resolve({ recovery_id: 'stale-recovery' })
      else request.reject(new Error('Stale verification failed'))
      await flushPromises()

      expect(state.router.push).not.toHaveBeenCalled()
      expect(wrapper.find('#recovery-code').exists()).toBe(false)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get<HTMLInputElement>('#recovery-email').element.disabled).toBe(false)
    }
  )

  it('does not navigate when verification succeeds after the recovery page unmounts', async () => {
    const request = deferred<{ recovery_id: string }>()
    state.api.verifyPasskeyRecovery.mockReturnValueOnce(request.promise)
    const wrapper = mountRecovery()
    await submitRecoveryVerification(wrapper)
    expect(state.api.verifyPasskeyRecovery).toHaveBeenCalledOnce()

    wrapper.unmount()
    request.resolve({ recovery_id: 'stale-recovery' })
    await flushPromises()

    expect(state.router.push).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'] as const)(
    'keeps a new recovery request busy after an old verification %s',
    async (settlement) => {
      const verification = deferred<{ recovery_id: string }>()
      state.api.verifyPasskeyRecovery.mockReturnValueOnce(verification.promise)
      const wrapper = mountRecovery()
      await submitRecoveryVerification(wrapper)
      expect(state.api.verifyPasskeyRecovery).toHaveBeenCalledOnce()
      await wrapper.get('.auth-shell__back').trigger('click')

      const nextRequest = deferred<{ success: boolean }>()
      state.api.startPasskeyRecovery.mockReturnValueOnce(nextRequest.promise)
      await wrapper.get('#recovery-email').setValue('another@example.com')
      await wrapper.get('form').trigger('submit.prevent')
      expect(state.api.startPasskeyRecovery).toHaveBeenCalledTimes(2)
      expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)

      if (settlement === 'success') verification.resolve({ recovery_id: 'stale-recovery' })
      else verification.reject(new Error('Stale verification failed'))
      await flushPromises()

      expect(state.router.push).not.toHaveBeenCalled()
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
      expect(wrapper.get<HTMLInputElement>('#recovery-email').element.disabled).toBe(true)

      nextRequest.resolve({ success: true })
      await flushPromises()
      expect(wrapper.find('#recovery-code').exists()).toBe(true)
      expect(wrapper.get<HTMLInputElement>('#recovery-email').element.value).toBe(
        'another@example.com'
      )
      expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false)
    }
  )

  it.each([null, { id: 'not-a-public-key-credential', type: 'password' }])(
    'does not submit an invalid browser credential: %j',
    async (credential) => {
      vi.useFakeTimers()
      state.webauthn.createWebAuthnCredential.mockResolvedValue(credential)
      const wrapper = mount(PasskeyRecoveryStatusPage, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await wrapper.get('.recovery-register-btn').trigger('click')
      await flushPromises()
      expect(state.webauthn.serializePublicKeyCredential).not.toHaveBeenCalled()
      expect(state.api.finishRecoveryPasskeyRegistration).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(wrapper.text()).toContain('auth.error.webauthnRegistrationFailed')
      wrapper.unmount()
    }
  )

  it('reads recovery status and completes replacement passkey registration', async () => {
    vi.useFakeTimers()

    const wrapper = mount(PasskeyRecoveryStatusPage, {
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })

    await flushPromises()

    expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledWith(
      '0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
      { signal: expect.any(AbortSignal) }
    )

    const registerButton = wrapper
      .findAll('button')
      .find((node) => node.classes().includes('recovery-register-btn'))
    expect(registerButton?.exists()).toBe(true)
    await registerButton!.trigger('click')
    await flushPromises()

    expect(state.api.beginRecoveryPasskeyRegistration).toHaveBeenCalledWith(
      {
        recovery_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
        device_name: 'Chrome on macOS',
      },
      { signal: expect.any(AbortSignal) }
    )
    expect(state.api.finishRecoveryPasskeyRegistration).toHaveBeenCalledWith(
      '0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
      'ceremony-1',
      { id: 'credential-1' },
      'Chrome on macOS',
      { signal: expect.any(AbortSignal) }
    )
    expect(state.authStore.clearLocalSession).toHaveBeenCalledWith({ navigateToLogin: true })
    expect(state.toastStore.success).toHaveBeenCalledWith('auth.passkeyRecovery.registerSuccess')
    wrapper.unmount()
  })

  it('shows a fallback for invalid recovery dates', async () => {
    state.api.getPasskeyRecoveryStatus.mockResolvedValue({
      status: 'pending',
      approval_status: 'pending',
      cooldown_until: 'not-a-date',
      expires_at: 'also-not-a-date',
      can_register: false,
    })

    const wrapper = mountStatus()
    await flushPromises()

    const dateValues = wrapper.findAll('.status-row dd').map((value) => value.text())
    expect(dateValues.filter((value) => value === 'common.notFound')).toHaveLength(2)
    wrapper.unmount()
  })

  it.each(['expired', 'denied', 'completed'])(
    'explains the %s outcome and offers the appropriate next step',
    async (status) => {
      vi.useFakeTimers()
      state.api.getPasskeyRecoveryStatus.mockResolvedValue({ status, can_register: false })
      const wrapper = mountStatus()
      await flushPromises()

      expect(wrapper.text()).toContain(`auth.passkeyRecovery.${status}Hint`)
      expect(wrapper.text()).not.toContain('auth.passkeyRecovery.pendingHint')
      expect(wrapper.text()).not.toContain('auth.passkeyRecovery.readyHint')
      expect(wrapper.find('#recovery-device-name').exists()).toBe(false)
      expect(wrapper.find('.recovery-register-btn').exists()).toBe(false)
      expect(wrapper.get('.auth-footer').text()).toContain('nav.login')

      const restart = wrapper.find('.recovery-restart-btn')
      expect(restart.exists()).toBe(status !== 'completed')
      if (restart.exists()) {
        await restart.trigger('click')
      }
      expect(state.router.push.mock.calls).toEqual(
        status === 'completed' ? [] : [['/auth/passkeys/recovery']]
      )
      expect(state.api.startPasskeyRecovery).not.toHaveBeenCalled()
      expect(state.api.beginRecoveryPasskeyRegistration).not.toHaveBeenCalled()
      expect(state.api.finishRecoveryPasskeyRegistration).not.toHaveBeenCalled()
    }
  )

  it.each(['expired', 'denied', 'completed'])(
    'stops automatic status requests after a pending flow becomes %s',
    async (status) => {
      vi.useFakeTimers()
      state.api.getPasskeyRecoveryStatus
        .mockResolvedValueOnce({ status: 'pending_review', can_register: false })
        .mockResolvedValue({ status, can_register: false })
      const wrapper = mountStatus()
      await flushPromises()
      expect(wrapper.text()).toContain('auth.passkeyRecovery.pendingHint')

      await vi.advanceTimersByTimeAsync(15000)
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(60000)
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(2)

      const refresh = wrapper
        .findAll('button')
        .find((button) => button.text() === 'auth.passkeyRecovery.refreshAction')
      expect(refresh).toBeDefined()
      await refresh!.trigger('click')
      await flushPromises()
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(15000)
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(3)
    }
  )

  it.each(['pending_review', 'approved'])(
    'keeps polling %s while the server withholds registration permission',
    async (status) => {
      vi.useFakeTimers()
      state.api.getPasskeyRecoveryStatus
        .mockResolvedValueOnce({ status, can_register: false })
        .mockResolvedValue({ status: 'approved', can_register: true })
      const wrapper = mountStatus()
      await flushPromises()
      expect(wrapper.find('.recovery-register-btn').exists()).toBe(false)

      await vi.advanceTimersByTimeAsync(15000)
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(2)
      expect(wrapper.text()).toContain('auth.passkeyRecovery.readyHint')
      expect(wrapper.find('.recovery-register-btn').exists()).toBe(true)
      await vi.advanceTimersByTimeAsync(30000)
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(2)
    }
  )

  it('does not overlap an outstanding status request and stops polling on unmount', async () => {
    vi.useFakeTimers()
    let resolveStatus!: (value: { status: string; can_register: boolean }) => void
    state.api.getPasskeyRecoveryStatus.mockReturnValue(
      new Promise((resolve) => {
        resolveStatus = resolve
      })
    )
    const wrapper = mountStatus()
    await vi.advanceTimersByTimeAsync(45000)
    expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(1)
    resolveStatus({ status: 'pending_review', can_register: false })
    await flushPromises()
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(30000)
    expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(1)
  })

  it.each(['options', 'credential', 'verification'] as const)(
    'stops abandoned registration during %s without clearing a later session',
    async (phase) => {
      const pending = deferred<unknown>()
      const service = {
        options: state.api.beginRecoveryPasskeyRegistration,
        credential: state.webauthn.createWebAuthnCredential,
        verification: state.api.finishRecoveryPasskeyRegistration,
      }[phase]
      service.mockReturnValueOnce(pending.promise)
      const wrapper = mountStatus()
      await flushPromises()
      await wrapper.get('.recovery-register-btn').trigger('click')
      await flushPromises()
      expect(service).toHaveBeenCalledOnce()
      wrapper.unmount()
      pending.resolve(
        phase === 'options'
          ? { ceremony_id: 'old', options: { challenge: 'abc' } }
          : phase === 'credential'
            ? new PublicKeyCredential()
            : { success: true }
      )
      await flushPromises()
      expect(state.authStore.clearLocalSession).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.api.finishRecoveryPasskeyRegistration).toHaveBeenCalledTimes(
        phase === 'verification' ? 1 : 0
      )
      const signal = state.api.beginRecoveryPasskeyRegistration.mock.calls[0]?.[1]?.signal
      expect(signal?.aborted).toBe(true)
    }
  )

  it.each(['options', 'credential', 'verification'] as const)(
    'invalidates old %s work when the recovery route ID changes and permits retry',
    async (phase) => {
      const pending = deferred<unknown>()
      const service = {
        options: state.api.beginRecoveryPasskeyRegistration,
        credential: state.webauthn.createWebAuthnCredential,
        verification: state.api.finishRecoveryPasskeyRegistration,
      }[phase]
      service.mockReturnValueOnce(pending.promise)
      const wrapper = mountStatus()
      await flushPromises()
      await wrapper.get('.recovery-register-btn').trigger('click')
      await flushPromises()
      state.route.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a002'
      await flushPromises()
      pending.resolve(
        phase === 'options'
          ? { ceremony_id: 'old', options: { challenge: 'abc' } }
          : phase === 'credential'
            ? new PublicKeyCredential()
            : { success: true }
      )
      await flushPromises()
      expect(state.authStore.clearLocalSession).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.api.finishRecoveryPasskeyRegistration).toHaveBeenCalledTimes(
        phase === 'verification' ? 1 : 0
      )
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(2)
      await wrapper.get('.recovery-register-btn').trigger('click')
      await flushPromises()
      expect(state.api.finishRecoveryPasskeyRegistration.mock.calls.at(-1)?.[0]).toBe(
        state.route.params.id
      )
      expect(state.authStore.clearLocalSession).toHaveBeenCalledOnce()
    }
  )

  it.each(['success', 'error'] as const)(
    'discards old status %s after the route changes',
    async (result) => {
      const pending = deferred<unknown>()
      state.api.getPasskeyRecoveryStatus
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValue({ status: 'pending_review', can_register: false })
      const wrapper = mountStatus()
      state.route.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a002'
      await flushPromises()
      if (result === 'success') pending.resolve({ status: 'approved', can_register: true })
      else pending.reject(new Error('Old status failed'))
      await flushPromises()
      expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledTimes(2)
      expect(wrapper.text()).toContain('auth.passkeyRecovery.pendingHint')
      expect(wrapper.find('.recovery-register-btn').exists()).toBe(false)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(state.api.getPasskeyRecoveryStatus.mock.calls[0]?.[1]?.signal.aborted).toBe(true)
    }
  )

  it('preserves the newer status request loading state when an old request finishes', async () => {
    const old = deferred<unknown>(),
      current = deferred<unknown>()
    state.api.getPasskeyRecoveryStatus
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise)
    const wrapper = mountStatus()
    state.route.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a002'
    await flushPromises()
    old.resolve({ status: 'approved', can_register: true })
    await flushPromises()
    const stillLoading = wrapper.text().includes('common.loading')
    current.resolve({ status: 'pending_review', can_register: false })
    await flushPromises()
    expect(stillLoading).toBe(true)
    expect(wrapper.text()).toContain('auth.passkeyRecovery.pendingHint')
  })

  it('cancels a pending registration when the auth session changes', async () => {
    const pending = deferred<unknown>()
    state.api.finishRecoveryPasskeyRegistration.mockReturnValueOnce(pending.promise)
    const wrapper = mountStatus()
    await flushPromises()
    await wrapper.get('.recovery-register-btn').trigger('click')
    await flushPromises()
    transitionAuthSessionScope('another-user')
    pending.resolve({ success: true })
    await flushPromises()
    expect(state.authStore.clearLocalSession).not.toHaveBeenCalled()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.get('.recovery-register-btn').attributes('disabled')).toBeUndefined()
  })

  it('prevents duplicate registration, refresh and device-name edits during a credential prompt', async () => {
    const pending = deferred<unknown>()
    state.webauthn.createWebAuthnCredential.mockReturnValueOnce(pending.promise)
    const wrapper = mountStatus()
    await flushPromises()
    await wrapper.get('.recovery-register-btn').trigger('click')
    await flushPromises()
    const inputDisabled = wrapper.get('#recovery-device-name').attributes('disabled') !== undefined
    const refresh = wrapper
      .findAll('button')
      .find((button) => button.text() === 'auth.passkeyRecovery.refreshAction')!
    const refreshDisabled = refresh.attributes('disabled') !== undefined
    await refresh.trigger('click')
    await wrapper.get('.recovery-register-btn').trigger('click')
    pending.resolve(new PublicKeyCredential())
    await flushPromises()
    expect(inputDisabled).toBe(true)
    expect(refreshDisabled).toBe(true)
    expect(state.api.getPasskeyRecoveryStatus).toHaveBeenCalledOnce()
    expect(state.api.beginRecoveryPasskeyRegistration).toHaveBeenCalledOnce()
    expect(state.api.finishRecoveryPasskeyRegistration).toHaveBeenCalledOnce()
  })

  it.each(['options', 'credential', 'verification'] as const)(
    'releases controls and supports retry after a current %s failure',
    async (phase) => {
      const service = {
        options: state.api.beginRecoveryPasskeyRegistration,
        credential: state.webauthn.createWebAuthnCredential,
        verification: state.api.finishRecoveryPasskeyRegistration,
      }[phase]
      service.mockRejectedValueOnce(new DOMException('Cancelled', 'NotAllowedError'))
      const wrapper = mountStatus()
      await flushPromises()
      await wrapper.get('.recovery-register-btn').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('auth.error.webauthnRegistrationFailed')
      expect(wrapper.get('#recovery-device-name').attributes('disabled')).toBeUndefined()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.authStore.clearLocalSession).not.toHaveBeenCalled()
      await wrapper.get('.recovery-register-btn').trigger('click')
      await flushPromises()
      expect(state.authStore.clearLocalSession).toHaveBeenCalledOnce()
      expect(wrapper.find('.field-error').exists()).toBe(false)
    }
  )

  it('does not let an old failure unlock or overwrite a new registration', async () => {
    const old = deferred<unknown>(),
      current = deferred<unknown>()
    state.api.finishRecoveryPasskeyRegistration
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise)
    const wrapper = mountStatus()
    await flushPromises()
    await wrapper.get('.recovery-register-btn').trigger('click')
    await flushPromises()
    state.route.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a002'
    await flushPromises()
    await wrapper.get('.recovery-register-btn').trigger('click')
    await flushPromises()
    old.reject(new Error('Old verification failed'))
    await flushPromises()
    const stayedBusy = wrapper.get('.recovery-register-btn').attributes('disabled') !== undefined
    const showedOldError = wrapper.find('.field-error').exists()
    current.resolve({ success: true })
    await flushPromises()
    expect(stayedBusy).toBe(true)
    expect(showedOldError).toBe(false)
    expect(state.authStore.clearLocalSession).toHaveBeenCalledOnce()
  })

  it('uses the captured device name and the same signal throughout one registration', async () => {
    const pending = deferred<unknown>()
    state.webauthn.createWebAuthnCredential.mockReturnValueOnce(pending.promise)
    const wrapper = mountStatus()
    await flushPromises()
    await wrapper.get('#recovery-device-name').setValue(' Original device ')
    await wrapper.get('.recovery-register-btn').trigger('click')
    await flushPromises()
    // Simulate an external update despite the disabled input.
    await wrapper.get('#recovery-device-name').setValue('Changed device')
    pending.resolve(new PublicKeyCredential())
    await flushPromises()
    const signal = state.api.beginRecoveryPasskeyRegistration.mock.calls[0]?.[1]?.signal
    expect(state.webauthn.createWebAuthnCredential).toHaveBeenCalledWith(
      { challenge: 'abc' },
      { signal }
    )
    expect(state.api.finishRecoveryPasskeyRegistration).toHaveBeenCalledWith(
      state.route.params.id,
      'ceremony-1',
      { id: 'credential-1' },
      'Original device',
      { signal }
    )
    expect(signal).toBeInstanceOf(AbortSignal)
  })
})
