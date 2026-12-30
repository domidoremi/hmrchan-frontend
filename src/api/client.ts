import { reportClientEvent } from '@/utils/clientReporter'
import { clearAuthRuntimeSession, getAuthRuntimeSession } from './client/auth-runtime'
import {
  ApiError,
  extractApiErrorMeta,
  handleErrorResponse,
  handleTransportError,
} from './client/error-mapping'
import {
  attachClientSecurityHeaders,
  isCredentialRefreshInProgress,
  onCredentialsRefreshFailed,
  onCredentialsRefreshed,
  refreshClientSecurityCredentials,
  setCredentialRefreshInProgress,
  shouldRetrySignatureErrorResponse,
  subscribeCredentialRefresh,
} from './client/client-security'
import {
  extractChallengeSiteKey,
  isAccessRestrictedMessage,
  withVerificationToken,
} from './client/challenge-verification'
import { buildMultipartRequestBody } from './client/multipart'
import { parseRetryAfterSeconds } from './client/retry-after'
import {
  REQUEST_TIMEOUT,
  buildCacheKey,
  buildRequestUrl,
  fetchWithTransportGuards,
  parseSuccessfulResponse,
  setRateLimitCooldown,
} from './client/transport'
import { applyRequestSecurityHeaders } from './client/request-security'
import type { ApiResponse, CursorCollectionResponse, RequestConfig } from './client/types'

export { ApiError }
export { ApiNetworkError } from './client/error-mapping'
export type { ApiResponse, CursorCollectionResponse, RequestConfig }

const textEncoder = new TextEncoder()
const inflightRequests = new Map<string, Promise<unknown>>()
const requestSignalIds = new WeakMap<AbortSignal, number>()
let nextRequestSignalId = 0

function getRequestSignalId(signal?: AbortSignal | null): number | null {
  if (!signal) return null

  let id = requestSignalIds.get(signal)
  if (id === undefined) {
    id = ++nextRequestSignalId
    requestSignalIds.set(signal, id)
  }
  return id
}

function startRequestTimeout(timeout: number, externalSignal?: AbortSignal | null) {
  const timeoutController = new AbortController()
  const timeoutId = setTimeout(() => timeoutController.abort(), timeout)
  let cleanedUp = false
  const forwardAbort = () => {
    timeoutController.abort()
  }
  const cleanup = () => {
    if (cleanedUp) return
    cleanedUp = true
    clearTimeout(timeoutId)
    externalSignal?.removeEventListener('abort', forwardAbort)
  }

  if (externalSignal) {
    if (externalSignal.aborted) {
      timeoutController.abort()
    } else {
      externalSignal.addEventListener('abort', forwardAbort, { once: true })
    }
  }

  return {
    signal: timeoutController.signal,
    stopTimeout: cleanup,
  }
}

function dispatchLogout(reason: 'auth_failed' | 'permission_version_stale' = 'auth_failed'): void {
  const hadSession = Boolean(getAuthRuntimeSession())
  clearAuthRuntimeSession()
  if (typeof window !== 'undefined' && hadSession) {
    window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason } }))
  }
}

function isClientReinitRequired(response: Response): boolean {
  return response.headers.get('X-Client-Reinit-Required')?.toLowerCase() === 'true'
}

function isClientUpgradeRequired(response: Response): boolean {
  return (
    response.status === 426 ||
    response.headers.get('X-Client-Upgrade-Required')?.toLowerCase() === 'true'
  )
}

function shouldRetryAfterBffRefresh(response: Response): boolean {
  return response.headers.get('X-Bff-Auth-Retry-Required')?.toLowerCase() === 'true'
}

function isMissingAuthSessionError(errorMeta: { code?: string; message: string } | null): boolean {
  const normalizedCode = errorMeta?.code?.trim().toUpperCase()
  if (
    normalizedCode &&
    ['UNAUTHENTICATED', 'NOT_AUTHENTICATED', 'TOKEN_EXPIRED', 'TOKEN_INVALID'].includes(
      normalizedCode
    )
  ) {
    return true
  }

  const normalizedMessage = errorMeta?.message.trim().toLowerCase()
  if (!normalizedMessage) return false

  return [
    'not authenticated',
    'unauthorized',
    'please login',
    'please login first',
    '请先登录',
    '請先登入',
    '認証が必要です',
  ].some((message) => normalizedMessage.includes(message))
}

function triggerHardReloadGate(): never {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('app:hard-reload-required'))

    const isTest = import.meta.env.MODE === 'test' || import.meta.env['VITEST'] === 'true'
    if (!isTest) {
      window.setTimeout(() => {
        window.location.reload()
      }, 0)
    }
  }

  throw new ApiError('Client upgrade required', 426, 'CLIENT_UPGRADE_REQUIRED')
}

async function readErrorMeta(response: Response): Promise<{ code?: string; message: string }> {
  try {
    const body = await response.clone().json()
    return extractApiErrorMeta(body)
  } catch (error) {
    if ((error instanceof Error || error instanceof DOMException) && error.name === 'AbortError') {
      throw error
    }
    return { message: '' }
  }
}

async function serializeRequestBody(
  body: BodyInit | null | undefined,
  signal?: AbortSignal | null
): Promise<{
  body: BodyInit | null
  bodyBytes: Uint8Array<ArrayBuffer>
  contentType?: string
}> {
  if (body == null) {
    return {
      body: null,
      bodyBytes: new Uint8Array(),
    }
  }

  if (body instanceof FormData) {
    const multipart = await buildMultipartRequestBody(body, signal)
    return {
      body: multipart.body,
      bodyBytes: multipart.body,
      contentType: multipart.contentType,
    }
  }

  if (typeof body === 'string') {
    const bytes = textEncoder.encode(body)
    return {
      body,
      bodyBytes: bytes,
    }
  }

  if (body instanceof URLSearchParams) {
    const encoded = body.toString()
    return {
      body: encoded,
      bodyBytes: textEncoder.encode(encoded),
      contentType: 'application/x-www-form-urlencoded;charset=UTF-8',
    }
  }

  if (body instanceof Blob) {
    const bytes = new Uint8Array(await body.arrayBuffer())
    return {
      body,
      bodyBytes: bytes,
      ...(body.type ? { contentType: body.type } : {}),
    }
  }

  if (body instanceof ArrayBuffer) {
    const bytes = new Uint8Array(body)
    return {
      body: bytes,
      bodyBytes: bytes,
    }
  }

  if (ArrayBuffer.isView(body)) {
    const bytes = new Uint8Array(
      body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
    )
    return {
      body: bytes,
      bodyBytes: bytes,
    }
  }

  throw new TypeError('Unsupported request body type')
}

async function waitForClientSecurityRefresh(signal?: AbortSignal | null): Promise<void> {
  signal?.throwIfAborted()
  if (!isCredentialRefreshInProgress()) {
    setCredentialRefreshInProgress(true)
    void refreshClientSecurityCredentials().then(
      () => {
        setCredentialRefreshInProgress(false)
        onCredentialsRefreshed()
      },
      (initError: unknown) => {
        setCredentialRefreshInProgress(false)
        const refreshError =
          initError instanceof Error ? initError : new Error('Credential refresh failed')
        onCredentialsRefreshFailed(refreshError)
      }
    )
  }
  await new Promise<void>((resolve, reject) => {
    subscribeCredentialRefresh(resolve, reject, signal)
  })
  signal?.throwIfAborted()
}

async function handleForbiddenResponse<T>(options: {
  endpoint: string
  config: RequestConfig
  response: Response
  signal?: AbortSignal | null | undefined
  method: string
  body: BodyInit | null | undefined
  skipErrorToast: boolean
  verificationAction?: string
  verificationResourceId?: string
  skipChallengeRetry?: boolean
  skipVerificationRetry?: boolean
}): Promise<T> {
  const {
    endpoint,
    config,
    response,
    signal,
    method,
    body,
    skipErrorToast,
    verificationAction,
    verificationResourceId,
    skipChallengeRetry = false,
    skipVerificationRetry = false,
  } = options

  try {
    const errorBody = await response.clone().json()
    signal?.throwIfAborted()
    const { code: errorCode, message: errorMessage } = extractApiErrorMeta(errorBody)
    const verificationRequired =
      response.headers.get('X-Verification-Required')?.toLowerCase() === 'true'

    if (errorCode?.toUpperCase() === 'CHALLENGE_REQUIRED') {
      const siteKey = extractChallengeSiteKey(errorBody)
      window.dispatchEvent(
        new CustomEvent('client:challenge-required', {
          detail: { turnstile_site_key: siteKey },
        })
      )

      reportClientEvent(
        'client.challenge.prompted',
        {
          endpoint,
          method,
          hasSiteKey: Boolean(siteKey),
        },
        { severity: 'warn' }
      )

      if (!skipChallengeRetry) {
        const { requestClientChallenge } = await import('./clientChallengeBridge')
        const verified = await requestClientChallenge(siteKey, { signal })
        signal?.throwIfAborted()

        if (verified) {
          return request<T>(endpoint, {
            ...config,
            skipChallengeRetry: true,
          })
        }
      }

      throw new ApiError(errorMessage || 'Challenge required', 403, 'CHALLENGE_REQUIRED', {
        turnstile_site_key: siteKey,
      })
    }

    if (verificationRequired && verificationAction && !skipVerificationRetry) {
      const { ensureVerificationToken } = await import('./verificationBridge')
      config.signal?.throwIfAborted()
      const verificationToken = await ensureVerificationToken(verificationAction, {
        forceRefresh: true,
        ...(verificationResourceId === undefined ? {} : { resourceId: verificationResourceId }),
        ...(signal ? { signal } : {}),
      })
      config.signal?.throwIfAborted()
      const { body: retryBody, headers: retryHeaders } = withVerificationToken(
        method,
        body,
        config.headers ?? {},
        verificationToken
      )

      return request<T>(endpoint, {
        ...config,
        body: retryBody ?? null,
        headers: retryHeaders,
        skipVerificationRetry: true,
      })
    }

    if (
      shouldRetrySignatureErrorResponse(method, errorCode, errorMessage) &&
      !config.skipClientSignatureRetry
    ) {
      await waitForClientSecurityRefresh(signal)
      return await request<T>(endpoint, {
        ...config,
        skipClientSignatureRetry: true,
      })
    }

    if (isAccessRestrictedMessage(errorMessage)) {
      window.dispatchEvent(new CustomEvent('client:access-restricted'))
      reportClientEvent(
        'client.access_restricted',
        {
          endpoint,
          method,
        },
        { severity: 'warn' }
      )
      throw new ApiError(errorMessage ?? 'Access temporarily restricted', 403, 'ACCESS_RESTRICTED')
    }
  } catch (error) {
    config.signal?.throwIfAborted()
    if (error instanceof ApiError) {
      throw error
    }
  }

  return handleErrorResponse(response, skipErrorToast)
}

async function request<T>(endpoint: string, config: RequestConfig = {}): Promise<T> {
  config.signal?.throwIfAborted()
  const {
    timeout = REQUEST_TIMEOUT,
    skipAuth = false,
    skipErrorToast = false,
    responseType = 'json',
    skipSecurity = false,
    baseUrl,
    onResponseHeaders,
    skipChallengeRetry = false,
    verificationAction,
    verificationResourceId,
    skipVerificationRetry = false,
    skipUnauthorizedRetry = false,
    skipAuthLogoutOnUnauthorized = false,
    headers: customHeaders = {},
    body,
    skipClientReinitRetry = false,
    skipClientSignatureRetry = false,
    ...fetchConfig
  } = config

  const method = fetchConfig.method?.toUpperCase() || 'GET'
  const url = buildRequestUrl(endpoint, baseUrl)
  const requestHeaders: Record<string, string> =
    customHeaders instanceof Headers || Array.isArray(customHeaders)
      ? Object.fromEntries(new Headers(customHeaders))
      : { ...customHeaders }
  const hasContentType = Object.keys(requestHeaders).some(
    (name) => name.toLowerCase() === 'content-type'
  )
  const serializedBody = await serializeRequestBody(body, fetchConfig.signal)
  fetchConfig.signal?.throwIfAborted()
  const hasAuthContext = Boolean(getAuthRuntimeSession())
  const requestId = applyRequestSecurityHeaders(requestHeaders, method, url, config)

  if (serializedBody.contentType && !hasContentType) {
    requestHeaders['Content-Type'] = serializedBody.contentType
  }

  if (
    serializedBody.body &&
    !serializedBody.contentType &&
    !hasContentType &&
    ['POST', 'PUT', 'PATCH'].includes(method)
  ) {
    requestHeaders['Content-Type'] =
      method === 'PATCH' ? 'application/merge-patch+json' : 'application/json'
  }

  if (!skipSecurity) {
    try {
      await attachClientSecurityHeaders(requestHeaders, {
        method,
        url,
        hadToken: hasAuthContext,
        bodyBytes: serializedBody.bodyBytes,
        signal: fetchConfig.signal,
      })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CHALLENGE_REQUIRED') {
        reportClientEvent('client.challenge.required', { endpoint, method }, { severity: 'warn' })
      }

      throw error
    }
  }

  const requestInit: RequestInit = {
    ...fetchConfig,
    method,
    body: serializedBody.body,
    headers: requestHeaders,
    credentials: 'include',
  }

  let response: Response | undefined
  const { signal, stopTimeout } = startRequestTimeout(timeout, requestInit.signal)
  const handleRequestTransportError = (error: unknown): Promise<never> => {
    config.signal?.throwIfAborted()
    if (error instanceof ApiError) throw error
    reportClientEvent(
      'client.request.transport_failed',
      { endpoint, method },
      {
        category: 'security',
        requestId,
        requiresAnalyticsConsent: false,
        severity: 'warn',
      }
    )
    return handleTransportError(error, skipErrorToast, response === undefined)
  }

  try {
    response = await fetchWithTransportGuards(url, { ...requestInit, signal })
    config.signal?.throwIfAborted()

    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After')
      const waitSeconds = Math.min(parseRetryAfterSeconds(retryAfter, 5), 60)
      setRateLimitCooldown(waitSeconds * 1000)
    }

    if (isClientUpgradeRequired(response)) {
      triggerHardReloadGate()
    }

    const errorMeta = response.ok ? null : await readErrorMeta(response)
    config.signal?.throwIfAborted()
    const readSuccessBody = response.ok && response.status !== 204 && responseType !== 'response'
    signal.throwIfAborted()

    if (!response.ok && errorMeta?.code === 'CLIENT_CONTRACT_MISMATCH') {
      triggerHardReloadGate()
    }

    // A retry is a new HTTP request, but still the same logical submission.
    const idempotencyKey = requestHeaders['Idempotency-Key']
    const retryConfig =
      !response.ok && idempotencyKey && config.idempotencyKey !== false
        ? { ...config, signal, idempotencyKey }
        : { ...config, signal }

    if (
      !response.ok &&
      !skipClientReinitRetry &&
      isClientReinitRequired(response) &&
      errorMeta?.code !== 'PERMISSION_VERSION_STALE'
    ) {
      await waitForClientSecurityRefresh(signal)
      return request<T>(endpoint, {
        ...retryConfig,
        headers: requestHeaders,
        body: body ?? null,
        skipClientSignatureRetry,
        skipClientReinitRetry: true,
      })
    }

    if (response.status === 304) {
      onResponseHeaders?.(response.headers)
      return await parseSuccessfulResponse<T>(response, responseType)
    }

    if (!response.ok && errorMeta?.code === 'PERMISSION_VERSION_STALE') {
      dispatchLogout('permission_version_stale')
      await handleErrorResponse(response, skipErrorToast)
    }

    if (
      response.status === 401 &&
      !skipAuth &&
      shouldRetryAfterBffRefresh(response) &&
      !skipUnauthorizedRetry
    ) {
      return await request<T>(endpoint, {
        ...retryConfig,
        skipUnauthorizedRetry: true,
      })
    }

    if (
      response.status === 401 &&
      !skipAuth &&
      (!skipAuthLogoutOnUnauthorized || isMissingAuthSessionError(errorMeta))
    ) {
      const runtimeSession = getAuthRuntimeSession()
      reportClientEvent(
        'auth.session.rejected',
        {
          endpoint,
          method,
          permissionVersion: runtimeSession?.permissionVersion,
        },
        {
          category: 'security',
          requestId,
          requiresAnalyticsConsent: false,
          severity: 'warn',
        }
      )
      dispatchLogout('auth_failed')
      await handleErrorResponse(response, skipErrorToast)
    }

    if (!response.ok) {
      if (response.status === 403) {
        return await handleForbiddenResponse<T>({
          endpoint,
          config: {
            ...retryConfig,
            headers: requestHeaders,
            body: body ?? null,
            skipClientSignatureRetry,
            skipClientReinitRetry,
          },
          response,
          signal,
          method,
          body: body ?? null,
          skipErrorToast,
          ...(verificationAction === undefined ? {} : { verificationAction }),
          ...(verificationResourceId === undefined ? {} : { verificationResourceId }),
          skipChallengeRetry,
          skipVerificationRetry,
        })
      }

      await handleErrorResponse(response, skipErrorToast)
    }

    onResponseHeaders?.(response.headers)
    const result = parseSuccessfulResponse<T>(response, responseType)
    if (!readSuccessBody) return await result

    return await result.catch((error: unknown) => {
      if (signal.aborted) return handleRequestTransportError(signal.reason)
      throw error
    })
  } catch (error) {
    return handleRequestTransportError(error)
  } finally {
    stopTimeout()
  }
}

function toRequestBody(data: unknown): BodyInit | null {
  if (data == null) return null
  if (
    typeof data === 'string' ||
    data instanceof FormData ||
    data instanceof Blob ||
    data instanceof URLSearchParams ||
    data instanceof ArrayBuffer
  )
    return data
  if (ArrayBuffer.isView(data)) {
    // Copy only this view's bytes into an owned buffer accepted by Fetch and Web Crypto.
    return new Uint8Array(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  }
  const json = JSON.stringify(data)
  if (json === undefined) throw new TypeError('Unsupported request body type')
  return json
}

export const apiClient = {
  request<T>(endpoint: string, config?: RequestConfig): Promise<T> {
    return request<T>(endpoint, config)
  },

  get<T>(endpoint: string, config?: RequestConfig): Promise<T> {
    const { skipAuth = false, baseUrl, dedupeKey, ...restConfig } = config || {}
    const url = buildRequestUrl(endpoint, baseUrl)
    const requestConfig = {
      ...restConfig,
      skipAuth,
      baseUrl,
      method: 'GET',
    } satisfies RequestConfig

    if (!dedupeKey) {
      return request<T>(endpoint, requestConfig)
    }

    const cacheKey = buildCacheKey(
      'GET',
      JSON.stringify([url, dedupeKey, getRequestSignalId(requestConfig.signal)])
    )
    const inflight = inflightRequests.get(cacheKey) as Promise<T> | undefined

    if (inflight) {
      return inflight
    }

    const promise = request<T>(endpoint, requestConfig).finally(() => {
      inflightRequests.delete(cacheKey)
    })

    inflightRequests.set(cacheKey, promise)
    return promise
  },

  post<T>(endpoint: string, data?: unknown, config?: RequestConfig): Promise<T> {
    return request<T>(endpoint, {
      ...config,
      method: 'POST',
      body: toRequestBody(data),
    })
  },

  put<T>(endpoint: string, data?: unknown, config?: RequestConfig): Promise<T> {
    return request<T>(endpoint, {
      ...config,
      method: 'PUT',
      body: toRequestBody(data),
    })
  },

  patch<T>(endpoint: string, data?: unknown, config?: RequestConfig): Promise<T> {
    return request<T>(endpoint, {
      ...config,
      method: 'PATCH',
      body: toRequestBody(data),
    })
  },

  delete<T>(endpoint: string, config?: RequestConfig): Promise<T> {
    return request<T>(endpoint, { ...config, method: 'DELETE' })
  },

  text(endpoint: string, config?: RequestConfig): Promise<string> {
    return request<string>(endpoint, {
      ...config,
      method: config?.method ?? 'GET',
      responseType: 'text',
    })
  },

  blob(endpoint: string, config?: RequestConfig): Promise<Blob> {
    return request<Blob>(endpoint, {
      ...config,
      method: config?.method ?? 'GET',
      responseType: 'blob',
    })
  },

  response(endpoint: string, config?: RequestConfig): Promise<Response> {
    return request<Response>(endpoint, {
      ...config,
      method: config?.method ?? 'GET',
      responseType: 'response',
    })
  },
}
