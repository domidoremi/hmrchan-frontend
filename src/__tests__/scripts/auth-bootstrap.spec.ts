import { readdirSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  buildAuthBootstrapProbeSummary,
  classifyAuthBootstrapProbe,
  extractAuthBootstrapError,
  findFatalAuthBootstrapProbe,
  getLatestAuthBootstrapProbes,
  findLocalAuditEnvironmentBlockedProbe,
  formatFatalAuthBootstrapProbe,
  formatLocalAuditEnvironmentBlockedProbe,
  getAuthBootstrapProbeDefinitions,
  probeAuthBootstrapEndpoint,
  probeAuthBootstrapEndpoints,
  validateAuthBootstrapContract,
} from '../../../scripts/lib/auth-bootstrap.js'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function listFiles(root: string): string[] {
  const files: string[] = []

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    const isDirectory = entry.isSymbolicLink() ? statSync(path).isDirectory() : entry.isDirectory()
    if (isDirectory) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue
      files.push(...listFiles(path))
      continue
    }
    files.push(path)
  }

  return files
}

describe('auth bootstrap helpers', () => {
  it('extracts error codes and messages from nested payloads', () => {
    expect(
      extractAuthBootstrapError({
        detail: {
          code: 'CLIENT_CONTRACT_MISMATCH',
          message: 'Contract mismatch',
        },
      })
    ).toEqual({
      code: 'CLIENT_CONTRACT_MISMATCH',
      message: 'Contract mismatch',
      detail: {
        code: 'CLIENT_CONTRACT_MISMATCH',
        message: 'Contract mismatch',
      },
    })

    expect(
      extractAuthBootstrapError({
        error: 'GOOGLE_AUTH_DISABLED',
        message: 'Google login is temporarily unavailable.',
      })
    ).toEqual({
      code: 'GOOGLE_AUTH_DISABLED',
      message: 'Google login is temporarily unavailable.',
      detail: null,
    })
  })

  it('extracts a tunnel-unavailable diagnostic from HTML edge failures', () => {
    expect(
      extractAuthBootstrapError(
        null,
        '<html><head><title>Page not found · MomiChan</title></head><body><h2>Cloudflare Tunnel error</h2><p>Error 1033</p></body></html>'
      )
    ).toEqual({
      code: 'UPSTREAM_TUNNEL_UNAVAILABLE',
      message: 'Cloudflare Tunnel error (1033)',
      detail: null,
    })
  })

  it('classifies known fatal auth bootstrap probes', () => {
    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/client/init',
        method: 'POST',
        status: 404,
        code: 'UPSTREAM_TUNNEL_UNAVAILABLE',
        message: 'Cloudflare Tunnel error (1033)',
      })
    ).toBe('upstream-tunnel-unavailable')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/client/init',
        method: 'POST',
        status: 503,
        code: 'UPSTREAM_UNREACHABLE',
        message: 'connect ECONNREFUSED 127.0.0.1:19081',
      })
    ).toBe('upstream-unreachable')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/client/init',
        method: 'POST',
        status: 404,
      })
    ).toBe('client-init-missing')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/client/init',
        method: 'POST',
        status: 426,
        code: null,
      })
    ).toBe('client-contract-mismatch')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/client/init',
        method: 'POST',
        status: 500,
        code: 'SERVICE_UNAVAILABLE',
      })
    ).toBe('client-init-5xx')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/auth/session:resolve',
        method: 'POST',
        status: 426,
        code: 'CLIENT_CONTRACT_MISMATCH',
      })
    ).toBe('client-contract-mismatch')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/auth/login',
        method: 'POST',
        status: 500,
        code: 'BFF_NOT_CONFIGURED',
      })
    ).toBe('bff-not-configured')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/auth/login',
        method: 'POST',
        status: 503,
      })
    ).toBe('login-5xx')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/auth/passkeys/login/options',
        method: 'POST',
        status: 403,
      })
    ).toBe('passkeys-login-forbidden')

    const challengeProbe = {
      path: '/api/v1/auth/passkeys/login/options',
      method: 'POST',
      status: 403,
      code: 'CHALLENGE_REQUIRED',
      body: {
        success: false,
        error: {
          code: 'CHALLENGE_REQUIRED',
          challenge_required: true,
          turnstile_site_key: 'public-test-site-key',
        },
      },
    }
    expect(classifyAuthBootstrapProbe(challengeProbe)).toBeNull()
    expect(classifyAuthBootstrapProbe({ ...challengeProbe, body: null })).toBe(
      'passkeys-login-forbidden'
    )
    expect(
      classifyAuthBootstrapProbe({
        ...challengeProbe,
        body: {
          ...challengeProbe.body,
          error: { ...challengeProbe.body.error, turnstile_site_key: '' },
        },
      })
    ).toBe('passkeys-login-forbidden')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/auth/passkeys/login/options',
        method: 'POST',
        status: 503,
        code: 'SIGNATURE_VERIFIER_UNAVAILABLE',
        message: 'Request integrity verification unavailable',
      })
    ).toBeNull()

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/auth/google/start?intent=login&return_to=%2F',
        method: 'GET',
        status: 404,
      })
    ).toBe('google-start-missing')

    expect(
      classifyAuthBootstrapProbe({
        path: '/api/v1/auth/google/start?intent=login&return_to=%2F',
        method: 'GET',
        status: 503,
        code: 'GOOGLE_AUTH_DISABLED',
        message: 'Google login is temporarily unavailable.',
      })
    ).toBeNull()
  })

  it('uses the latest probe per endpoint when classifying local audit blockers', () => {
    const probes = [
      {
        path: '/api/v1/client/init',
        method: 'POST',
        status: 503,
        code: 'UPSTREAM_TIMEOUT',
        message: 'timed out',
      },
      {
        path: '/api/v1/client/init',
        method: 'POST',
        status: 200,
        code: null,
        message: null,
      },
      {
        path: '/api/v1/auth/login',
        method: 'POST',
        status: 401,
        code: null,
        message: 'Incorrect username or password',
      },
      {
        path: '/api/v1/auth/passkeys/login/options',
        method: 'POST',
        status: 503,
        code: 'SIGNATURE_VERIFIER_UNAVAILABLE',
        message: 'Request integrity verification unavailable',
      },
    ]

    expect(getLatestAuthBootstrapProbes(probes)).toHaveLength(3)
    expect(findLocalAuditEnvironmentBlockedProbe(probes)).toBeNull()
    expect(findFatalAuthBootstrapProbe(probes)).toBeNull()
  })

  it('finds and formats the first fatal auth bootstrap probe', () => {
    const fatalProbe = findFatalAuthBootstrapProbe([
      {
        path: '/api/v1/client/init',
        method: 'POST',
        status: 200,
        code: null,
        message: null,
      },
      {
        path: '/api/v1/auth/login',
        method: 'POST',
        status: 500,
        code: 'BFF_NOT_CONFIGURED',
        message: 'Internal BFF origin or shared secret is not configured.',
      },
    ])

    expect(fatalProbe).toEqual({
      path: '/api/v1/auth/login',
      method: 'POST',
      status: 500,
      code: 'BFF_NOT_CONFIGURED',
      message: 'Internal BFF origin or shared secret is not configured.',
      kind: 'bff-not-configured',
    })

    expect(buildAuthBootstrapProbeSummary(fatalProbe!)).toBe(
      'POST /api/v1/auth/login -> HTTP 500 BFF_NOT_CONFIGURED'
    )
    expect(formatFatalAuthBootstrapProbe(fatalProbe!)).toContain(
      'Pages BFF environment is not configured'
    )
  })

  it('formats edge tunnel failures as upstream availability problems', () => {
    const fatalProbe = findFatalAuthBootstrapProbe([
      {
        path: '/api/v1/client/init',
        method: 'POST',
        status: 404,
        code: 'UPSTREAM_TUNNEL_UNAVAILABLE',
        message: 'Cloudflare Tunnel error (1033)',
      },
    ])

    expect(fatalProbe).toEqual({
      path: '/api/v1/client/init',
      method: 'POST',
      status: 404,
      code: 'UPSTREAM_TUNNEL_UNAVAILABLE',
      message: 'Cloudflare Tunnel error (1033)',
      kind: 'upstream-tunnel-unavailable',
    })
    expect(formatFatalAuthBootstrapProbe(fatalProbe!)).toContain(
      'API upstream is unavailable at the edge'
    )
  })

  it('formats local upstream reachability failures as bootstrap blockers', () => {
    const fatalProbe = findFatalAuthBootstrapProbe([
      {
        path: '/api/v1/client/init',
        method: 'POST',
        status: 503,
        code: 'UPSTREAM_UNREACHABLE',
        message: 'connect ECONNREFUSED 127.0.0.1:19081',
      },
    ])

    expect(fatalProbe).toEqual({
      path: '/api/v1/client/init',
      method: 'POST',
      status: 503,
      code: 'UPSTREAM_UNREACHABLE',
      message: 'connect ECONNREFUSED 127.0.0.1:19081',
      kind: 'upstream-unreachable',
    })
    expect(formatFatalAuthBootstrapProbe(fatalProbe!)).toContain(
      'API upstream is unreachable from the local preview'
    )
  })

  it('formats local audit upstream timeouts as environment blockers', () => {
    const blockedProbe = findLocalAuditEnvironmentBlockedProbe([
      {
        path: '/api/v1/client/init',
        method: 'POST',
        status: 503,
        code: 'UPSTREAM_TIMEOUT',
        message: 'Auth bootstrap probe timed out after 10000ms',
      },
    ])

    expect(blockedProbe).toMatchObject({
      path: '/api/v1/client/init',
      code: 'UPSTREAM_TIMEOUT',
    })
    expect(formatLocalAuditEnvironmentBlockedProbe(blockedProbe!)).toContain(
      'Local audit environment blocked because Docker/local backend upstream is unreachable'
    )
  })

  it('formats client-init upstream 5xx failures as bootstrap blockers', () => {
    const fatalProbe = findFatalAuthBootstrapProbe([
      {
        path: '/api/v1/client/init',
        method: 'POST',
        status: 500,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Unable to process request. Please try again later.',
      },
    ])

    expect(fatalProbe).toEqual({
      path: '/api/v1/client/init',
      method: 'POST',
      status: 500,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Unable to process request. Please try again later.',
      kind: 'client-init-5xx',
    })
    expect(formatFatalAuthBootstrapProbe(fatalProbe!)).toContain(
      'client init returned an upstream 5xx'
    )
  })

  it('keeps the auth bootstrap probe contract aligned with public auth warmup endpoints', () => {
    const definitions = getAuthBootstrapProbeDefinitions()

    expect(validateAuthBootstrapContract()).toEqual([])
    expect(definitions.map((probe) => probe.path)).toEqual([
      '/api/v1/client/init',
      '/api/v1/auth/session:resolve',
      '/api/v1/auth/login',
      '/api/v1/auth/passkeys/login/options',
      '/api/v1/auth/google/start?intent=login&return_to=%2F',
    ])
    expect(definitions[0]).toMatchObject({
      method: 'POST',
      attachContract: false,
      body: {
        client_fingerprint: 'auth-bootstrap-probe',
        force_reissue: true,
      },
    })
    expect(definitions[2]).toMatchObject({
      method: 'POST',
      attachContract: true,
      body: {
        username: 'invalid-smoke-user',
        password: 'invalid-smoke-password',
        client_fingerprint: 'auth-bootstrap-probe',
      },
    })
    expect(definitions[3]).toMatchObject({
      method: 'POST',
      attachContract: true,
      body: {
        client_fingerprint: 'auth-bootstrap-probe',
      },
    })
    expect(definitions[4]).toMatchObject({
      method: 'GET',
      attachContract: false,
      redirect: 'manual',
    })
  })

  it('stops probing after a fatal client-init failure', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).pathname === '/') {
        return new Response('<!doctype html>', {
          status: 200,
          headers: {
            'Content-Type': 'text/html',
            'Set-Cookie': '__Host-momi_origin_csrf=probe-csrf; Path=/; Secure; SameSite=Lax',
          },
        })
      }

      return new Response(
        JSON.stringify({
          code: 'UPSTREAM_UNREACHABLE',
          message: 'connect ECONNREFUSED 127.0.0.1:19081',
        }),
        {
          status: 503,
          headers: {
            'Content-Type': 'application/json',
          },
        }
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const results = await probeAuthBootstrapEndpoints('https://momichan.com', {
      probeIntervalMs: 0,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(results).toEqual([
      expect.objectContaining({
        path: '/api/v1/client/init',
        method: 'POST',
        status: 503,
        code: 'UPSTREAM_UNREACHABLE',
      }),
    ])
  })

  it('acquires and mirrors the origin CSRF cookie for unsafe bootstrap probes', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname === '/') {
        return new Response('<!doctype html>', {
          status: 200,
          headers: {
            'Content-Type': 'text/html',
            'Set-Cookie': '__Host-momi_origin_csrf=probe-csrf; Path=/; Secure; SameSite=Lax',
          },
        })
      }

      const headers = new Headers(init?.headers)
      expect(headers.get('Cookie')).toBe('__Host-momi_origin_csrf=probe-csrf')
      expect(headers.get('X-Origin-CSRF')).toBe('probe-csrf')

      return new Response(
        JSON.stringify({
          code: 'UPSTREAM_UNREACHABLE',
          message: 'stop after the CSRF assertion',
        }),
        {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const results = await probeAuthBootstrapEndpoints('https://momichan.com', {
      probeIntervalMs: 0,
    })

    expect(results).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['structured error', 'client-init-5xx', 'SERVICE_UNAVAILABLE'],
    ['HTML tunnel error', 'upstream-tunnel-unavailable', 'UPSTREAM_TUNNEL_UNAVAILABLE'],
    ['transport error', 'upstream-unreachable', 'UPSTREAM_UNREACHABLE'],
  ])('keeps opaque values out of diagnostics for a %s', async (scenario, kind, code) => {
    const canary = 'opaque-fixture-value-not-for-output'
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        if (scenario === 'transport error') throw new Error(canary)
        return new Response(
          scenario === 'structured error'
            ? JSON.stringify({ code: 'SERVICE_UNAVAILABLE', message: canary })
            : `<title>${canary}</title><p>Cloudflare Tunnel error</p>`,
          { status: 503 }
        )
      })
    )

    const result = await probeAuthBootstrapEndpoint(
      'https://probe-fixture.invalid',
      getAuthBootstrapProbeDefinitions()[0]!
    )
    const fatal = findFatalAuthBootstrapProbe([result])
    expect(fatal?.kind).toBe(kind)
    const diagnostics = [
      buildAuthBootstrapProbeSummary(result),
      formatFatalAuthBootstrapProbe(fatal!),
    ]
    expect(diagnostics.every((text) => !text.includes(canary))).toBe(true)
    expect(diagnostics.every((text) => text.includes(code))).toBe(true)
  })

  it('reports malformed signing credentials without exposing their value or making a request', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    const canary = 'opaque-invalid-header-fixture'
    const result = await probeAuthBootstrapEndpoint(
      'https://probe-fixture.invalid',
      getAuthBootstrapProbeDefinitions()[1]!,
      { clientCredentials: { clientToken: `${canary}\ninvalid`, clientSecret: 'fixture-key' } }
    )

    expect(result).toMatchObject({
      status: 0,
      ok: false,
      code: 'AUTH_BOOTSTRAP_REQUEST_PREPARATION_FAILED',
      message: null,
      body: null,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    const fatal = findFatalAuthBootstrapProbe([result])
    expect(fatal?.kind).toBe('request-preparation-failed')
    const diagnostic = formatFatalAuthBootstrapProbe(fatal!)
    expect(diagnostic).toContain('no HTTP status')
    expect(diagnostic.includes(canary)).toBe(false)
  })

  it('does not classify a remote 200 as a local preparation failure', async () => {
    const code = 'AUTH_BOOTSTRAP_REQUEST_PREPARATION_FAILED'
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => Response.json({ code }))
    )

    const result = await probeAuthBootstrapEndpoint(
      'https://probe-fixture.invalid',
      getAuthBootstrapProbeDefinitions()[1]!
    )

    expect(result).toMatchObject({ status: 200, ok: true, code })
    expect(findFatalAuthBootstrapProbe([result])).toBeNull()
  })

  it('does not copy successful credential payloads into probe summaries', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            client_token: 'probe-client-token',
            client_secret: 'probe-client-secret',
          },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
          },
        }
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await probeAuthBootstrapEndpoint(
      'https://momichan.com',
      getAuthBootstrapProbeDefinitions()[0]!
    )

    expect(result.ok).toBe(true)
    expect(result.message).toBeNull()
    expect(buildAuthBootstrapProbeSummary(result)).not.toContain('probe-client-secret')
  })

  it(
    'does not reference the retired public passwordless options facade',
    async () => {
      const legacyPublicPath = ['/api/v1/auth', 'passwordless', 'options'].join('/')
      const files = ['src', 'functions', 'scripts']
        .map((path) => join(repoRoot, path))
        .flatMap(listFiles)
        .filter((path) => /\.(?:ts|tsx|vue|js|mjs|cjs)$/.test(path))
      const offenders: string[] = []
      const batchSize = 16
      for (let offset = 0; offset < files.length; offset += batchSize) {
        const matches = await Promise.all(
          files.slice(offset, offset + batchSize).map(async (path) => {
            const content = await readFile(path, 'utf8')
            return content.includes(legacyPublicPath) ? [relative(repoRoot, path)] : []
          })
        )
        offenders.push(...matches.flat())
      }

      expect(offenders).toEqual([])
    },
    // Scanning all application sources can exceed the default under full-suite load.
    30_000
  )
})
