import type { Ref } from 'vue'
import { authService, ApiError, type AuthResponse, type MeResponse, type UserResponse } from '@/api'
import { REQUEST_TIMEOUT } from '@/api/client/transport'
import {
  clearAuthRuntimeSession,
  establishAuthRuntimeSession,
  getAuthRuntimeSession,
  touchAuthzCheck,
  updateRuntimePermissionVersion,
} from '@/api/client/auth-runtime'
import { clearStoredAuthSource, setStoredAuthSource } from '@/utils/authSource'
import { normalizeAvatarUrl } from '@/utils/avatarUrl'
import { reportClientEvent } from '@/utils/clientReporter'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
  transitionAuthSessionScope,
} from './authSessionScope'

const DEFAULT_AUTHZ_TTL_MS = 60 * 1000

interface RouterLike {
  push: (to: string) => unknown
}

interface RuntimeAuthzCache {
  roles: string[]
  permissions: string[]
  version: string
  expiresAt: number
}

interface AuthSessionState {
  user: Ref<UserResponse | null>
  runtimeAuthzCache: Ref<RuntimeAuthzCache | null>
  sessionExpiresAt: Ref<string | null>
  stepUpRequired: Ref<boolean>
  isInitialized: Ref<boolean>
}

type SessionCheckResult = { hydration: Promise<void> } | { error: unknown } | undefined

function isRetryableSessionStatus(status: number | undefined): boolean {
  return status === 0 || status === 408 || (status !== undefined && status >= 500 && status <= 599)
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : error instanceof Error && error.name === 'AbortError'
}

function isAuthBoundaryPath(path: string): boolean {
  return (
    path === '/login' ||
    path === '/register' ||
    path === '/forgot-password' ||
    path === '/reset-password' ||
    path === '/verify-email' ||
    path === '/auth/callback' ||
    path === '/auth/passkeys/recovery' ||
    path.startsWith('/auth/passkeys/recovery/')
  )
}

function getCurrentLocationPath(): string {
  if (typeof window === 'undefined') {
    return '/'
  }

  return `${window.location.pathname}${window.location.search}${window.location.hash}` || '/'
}

function buildRuntimeAuthzCache(
  user: UserResponse | null,
  securityLevel: 'authenticated' | 'sensitive' = 'authenticated'
): RuntimeAuthzCache | null {
  const runtimeSession = getAuthRuntimeSession()
  if (!runtimeSession) return null

  return {
    roles: runtimeSession.roles.length > 0 ? runtimeSession.roles : user?.is_admin ? ['admin'] : [],
    permissions: runtimeSession.permissions,
    version: runtimeSession.permissionVersion,
    expiresAt: securityLevel === 'sensitive' ? Date.now() : Date.now() + DEFAULT_AUTHZ_TTL_MS,
  }
}

function normalizeUserSnapshot(user: UserResponse): UserResponse {
  const { avatar_url, ...snapshot } = user
  const normalizedAvatar = normalizeAvatarUrl(avatar_url)
  return {
    ...snapshot,
    ...(normalizedAvatar == null ? {} : { avatar_url: normalizedAvatar }),
  }
}

export function createAuthSessionController(options: {
  canRestoreSession?: () => boolean
  onSessionTransition?: () => void
  router: RouterLike
  state: AuthSessionState
}) {
  const { router, state } = options
  let hydrationController: AbortController | null = null
  let pendingCheck: {
    controller: AbortController
    promise: Promise<SessionCheckResult>
    retryAfterReconnect: boolean
  } | null = null
  let retryOnReconnect = false
  let reconnectHandler: (() => void) | null = null
  let authLogoutHandler: ((to?: Event) => void) | null = null
  let authzVersionHandler: ((to?: Event) => void) | null = null
  let riskModeHandler: ((to?: Event) => void) | null = null

  function transitionSession(principalId: string | null): void {
    transitionAuthSessionScope(principalId)
    options.onSessionTransition?.()
  }

  function syncAuthSource(user?: UserResponse | null): void {
    if (user?.auth_source) {
      setStoredAuthSource(user.auth_source)
      return
    }

    setStoredAuthSource('session')
  }

  function updateStateFromRuntimeSession(
    securityLevel: 'authenticated' | 'sensitive' = 'authenticated'
  ): void {
    state.runtimeAuthzCache.value = buildRuntimeAuthzCache(state.user.value, securityLevel)
    state.sessionExpiresAt.value = getAuthRuntimeSession()?.sessionExpiresAt ?? null
  }

  function applyCurrentUser(
    user: MeResponse | UserResponse,
    options: {
      securityLevel?: 'authenticated' | 'sensitive'
      skipSessionTransition?: boolean
      stepUpRequired?: boolean
    } = {}
  ): void {
    if (!options.skipSessionTransition && state.user.value?.id !== user.id) {
      transitionSession(user.id)
    }
    state.user.value = normalizeUserSnapshot(user)
    updateStateFromRuntimeSession(options.securityLevel)
    state.stepUpRequired.value = options.stepUpRequired ?? state.stepUpRequired.value
    syncAuthSource(state.user.value)
    touchAuthzCheck()
  }

  function invalidateAuthz(reason?: string): void {
    state.runtimeAuthzCache.value = null
    if (reason) {
      reportClientEvent(
        'authz.invalidated',
        { reason },
        {
          category: 'security',
          requiresAnalyticsConsent: false,
          severity: 'warn',
        }
      )
    }
  }

  function cancelSessionCheck(): void {
    const check = pendingCheck
    pendingCheck = null
    check?.controller.abort()
  }

  function finishSessionCheck(): void {
    retryOnReconnect = false
    state.isInitialized.value = true
  }

  function clearSession(options: { navigateToLogin?: boolean } = {}): void {
    cancelSessionCheck()
    transitionSession(null)
    state.user.value = null
    state.runtimeAuthzCache.value = null
    state.sessionExpiresAt.value = null
    state.stepUpRequired.value = false
    clearStoredAuthSource()
    clearAuthRuntimeSession()
    finishSessionCheck()

    if (options.navigateToLogin) {
      router.push('/login')
    }
  }

  function navigateToLoginWithRedirect(redirectTo: string): void {
    const normalizedRedirect = redirectTo.trim() || '/'
    router.push(`/login?redirect=${encodeURIComponent(normalizedRedirect)}`)
  }

  async function hydrateCurrentUser(
    options: {
      clearOnAuthError?: boolean
      securityLevel?: 'authenticated' | 'sensitive'
      skipErrorToast?: boolean
    } = {}
  ): Promise<UserResponse | null> {
    const {
      clearOnAuthError = true,
      securityLevel = 'authenticated',
      skipErrorToast = true,
    } = options
    hydrationController?.abort()
    const controller = new AbortController()
    hydrationController = controller
    const activePrincipalId = state.user.value?.id ?? null
    const operation = activePrincipalId ? createAuthSessionOperation(activePrincipalId) : null
    const signal = operation
      ? AbortSignal.any([controller.signal, operation.signal])
      : controller.signal

    try {
      const me = await authService.getCurrentUser({
        signal,
        securityPolicy: securityLevel === 'sensitive' ? 'sensitive' : 'default',
        skipAuthLogoutOnUnauthorized: securityLevel === 'sensitive',
        skipErrorToast,
      })

      if (signal.aborted || (operation && !operation.isCurrent())) {
        return null
      }

      updateRuntimePermissionVersion(me.permission_version)
      applyCurrentUser(me, {
        securityLevel,
      })
      return state.user.value
    } catch (error) {
      if (signal.aborted || (operation && !operation.isCurrent())) {
        return null
      }
      if (clearOnAuthError && error instanceof ApiError && error.status === 401) {
        clearSession()
        return null
      }

      if (isAbortError(error)) {
        return null
      }

      throw error
    } finally {
      if (hydrationController === controller) hydrationController = null
      operation?.dispose()
    }
  }

  async function establishSession(response: AuthResponse) {
    cancelSessionCheck()
    transitionSession(response.user.id)
    establishAuthRuntimeSession({
      ...(response.permission_version === undefined
        ? {}
        : { permission_version: response.permission_version }),
      permissions: response.permissions,
      roles: response.roles ?? response.user.roles,
      ...(response.session_expires_at === undefined
        ? {}
        : { session_expires_at: response.session_expires_at }),
      user: response.user,
    })

    applyCurrentUser(
      {
        ...response.user,
        auth_source: response.user.auth_source ?? 'session',
      },
      {
        securityLevel: 'authenticated',
        skipSessionTransition: true,
        stepUpRequired: false,
      }
    )
    finishSessionCheck()

    try {
      await hydrateCurrentUser({
        clearOnAuthError: false,
        securityLevel: 'authenticated',
        skipErrorToast: true,
      })
    } catch {
      // Keep the session summary as the fallback user snapshot.
    }
  }

  async function resolveSessionCheck(controller: AbortController): Promise<SessionCheckResult> {
    const snapshot = captureAuthSessionSnapshot()
    const { signal } = controller
    const isCurrent = () =>
      pendingCheck?.controller === controller && isAuthSessionSnapshotCurrent(snapshot)
    // Bound the whole check, including request signing and transport queueing.
    const timeout = setTimeout(
      () => controller.abort(new ApiError('Session check timed out', 408)),
      REQUEST_TIMEOUT
    )

    try {
      const result = await new Promise<Awaited<ReturnType<typeof authService.resolveSession>>>(
        (resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          void authService.resolveSession({ signal }).then(resolve, reject)
        }
      )
      if (!isCurrent() || signal.aborted) return undefined

      if (result?.authenticated === true && result.user?.id) {
        pendingCheck = null
        // The summary is sufficient for routing; details can finish after the page renders.
        return { hydration: establishSession(result) }
      }
      if (result?.authenticated !== false) throw new Error('Invalid session summary')
      pendingCheck = null
      clearSession()
    } catch (error) {
      if (!isCurrent() || isAbortError(error)) return undefined
      const status = error instanceof ApiError ? error.status : undefined
      if (status === 401) {
        pendingCheck = null
        clearSession()
        return { error }
      }

      retryOnReconnect = isRetryableSessionStatus(status)
      state.isInitialized.value = false
      reportClientEvent(
        'auth.session.bootstrap_failed',
        { status },
        {
          category: 'security',
          requiresAnalyticsConsent: false,
          severity: 'warn',
        }
      )
      return { error }
    } finally {
      clearTimeout(timeout)
    }

    return undefined
  }

  function checkSession(): Promise<SessionCheckResult> {
    if (pendingCheck) return pendingCheck.promise
    if (options.canRestoreSession?.() === false) return Promise.resolve(undefined)

    const controller = new AbortController()
    const promise = resolveSessionCheck(controller).then((result) => {
      if (pendingCheck?.controller !== controller) return result
      const { retryAfterReconnect } = pendingCheck
      pendingCheck = null

      // A reconnect can arrive before the failed request observes the old connection loss.
      if (
        retryAfterReconnect &&
        retryOnReconnect &&
        !isAuthBoundaryPath(window.location.pathname)
      ) {
        return checkSession()
      }
      return result
    })
    pendingCheck = { controller, promise, retryAfterReconnect: false }
    return promise
  }

  async function ensureAuthInitialized(): Promise<void> {
    if (!state.isInitialized.value) await checkSession()
  }

  async function fetchCurrentUser(clearOnAuthError = true): Promise<UserResponse | null> {
    if (!getAuthRuntimeSession()) {
      const result = await checkSession()
      if (result && 'error' in result) throw result.error
      if (result) await result.hydration
      return state.user.value
    }

    const refreshedUser = await hydrateCurrentUser({
      clearOnAuthError,
      securityLevel: 'authenticated',
      skipErrorToast: true,
    })
    return refreshedUser ?? state.user.value
  }

  async function ensureFreshAuthz(
    securityLevel: 'authenticated' | 'sensitive' = 'authenticated'
  ): Promise<boolean> {
    if (!state.user.value) return false

    const snapshot = state.runtimeAuthzCache.value
    if (securityLevel === 'authenticated' && snapshot && snapshot.expiresAt > Date.now()) {
      return true
    }

    const refreshedUser = await hydrateCurrentUser({
      clearOnAuthError: true,
      securityLevel,
      skipErrorToast: true,
    })
    return Boolean(refreshedUser)
  }

  function setupAuthListener(): () => void {
    if (reconnectHandler) {
      window.removeEventListener('online', reconnectHandler)
    }
    if (authLogoutHandler) {
      window.removeEventListener('auth:logout', authLogoutHandler)
    }
    if (authzVersionHandler) {
      window.removeEventListener('authz:version-changed', authzVersionHandler)
    }
    if (riskModeHandler) {
      window.removeEventListener('security:risk-mode-changed', riskModeHandler)
    }

    reconnectHandler = () => {
      if (state.isInitialized.value || isAuthBoundaryPath(window.location.pathname)) return
      if (pendingCheck) {
        pendingCheck.retryAfterReconnect = true
      } else if (retryOnReconnect) {
        void ensureAuthInitialized()
      }
    }

    authLogoutHandler = (event?: Event) => {
      const detail = (event as CustomEvent<{ reason?: string }> | undefined)?.detail
      const reason = detail?.reason
      const redirectTo = getCurrentLocationPath()
      const shouldPreserveRedirect =
        reason === 'auth_failed' &&
        typeof window !== 'undefined' &&
        !isAuthBoundaryPath(window.location.pathname)

      clearSession()

      if (shouldPreserveRedirect) {
        navigateToLoginWithRedirect(redirectTo)
        return
      }

      router.push('/login')
    }

    authzVersionHandler = (event?: Event) => {
      const version =
        (event as CustomEvent<{ version?: string }> | undefined)?.detail?.version?.trim() ?? ''
      if (!version || !state.runtimeAuthzCache.value) return
      if (state.runtimeAuthzCache.value.version === version) return

      invalidateAuthz('permissions-version-changed')
    }

    riskModeHandler = (event?: Event) => {
      const riskMode =
        (event as CustomEvent<{ riskMode?: string }> | undefined)?.detail?.riskMode ?? 'degraded'
      if (riskMode !== 'degraded') {
        state.stepUpRequired.value = false
        return
      }

      state.stepUpRequired.value = true
      invalidateAuthz('risk-mode-degraded')
    }

    window.addEventListener('online', reconnectHandler)
    window.addEventListener('auth:logout', authLogoutHandler)
    window.addEventListener('authz:version-changed', authzVersionHandler)
    window.addEventListener('security:risk-mode-changed', riskModeHandler)

    return () => {
      if (reconnectHandler) {
        window.removeEventListener('online', reconnectHandler)
        reconnectHandler = null
      }
      if (authLogoutHandler) {
        window.removeEventListener('auth:logout', authLogoutHandler)
        authLogoutHandler = null
      }
      if (authzVersionHandler) {
        window.removeEventListener('authz:version-changed', authzVersionHandler)
        authzVersionHandler = null
      }
      if (riskModeHandler) {
        window.removeEventListener('security:risk-mode-changed', riskModeHandler)
        riskModeHandler = null
      }
    }
  }

  function startHeartbeat() {
    // Intentionally disabled in BFF-first mode.
  }

  function stopHeartbeat() {
    // Intentionally disabled in BFF-first mode.
  }

  function cleanup() {
    cancelSessionCheck()
    stopHeartbeat()
  }

  return {
    cancelSessionCheck,
    clearSession,
    cleanup,
    ensureAuthInitialized,
    ensureFreshAuthz,
    establishSession,
    fetchCurrentUser,
    initAuth: ensureAuthInitialized,
    invalidateAuthz,
    setupAuthListener,
    startHeartbeat,
    stopHeartbeat,
  }
}
