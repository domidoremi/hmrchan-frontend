import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuthSessionController } from '../authSessionController'
import { ApiError, authService } from '@/api'
import type { UserResponse } from '@/api/authService'
import { clearAuthRuntimeSession, getAuthRuntimeSession } from '@/api/client/auth-runtime'

const mockRouterPush = vi.hoisted(() => vi.fn())
const mockSetStoredAuthSource = vi.hoisted(() => vi.fn())
const mockClearStoredAuthSource = vi.hoisted(() => vi.fn())
const mockReportClientEvent = vi.hoisted(() => vi.fn())

vi.mock('@/api', () => ({
  authService: {
    resolveSession: vi.fn(),
    getCurrentUser: vi.fn(),
  },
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

vi.mock('@/utils/authSource', () => ({
  setStoredAuthSource: mockSetStoredAuthSource,
  clearStoredAuthSource: mockClearStoredAuthSource,
}))

vi.mock('@/utils/clientReporter', () => ({
  reportClientEvent: mockReportClientEvent,
}))

function createUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    username: 'tester',
    email: 'tester@example.com',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...overrides,
  }
}

function createSessionSummary(overrides: Record<string, unknown> = {}) {
  return {
    authenticated: true as const,
    user: createUser(),
    session_expires_at: '2026-04-18T00:00:00.000Z',
    permission_version: 1,
    ...overrides,
  }
}

function createMeResponse(overrides: Record<string, unknown> = {}) {
  return {
    ...createUser({ auth_source: 'session' }),
    permission_version: 1,
    auth_source: 'session',
    identity_provider: 'local',
    linked_providers: ['local'],
    ...overrides,
  }
}

function createState() {
  return {
    user: ref<UserResponse | null>(null),
    runtimeAuthzCache: ref<{
      roles: string[]
      permissions: string[]
      version: string
      expiresAt: number
    } | null>(null),
    sessionExpiresAt: ref<string | null>(null),
    stepUpRequired: ref(false),
    isInitialized: ref(false),
  }
}

describe('createAuthSessionController', () => {
  const router = {
    push: mockRouterPush,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    clearAuthRuntimeSession()
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    clearAuthRuntimeSession()
  })

  it('establishes a session from a session summary and hydrates auth/me', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })

    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(
      createMeResponse({
        avatar_url: 'https://momichan.com/uploads/avatars/legacy-avatar.jpg',
      })
    )

    await controller.establishSession(createSessionSummary())

    expect(state.user.value).toEqual(expect.objectContaining({ email: 'tester@example.com' }))
    expect(state.user.value?.avatar_url).toBeUndefined()
    expect(state.runtimeAuthzCache.value).toEqual(
      expect.objectContaining({
        roles: [],
        permissions: [],
        version: '1',
      })
    )
    expect(state.sessionExpiresAt.value).toBe('2026-04-18T00:00:00.000Z')
    expect(state.stepUpRequired.value).toBe(false)
    expect(mockSetStoredAuthSource).toHaveBeenCalledWith('session')
  })

  it('invalidates private session state on establishment and clearing', async () => {
    const state = createState()
    const onSessionTransition = vi.fn()
    const controller = createAuthSessionController({ router, state, onSessionTransition })
    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(createMeResponse())

    await controller.establishSession(createSessionSummary())
    controller.clearSession()

    expect(onSessionTransition).toHaveBeenCalledTimes(2)
  })

  it('does not let stale auth hydration overwrite a newer principal', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })
    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(createMeResponse())
    await controller.establishSession(createSessionSummary())

    let resolveStaleHydration: ((value: ReturnType<typeof createMeResponse>) => void) | undefined
    vi.mocked(authService.getCurrentUser)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveStaleHydration = resolve
        })
      )
      .mockResolvedValueOnce(createMeResponse({ id: 'user-2', email: 'second@example.com' }))

    const staleHydration = controller.fetchCurrentUser(false)
    await Promise.resolve()
    await controller.establishSession(
      createSessionSummary({
        user: createUser({ id: 'user-2', email: 'second@example.com' }),
      })
    )
    resolveStaleHydration?.(createMeResponse())

    await expect(staleHydration).resolves.toEqual(
      expect.objectContaining({ id: 'user-2', email: 'second@example.com' })
    )
    expect(state.user.value).toEqual(
      expect.objectContaining({ id: 'user-2', email: 'second@example.com' })
    )
  })

  it('keeps the newer same-principal hydration when an older request finishes afterward', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })
    const getCurrentUser = vi.mocked(authService.getCurrentUser)
    getCurrentUser.mockResolvedValueOnce(createMeResponse())
    await controller.establishSession(createSessionSummary())

    const olderUser = createMeResponse({
      avatar_url: 'https://cdn.example.com/avatars/older.png',
      permission_version: 2,
    })
    const newerAvatar = 'https://cdn.example.com/avatars/newer.png'
    const newerUser = createMeResponse({
      avatar_url: newerAvatar,
      permission_version: 3,
    })
    const olderResponse = Promise.withResolvers<ReturnType<typeof createMeResponse>>()
    getCurrentUser.mockReturnValueOnce(olderResponse.promise).mockResolvedValueOnce(newerUser)

    const olderHydration = controller.fetchCurrentUser(false)

    try {
      await expect(controller.fetchCurrentUser(false)).resolves.toEqual(
        expect.objectContaining(newerUser)
      )
      expect(state.user.value?.avatar_url).toBe(newerAvatar)
      expect(state.runtimeAuthzCache.value?.version).toBe('3')
      expect(getAuthRuntimeSession()?.permissionVersion).toBe('3')

      olderResponse.resolve(olderUser)
      await expect.soft(olderHydration).resolves.toEqual(expect.objectContaining(newerUser))

      expect.soft(state.user.value?.avatar_url).toBe(newerAvatar)
      expect.soft(state.runtimeAuthzCache.value?.version).toBe('3')
      expect.soft(getAuthRuntimeSession()?.permissionVersion).toBe('3')
      expect(mockClearStoredAuthSource).not.toHaveBeenCalled()
    } finally {
      olderResponse.resolve(olderUser)
      await Promise.allSettled([olderHydration])
      controller.cleanup()
      getCurrentUser.mockReset()
    }
  })

  it.each(['ordinary error', '401'] as const)(
    'ignores an older same-principal hydration that rejects with %s after a newer request succeeds',
    async (failureKind) => {
      const state = createState()
      const controller = createAuthSessionController({ router, state })
      const getCurrentUser = vi.mocked(authService.getCurrentUser)
      getCurrentUser.mockResolvedValueOnce(createMeResponse())
      await controller.establishSession(createSessionSummary())

      const olderResponse = Promise.withResolvers<ReturnType<typeof createMeResponse>>()
      const newerAvatar = 'https://cdn.example.com/avatars/current.png'
      const newerUser = createMeResponse({ avatar_url: newerAvatar, permission_version: 3 })
      getCurrentUser.mockReturnValueOnce(olderResponse.promise).mockResolvedValueOnce(newerUser)
      const olderHydration = controller.fetchCurrentUser()
      const olderSignal = getCurrentUser.mock.calls[1]?.[0]?.signal
      const onOlderRejected = vi.fn()
      const olderSettled = olderHydration.catch(onOlderRejected)
      const newerHydration = controller.fetchCurrentUser()
      const newerSignal = getCurrentUser.mock.calls[2]?.[0]?.signal

      try {
        expect.soft(olderSignal?.aborted).toBe(true)
        expect.soft(newerSignal?.aborted).toBe(false)
        await expect(newerHydration).resolves.toEqual(expect.objectContaining(newerUser))

        olderResponse.reject(
          failureKind === '401'
            ? new ApiError('Old refresh unauthorized', 401)
            : new Error('Old refresh unavailable')
        )
        await expect.soft(olderSettled).resolves.toEqual(expect.objectContaining(newerUser))

        expect.soft(onOlderRejected).not.toHaveBeenCalled()
        expect.soft(state.user.value?.avatar_url).toBe(newerAvatar)
        expect.soft(state.runtimeAuthzCache.value?.version).toBe('3')
        expect.soft(getAuthRuntimeSession()?.permissionVersion).toBe('3')
        expect.soft(mockClearStoredAuthSource).not.toHaveBeenCalled()
        expect.soft(mockRouterPush).not.toHaveBeenCalled()
      } finally {
        olderResponse.resolve(createMeResponse())
        await Promise.allSettled([olderHydration, olderSettled, newerHydration])
        controller.cleanup()
        getCurrentUser.mockReset()
      }
    }
  )

  it('still cancels the pending second hydration when a third begins after the first settles', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })
    const getCurrentUser = vi.mocked(authService.getCurrentUser)
    getCurrentUser.mockResolvedValueOnce(createMeResponse())
    await controller.establishSession(createSessionSummary())
    const initialUser = state.user.value

    const firstResponse = Promise.withResolvers<ReturnType<typeof createMeResponse>>()
    const secondResponse = Promise.withResolvers<ReturnType<typeof createMeResponse>>()
    const latestUser = createMeResponse({
      avatar_url: 'https://cdn.example.com/avatars/latest.png',
      permission_version: 4,
    })
    getCurrentUser
      .mockReturnValueOnce(firstResponse.promise)
      .mockReturnValueOnce(secondResponse.promise)
      .mockResolvedValueOnce(latestUser)
    const firstHydration = controller.fetchCurrentUser(false)
    const secondHydration = controller.fetchCurrentUser(false)
    const secondSignal = getCurrentUser.mock.calls[2]?.[0]?.signal
    let latestHydration: Promise<UserResponse | null> | undefined

    try {
      firstResponse.resolve(createMeResponse({ permission_version: 2 }))
      await expect(firstHydration).resolves.toEqual(initialUser)
      expect.soft(secondSignal?.aborted).toBe(false)

      latestHydration = controller.fetchCurrentUser(false)
      expect.soft(secondSignal?.aborted).toBe(true)
      expect.soft(getCurrentUser.mock.calls[3]?.[0]?.signal?.aborted).toBe(false)
      await expect(latestHydration).resolves.toEqual(expect.objectContaining(latestUser))

      secondResponse.resolve(createMeResponse({ permission_version: 3 }))
      await expect.soft(secondHydration).resolves.toEqual(expect.objectContaining(latestUser))
      expect.soft(state.user.value).toEqual(expect.objectContaining(latestUser))
      expect.soft(state.runtimeAuthzCache.value?.version).toBe('4')
      expect.soft(getAuthRuntimeSession()?.permissionVersion).toBe('4')
    } finally {
      firstResponse.resolve(createMeResponse())
      secondResponse.resolve(createMeResponse())
      await Promise.allSettled([firstHydration, secondHydration, latestHydration])
      controller.cleanup()
      getCurrentUser.mockReset()
    }
  })

  it('returns false when a sensitive refresh is superseded while the replacement is still pending', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })
    const getCurrentUser = vi.mocked(authService.getCurrentUser)
    getCurrentUser.mockResolvedValueOnce(createMeResponse())
    await controller.establishSession(createSessionSummary())

    const sensitiveResponse = Promise.withResolvers<ReturnType<typeof createMeResponse>>()
    const currentResponse = Promise.withResolvers<ReturnType<typeof createMeResponse>>()
    const currentUser = createMeResponse({ permission_version: 2 })
    const refreshedUser = createMeResponse({ permission_version: 3 })
    getCurrentUser
      .mockReturnValueOnce(sensitiveResponse.promise)
      .mockReturnValueOnce(currentResponse.promise)
      .mockResolvedValueOnce(refreshedUser)
    const sensitiveCheck = controller.ensureFreshAuthz('sensitive')
    const sensitiveSignal = getCurrentUser.mock.calls[1]?.[0]?.signal
    const currentHydration = controller.fetchCurrentUser()
    const currentSignal = getCurrentUser.mock.calls[2]?.[0]?.signal
    let currentSensitiveCheck: Promise<boolean> | undefined

    try {
      expect.soft(sensitiveSignal?.aborted).toBe(true)
      expect.soft(currentSignal?.aborted).toBe(false)
      sensitiveResponse.reject(new DOMException('Superseded', 'AbortError'))
      await expect(sensitiveCheck).resolves.toBe(false)
      expect(state.runtimeAuthzCache.value?.version).toBe('1')

      currentResponse.resolve(currentUser)
      await expect(currentHydration).resolves.toEqual(expect.objectContaining(currentUser))
      currentSensitiveCheck = controller.ensureFreshAuthz('sensitive')
      await expect(currentSensitiveCheck).resolves.toBe(true)
      expect(state.runtimeAuthzCache.value?.version).toBe('3')
      expect(getAuthRuntimeSession()?.permissionVersion).toBe('3')
    } finally {
      sensitiveResponse.resolve(createMeResponse())
      currentResponse.resolve(currentUser)
      await Promise.allSettled([sensitiveCheck, currentHydration, currentSensitiveCheck])
      controller.cleanup()
      getCurrentUser.mockReset()
    }
  })

  it.each([
    { failureKind: 'ordinary error', clearOnAuthError: true, clearsSession: false },
    { failureKind: '401', clearOnAuthError: true, clearsSession: true },
    { failureKind: '401', clearOnAuthError: false, clearsSession: false },
  ] as const)(
    'preserves current $failureKind handling with clearOnAuthError=$clearOnAuthError',
    async ({ failureKind, clearOnAuthError, clearsSession }) => {
      const state = createState()
      const controller = createAuthSessionController({ router, state })
      const getCurrentUser = vi.mocked(authService.getCurrentUser)
      getCurrentUser.mockResolvedValueOnce(createMeResponse())
      await controller.establishSession(createSessionSummary())
      const currentUser = state.user.value
      const currentAuthzCache = state.runtimeAuthzCache.value
      const currentSession = getAuthRuntimeSession()
      const failure =
        failureKind === '401'
          ? new ApiError('Current refresh unauthorized', 401)
          : new Error('Current refresh unavailable')
      getCurrentUser.mockRejectedValueOnce(failure)

      try {
        const [hydration] = await Promise.allSettled([
          controller.fetchCurrentUser(clearOnAuthError),
        ])
        expect(hydration.status).toBe(clearsSession ? 'fulfilled' : 'rejected')
        expect('value' in hydration ? hydration.value : undefined).toBe(
          clearsSession ? null : undefined
        )
        expect('reason' in hydration ? hydration.reason : undefined).toBe(
          clearsSession ? undefined : failure
        )
        expect(state.user.value).toEqual(clearsSession ? null : currentUser)
        expect(state.runtimeAuthzCache.value).toEqual(clearsSession ? null : currentAuthzCache)
        expect(getAuthRuntimeSession()).toEqual(clearsSession ? null : currentSession)
        expect(mockClearStoredAuthSource).toHaveBeenCalledTimes(clearsSession ? 1 : 0)
      } finally {
        controller.cleanup()
        getCurrentUser.mockReset()
      }
    }
  )

  it('recovers authorization roles from the session-summary user fallback', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })

    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(createMeResponse())

    await controller.establishSession(
      createSessionSummary({
        permissions: ['profile.read'],
        user: createUser({
          roles: ['moderator'],
        }),
      })
    )

    expect(state.runtimeAuthzCache.value).toEqual(
      expect.objectContaining({
        roles: ['moderator'],
        permissions: ['profile.read'],
      })
    )
  })

  it('clears session state and navigates back to login when requested', () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })

    state.user.value = createUser()
    state.runtimeAuthzCache.value = {
      roles: ['member'],
      permissions: [],
      version: '1',
      expiresAt: Date.now() + 60000,
    }
    state.sessionExpiresAt.value = '2026-04-18T00:00:00.000Z'
    state.stepUpRequired.value = true

    controller.clearSession({ navigateToLogin: true })

    expect(state.user.value).toBeNull()
    expect(state.runtimeAuthzCache.value).toBeNull()
    expect(state.sessionExpiresAt.value).toBeNull()
    expect(state.stepUpRequired.value).toBe(false)
    expect(mockClearStoredAuthSource).toHaveBeenCalledTimes(1)
    expect(router.push).toHaveBeenCalledWith('/login')
  })

  it('uses session:resolve when runtime state is missing', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })

    vi.mocked(authService.resolveSession).mockResolvedValueOnce(createSessionSummary())
    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(createMeResponse())

    const result = await controller.fetchCurrentUser()

    expect(authService.resolveSession).toHaveBeenCalledTimes(1)
    expect(authService.getCurrentUser).toHaveBeenCalledTimes(1)
    expect(result).toEqual(expect.objectContaining({ email: 'tester@example.com' }))
  })

  it('clears auth state when session:resolve returns unauthenticated', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })

    state.user.value = createUser()
    state.runtimeAuthzCache.value = {
      roles: ['member'],
      permissions: [],
      version: '1',
      expiresAt: Date.now() + 60000,
    }

    vi.mocked(authService.resolveSession).mockResolvedValueOnce({ authenticated: false })

    const result = await controller.fetchCurrentUser()

    expect(result).toBeNull()
    expect(state.user.value).toBeNull()
    expect(state.runtimeAuthzCache.value).toBeNull()
  })

  it('reuses a fresh authenticated snapshot and refreshes user data for sensitive routes', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })

    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(createMeResponse())
    await controller.establishSession(createSessionSummary())

    vi.clearAllMocks()

    await expect(controller.ensureFreshAuthz('authenticated')).resolves.toBe(true)
    expect(authService.getCurrentUser).not.toHaveBeenCalled()

    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(
      createMeResponse({
        permission_version: 2,
      })
    )

    await expect(controller.ensureFreshAuthz('sensitive')).resolves.toBe(true)
    expect(authService.getCurrentUser).toHaveBeenCalledWith(
      expect.objectContaining({
        securityPolicy: 'sensitive',
        skipAuthLogoutOnUnauthorized: true,
        skipErrorToast: true,
      })
    )
    expect(state.runtimeAuthzCache.value?.version).toBe('2')
    expect(state.runtimeAuthzCache.value?.expiresAt).toBeLessThanOrEqual(Date.now())
  })

  it('bootstraps the session during init and marks auth initialized', async () => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })

    vi.mocked(authService.resolveSession).mockResolvedValueOnce(createSessionSummary())
    vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(createMeResponse())

    await controller.ensureAuthInitialized()

    expect(authService.resolveSession).toHaveBeenCalledTimes(1)
    expect(authService.getCurrentUser).toHaveBeenCalledTimes(1)
    expect(state.user.value).toEqual(expect.objectContaining({ email: 'tester@example.com' }))
    expect(state.isInitialized.value).toBe(true)
  })

  it.each([0, 408, 500, 599])(
    'keeps initialization open after session status %i',
    async (status) => {
      const state = createState()
      const controller = createAuthSessionController({ router, state })
      vi.mocked(authService.resolveSession).mockRejectedValueOnce(
        new ApiError('Unavailable', status)
      )

      await controller.ensureAuthInitialized()

      expect(state.isInitialized.value).toBe(false)
      expect(state.user.value).toBeNull()
      expect(authService.getCurrentUser).not.toHaveBeenCalled()
    }
  )

  it.each([false, 401, 429] as const)('does not recheck on reconnect after %s', async (result) => {
    const state = createState()
    const controller = createAuthSessionController({ router, state })
    const stopListening = controller.setupAuthListener()
    const resolveSession = vi.mocked(authService.resolveSession)
    if (result === false) resolveSession.mockResolvedValueOnce({ authenticated: false })
    else resolveSession.mockRejectedValueOnce(new ApiError('Session not restored', result))
    resolveSession.mockResolvedValueOnce({ authenticated: false })

    try {
      await controller.ensureAuthInitialized()
      expect(state.isInitialized.value).toBe(result !== 429)
      window.dispatchEvent(new Event('online'))
      expect(resolveSession).toHaveBeenCalledOnce()
      expect(state.user.value).toBeNull()

      await controller.ensureAuthInitialized()
      expect(resolveSession).toHaveBeenCalledTimes(result === 429 ? 2 : 1)
      expect(state.isInitialized.value).toBe(true)
    } finally {
      stopListening()
      controller.cleanup()
      resolveSession.mockReset()
    }
  })

  it.each(['during', 'after'] as const)(
    'shares one retry with a protected caller when online fires %s the first failure',
    async (reconnectTiming) => {
      const state = createState()
      const controller = createAuthSessionController({ router, state })
      const stopListening = controller.setupAuthListener()
      const resolveSession = vi.mocked(authService.resolveSession)
      let failFirst!: (reason: unknown) => void
      let finishRetry!: (value: ReturnType<typeof createSessionSummary>) => void
      resolveSession
        .mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            failFirst = reject
          })
        )
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishRetry = resolve
          })
        )
      vi.mocked(authService.getCurrentUser).mockResolvedValueOnce(createMeResponse())

      try {
        const first = controller.ensureAuthInitialized()
        await vi.waitFor(() => expect(resolveSession).toHaveBeenCalledOnce())
        if (reconnectTiming === 'during') {
          window.dispatchEvent(new Event('online'))
          window.dispatchEvent(new Event('online'))
        }
        expect(resolveSession).toHaveBeenCalledOnce()

        failFirst(new ApiError('Disconnected', 0))
        if (reconnectTiming === 'after') {
          await first
          window.dispatchEvent(new Event('online'))
        }

        await vi.waitFor(() => expect(resolveSession).toHaveBeenCalledTimes(2))
        const protectedCaller = controller.ensureAuthInitialized()
        expect(state.isInitialized.value).toBe(false)
        finishRetry(createSessionSummary())
        await Promise.all([first, protectedCaller])

        expect(resolveSession).toHaveBeenCalledTimes(2)
        expect(resolveSession).toHaveBeenLastCalledWith({ signal: expect.any(AbortSignal) })
        expect(state.isInitialized.value).toBe(true)
        expect(state.user.value?.id).toBe('user-1')
      } finally {
        stopListening()
        controller.cleanup()
        resolveSession.mockReset()
        vi.mocked(authService.getCurrentUser).mockReset()
      }
    }
  )

  it('bounds a stalled session check at 30 seconds without accepting late success', async () => {
    vi.useFakeTimers()
    const state = createState()
    const controller = createAuthSessionController({ router, state })
    const resolveSession = vi.mocked(authService.resolveSession)
    let finishStalled!: (value: ReturnType<typeof createSessionSummary>) => void
    resolveSession.mockReturnValueOnce(
      new Promise((resolve) => {
        finishStalled = resolve
      })
    )

    try {
      const check = controller.ensureAuthInitialized()
      await vi.advanceTimersByTimeAsync(29_999)
      const signal = resolveSession.mock.calls[0]?.[0]?.signal
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal?.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      expect(signal?.aborted).toBe(true)
      await check
      expect(state.isInitialized.value).toBe(false)

      finishStalled(createSessionSummary())
      await vi.advanceTimersByTimeAsync(0)
      expect(state.user.value).toBeNull()
      expect(state.isInitialized.value).toBe(false)
      expect(authService.getCurrentUser).not.toHaveBeenCalled()
    } finally {
      controller.cleanup()
      resolveSession.mockReset()
      vi.useRealTimers()
    }
  })

  it('preserves the protected redirect when auth:logout fires for an auth failure', async () => {
    const state = createState()
    state.user.value = createUser()
    state.runtimeAuthzCache.value = {
      roles: ['member'],
      permissions: [],
      version: '1',
      expiresAt: Date.now() + 60000,
    }
    const controller = createAuthSessionController({ router, state })
    const cleanup = controller.setupAuthListener()

    window.history.replaceState({}, '', '/favorites?tab=recent')
    window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason: 'auth_failed' } }))
    await Promise.resolve()

    expect(state.user.value).toBeNull()
    expect(state.runtimeAuthzCache.value).toBeNull()
    expect(router.push).toHaveBeenCalledWith('/login?redirect=%2Ffavorites%3Ftab%3Drecent')

    cleanup()
    controller.cleanup()
  })

  it('invalidates authz on permissions version drift and risk-mode degrade', () => {
    const state = createState()
    state.user.value = createUser()
    state.runtimeAuthzCache.value = {
      roles: ['member'],
      permissions: [],
      version: '1',
      expiresAt: Date.now() + 60000,
    }
    const controller = createAuthSessionController({ router, state })
    const cleanup = controller.setupAuthListener()

    window.dispatchEvent(new CustomEvent('authz:version-changed', { detail: { version: '2' } }))
    expect(state.runtimeAuthzCache.value).toBeNull()

    state.runtimeAuthzCache.value = {
      roles: ['member'],
      permissions: [],
      version: '2',
      expiresAt: Date.now() + 60000,
    }
    window.dispatchEvent(new CustomEvent('security:risk-mode-changed'))
    expect(state.runtimeAuthzCache.value).toBeNull()
    expect(state.stepUpRequired.value).toBe(true)

    cleanup()
    controller.cleanup()
  })

  it('clears step-up state when risk mode returns to normal', () => {
    const state = createState()
    state.user.value = createUser()
    state.runtimeAuthzCache.value = {
      roles: ['member'],
      permissions: [],
      version: '1',
      expiresAt: Date.now() + 60000,
    }
    state.stepUpRequired.value = true
    const controller = createAuthSessionController({ router, state })
    const cleanup = controller.setupAuthListener()

    window.dispatchEvent(
      new CustomEvent('security:risk-mode-changed', { detail: { riskMode: 'normal' } })
    )

    expect(state.stepUpRequired.value).toBe(false)
    expect(state.runtimeAuthzCache.value).toEqual(
      expect.objectContaining({
        version: '1',
      })
    )

    cleanup()
    controller.cleanup()
  })
})
