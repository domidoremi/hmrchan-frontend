import { beforeEach, describe, expect, it, vi } from 'vitest'

import { onRequest } from '../[[path]]'
import { handleInternalApiGatewayRequest } from '../../../src/edge/internalApiGatewayWorker'

const BACKEND_ORIGIN = 'https://backend.test'
const INTERNAL_ORIGIN = 'https://internal.test'
const INTERNAL_SECRET = 'super-secret'
const ORIGIN = 'https://momichan.com'
const SESSION_RESOLVE_ROUTE = `/api/v1/auth/${'session:resolve'}`
const CSRF_TOKEN = 'csrf-token-1'
const textEncoder = new TextEncoder()

const mockFetch = vi.fn<typeof fetch>()

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  return new Response(JSON.stringify(body), {
    ...init,
    headers,
  })
}

function apiEnvelope(data: unknown, init: ResponseInit = {}): Response {
  return jsonResponse({ success: true, data }, init)
}

function createJwt(overrides: Record<string, unknown> = {}, expSeconds = 3600): string {
  const payload = {
    exp: Math.floor(Date.now() / 1000) + expSeconds,
    permission_version: 1,
    ...overrides,
  }

  return [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    'signature',
  ].join('.')
}

function createSessionMaterial(overrides: Record<string, unknown> = {}) {
  return {
    access_token: createJwt(),
    refresh_token: createJwt({}, 14 * 24 * 3600),
    expires_in: 3600,
    permission_version: 1,
    user: {
      id: 'user-1',
      email: 'tester@example.com',
      username: 'tester',
      identity_provider: 'local',
    },
    ...overrides,
  }
}

function createUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'tester@example.com',
    username: 'tester',
    auth_source: 'session',
    identity_provider: 'local',
    linked_providers: ['local'],
    permission_version: 1,
    ...overrides,
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value))
  return [...new Uint8Array(digest)].map((item) => item.toString(16).padStart(2, '0')).join('')
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const digest = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload))
  return [...new Uint8Array(digest)].map((item) => item.toString(16).padStart(2, '0')).join('')
}

function getSetCookies(response: Response): string[] {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[]
  }

  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie()
  }

  const raw = response.headers.get('Set-Cookie')
  return raw ? raw.split(/,(?=\s*__Host-)/) : []
}

function makeContext(options: {
  url: string
  method?: string
  headers?: HeadersInit
  body?: BodyInit | null
  env?: Record<string, unknown>
  path: string[]
  csrf?: boolean
}) {
  const method = options.method ?? 'GET'
  const headers = new Headers(options.headers)
  if (options.csrf !== false && !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) {
    if (!headers.has('Origin')) {
      headers.set('Origin', new URL(options.url).origin)
    }
    headers.set('X-Origin-CSRF', CSRF_TOKEN)
    headers.set(
      'Cookie',
      `${headers.get('Cookie') ? `${headers.get('Cookie')}; ` : ''}__Host-momi_origin_csrf=${CSRF_TOKEN}`
    )
  }

  return {
    request: new Request(options.url, {
      method,
      headers,
      ...(options.body !== undefined ? { body: options.body } : {}),
    }),
    env: {
      API_BASE_URL: BACKEND_ORIGIN,
      BACKEND_INTERNAL_ORIGIN: INTERNAL_ORIGIN,
      BACKEND_INTERNAL_AUTH_SHARED_SECRET: INTERNAL_SECRET,
      INTERNAL_API_GATEWAY_SHARED_SECRET: INTERNAL_SECRET,
      VITE_CLIENT_CONTRACT_VERSION: '2026-04-13.p1',
      ...options.env,
    },
    params: {
      path: options.path,
    },
  }
}

describe('functions/api proxy', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    mockFetch.mockReset()
    vi.stubGlobal('fetch', mockFetch)
  })

  it('responds to CORS preflight requests with the allowed origin', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/posts`,
        method: 'OPTIONS',
        headers: { Origin: ORIGIN },
        path: ['v1', 'posts'],
      })
    )

    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    expect(response.headers.get('Vary')).toContain('Origin')
  })

  it('rejects arbitrary Pages preview origins unless explicitly allowed', async () => {
    const response = await onRequest(
      makeContext({
        url: `https://evil.pages.dev/api/v1/posts`,
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.pages.dev' },
        path: ['v1', 'posts'],
      })
    )

    expect(response.status).toBe(403)
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull()
  })

  it('allows explicitly configured Pages preview origins', async () => {
    const previewOrigin = 'https://preview.momichan.pages.dev'
    const response = await onRequest(
      makeContext({
        url: `${previewOrigin}/api/v1/posts`,
        method: 'OPTIONS',
        headers: { Origin: previewOrigin },
        path: ['v1', 'posts'],
        env: {
          ALLOWED_PREVIEW_ORIGINS: previewOrigin,
        },
      })
    )

    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(previewOrigin)
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true')
  })

  it('rejects state-changing browser auth facades without a matching CSRF token', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username: 'tester@example.com', password: 'password123' }),
        path: ['v1', 'auth', 'login'],
        csrf: false,
      })
    )

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({
      error: 'CSRF_TOKEN_INVALID',
    })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('rejects ordinary unsafe API requests authenticated by BFF cookies without CSRF proof', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/preferences`,
        method: 'PATCH',
        headers: {
          Origin: ORIGIN,
          Cookie: '__Host-momi_bff_at=access-cookie',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ show_hero_section: false }),
        path: ['v1', 'preferences'],
        csrf: false,
      })
    )

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({ error: 'CSRF_TOKEN_INVALID' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('rejects cross-origin provenance even when the double-submit CSRF values match', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/preferences`,
        method: 'PATCH',
        headers: {
          Origin: 'https://attacker.test',
          Cookie: '__Host-momi_bff_at=access-cookie',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ show_hero_section: false }),
        path: ['v1', 'preferences'],
      })
    )

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({ error: 'CSRF_TOKEN_INVALID' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('signs internal BFF login requests and returns a session summary with cookies', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-17T07:00:00.000Z'))

    const loginBody = { username: 'tester@example.com', password: 'password123' }
    const fingerprint = 'fingerprint-123'
    const expectedInternalBody = {
      ...loginBody,
      client_fingerprint: fingerprint,
    }
    const material = createSessionMaterial()
    const user = createUser()

    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/login`) {
        expect(init?.body).toBe(JSON.stringify(expectedInternalBody))
        return apiEnvelope(material)
      }

      if (url === `${BACKEND_ORIGIN}/api/v1/auth/me`) {
        expect(init?.headers).toEqual(
          expect.objectContaining({
            Authorization: `Bearer ${material.access_token}`,
            'X-Client-Contract-Version': '2026-04-13.p1',
          })
        )
        return apiEnvelope(user)
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Client-Fingerprint': fingerprint,
        },
        body: JSON.stringify(loginBody),
        path: ['v1', 'auth', 'login'],
      })
    )

    const internalHeaders = mockFetch.mock.calls[0]?.[1]?.headers as Headers
    const timestamp = '2026-04-17T07:00:00.000Z'
    const nonce = internalHeaders.get('X-Internal-Nonce')
    const bodyHash = await sha256Hex(JSON.stringify(expectedInternalBody))
    const expectedSignature = await hmacSha256Hex(
      INTERNAL_SECRET,
      ['bff', 'POST', '/internal/v1/auth/bff/login', timestamp, nonce, bodyHash].join('\n')
    )

    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(internalHeaders.get('X-Internal-Service')).toBe('bff')
    expect(internalHeaders.get('X-Internal-Timestamp')).toBe(timestamp)
    expect(nonce).toMatch(/^[a-f0-9]{32}$/)
    expect(internalHeaders.get('X-Internal-Signature')).toBe(expectedSignature)
    expect(internalHeaders.get('X-Client-Fingerprint')).toBe(fingerprint)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      authenticated: true,
      user,
      session_expires_at: new Date((Math.floor(Date.now() / 1000) + 3600) * 1000).toISOString(),
      permission_version: 1,
    })

    const cookies = getSetCookies(response)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_at='))).toBe(true)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_rt='))).toBe(true)
  })

  it('can call internal BFF auth through the internal API gateway binding without a direct origin', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-17T07:00:00.000Z'))

    const loginBody = { username: 'tester@example.com', password: 'password123' }
    const fingerprint = 'fingerprint-123'
    const material = createSessionMaterial()
    const user = createUser()
    const gatewayFetch = vi.fn(async (request: Request) => {
      expect(request.url).toBe(`${ORIGIN}/internal/v1/auth/bff/login`)
      expect(request.method).toBe('POST')
      await expect(request.json()).resolves.toEqual({
        ...loginBody,
        client_fingerprint: fingerprint,
      })
      expect(request.headers.get('X-Internal-Service')).toBe('bff')
      expect(request.headers.get('X-Internal-Timestamp')).toBe('2026-04-17T07:00:00.000Z')
      expect(request.headers.get('X-Internal-Nonce')).toMatch(/^[a-f0-9]{32}$/)
      expect(request.headers.get('X-Internal-Signature')).toBeTruthy()
      expect(request.headers.get('X-Client-Fingerprint')).toBe(fingerprint)
      return apiEnvelope(material)
    })

    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url === `${BACKEND_ORIGIN}/api/v1/auth/me`) {
        expect(init?.headers).toEqual(
          expect.objectContaining({
            Authorization: `Bearer ${material.access_token}`,
            'X-Client-Contract-Version': '2026-04-13.p1',
          })
        )
        return apiEnvelope(user)
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Client-Fingerprint': fingerprint,
        },
        body: JSON.stringify(loginBody),
        path: ['v1', 'auth', 'login'],
        env: {
          BACKEND_INTERNAL_ORIGIN: undefined,
          ENABLE_INTERNAL_API_GATEWAY: 'true',
          INTERNAL_API_GATEWAY: {
            fetch: gatewayFetch,
          },
        },
      })
    )

    expect(gatewayFetch).toHaveBeenCalledTimes(1)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      authenticated: true,
      user,
      permission_version: 1,
    })
  })

  it('propagates internal gateway VPC errors for auth facades without crashing the Pages runtime', async () => {
    const gatewayFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: 'VPC_UPSTREAM_UNAVAILABLE',
          message: 'Internal API gateway could not reach the private upstream.',
          detail: 'ProxyError: destination_unavailable',
        }),
        {
          status: 502,
          headers: {
            'Content-Type': 'application/json',
            Connection: 'keep-alive',
            'X-Proxy-Upstream-Source': 'vpc-error',
          },
        }
      )
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Client-Fingerprint': 'manual-check',
        },
        body: JSON.stringify({
          username: 'invalid-smoke-user',
          password: 'invalid-smoke-password',
        }),
        path: ['v1', 'auth', 'login'],
        env: {
          BACKEND_INTERNAL_ORIGIN: undefined,
          ENABLE_INTERNAL_API_GATEWAY: 'true',
          INTERNAL_API_GATEWAY: {
            fetch: gatewayFetch,
          },
        },
      })
    )

    expect(response.status).toBe(502)
    expect(response.headers.get('X-Proxy-Upstream-Source')).toBe('vpc-error')
    expect(response.headers.get('Connection')).toBeNull()
    await expect(response.json()).resolves.toEqual({
      error: 'VPC_UPSTREAM_UNAVAILABLE',
      message: 'Internal API gateway could not reach the private upstream.',
      detail: 'ProxyError: destination_unavailable',
    })
  })

  it('returns a structured 502 when login upstream responds with a non-JSON 2xx body', async () => {
    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/login`) {
        return new Response('forbidden', {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
          },
        })
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: 'invalid-smoke-user',
          password: 'invalid-smoke-password',
        }),
        path: ['v1', 'auth', 'login'],
      })
    )

    expect(response.status).toBe(502)
    await expect(response.json()).resolves.toEqual({
      error: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      message: 'Auth upstream returned an invalid JSON response.',
      route: 'v1/auth/login',
    })
  })

  it.each([
    [
      'risk verification',
      {
        requires_risk_verification: true,
        pending_token: 'pending-risk-token',
        challenge_type: 'email',
        methods: ['email', 'webauthn'],
        expires_in: 300,
        message: 'High-risk login requires email verification',
      },
    ],
    [
      'MFA',
      {
        requires_mfa: true,
        pending_mfa_login_token: 'pending-mfa-token',
        methods: ['totp', 'webauthn'],
        expires_in: 300,
        message: 'MFA required',
      },
    ],
  ])('passes through login %s challenges without writing BFF cookies', async (_label, payload) => {
    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/login`) {
        return apiEnvelope(payload, {
          headers: {
            'X-Security-Warning': 'high',
            'Set-Cookie': '__Host-momi_bff_at=should-not-leak; Path=/; HttpOnly; Secure',
          },
        })
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Client-Fingerprint': 'manual-check',
        },
        body: JSON.stringify({
          username: 'challenge-user',
          password: 'password123',
        }),
        path: ['v1', 'auth', 'login'],
      })
    )

    expect(response.status).toBe(200)
    expect(getSetCookies(response)).toEqual([])
    expect(response.headers.get('X-Security-Warning')).toBe('high')
    await expect(response.json()).resolves.toEqual(payload)
  })

  it('passes through Google exchange MFA challenges without writing BFF cookies', async () => {
    const payload = {
      requires_mfa: true,
      pending_mfa_login_token: 'pending-google-mfa-token',
      methods: ['totp'],
      expires_in: 300,
      message: 'MFA required',
    }

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/google-exchange`) {
        return apiEnvelope(payload, {
          headers: {
            'X-Security-Warning': 'medium',
            'Set-Cookie': '__Host-momi_bff_rt=should-not-leak; Path=/; HttpOnly; Secure',
          },
        })
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/google/exchange`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Client-Fingerprint': 'manual-check',
        },
        body: JSON.stringify({
          handoff_code: 'google-handoff',
        }),
        env: {
          GOOGLE_AUTH_ENABLED: 'true',
        },
        path: ['v1', 'auth', 'google', 'exchange'],
      })
    )

    expect(response.status).toBe(200)
    expect(getSetCookies(response)).toEqual([])
    expect(response.headers.get('X-Security-Warning')).toBe('medium')
    await expect(response.json()).resolves.toEqual(payload)
  })

  it.each([
    ['locked account', 'ACCOUNT_LOCKED'],
    ['inactive account', 'ACCOUNT_INACTIVE'],
  ])('does not write BFF session cookies when login rejects a %s', async (_label, code) => {
    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/login`) {
        return jsonResponse(
          {
            code,
            message: 'Account cannot sign in.',
          },
          { status: 403 }
        )
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Client-Fingerprint': 'manual-check',
        },
        body: JSON.stringify({
          username: 'blocked-user',
          password: 'password123',
        }),
        path: ['v1', 'auth', 'login'],
      })
    )

    expect(response.status).toBe(403)
    expect(getSetCookies(response)).toEqual([])
    await expect(response.json()).resolves.toEqual({
      code,
      message: 'Account cannot sign in.',
    })
  })

  it('falls back to session material when auth/me responds with a non-JSON 2xx body', async () => {
    const material = createSessionMaterial({
      user: createUser({
        auth_source: 'bff-session',
      }),
    })

    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/login`) {
        return apiEnvelope(material)
      }

      if (url === `${BACKEND_ORIGIN}/api/v1/auth/me`) {
        expect(init?.headers).toEqual(
          expect.objectContaining({
            Authorization: `Bearer ${material.access_token}`,
            'X-Client-Contract-Version': '2026-04-13.p1',
          })
        )
        return new Response('temporary-upstream-shape', {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
          },
        })
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/login`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: 'tester@example.com',
          password: 'password123',
        }),
        path: ['v1', 'auth', 'login'],
      })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      authenticated: true,
      user: material.user,
      permission_version: 1,
    })
  })

  it.each([
    [
      '/api/v1/auth/risk-login/webauthn/options',
      ['v1', 'auth', 'risk-login', 'webauthn', 'options'],
      '/internal/v1/auth/bff/risk/webauthn/options',
    ],
    [
      '/api/v1/auth/risk-login/webauthn/verify',
      ['v1', 'auth', 'risk-login', 'webauthn', 'verify'],
      '/internal/v1/auth/bff/risk/webauthn/verify',
    ],
    [
      '/api/v1/2fa/webauthn/authenticate/options',
      ['v1', '2fa', 'webauthn', 'authenticate', 'options'],
      '/internal/v1/auth/bff/mfa/webauthn/options',
    ],
    [
      '/api/v1/2fa/webauthn/authenticate/verify',
      ['v1', '2fa', 'webauthn', 'authenticate', 'verify'],
      '/internal/v1/auth/bff/mfa/webauthn/verify',
    ],
  ])(
    'routes internal auth facade %s to the internal BFF path',
    async (urlPath, path, internalPath) => {
      mockFetch.mockResolvedValueOnce(apiEnvelope({ ceremony_id: 'ceremony-1', ok: true }))

      const response = await onRequest(
        makeContext({
          url: `${ORIGIN}${urlPath}`,
          method: 'POST',
          headers: {
            Origin: ORIGIN,
            'Content-Type': 'application/json',
            'X-Client-Fingerprint': 'fingerprint-123',
          },
          body: JSON.stringify({ ceremony_id: 'ceremony-1' }),
          path,
        })
      )

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(String(mockFetch.mock.calls[0]?.[0])).toBe(`${INTERNAL_ORIGIN}${internalPath}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('X-Proxy-Upstream-Domain')).toBe('identity')
    }
  )

  it.each([
    ['/api/v1/auth/passkeys/login/options', ['v1', 'auth', 'passkeys', 'login', 'options']],
    ['/api/v1/auth/passkeys/login/verify', ['v1', 'auth', 'passkeys', 'login', 'verify']],
  ])(
    'proxies public passkey login contract %s to the backend identity surface',
    async (urlPath, path) => {
      mockFetch.mockResolvedValueOnce(apiEnvelope({ ceremony_id: 'ceremony-1', ok: true }))

      const response = await onRequest(
        makeContext({
          url: `${ORIGIN}${urlPath}`,
          method: 'POST',
          headers: {
            Origin: ORIGIN,
            'Content-Type': 'application/json',
            'X-Client-Fingerprint': 'fingerprint-123',
          },
          body: JSON.stringify({ ceremony_id: 'ceremony-1' }),
          path,
        })
      )

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(String(mockFetch.mock.calls[0]?.[0])).toBe(`${BACKEND_ORIGIN}${urlPath}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('X-Proxy-Upstream-Domain')).toBe('identity')
    }
  )

  it('does not expose internal API paths through the public Pages facade', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/internal/v1/auth/bff/passwordless/options`,
        method: 'POST',
        headers: { Origin: ORIGIN },
        body: JSON.stringify({}),
        path: ['internal', 'v1', 'auth', 'bff', 'passwordless', 'options'],
      })
    )

    expect(mockFetch).not.toHaveBeenCalled()
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toEqual({
      error: 'NOT_FOUND',
      message: 'Internal API paths are not exposed on the public frontend facade.',
    })
  })

  it('returns 404 for the retired auth refresh facade path', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/refresh`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          Cookie: '__Host-momi_bff_rt=refresh-cookie-token',
          'X-Client-Fingerprint': 'fingerprint-123',
        },
        path: ['v1', 'auth', 'refresh'],
      })
    )

    expect(mockFetch).not.toHaveBeenCalled()
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toEqual({
      error: 'NOT_FOUND',
      message:
        'This legacy auth path is retired. Resolve browser sessions through /api/v1/auth/session:resolve.',
    })
  })

  it('clears BFF cookies on logout', async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/logout`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          Cookie: '__Host-momi_bff_at=access-cookie; __Host-momi_bff_rt=refresh-cookie',
        },
        path: ['v1', 'auth', 'logout'],
      })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true })

    const cookies = getSetCookies(response)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_at=; Max-Age=0'))).toBe(true)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_rt=; Max-Age=0'))).toBe(true)
  })

  it('returns an unauthenticated session summary when no auth cookies are present', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
        method: 'POST',
        headers: { Origin: ORIGIN },
        path: ['v1', 'auth', 'session:resolve'],
      })
    )

    expect(mockFetch).not.toHaveBeenCalled()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ authenticated: false })
    expect(getSetCookies(response)).toEqual([])
  })

  it('resolves a session from refresh-cookie material and returns a session summary', async () => {
    const refreshed = createSessionMaterial({ permission_version: 7 })
    const user = createUser({ permission_version: 7 })
    const fingerprint = 'fingerprint-xyz'

    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`) {
        expect(init?.body).toBe(
          JSON.stringify({
            refresh_token: refreshed.refresh_token,
            client_fingerprint: fingerprint,
          })
        )
        return apiEnvelope(refreshed)
      }

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/session:resolve`) {
        expect(init?.body).toBe(
          JSON.stringify({
            access_token: refreshed.access_token,
            client_fingerprint: fingerprint,
          })
        )
        return apiEnvelope({
          principal: { permission_version: 7 },
          user,
        })
      }

      if (url === `${BACKEND_ORIGIN}/api/v1/auth/me`) {
        expect(init?.headers).toEqual(
          expect.objectContaining({
            Authorization: `Bearer ${refreshed.access_token}`,
            'X-Client-Contract-Version': '2026-04-13.p1',
          })
        )
        return apiEnvelope(user)
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          Cookie: `__Host-momi_bff_rt=${encodeURIComponent(refreshed.refresh_token)}`,
          'X-Client-Fingerprint': fingerprint,
        },
        path: ['v1', 'auth', 'session:resolve'],
      })
    )

    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload).toEqual(
      expect.objectContaining({
        authenticated: true,
        user,
        permission_version: 7,
      })
    )
    expect(typeof payload.session_expires_at).toBe('string')
    const sessionExpiresAt = Date.parse(payload.session_expires_at)
    const expectedLowerBound = Date.now() + 59 * 60 * 1000
    const expectedUpperBound = Date.now() + 61 * 60 * 1000
    expect(sessionExpiresAt).toBeGreaterThanOrEqual(expectedLowerBound)
    expect(sessionExpiresAt).toBeLessThanOrEqual(expectedUpperBound)

    const cookies = getSetCookies(response)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_at='))).toBe(true)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_rt='))).toBe(true)
  })

  it.each([
    [
      'upstream 503',
      () => jsonResponse({ error: 'internal_replay_store_unavailable' }, { status: 503 }),
    ],
    ['internal 401', () => jsonResponse({ error: 'invalid_internal_signature' }, { status: 401 })],
    [
      'concurrent rotation reported as 401',
      () =>
        jsonResponse(
          { detail: { code: '', message: 'Session has been rotated. Please login again.' } },
          { status: 401 }
        ),
    ],
    [
      'old token blacklisted after another rotation',
      () => jsonResponse({ detail: 'Refresh token has been revoked' }, { status: 401 }),
    ],
    [
      'network failure',
      () => {
        throw new TypeError('Failed to fetch')
      },
    ],
    ['non-JSON 200', () => new Response('<!doctype html>')],
    ['missing refresh token in a 200', () => apiEnvelope({ access_token: 'new-access' })],
    [
      'blank access token in a 200',
      () => apiEnvelope({ access_token: ' ', refresh_token: 'new-refresh' }),
    ],
  ] as const)('preserves a refresh-only session after %s', async (_description, reply) => {
    mockFetch.mockImplementation(async () => reply())

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
        method: 'POST',
        headers: { Cookie: '__Host-momi_bff_rt=fixture-refresh' },
        path: ['v1', 'auth', 'session:resolve'],
      })
    )

    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const body = await response.text()
    expect(JSON.parse(body)).not.toHaveProperty('authenticated')
    expect(body).not.toMatch(
      /fixture-refresh|invalid_internal_signature|internal_replay_store|Session has been rotated|Refresh token has been revoked/
    )
    expect(getSetCookies(response)).toEqual([])
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`,
      expect.anything()
    )
  })

  it('clears a refresh-only session when Identity explicitly rejects its token', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ detail: 'Invalid refresh token' }, { status: 401 }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
        method: 'POST',
        headers: { Cookie: '__Host-momi_bff_rt=fixture-refresh' },
        path: ['v1', 'auth', 'session:resolve'],
      })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ authenticated: false })
    expect(getSetCookies(response)).toEqual([
      expect.stringContaining('__Host-momi_bff_at=; Max-Age=0'),
      expect.stringContaining('__Host-momi_bff_rt=; Max-Age=0'),
    ])
  })

  it.each([true, false])(
    'checks the existing access token once despite a temporary refresh failure (accepted: %s)',
    async (accepted) => {
      const user = createUser()
      const calls: string[] = []
      mockFetch.mockImplementation(async (input) => {
        const path = new URL(String(input)).pathname
        calls.push(path)
        if (path.endsWith('/refresh')) return jsonResponse({}, { status: 503 })
        if (path.endsWith('/session:resolve')) {
          return accepted
            ? apiEnvelope({ user })
            : jsonResponse({ detail: 'Invalid access token' }, { status: 401 })
        }
        if (path.endsWith('/auth/me')) return apiEnvelope(user)
        throw new Error(`Unexpected fixture path: ${path}`)
      })

      const response = await onRequest(
        makeContext({
          url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
          method: 'POST',
          headers: {
            Cookie: `__Host-momi_bff_at=${createJwt({}, accepted ? 1 : -30)}; __Host-momi_bff_rt=fixture-refresh`,
          },
          path: ['v1', 'auth', 'session:resolve'],
        })
      )

      expect(response.status).toBe(accepted ? 200 : 503)
      expect(calls).toEqual([
        '/internal/v1/auth/bff/refresh',
        '/internal/v1/auth/bff/session:resolve',
        ...(accepted ? ['/api/v1/auth/me'] : []),
      ])
      expect(getSetCookies(response)).toEqual([])
      const body = await response.json()
      if (accepted) expect(body).toMatchObject({ authenticated: true, user })
      else expect(body).not.toHaveProperty('authenticated')
    }
  )

  it('does not refresh or clear cookies when the internal gateway rejects access resolution', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ error: 'INTERNAL_GATEWAY_UNAUTHORIZED' }, { status: 401 })
    )

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
        method: 'POST',
        headers: {
          Cookie: `__Host-momi_bff_at=${createJwt()}; __Host-momi_bff_rt=fixture-refresh`,
        },
        path: ['v1', 'auth', 'session:resolve'],
      })
    )

    expect(response.status).toBe(503)
    expect(getSetCookies(response)).toEqual([])
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      `${INTERNAL_ORIGIN}/internal/v1/auth/bff/session:resolve`,
      expect.anything()
    )
  })

  it('preserves cookies when access revocation is unverified and refresh is rejected', async () => {
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse(
          { detail: { code: 'token_revoked', message: 'Token has been revoked' } },
          { status: 401 }
        )
      )
      .mockResolvedValueOnce(jsonResponse({ detail: 'Invalid refresh token' }, { status: 401 }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
        method: 'POST',
        headers: {
          Cookie: `__Host-momi_bff_at=${createJwt()}; __Host-momi_bff_rt=fixture-refresh`,
        },
        path: ['v1', 'auth', 'session:resolve'],
      })
    )

    expect(mockFetch.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      '/internal/v1/auth/bff/session:resolve',
      '/internal/v1/auth/bff/refresh',
    ])
    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    await expect(response.json()).resolves.toEqual({
      error: 'BFF_SESSION_UNAVAILABLE',
      message: 'Could not verify your session. Please try again shortly.',
    })
    expect(getSetCookies(response)).toEqual([])
  })

  it.each([
    { detail: 'Invalid access token', status: 200 },
    {
      detail: { code: 'session_expired', message: 'Session expired, please login again' },
      status: 503,
    },
    { detail: { code: 'token_revoked', message: 'Token has been revoked' }, status: 503 },
  ])('access-only session returns $status for $detail', async ({ detail, status }) => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ detail }, { status: 401 }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
        method: 'POST',
        headers: { Cookie: `__Host-momi_bff_at=${createJwt()}` },
        path: ['v1', 'auth', 'session:resolve'],
      })
    )

    expect(response.status).toBe(status)
    const body = await response.json()
    if (status === 200) {
      expect(body).toEqual({ authenticated: false })
      expect(getSetCookies(response)).toEqual([
        expect.stringContaining('__Host-momi_bff_at=; Max-Age=0'),
        expect.stringContaining('__Host-momi_bff_rt=; Max-Age=0'),
      ])
    } else {
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(body).not.toHaveProperty('authenticated')
      expect(body).not.toHaveProperty('detail')
      expect(getSetCookies(response)).toEqual([])
    }
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      `${INTERNAL_ORIGIN}/internal/v1/auth/bff/session:resolve`,
      expect.anything()
    )
  })

  it.each(['upstream 503', 'network failure', 'invalid access token'])(
    'keeps newly rotated cookies after access resolution fails: %s',
    async (failure) => {
      const material = createSessionMaterial()
      mockFetch.mockResolvedValueOnce(apiEnvelope(material))
      if (failure === 'upstream 503') {
        mockFetch.mockResolvedValueOnce(
          jsonResponse({ error: 'identity_unavailable' }, { status: 503 })
        )
      } else if (failure === 'network failure') {
        mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      } else {
        mockFetch.mockResolvedValueOnce(
          jsonResponse({ detail: 'Invalid access token' }, { status: 401 })
        )
      }

      const response = await onRequest(
        makeContext({
          url: `${ORIGIN}${SESSION_RESOLVE_ROUTE}`,
          method: 'POST',
          headers: { Cookie: '__Host-momi_bff_rt=fixture-refresh' },
          path: ['v1', 'auth', 'session:resolve'],
        })
      )

      expect(response.status).toBe(503)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      const cookies = getSetCookies(response)
      expect(cookies).toEqual([
        expect.stringContaining(`__Host-momi_bff_at=${material.access_token}; Max-Age=`),
        expect.stringContaining(`__Host-momi_bff_rt=${material.refresh_token}; Max-Age=`),
      ])
      expect(cookies.every((cookie) => !cookie.includes('Max-Age=0'))).toBe(true)
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockFetch).toHaveBeenNthCalledWith(
        2,
        `${INTERNAL_ORIGIN}/internal/v1/auth/bff/session:resolve`,
        expect.objectContaining({ body: JSON.stringify({ access_token: material.access_token }) })
      )
      const body = await response.text()
      expect(body).not.toContain(material.access_token)
      expect(body).not.toContain(material.refresh_token)
    }
  )

  it('injects Authorization from the BFF access cookie for authenticated upstream requests', async () => {
    const accessToken = createJwt()
    mockFetch.mockResolvedValueOnce(jsonResponse({ ok: true }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/posts?page=2`,
        headers: {
          Origin: ORIGIN,
          Cookie: `__Host-momi_bff_at=${encodeURIComponent(accessToken)}`,
        },
        path: ['v1', 'posts'],
      })
    )

    const requestInit = mockFetch.mock.calls[0]?.[1] as RequestInit

    expect(response.status).toBe(200)
    expect(String(mockFetch.mock.calls[0]?.[0])).toBe(`${BACKEND_ORIGIN}/api/v1/posts?page=2`)
    expect((requestInit.headers as Headers).get('Authorization')).toBe(`Bearer ${accessToken}`)
    expect(response.headers.get('X-Proxy-Upstream-Domain')).toBe('content')
  })

  it('keeps BFF-cookie media responses private even when Authorization is injected later', async () => {
    const accessToken = createJwt()
    mockFetch.mockResolvedValueOnce(
      new Response('image-bytes', {
        status: 200,
        headers: { 'Content-Type': 'image/webp' },
      })
    )

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/media/0198f5a0-0000-7000-8000-000000000001/thumbnail`,
        headers: { Cookie: `__Host-momi_bff_at=${encodeURIComponent(accessToken)}` },
        path: ['v1', 'media', '0198f5a0-0000-7000-8000-000000000001', 'thumbnail'],
      })
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.get('Vary')).toContain('Authorization')
    expect(response.headers.get('Vary')).toContain('Cookie')
  })

  it('keeps Pages public fallback pinned to API_BASE_URL even when VPC origins are present in env', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ ok: true }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/home`,
        headers: {
          Origin: ORIGIN,
        },
        path: ['v1', 'home'],
        env: {
          VPC_IDENTITY_API_ORIGIN: 'http://identity-api:8000',
          VPC_COMMUNITY_API_ORIGIN: 'http://community-api:8000',
          VPC_CONTENT_API_ORIGIN: 'http://content-api:8000',
        },
      })
    )

    expect(response.status).toBe(200)
    expect(String(mockFetch.mock.calls[0]?.[0])).toBe(`${BACKEND_ORIGIN}/api/v1/home`)
    expect(response.headers.get('X-Proxy-Upstream-Domain')).toBe('content')
  })

  it('serves a placeholder image for missing media thumbnails to avoid browser resource errors', async () => {
    const cancel = vi.fn()
    mockFetch.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status: 404 }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/media/media-404/thumbnail?size=medium&format=webp`,
        headers: {
          Origin: ORIGIN,
        },
        path: ['v1', 'media', 'media-404', 'thumbnail'],
      })
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('image/svg+xml')
    expect(response.headers.get('X-MomiChan-Media-Fallback')).toBe('thumbnail-placeholder')
    expect(response.headers.get('X-Proxy-Upstream-Domain')).toBe('content')
    await expect(response.text()).resolves.toContain('<svg')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('keeps rotated cookies on a non-cacheable thumbnail fallback', async () => {
    const material = createSessionMaterial()
    mockFetch
      .mockResolvedValueOnce(apiEnvelope(material))
      .mockResolvedValueOnce(jsonResponse({ detail: 'missing media' }, { status: 404 }))

    const path = ['v1', 'media', 'media-404', 'thumbnail']
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/${path.join('/')}`,
        headers: { Cookie: '__Host-momi_bff_rt=fixture-refresh' },
        path,
      })
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('X-MomiChan-Media-Fallback')).toBe('thumbnail-placeholder')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(getSetCookies(response)).toEqual([
      expect.stringContaining(`__Host-momi_bff_at=${material.access_token}; Max-Age=`),
      expect.stringContaining(`__Host-momi_bff_rt=${material.refresh_token}; Max-Age=`),
    ])
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('serves an empty placeholder response body for HEAD thumbnail misses', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ detail: 'missing media' }, { status: 404 }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/media/media-404/thumbnail?size=medium&format=webp`,
        method: 'HEAD',
        headers: {
          Origin: ORIGIN,
        },
        path: ['v1', 'media', 'media-404', 'thumbnail'],
      })
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('image/svg+xml')
    await expect(response.text()).resolves.toBe('')
  })

  it('preserves internal gateway upstream diagnostics for content reads', async () => {
    const gatewayFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Proxy-Upstream-Source': 'vpc',
          'X-Proxy-Upstream-Domain': 'content',
          'X-Service-Name': 'content-api',
        },
      })
    )

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/home/story-deck?limit=5`,
        headers: {
          Origin: ORIGIN,
        },
        path: ['v1', 'home', 'story-deck'],
        env: {
          ENABLE_INTERNAL_API_GATEWAY: 'true',
          INTERNAL_API_GATEWAY: {
            fetch: gatewayFetch,
          },
        },
      })
    )

    expect(gatewayFetch).toHaveBeenCalledTimes(1)
    expect(response.status).toBe(200)
    expect(response.headers.get('X-Proxy-Upstream-Source')).toBe('vpc')
    expect(response.headers.get('X-Proxy-Upstream-Domain')).toBe('content')
    expect(response.headers.get('X-Service-Name')).toBe('content-api')
  })

  it.each(['GET', 'HEAD'])('keeps public fallback for failed gateway %s reads', async (method) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const gatewayFetch = vi.fn().mockRejectedValue(new Error('gateway unavailable'))
    mockFetch.mockResolvedValueOnce(new Response('read result'))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/discussions`,
        method,
        path: ['v1', 'discussions'],
        env: {
          ENABLE_INTERNAL_API_GATEWAY: 'true',
          INTERNAL_API_GATEWAY: { fetch: gatewayFetch },
        },
      })
    )

    expect(gatewayFetch).toHaveBeenCalledTimes(1)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(response.headers.get('X-Proxy-Upstream-Source')).toBe('public-fallback')
    await expect(response.text()).resolves.toBe(method === 'HEAD' ? '' : 'read result')
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'does not replay %s writes when a gateway response fails',
    async (method) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const gatewayFetch = vi.fn().mockRejectedValue(new Error('response lost after commit'))

      const response = await onRequest(
        makeContext({
          url: `${ORIGIN}/api/v1/discussions`,
          method,
          body: JSON.stringify({ title: 'one write' }),
          path: ['v1', 'discussions'],
          env: {
            ENABLE_INTERNAL_API_GATEWAY: 'true',
            INTERNAL_API_GATEWAY: { fetch: gatewayFetch },
          },
        })
      )

      expect(gatewayFetch).toHaveBeenCalledTimes(1)
      expect(mockFetch).not.toHaveBeenCalled()
      expect(response.status).toBe(502)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      await expect(response.json()).resolves.toMatchObject({ error: 'SERVICE_UNAVAILABLE' })
    }
  )

  it.each([
    {
      path: ['v1', 'inbox', 'stream'],
      contentType: 'text/event-stream',
      firstChunk: 'event: snapshot\ndata: {}\n\n',
      secondChunk: ': heartbeat\n\n',
    },
    {
      path: ['v1', 'media', 'stream-fixture'],
      contentType: 'video/mp4',
      firstChunk: 'media chunk 1',
      secondChunk: 'media chunk 2',
    },
  ])(
    'streams $contentType through Pages and the gateway before upstream EOF',
    async ({ path, contentType, firstChunk, secondChunk }) => {
      let controller!: ReadableStreamDefaultController<Uint8Array>
      const cancel = vi.fn()
      const vpcFetch = vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream<Uint8Array>({
            start(streamController) {
              controller = streamController
              controller.enqueue(textEncoder.encode(firstChunk))
            },
            cancel,
          }),
          { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } }
        )
      )
      const gatewayFetch = vi.fn((request: Request) =>
        handleInternalApiGatewayRequest(request, {
          API_BASE_URL: BACKEND_ORIGIN,
          INTERNAL_API_GATEWAY_SHARED_SECRET: INTERNAL_SECRET,
          ENABLE_VPC_PROXY: 'true',
          VPC_SERVICE: { fetch: vpcFetch },
        })
      )

      const response = await onRequest(
        makeContext({
          url: `${ORIGIN}/api/${path.join('/')}`,
          headers: { Accept: contentType },
          path,
          env: {
            ENABLE_INTERNAL_API_GATEWAY: 'true',
            INTERNAL_API_GATEWAY: { fetch: gatewayFetch },
          },
        })
      )
      const reader = response.body!.getReader()

      expect(response.headers.get('Content-Type')).toBe(contentType)
      expect(response.headers.get('X-Proxy-Upstream-Source')).toBe('vpc')
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(firstChunk)
      controller.enqueue(textEncoder.encode(secondChunk))
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(secondChunk)
      await reader.cancel('browser disconnected')
      expect(cancel).toHaveBeenCalledWith('browser disconnected')
      expect(gatewayFetch).toHaveBeenCalledTimes(1)
      expect(vpcFetch).toHaveBeenCalledTimes(1)
      expect(mockFetch).not.toHaveBeenCalled()
    }
  )

  it('does not replay a committed write when its response stream fails through both proxies', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const vpcFetch = vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(streamController) {
            controller = streamController
            controller.enqueue(textEncoder.encode('{"success":'))
          },
        })
      )
    )
    const gatewayFetch = vi.fn((request: Request) =>
      handleInternalApiGatewayRequest(request, {
        API_BASE_URL: BACKEND_ORIGIN,
        INTERNAL_API_GATEWAY_SHARED_SECRET: INTERNAL_SECRET,
        ENABLE_VPC_PROXY: 'true',
        VPC_SERVICE: { fetch: vpcFetch },
      })
    )

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/discussions`,
        method: 'POST',
        body: JSON.stringify({ title: 'one write' }),
        path: ['v1', 'discussions'],
        env: {
          ENABLE_INTERNAL_API_GATEWAY: 'true',
          INTERNAL_API_GATEWAY: { fetch: gatewayFetch },
        },
      })
    )
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('{"success":')

    const failure = new Error('response lost after commit')
    controller.error(failure)
    await expect(reader.read()).rejects.toBe(failure)
    expect(gatewayFetch).toHaveBeenCalledTimes(1)
    expect(vpcFetch).toHaveBeenCalledTimes(1)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('refreshes once and replays once when the upstream responds with 401', async () => {
    const staleAccessToken = createJwt({ permission_version: 1 })
    const newMaterial = createSessionMaterial({ permission_version: 2 })
    let upstreamAttempts = 0
    let refreshAttempts = 0

    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url === `${BACKEND_ORIGIN}/api/v1/profile`) {
        upstreamAttempts += 1
        const authHeader = (init?.headers as Headers).get('Authorization')
        if (upstreamAttempts === 1) {
          expect(authHeader).toBe(`Bearer ${staleAccessToken}`)
          return jsonResponse({ detail: 'Unauthorized' }, { status: 401 })
        }

        expect(authHeader).toBe(`Bearer ${newMaterial.access_token}`)
        return jsonResponse({ ok: true })
      }

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`) {
        refreshAttempts += 1
        return apiEnvelope(newMaterial)
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/profile`,
        headers: {
          Origin: ORIGIN,
          Cookie: `__Host-momi_bff_at=${encodeURIComponent(staleAccessToken)}; __Host-momi_bff_rt=${encodeURIComponent(newMaterial.refresh_token)}`,
        },
        path: ['v1', 'profile'],
      })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ ok: true })
    expect(refreshAttempts).toBe(1)
    expect(upstreamAttempts).toBe(2)

    const cookies = getSetCookies(response)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_at='))).toBe(true)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_rt='))).toBe(true)
  })

  it('refreshes once but leaves signed request replay to the browser when upstream returns 401', async () => {
    const staleAccessToken = createJwt({ permission_version: 1 })
    const newMaterial = createSessionMaterial({ permission_version: 2 })
    let upstreamAttempts = 0
    let refreshAttempts = 0

    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url === `${BACKEND_ORIGIN}/api/v1/auth/me`) {
        upstreamAttempts += 1
        const authHeader = (init?.headers as Headers).get('Authorization')
        expect(authHeader).toBe(`Bearer ${staleAccessToken}`)
        return jsonResponse({ error: 'UNAUTHORIZED', message: 'Unauthorized' }, { status: 401 })
      }

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`) {
        refreshAttempts += 1
        return apiEnvelope(newMaterial)
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/me`,
        headers: {
          Origin: ORIGIN,
          Cookie: `__Host-momi_bff_at=${encodeURIComponent(staleAccessToken)}; __Host-momi_bff_rt=${encodeURIComponent(newMaterial.refresh_token)}`,
          'X-Client-Fingerprint': 'fingerprint-123',
          'X-Client-Token': 'client-token',
          'X-Nonce': 'nonce-1',
          'X-Signature': 'signature-1',
        },
        path: ['v1', 'auth', 'me'],
      })
    )

    expect(response.status).toBe(401)
    expect(refreshAttempts).toBe(1)
    expect(upstreamAttempts).toBe(1)
    expect(response.headers.get('X-Bff-Auth-Retry-Required')).toBe('true')
    expect(response.headers.get('X-Bff-Auth-Retry-Reason')).toBe('signed-request-refresh')

    const cookies = getSetCookies(response)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_at='))).toBe(true)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_rt='))).toBe(true)
  })

  it.each([
    {
      name: 'rotation conflict',
      detail: { code: '', message: 'Session has been rotated. Please login again.' },
    },
    { name: 'revoked refresh token', detail: 'Refresh token has been revoked' },
  ])('preserves the winning session after a concurrent signed POST: $name', async ({ detail }) => {
    const accessToken = createJwt()
    const refreshToken = 'concurrent-old-refresh'
    const material = createSessionMaterial({ access_token: createJwt({ permission_version: 2 }) })
    const write = JSON.stringify({ post_id: 'fixture-post' })
    const upstreamNonces: (string | null)[] = []
    let refreshAttempts = 0
    let allowWinningRefresh!: () => void
    let allowLosingRefresh!: () => void
    const bothRefreshing = new Promise<void>((resolve) => {
      allowWinningRefresh = resolve
    })
    const winnerHandled = new Promise<void>((resolve) => {
      allowLosingRefresh = resolve
    })

    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === `${BACKEND_ORIGIN}/api/v1/favorites`) {
        const headers = new Headers(init?.headers)
        expect(init?.method).toBe('POST')
        expect(headers.get('Authorization')).toBe(`Bearer ${accessToken}`)
        expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(write)
        upstreamNonces.push(headers.get('X-Nonce'))
        return jsonResponse({ detail: 'Invalid access token' }, { status: 401 })
      }
      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`) {
        expect(init?.method).toBe('POST')
        expect(init?.body).toBe(JSON.stringify({ refresh_token: refreshToken }))
        refreshAttempts += 1
        if (refreshAttempts === 1) {
          await bothRefreshing
          return apiEnvelope(material)
        }
        allowWinningRefresh()
        await winnerHandled
        return jsonResponse({ detail }, { status: 401 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const sendSignedPost = (id: string) =>
      onRequest(
        makeContext({
          url: `${ORIGIN}/api/v1/favorites`,
          method: 'POST',
          body: write,
          headers: {
            Cookie: `__Host-momi_bff_at=${accessToken}; __Host-momi_bff_rt=${refreshToken}`,
            'X-Nonce': `nonce-${id}`,
            'X-Signature': `signature-${id}`,
          },
          path: ['v1', 'favorites'],
        })
      )
    const requests = [sendSignedPost('first'), sendSignedPost('second')] as const

    try {
      await vi.waitFor(() => expect(refreshAttempts).toBe(2), { timeout: 1000 })
      const winner = await Promise.race(requests)
      expect(winner.status).toBe(401)
      expect(winner.headers.get('X-Bff-Auth-Retry-Required')).toBe('true')
      expect(winner.headers.get('X-Bff-Auth-Retry-Reason')).toBe('signed-request-refresh')
      const cookies = getSetCookies(winner)
      expect(cookies).toHaveLength(2)
      expect(cookies).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`__Host-momi_bff_at=${material.access_token}; Max-Age=`),
          expect.stringContaining(`__Host-momi_bff_rt=${material.refresh_token}; Max-Age=`),
        ])
      )

      allowLosingRefresh()
      const [first, second] = await Promise.all(requests)
      const loser = first === winner ? second : first
      expect(loser.status).toBe(503)
      expect(loser.headers.get('Cache-Control')).toBe('no-store')
      expect(loser.headers.has('X-Bff-Auth-Retry-Required')).toBe(false)
      expect(loser.headers.has('X-Bff-Auth-Retry-Reason')).toBe(false)
      expect(getSetCookies(loser)).toEqual([])
      expect(await loser.json()).toEqual({
        error: 'BFF_SESSION_UNAVAILABLE',
        message: 'Could not verify your session. Please try again shortly.',
      })
      expect(upstreamNonces.sort()).toEqual(['nonce-first', 'nonce-second'])
      expect(refreshAttempts).toBe(2)
      expect(mockFetch).toHaveBeenCalledTimes(4)
    } finally {
      allowWinningRefresh()
      allowLosingRefresh()
      await Promise.allSettled(requests)
    }
  })

  it.each([
    { signed: false, status: 503, body: { error: 'internal_replay_store_unavailable' } },
    { signed: true, status: 503, body: { error: 'internal_replay_store_unavailable' } },
    { signed: true, status: 401, body: { error: 'invalid_internal_signature' } },
  ])('unknown refresh $status (signed=$signed)', async ({ signed, status, body }) => {
    const accessToken = createJwt()
    const write = JSON.stringify({ post_id: 'fixture-post' })
    const calls: string[] = []
    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input)
      calls.push(url)
      if (url === `${BACKEND_ORIGIN}/api/v1/favorites`) {
        expect(init?.method).toBe('POST')
        expect((init?.headers as Headers).get('Authorization')).toBe(`Bearer ${accessToken}`)
        expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(write)
        return jsonResponse({ detail: 'Invalid access token' }, { status: 401 })
      }
      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`) {
        return jsonResponse(body, { status })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/favorites`,
        method: 'POST',
        body: write,
        headers: {
          Cookie: `__Host-momi_bff_at=${accessToken}; __Host-momi_bff_rt=refresh-cookie`,
          ...(signed ? { 'X-Signature': 'fixture-signature', 'X-Nonce': 'fixture-nonce' } : {}),
        },
        path: ['v1', 'favorites'],
      })
    )

    expect(calls).toEqual([
      `${BACKEND_ORIGIN}/api/v1/favorites`,
      `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`,
    ])
    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    expect(response.headers.has('X-Bff-Auth-Retry-Required')).toBe(false)
    expect(getSetCookies(response)).toEqual([])
    const responseBody = await response.text()
    expect(responseBody).not.toContain(body.error)
    expect(responseBody).not.toContain('Invalid access token')
  })

  it.each([
    { path: ['v1', 'posts'], withAccess: false },
    { path: ['v1', 'favorites'], withAccess: true },
  ])('forwards reads if refresh fails ($path)', async ({ path, withAccess }) => {
    const accessToken = withAccess ? createJwt({}, 30) : undefined
    const upstreamUrl = `${BACKEND_ORIGIN}/api/${path.join('/')}`
    const calls: string[] = []
    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input)
      calls.push(url)
      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`) {
        return jsonResponse({ error: 'internal_replay_store_unavailable' }, { status: 503 })
      }
      if (url === upstreamUrl) {
        expect((init?.headers as Headers).get('Authorization')).toBe(
          accessToken ? `Bearer ${accessToken}` : null
        )
        return jsonResponse({ items: [] })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/${path.join('/')}`,
        headers: {
          Cookie: `${accessToken ? `__Host-momi_bff_at=${accessToken}; ` : ''}__Host-momi_bff_rt=refresh-cookie`,
        },
        path,
      })
    )

    expect(calls).toEqual([`${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`, upstreamUrl])
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ items: [] })
    expect(response.headers.has('X-Bff-Auth-Retry-Required')).toBe(false)
    expect(getSetCookies(response)).toEqual([])
  })

  it('preserves the upstream 401 and clears the session after explicit refresh rejection', async () => {
    const accessToken = createJwt()
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ detail: 'Invalid access token' }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Invalid refresh token' }, { status: 401 }))

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/favorites`,
        headers: {
          Cookie: `__Host-momi_bff_at=${accessToken}; __Host-momi_bff_rt=refresh-cookie`,
          'X-Signature': 'fixture-signature',
          'X-Nonce': 'fixture-nonce',
        },
        path: ['v1', 'favorites'],
      })
    )

    expect(mockFetch.mock.calls.map(([input]) => String(input))).toEqual([
      `${BACKEND_ORIGIN}/api/v1/favorites`,
      `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`,
    ])
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ detail: 'Invalid access token' })
    expect(response.headers.has('X-Bff-Auth-Retry-Required')).toBe(false)
    expect(getSetCookies(response)).toEqual([
      expect.stringMatching(/^__Host-momi_bff_at=; Max-Age=0;/),
      expect.stringMatching(/^__Host-momi_bff_rt=; Max-Age=0;/),
    ])
  })

  it.each([
    { scenario: 'refresh refused after access denial', rotated: false },
    { scenario: 'refresh succeeded before access denial', rotated: true },
  ])('preserves cookies on ambiguous access denial: $scenario', async ({ rotated }) => {
    const accessToken = createJwt({}, rotated ? 30 : 3600)
    const material = createSessionMaterial({ access_token: createJwt({ jti: 'rotated' }) })
    const upstream = `${BACKEND_ORIGIN}/api/v1/favorites`
    const refresh = `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`
    const calls: string[] = []
    mockFetch.mockImplementation(async (input, init) => {
      const url = String(input)
      calls.push(url)
      if (url === upstream) {
        expect((init?.headers as Headers).get('Authorization')).toBe(
          `Bearer ${rotated ? material.access_token : accessToken}`
        )
        return jsonResponse(
          { detail: { code: 'token_revoked', message: 'Token has been revoked' } },
          { status: 401 }
        )
      }
      if (url === refresh) {
        return rotated
          ? apiEnvelope(material)
          : jsonResponse({ detail: 'Invalid refresh token' }, { status: 401 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/favorites`,
        headers: {
          Cookie: `__Host-momi_bff_at=${accessToken}; __Host-momi_bff_rt=refresh-cookie`,
          'X-Signature': 'fixture-signature',
          'X-Nonce': 'fixture-nonce',
        },
        path: ['v1', 'favorites'],
      })
    )

    expect(calls).toEqual(rotated ? [refresh, upstream] : [upstream, refresh])
    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.has('X-Bff-Auth-Retry-Required')).toBe(false)
    expect(getSetCookies(response)).toEqual(
      rotated
        ? [
            expect.stringContaining(`__Host-momi_bff_at=${material.access_token};`),
            expect.stringContaining(`__Host-momi_bff_rt=${material.refresh_token};`),
          ]
        : []
    )
  })

  it.each([404, 426, 429])('does not auto-retry upstream status %s', async (status) => {
    const accessToken = createJwt()
    let upstreamAttempts = 0
    let refreshAttempts = 0

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url === `${BACKEND_ORIGIN}/api/v1/profile`) {
        upstreamAttempts += 1
        return jsonResponse({ detail: `status-${status}` }, { status })
      }

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/refresh`) {
        refreshAttempts += 1
        return apiEnvelope(createSessionMaterial())
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/profile`,
        headers: {
          Origin: ORIGIN,
          Cookie: `__Host-momi_bff_at=${encodeURIComponent(accessToken)}; __Host-momi_bff_rt=refresh-cookie`,
        },
        path: ['v1', 'profile'],
      })
    )

    expect(response.status).toBe(status)
    expect(upstreamAttempts).toBe(1)
    expect(refreshAttempts).toBe(0)
  })

  it('returns 503 for disabled Google auth browser paths without hitting upstreams', async () => {
    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/google/start?intent=login`,
        path: ['v1', 'auth', 'google', 'start'],
      })
    )

    expect(mockFetch).not.toHaveBeenCalled()
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: 'GOOGLE_AUTH_DISABLED',
      message: 'Google login is temporarily unavailable.',
    })
  })

  it('forwards enabled Google start requests to the public auth upstream', async () => {
    const cancel = vi.fn()
    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `${BACKEND_ORIGIN}/api/v1/auth/google/start?intent=login&return_to=%2Fprofile`) {
        return new Response(new ReadableStream({ cancel }), {
          status: 302,
          headers: {
            Location: `${BACKEND_ORIGIN}/api/v1/auth/google/callback?code=test-code&state=test-state`,
          },
        })
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/google/start?intent=login&return_to=%2Fprofile`,
        headers: { Origin: ORIGIN },
        env: { GOOGLE_AUTH_ENABLED: 'true' },
        path: ['v1', 'auth', 'google', 'start'],
      })
    )

    expect(response.status).toBe(302)
    expect(response.body).toBeNull()
    expect(cancel).toHaveBeenCalledOnce()
    expect(response.headers.get('Location')).toBe(
      `${ORIGIN}/api/v1/auth/google/callback?code=test-code&state=test-state`
    )
  })

  it('routes enabled Google exchange through internal BFF and returns a session summary with cookies', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-17T07:00:00.000Z'))

    const exchangeBody = { handoff_code: 'handoff-123' }
    const fingerprint = 'fingerprint-123'
    const material = createSessionMaterial({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        username: 'tester',
        identity_provider: 'google',
      },
    })
    const user = createUser({
      identity_provider: 'google',
      linked_providers: ['google'],
    })

    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url === `${INTERNAL_ORIGIN}/internal/v1/auth/bff/google-exchange`) {
        expect(init?.body).toBe(
          JSON.stringify({
            ...exchangeBody,
            client_fingerprint: fingerprint,
          })
        )
        return apiEnvelope(material)
      }

      if (url === `${BACKEND_ORIGIN}/api/v1/auth/me`) {
        expect(init?.headers).toEqual(
          expect.objectContaining({
            Authorization: `Bearer ${material.access_token}`,
            'X-Client-Contract-Version': '2026-04-13.p1',
          })
        )
        return apiEnvelope(user)
      }

      throw new Error(`Unexpected URL: ${url}`)
    })

    const response = await onRequest(
      makeContext({
        url: `${ORIGIN}/api/v1/auth/google/exchange`,
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Client-Fingerprint': fingerprint,
        },
        body: JSON.stringify(exchangeBody),
        env: { GOOGLE_AUTH_ENABLED: 'true' },
        path: ['v1', 'auth', 'google', 'exchange'],
      })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      authenticated: true,
      user,
      session_expires_at: new Date((Math.floor(Date.now() / 1000) + 3600) * 1000).toISOString(),
      permission_version: 1,
    })

    const cookies = getSetCookies(response)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_at='))).toBe(true)
    expect(cookies.some((value) => value.includes('__Host-momi_bff_rt='))).toBe(true)
  })

  it.each([
    ['https://momichan.com/api/auth/google/start?intent=login', ['auth', 'google', 'start']],
    ['https://momichan.com/api/auth/google/callback?code=abc', ['auth', 'google', 'callback']],
    ['https://momichan.com/api/auth/google/exchange', ['auth', 'google', 'exchange']],
    ['https://momichan.com/api/auth/google/confirm-link', ['auth', 'google', 'confirm-link']],
  ])('returns 404 for retired legacy google auth path %s', async (url, path) => {
    const response = await onRequest(
      makeContext({
        url,
        method: url.endsWith('/exchange') || url.endsWith('/confirm-link') ? 'POST' : 'GET',
        headers: { Origin: ORIGIN },
        path,
      })
    )

    expect(mockFetch).not.toHaveBeenCalled()
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toEqual({
      error: 'NOT_FOUND',
      message: 'Legacy Google auth paths are retired. Use /api/v1/auth/google/*.',
    })
  })
})
