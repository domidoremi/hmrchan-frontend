import i18nInstance from '@/i18n'
import { authService, ApiError, type VerificationTokenResponse } from './authService'
import {
  closeVerificationDialog,
  openVerificationDialog,
  verificationDialogState,
} from './verificationState'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
  type AuthSessionSnapshot,
} from '@/services/authSessionScope'
import { reportClientError, reportClientEvent } from '@/utils/clientReporter'

export { verificationDialogState }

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
  signal?: AbortSignal | null
  password?: string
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

let settleCurrent: ((value: VerificationResolution | null) => void) | null = null
let currentVerificationSnapshot: AuthSessionSnapshot | null = null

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

export function normalizeVerificationResponse(
  response: VerificationTokenResponse,
  request: Pick<VerificationRequest, 'action' | 'resourceId'>
): VerificationResolution {
  const verificationToken = response.verification_token?.trim()

  if (
    !verificationToken ||
    response.verified === false ||
    (response.action != null && response.action !== request.action) ||
    (response.resource_id != null && response.resource_id !== (request.resourceId ?? ''))
  ) {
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
  const sessionSnapshot = captureAuthSessionSnapshot()
  try {
    const response = await authService.verifyIdentity(password, action, resourceId, {
      skipErrorToast: true,
      ...(signal ? { signal } : {}),
    })
    signal?.throwIfAborted()
    const result = normalizeVerificationResponse(response, {
      action,
      ...(resourceId === undefined ? {} : { resourceId }),
    })
    if (!isAuthSessionSnapshotCurrent(sessionSnapshot)) {
      throw new ApiError('Verification cancelled', 400, 'VERIFICATION_CANCELLED')
    }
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
  const { signal, forceRefresh, password, ...request } = options
  signal?.throwIfAborted()
  if (forceRefresh) {
    clearVerificationToken(action, request.resourceId)
  } else {
    const cachedToken = getCachedVerificationToken(action, request.resourceId)
    if (cachedToken) return cachedToken
  }

  const session = captureAuthSessionSnapshot()
  const input = password?.trim() ? password : undefined
  const result = input
    ? await verifyWithPassword(action, input, request.resourceId, signal)
    : await requestVerification({ ...request, action }, signal)

  signal?.throwIfAborted()
  if (!result || !isAuthSessionSnapshotCurrent(session)) {
    throw new ApiError('Verification cancelled', 400, 'VERIFICATION_CANCELLED')
  }

  if (input) cacheVerificationToken(result)
  return result.verificationToken
}

export async function requestVerification(
  request: VerificationRequest,
  signal?: AbortSignal | null
): Promise<VerificationResolution | null> {
  signal?.throwIfAborted()
  if (settleCurrent) {
    throw new ApiError(
      i18nInstance.global.t('auth.stepUp.inProgress'),
      409,
      'VERIFICATION_IN_PROGRESS'
    )
  }

  reportClientEvent(
    'verification.requested',
    {
      action: request.action,
      hasResourceId: Boolean(request.resourceId),
    },
    { severity: 'warn' }
  )
  return new Promise((resolve, reject) => {
    const cancel = () => {
      cleanup()
      reject(signal?.reason)
    }
    const cleanup = () => {
      signal?.removeEventListener('abort', cancel)
      settleCurrent = null
      currentVerificationSnapshot = null
      closeVerificationDialog()
    }
    const finish = (result: VerificationResolution | null) => {
      cleanup()
      resolve(result)
    }
    settleCurrent = finish
    currentVerificationSnapshot = captureAuthSessionSnapshot()
    signal?.addEventListener('abort', cancel, { once: true })
    openVerificationDialog({ ...request })
  })
}

export function resolveVerification(
  result: VerificationResolution,
  expectedSnapshot?: AuthSessionSnapshot
) {
  const request = verificationDialogState.currentRequest.value
  if (
    !settleCurrent ||
    !currentVerificationSnapshot ||
    !isAuthSessionSnapshotCurrent(currentVerificationSnapshot) ||
    (expectedSnapshot &&
      (expectedSnapshot.epoch !== currentVerificationSnapshot.epoch ||
        expectedSnapshot.principalId !== currentVerificationSnapshot.principalId)) ||
    request?.action !== result.action ||
    request.resourceId !== result.resourceId
  )
    return

  reportClientEvent('verification.resolved', {
    action: result.action,
    hasResourceId: Boolean(result.resourceId),
  })
  cacheVerificationToken(result)
  settleCurrent(result)
}

export function dismissVerification() {
  if (!settleCurrent) return
  reportClientEvent('verification.dismissed', undefined, { severity: 'warn' })
  settleCurrent(null)
}

subscribeAuthSessionScope(() => {
  clearVerificationToken()
  dismissVerification()
})

export function isVerificationCancelledError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === 'VERIFICATION_CANCELLED'
}
