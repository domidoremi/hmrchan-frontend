import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  ApiNetworkError,
  extractApiErrorMeta,
  handleErrorResponse,
  handleTransportError,
  normalizeResponse,
} from '../client/error-mapping'

const toastError = vi.hoisted(() => vi.fn())
const translate = vi.hoisted(() =>
  vi.fn((key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key
  )
)

vi.mock('@/i18n', () => ({
  default: {
    global: {
      t: translate,
    },
  },
}))

vi.mock('@/stores/toast', () => ({
  useToastStore: () => ({
    error: toastError,
  }),
}))

describe('api error mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('normalizes wrapped responses and paginated payloads', () => {
    expect(
      normalizeResponse({ success: true, data: { id: 1 }, meta: { api_version: '1' } })
    ).toEqual({
      id: 1,
    })
    expect(
      normalizeResponse({
        success: true,
        data: [{ id: 1 }],
        pagination: { page: 1, total: 1 },
      })
    ).toEqual({
      items: [{ id: 1 }],
      page: 1,
      total: 1,
    })
  })

  it('extracts error metadata from envelopes and validation details', () => {
    expect(
      extractApiErrorMeta({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      })
    ).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many requests',
    })

    expect(
      extractApiErrorMeta({
        detail: [{ loc: ['body', 'email'], msg: 'Invalid email' }, 'Password is required'],
      })
    ).toEqual({
      message: 'Invalid email; Password is required',
    })
  })

  it.each([
    {
      label: 'a known exact message',
      code: 'INVALID_CLIENT_TOKEN',
      message: 'Invalid client token',
      reason: 'expired',
      expectedMessage: 'error.server.invalidClientToken',
    },
    {
      label: 'an inherited object key',
      code: 'LOOKUP_PROBE',
      message: '__proto__',
      reason: 'lookup',
      expectedMessage: 'error.badRequest',
    },
    {
      label: 'an inherited function key with case and whitespace normalization',
      code: 'LOOKUP_PROBE',
      message: '  CoNsTrUcToR  ',
      reason: 'lookup',
      expectedMessage: 'error.badRequest',
    },
    {
      label: 'an ordinary unknown message',
      code: 'LOOKUP_PROBE',
      message: 'unmapped server message',
      reason: 'lookup',
      expectedMessage: 'error.badRequest',
    },
    {
      label: 'a known substring message',
      code: 'INVALID_CLIENT_TOKEN',
      message: 'upstream: invalid client token (expired)',
      reason: 'expired',
      expectedMessage: 'error.server.invalidClientToken',
    },
  ])(
    'preserves response metadata and maps $label on detail-object errors',
    async ({ code, message, reason, expectedMessage }) => {
      const response = Response.json(
        {
          detail: {
            code,
            message,
            details: { reason },
          },
        },
        { status: 400 }
      )

      const errorPromise = handleErrorResponse(response, true)

      await expect(errorPromise).rejects.toBeInstanceOf(ApiError)
      await expect(errorPromise).rejects.toMatchObject({
        name: 'ApiError',
        status: 400,
        code,
        message: expectedMessage,
        details: {
          reason,
          rawMessage: message,
        },
      } satisfies Partial<ApiError>)
      expect(translate).toHaveBeenCalledExactlyOnceWith(expectedMessage)
      expect(toastError).not.toHaveBeenCalled()
    }
  )

  it('uses retry-after seconds for rate-limit errors and reports the mapped toast', async () => {
    const response = Response.json(
      {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests',
        },
      },
      {
        status: 429,
        headers: { 'Retry-After': '12' },
      }
    )

    await expect(handleErrorResponse(response)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'error.tooManyRequestsWithTime:{"seconds":12}',
    } satisfies Partial<ApiError>)
    expect(toastError).toHaveBeenCalledWith('error.tooManyRequestsWithTime:{"seconds":12}')
  })

  it('uses retry-after HTTP dates for rate-limit errors', async () => {
    const now = Date.UTC(2030, 0, 1, 12)
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const response = Response.json(
      { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
      {
        status: 429,
        headers: { 'Retry-After': new Date(now + 12_000).toUTCString() },
      }
    )

    await expect(handleErrorResponse(response)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'error.tooManyRequestsWithTime:{"seconds":12}',
    } satisfies Partial<ApiError>)
    expect(toastError).toHaveBeenCalledWith('error.tooManyRequestsWithTime:{"seconds":12}')
  })

  it('maps Cloudflare tunnel HTML failures to service unavailable errors', async () => {
    const response = new Response('<h1>Error 1033</h1><p>Cloudflare Tunnel error</p>', {
      status: 404,
      headers: { 'Content-Type': 'text/html' },
    })

    await expect(handleErrorResponse(response, true)).rejects.toMatchObject({
      status: 530,
      message: 'error.serviceUnavailable',
    } satisfies Partial<ApiError>)
  })

  it.each([
    {
      error: new DOMException('Aborted', 'AbortError'),
      failedDuringFetch: true,
      key: 'error.timeout',
      network: false,
    },
    {
      error: new TypeError('Failed to fetch'),
      failedDuringFetch: true,
      key: 'error.serviceUnavailable',
      network: true,
    },
    {
      error: new TypeError('Network request failed'),
      failedDuringFetch: true,
      key: 'error.networkError',
      network: true,
    },
    {
      error: new TypeError('Invalid response body'),
      failedDuringFetch: false,
      key: 'error.networkError',
      network: false,
    },
  ])(
    'marks only generated transport messages with $key',
    async ({ error, failedDuringFetch, key, network }) => {
      const failure = handleTransportError(error, true, failedDuringFetch)
      await expect(failure).rejects.toMatchObject({ message: key, messageKey: key })
      const mapped = await failure.catch((error: unknown) => error)
      expect(mapped instanceof ApiNetworkError).toBe(network)
    }
  )

  it('keeps unmarked error text and does not mislabel an existing API error', async () => {
    const error = new ApiError('A server-supplied explanation', 400)
    expect(error.messageKey).toBeUndefined()
    await expect(handleTransportError(error, true, true)).rejects.toBe(error)
  })
})
