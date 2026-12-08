// @vitest-environment node

import http from 'node:http'
import net from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createSwBrowserFixtures,
  type SwBrowserFixtures,
} from '../../../scripts/lib/sw-browser-fixtures.mjs'

const activeFixtures: SwBrowserFixtures[] = []
const workerBytes = Buffer.from(
  '/* built bytes remain intact */\nself.addEventListener("fetch",()=>{});\n'
)
const streamBytes = Buffer.from('first-stream-chunk:second-stream-chunk')

async function fixtures() {
  const fixture = await createSwBrowserFixtures({
    runId: 'fixture-test',
    assets: new Map([
      ['/sw.js', { bytes: workerBytes, contentType: 'application/octet-stream' }],
      [
        '/assets/startup.js',
        { bytes: Buffer.from('export const ready=true'), contentType: 'text/javascript' },
      ],
      ['/assets/startup.css', { bytes: Buffer.from('body{}'), contentType: 'text/css' }],
      [
        '/probe.html',
        { bytes: Buffer.from('<!doctype html><title>Probe</title>'), contentType: 'text/html' },
      ],
    ]),
    media: new Map([
      ['/native-stream.webm', { bytes: streamBytes, contentType: 'video/webm', stream: true }],
      ['/image.png', { bytes: Buffer.from([0, 1, 2, 255]), contentType: 'image/png' }],
    ]),
  })
  activeFixtures.push(fixture)
  return fixture
}

function request(
  fixture: SwBrowserFixtures,
  pathname: string,
  options: { proxy?: boolean; method?: string; headers?: http.OutgoingHttpHeaders } = {}
) {
  return new Promise<{
    status: number
    headers: http.IncomingHttpHeaders
    bytes: Buffer
    chunks: number[]
  }>((resolve, reject) => {
    const target = new URL(options.proxy ? fixture.proxyOrigin : fixture.origin)
    const started = performance.now()
    const outgoing = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: options.proxy ? `${fixture.origin}${pathname}` : pathname,
        method: options.method ?? 'GET',
        agent: false,
        headers: { Host: new URL(fixture.origin).host, ...options.headers },
      },
      (response) => {
        const bytes: Buffer[] = []
        const chunks: number[] = []
        response.on('data', (chunk: Buffer) => {
          bytes.push(chunk)
          chunks.push(performance.now() - started)
        })
        response.once('error', reject)
        response.once('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            bytes: Buffer.concat(bytes),
            chunks,
          })
        )
      }
    )
    outgoing.once('error', reject)
    outgoing.end()
  })
}

function rawRequest(origin: string, payload: string) {
  return new Promise<string>((resolve, reject) => {
    const url = new URL(origin)
    const socket = net.connect({ host: url.hostname, port: Number(url.port) })
    let result = ''
    socket.once('connect', () => socket.write(payload))
    socket.on('data', (bytes) => {
      result += bytes.toString('utf8')
    })
    socket.once('error', reject)
    socket.once('end', () => {
      socket.destroy()
      resolve(result)
    })
  })
}

afterEach(async () => {
  await Promise.all(activeFixtures.splice(0).map((fixture) => fixture.close()))
})

describe('service worker browser fixtures', () => {
  it('serves exact immutable bytes, worker scope, and fixed cache policies through both hops', async () => {
    const fixture = await fixtures()
    expect(new URL(fixture.origin).hostname).toBe('127.0.0.1')
    expect(new URL(fixture.proxyOrigin).hostname).toBe('127.0.0.1')
    expect(fixture.proxyOrigin).not.toBe(fixture.origin)
    for (const proxy of [false, true]) {
      const worker = await request(fixture, '/sw.js', {
        proxy,
        headers: {
          Range: 'bytes=0-',
          'If-Range': '"opaque-tag"',
          'Service-Worker': 'script',
          'Sec-Fetch-Mode': 'same-origin',
          'X-Not-Forwarded': 'discard-me',
        },
      })
      expect(worker.status).toBe(200)
      expect(worker.bytes.equals(workerBytes)).toBe(true)
      expect(worker.headers['content-type']).toMatch(/javascript/)
      expect(worker.headers['service-worker-allowed']).toBe('/')
      expect(worker.headers['cache-control']).toBe('no-store')
      expect(worker.headers['content-length']).toBe(String(workerBytes.length))
      for (const pathname of ['/assets/startup.js', '/assets/startup.css']) {
        const startup = await request(fixture, pathname, { proxy })
        expect(startup.status).toBe(200)
        expect(startup.headers['cache-control']).toBe('public, max-age=0, must-revalidate')
      }
      const image = await request(fixture, '/image.png', { proxy })
      expect(image.bytes).toEqual(Buffer.from([0, 1, 2, 255]))
      expect(image.headers['cache-control']).toBe('public, max-age=0')
    }
    const proxiedOrigin = fixture.requests
      .filter((entry) => entry.server === 'origin' && entry.pathname === '/sw.js')
      .at(-1)
    expect(proxiedOrigin?.headers).toEqual({
      range: 'bytes=0-',
      'if-range': '"opaque-tag"',
      'service-worker': 'script',
      'sec-fetch-mode': 'same-origin',
    })
    expect(fixture.requests.every((entry) => entry.finishedAt !== null && !entry.aborted)).toBe(
      true
    )
    expect(fixture.errors).toEqual([])
  })

  it('keeps unknown-length media streaming in two separated writes without a Content-Length', async () => {
    const fixture = await fixtures()
    for (const proxy of [false, true]) {
      const response = await request(fixture, '/native-stream.webm', { proxy })
      expect(response.bytes.equals(streamBytes)).toBe(true)
      expect(response.headers['content-length']).toBeUndefined()
      expect(response.headers['transfer-encoding']).toBe('chunked')
      expect(response.headers['cache-control']).toBe('public, max-age=0')
      expect(response.chunks).toHaveLength(2)
      expect(response.chunks[1]! - response.chunks[0]!).toBeGreaterThanOrEqual(25)
    }
    const originStreams = fixture.requests.filter((entry) => entry.server === 'origin')
    expect(originStreams).toHaveLength(2)
    for (const record of originStreams) {
      expect(record.chunks).toHaveLength(2)
      expect(record.bytesWritten).toBe(streamBytes.length)
      expect(record.finishedAt).not.toBeNull()
      expect(record.aborted).toBe(false)
      expect(
        Date.parse(record.chunks[1]!.at) - Date.parse(record.chunks[0]!.at)
      ).toBeGreaterThanOrEqual(25)
    }
  })

  it('rejects unapproved targets, host aliases, queries, credentials, request bodies, and non-GET methods', async () => {
    const fixture = await fixtures()
    for (const proxy of [false, true]) {
      for (const pathname of [
        '/missing',
        '/sw.js?secret=do-not-log',
        '/sw.js#fragment',
        '//sw.js',
        '/%2e/sw.js',
      ]) {
        expect((await request(fixture, pathname, { proxy })).status).toBe(403)
      }
      for (const headers of [
        { Host: 'localhost:9' },
        { Host: '127.0.0.1' },
        { Cookie: 'private-cookie-do-not-log' },
        { Authorization: 'Bearer private-token-do-not-log' },
        { 'Proxy-Authorization': 'Basic private-proxy-do-not-log' },
        { 'Content-Length': '1' },
      ]) {
        expect((await request(fixture, '/sw.js', { proxy, headers })).status).toBe(403)
      }
      expect((await request(fixture, '/sw.js', { proxy, method: 'POST' })).status).toBe(403)
    }
    const proxyHost = new URL(fixture.origin).host
    for (const target of [
      'http://external.invalid/private-do-not-log',
      `http://name:private-userinfo-do-not-log@${proxyHost}/sw.js`,
      `${fixture.proxyOrigin}/sw.js`,
      fixture.origin.replace('127.0.0.1', 'localhost') + '/sw.js',
    ]) {
      const result = await rawRequest(
        fixture.proxyOrigin,
        `GET ${target} HTTP/1.1\r\nHost: ${proxyHost}\r\nConnection: close\r\n\r\n`
      )
      expect(result).toContain('403 Forbidden')
    }
    expect(fixture.requests).toEqual([])
    const log = JSON.stringify(fixture.snapshot())
    for (const secret of ['private-', 'external.invalid', 'do-not-log', 'name:'])
      expect(log).not.toContain(secret)
    expect(fixture.denied.length).toBeGreaterThan(20)
    expect(fixture.errors).toEqual([])
  })

  it('refuses CONNECT and protocol upgrades without opening an upstream', async () => {
    const fixture = await fixtures()
    for (const origin of [fixture.origin, fixture.proxyOrigin]) {
      const host = new URL(fixture.origin).host
      expect(
        await rawRequest(origin, `CONNECT external.invalid:443 HTTP/1.1\r\nHost: ${host}\r\n\r\n`)
      ).toContain('403 Forbidden')
      expect(
        await rawRequest(
          origin,
          `GET /sw.js HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`
        )
      ).toContain('403 Forbidden')
    }
    expect(fixture.requests).toEqual([])
    expect(fixture.denied.map((entry) => entry.reason)).toEqual([
      'connect-not-allowed',
      'upgrade-not-allowed',
      'connect-not-allowed',
      'upgrade-not-allowed',
    ])
    expect(fixture.snapshot().resources.upstreams).toBe(0)
  })

  it('awaits owned sockets and pending streams on idempotent close and preserves abort observations', async () => {
    const fixture = await fixtures()
    const target = new URL(fixture.proxyOrigin)
    let incoming: http.IncomingMessage | undefined
    const firstChunk = new Promise<void>((resolve, reject) => {
      const outgoing = http.get(
        {
          hostname: target.hostname,
          port: target.port,
          agent: false,
          path: `${fixture.origin}/native-stream.webm`,
          headers: { Host: new URL(fixture.origin).host },
        },
        (response) => {
          incoming = response
          response.on('error', () => {
            /* Closing an active response deliberately aborts it. */
          })
          response.once('data', () => resolve())
        }
      )
      outgoing.once('error', reject)
    })
    await firstChunk
    expect(fixture.snapshot().resources.timers).toBe(1)
    const closing = fixture.close()
    expect(fixture.close()).toBe(closing)
    await closing
    incoming?.destroy()
    const snapshot = fixture.snapshot()
    expect(snapshot.state).toBe('closed')
    expect(snapshot.resources).toEqual({ listeningServers: 0, sockets: 0, upstreams: 0, timers: 0 })
    expect(snapshot.requests).toHaveLength(2)
    for (const record of snapshot.requests) {
      expect(record.aborted).toBe(true)
      expect(record.finishedAt).toBeNull()
      expect(record.closedAt).not.toBeNull()
      expect(record.bytesWritten).toBeGreaterThan(0)
      expect(record.bytesWritten).toBeLessThan(streamBytes.length)
    }
    expect(snapshot.errors).toEqual([])
    await expect(request(fixture, '/sw.js')).rejects.toThrow()
    expect(fixture.close()).toBe(closing)
  })

  it('validates all routes before listening and copies supplied buffers', async () => {
    for (const pathname of [
      'relative',
      '//host/path',
      '/a?query',
      '/a#fragment',
      '/a/../sw.js',
      '/a\\b',
    ]) {
      await expect(
        createSwBrowserFixtures({
          runId: 'invalid-routes',
          media: new Map(),
          assets: new Map([[pathname, { bytes: workerBytes, contentType: 'text/javascript' }]]),
        })
      ).rejects.toThrow('canonical pathnames')
    }
    const mutable = Buffer.from('original')
    const fixture = await createSwBrowserFixtures({
      runId: 'copied-input',
      media: new Map(),
      assets: new Map([['/sw.js', { bytes: mutable, contentType: 'text/javascript' }]]),
    })
    activeFixtures.push(fixture)
    mutable.fill(0)
    expect((await request(fixture, '/sw.js')).bytes.toString()).toBe('original')
    const snapshot = fixture.snapshot()
    snapshot.requests.splice(0)
    expect(fixture.requests).toHaveLength(1)
  })

  it('retains sanitized I/O failures and rejects repeated close only after cleanup has completed', async () => {
    const creation = vi.spyOn(http, 'createServer')
    const fixture = await fixtures()
    const server = creation.mock.results[0]?.value as http.Server | undefined
    creation.mockRestore()
    if (!server) throw new Error('Fixture origin server was not created')
    server.emit(
      'error',
      Object.assign(new Error('private-token-and-external-host-must-not-be-retained'), {
        code: 'EIO',
      })
    )
    const closing = fixture.close()
    await expect(closing).rejects.toMatchObject({ name: 'AggregateError' })
    expect(fixture.close()).toBe(closing)
    const snapshot = fixture.snapshot()
    expect(snapshot.state).toBe('closed')
    expect(snapshot.resources).toEqual({ listeningServers: 0, sockets: 0, upstreams: 0, timers: 0 })
    expect(snapshot.errors).toEqual([
      expect.objectContaining({ server: 'origin', phase: 'server', code: 'EIO' }),
    ])
    expect(JSON.stringify(snapshot.errors)).not.toContain('private-token')
    activeFixtures.splice(activeFixtures.indexOf(fixture), 1)
  })
})
