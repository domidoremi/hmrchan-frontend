import i18nInstance from '@/i18n'
import { authService, ApiError, type VerificationTokenResponse } from './authService'
import { closeVerificationDialog, openVerificationDialog } from './verificationState'
import { reportClientError, reportClientEvent } from '@/utils/clientReporter'

export { verificationDialogState } from './verificationState'

export type VerificationAction =
  | 'delete_account'
  | 'change_email'
  | 'change_password'
  | 'update_security_settings'
  | 'export_data'
  | 'revoke_sessions'
  | 'delete_content'
  | 'manage_api_keys'
  | 'admin_operation'
  | (string & {})

export interface VerificationRequest {
  action: VerificationAction
  resourceId?: string
  title?: string
  description?: string
  confirmLabel?: string
}

export interface VerificationOptions extends VerificationRequest {
  forceRefresh?: boolean
  password?: string
  signal?: AbortSignal | null | undefined
}

export interface VerificationResolution {
  verificationToken: string
  expiresIn?: number
  action: VerificationAction
  resourceId?: string
  stepUpRequired?: boolean
  currentDeviceTrusted?: boolean
}

const DEFAULT_TOKEN_TTL_SECONDS = 300

const verificationWaiters = new Set<(value: VerificationResolution | null) => void>()

const verificationTokenCache = new Map<string, { token: string; expiresAt: number }>()

function buildCacheKey(action: VerificationAction, resourceId?: string): string {
  return `${action}:${resourceId ?? ''}`
}

function clearExpiredVerificationToken(action: VerificationAction, resourceId?: string) {
  const cacheKey = buildCacheKey(action, resourceId)
  const cached = verificationTokenCache.get(cacheKey)
  if (cached && cached.expiresAt <= Date.now()) {
    verificationTokenCache.delete(cacheKey)
  }
}

function cacheVerificationToken(result: VerificationResolution) {
  const expiresIn = result.expiresIn ?? DEFAULT_TOKEN_TTL_SECONDS
  verificationTokenCache.set(buildCacheKey(result.action, result.resourceId), {
    token: result.verificationToken,
    expiresAt: Date.now() + expiresIn * 1000,
  })
}

function normalizeVerificationResponse(
  response: VerificationTokenResponse,
  request: Pick<VerificationRequest, 'action' | 'resourceId'>
): VerificationResolution {
  const verificationToken = response.verification_token?.trim()

  if (!verificationToken || response.verified === false) {
    throw createVerificationFailedError(request.action, request.resourceId)
  }

  return {
    verificationToken,
    ...(response.expires_in === undefined ? {} : { expiresIn: response.expires_in }),
    action: request.action,
    ...(request.resourceId === undefined ? {} : { resourceId: request.resourceId }),
    ...(response.step_up_required === undefined
      ? {}
      : { stepUpRequired: response.step_up_required }),
    ...(response.current_device_trusted === undefined
      ? {}
      : { currentDeviceTrusted: response.current_device_trusted }),
  }
}

function settleVerificationRequests(result: VerificationResolution | null) {
  for (const settle of verificationWaiters) {
    settle(result)
  }
  closeVerificationDialog()
}

function createVerificationFailedError(action: VerificationAction, resourceId?: string) {
  const { t } = i18nInstance.global
  return new ApiError(t('auth.stepUp.invalidPassword'), 401, 'VERIFICATION_FAILED', {
    action,
    resource_id: resourceId,
  })
}

export function isUnauthenticatedVerificationError(error: ApiError): boolean {
  const rawMessage =
    typeof error.details?.['rawMessage'] === 'string' ? error.details['rawMessage'] : error.message
  const normalized = rawMessage.trim().toLowerCase()

  return (
    error.code === 'UNAUTHENTICATED' ||
    error.code === 'NOT_AUTHENTICATED' ||
    normalized.includes('not authenticated') ||
    normalized.includes('please login') ||
    normalized.includes('请先登录') ||
    normalized.includes('請先登入') ||
    normalized.includes('認証が必要です')
  )
}

async function verifyWithPassword(
  action: VerificationAction,
  password: string,
  resourceId?: string,
  signal?: AbortSignal | null
): Promise<VerificationResolution> {
  try {
    const response = await authService.verifyIdentity(password, action, resourceId, {
      skipErrorToast: true,
      ...(signal === undefined ? {} : { signal }),
    })
    signal?.throwIfAborted()
    const result = normalizeVerificationResponse(response, {
      action,
      ...(resourceId === undefined ? {} : { resourceId }),
    })
    cacheVerificationToken(result)
    reportClientEvent('verification.password_verified', {
      action,
      hasResourceId: Boolean(resourceId),
    })
    return result
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof ApiError && error.status === 401) {
      if (isUnauthenticatedVerificationError(error)) {
        throw error
      }
      reportClientError(
        'verification.password_rejected',
        error,
        { action, hasResourceId: Boolean(resourceId) },
        { severity: 'warn' }
      )
      throw createVerificationFailedError(action, resourceId)
    }
    reportClientError(
      'verification.password_failed',
      error,
      { action, hasResourceId: Boolean(resourceId) },
      { severity: 'warn' }
    )
    throw error
  }
}

export function getCachedVerificationToken(
  action: VerificationAction,
  resourceId?: string
): string | null {
  clearExpiredVerificationToken(action, resourceId)
  return verificationTokenCache.get(buildCacheKey(action, resourceId))?.token ?? null
}

export function clearVerificationToken(action?: VerificationAction, resourceId?: string) {
  if (!action) {
    verificationTokenCache.clear()
    return
  }

  verificationTokenCache.delete(buildCacheKey(action, resourceId))
}

export async function ensureVerificationToken(
  action: VerificationAction,
  options: Omit<VerificationOptions, 'action'> = {}
): Promise<string> {
  options.signal?.throwIfAborted()
  if (!options.forceRefresh) {
    const cachedToken = getCachedVerificationToken(action, options.resourceId)
    if (cachedToken) {
      return cachedToken
    }
  }

  if (options.password?.trim()) {
    const result = await verifyWithPassword(
      action,
      options.password.trim(),
      options.resourceId,
      options.signal
    )
    return result.verificationToken
  }

  const { signal, ...requestOptions } = options
  const result = await requestVerification({ action, ...requestOptions }, { signal })

  if (!result) {
    throw new ApiError('Verification cancelled', 400, 'VERIFICATION_CANCELLED')
  }

  return result.verificationToken
}

export function requestVerification(
  request: VerificationRequest,
  options: Pick<VerificationOptions, 'signal'> = {}
): Promise<VerificationResolution | null> {
  const { signal } = options
  if (signal?.aborted) {
    return Promise.reject(signal.reason)
  }

  reportClientEvent(
    'verification.requested',
    {
      action: request.action,
      hasResourceId: Boolean(request.resourceId),
    },
    { severity: 'warn' }
  )
  return new Promise<VerificationResolution | null>((resolve, reject) => {
    const cleanup = () => {
      verificationWaiters.delete(settle)
      signal?.removeEventListener('abort', onAbort)
    }
    const settle = (value: VerificationResolution | null) => {
      cleanup()
      resolve(value)
    }
    const onAbort = () => {
      cleanup()
      reject(signal?.reason)
      if (verificationWaiters.size === 0) {
        closeVerificationDialog()
      }
    }
    verificationWaiters.add(settle)
    signal?.addEventListener('abort', onAbort, { once: true })
    if (verificationWaiters.size === 1) {
      openVerificationDialog(request)
    }
  })
}

export function resolveVerification(result: VerificationResolution) {
  if (verificationWaiters.size === 0) {
    return
  }

  reportClientEvent('verification.resolved', {
    action: result.action,
    hasResourceId: Boolean(result.resourceId),
  })
  cacheVerificationToken(result)
  settleVerificationRequests(result)
}

export function dismissVerification() {
  reportClientEvent('verification.dismissed', undefined, { severity: 'warn' })
  settleVerificationRequests(null)
}

export function isVerificationCancelledError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === 'VERIFICATION_CANCELLED'
}
