import http from 'node:http'

const LOOPBACK = '127.0.0.1'
const STREAM_DELAY_MS = 40
const FORWARDED_HEADERS = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'if-range',
  'pragma',
  'range',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
  'service-worker',
])
const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization'])

function isClosedPathname(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return false
  if (/[?#\\\u0000-\u0020\u007f]/u.test(value)) return false
  return new URL(value, 'http://fixture.invalid').pathname === value
}

function copyRoutes(assets, media) {
  if (!(assets instanceof Map) || !(media instanceof Map)) {
    throw new TypeError('Fixture assets and media must be Maps')
  }
  const routes = new Map()
  for (const [kind, entries] of [
    ['asset', assets],
    ['media', media],
  ]) {
    for (const [pathname, entry] of entries) {
      if (!isClosedPathname(pathname) || routes.has(pathname)) {
        throw new TypeError('Fixture routes must have unique canonical pathnames')
      }
      if (
        !Buffer.isBuffer(entry?.bytes) ||
        typeof entry.contentType !== 'string' ||
        !entry.contentType ||
        /[^\u0020-\u007e]/u.test(entry.contentType)
      ) {
        throw new TypeError('Fixture routes require Buffer bytes and an ASCII content type')
      }
      if (entry.stream !== undefined && typeof entry.stream !== 'boolean') {
        throw new TypeError('Fixture stream must be a boolean')
      }
      if (entry.stream && (kind !== 'media' || entry.bytes.length < 2 || pathname === '/sw.js')) {
        throw new TypeError('Only media with at least two bytes can be streamed')
      }
      routes.set(pathname, {
        bytes: Buffer.from(entry.bytes),
        contentType: entry.contentType,
        stream: entry.stream === true,
        cacheControl:
          kind === 'media'
            ? 'public, max-age=0'
            : /\.(?:js|css)$/u.test(pathname) && pathname !== '/sw.js'
              ? 'public, max-age=0, must-revalidate'
              : 'no-store',
      })
    }
  }
  return routes
}

function selectedHeaders(request) {
  return Object.fromEntries(
    Object.entries(request.headers).filter(
      ([name, value]) => FORWARDED_HEADERS.has(name) && typeof value === 'string'
    )
  )
}

/** Create an opt-in, memory-only fixture origin and a closed HTTP proxy. */
export async function createSwBrowserFixtures({ assets, media, runId }) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(runId)) {
    throw new TypeError('Fixture runId must be a short opaque identifier')
  }
  const routes = copyRoutes(assets, media)
  const requests = []
  const denied = []
  const errors = []
  const failures = []
  const sockets = new Map()
  const upstreams = new Map()
  const timers = new Set()
  const servers = []
  let state = 'starting'
  let origin = ''
  let proxyOrigin = ''
  let closePromise

  function retainError(server, phase, error) {
    const code =
      typeof error?.code === 'string' && /^[A-Z0-9_]+$/u.test(error.code)
        ? error.code
        : 'FIXTURE_IO_ERROR'
    const record = {
      server,
      phase,
      code,
      message: 'Fixture I/O failed',
      at: new Date().toISOString(),
    }
    errors.push(record)
    failures.push(new Error(`${server} ${phase}: ${code}`))
  }

  function trackSocket(socket) {
    if (sockets.has(socket)) return
    sockets.set(
      socket,
      new Promise((resolve) =>
        socket.once('close', () => {
          sockets.delete(socket)
          resolve()
        })
      )
    )
    socket.on('error', () => {
      // Request and response handlers attribute unexpected transport errors.
    })
    if (state === 'closing' || state === 'closed') socket.destroy()
  }

  function deny(server, reason, response) {
    denied.push({ server, reason, at: new Date().toISOString() })
    if (!response) return
    response.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'close',
    })
    response.end('Fixture request denied\n')
  }

  function rejectProtocol(server, reason, socket) {
    deny(server, reason)
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  }

  function commonDenial(request) {
    if (state !== 'open') return 'fixture-not-open'
    if (request.socket.remoteAddress !== LOOPBACK) return 'peer-not-allowed'
    if (request.method !== 'GET') return 'method-not-allowed'
    if (
      request.rawHeaders.some(
        (name, index) => index % 2 === 0 && CREDENTIAL_HEADERS.has(name.toLowerCase())
      )
    )
      return 'credentials-not-allowed'
    if (
      request.headers['transfer-encoding'] !== undefined ||
      request.headers.expect !== undefined ||
      (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0')
    ) {
      return 'request-body-not-allowed'
    }
    const hostCount = request.rawHeaders.filter(
      (name, index) => index % 2 === 0 && name.toLowerCase() === 'host'
    ).length
    if (hostCount !== 1 || request.headers.host !== new URL(origin).host) return 'host-not-allowed'
    return null
  }

  function recordRequest(server, pathname, request, response) {
    const record = {
      id: requests.length + 1,
      server,
      pathname,
      headers: selectedHeaders(request),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      closedAt: null,
      status: 200,
      bytesWritten: 0,
      chunks: [],
      aborted: false,
    }
    requests.push(record)
    response.once('finish', () => {
      record.finishedAt = new Date().toISOString()
    })
    response.once('close', () => {
      record.closedAt = new Date().toISOString()
      if (!response.writableFinished) record.aborted = true
    })
    response.on('error', (error) => {
      if (state === 'open' && !request.aborted && !record.aborted) {
        retainError(server, 'response', error)
      }
    })
    request.once('aborted', () => {
      record.aborted = true
      response.destroy()
    })
    request.on('error', (error) => {
      if (state === 'open' && !request.aborted && !record.aborted)
        retainError(server, 'request', error)
    })
    return record
  }

  function writeBytes(response, record, bytes) {
    if (response.destroyed || state !== 'open') return
    response.write(bytes, (error) => {
      if (!error) {
        record.bytesWritten += bytes.length
        record.chunks.push({ bytesWritten: bytes.length, at: new Date().toISOString() })
      }
    })
  }

  function serveOrigin(request, response) {
    const reason = commonDenial(request)
    if (reason) return deny('origin', reason, response)
    if (!isClosedPathname(request.url) || !routes.has(request.url)) {
      return deny('origin', 'route-not-allowed', response)
    }
    const pathname = request.url
    const route = routes.get(pathname)
    const record = recordRequest('origin', pathname, request, response)
    const headers = {
      'Content-Type': pathname === '/sw.js' ? 'text/javascript; charset=utf-8' : route.contentType,
      'Cache-Control': route.cacheControl,
      'X-Content-Type-Options': 'nosniff',
    }
    if (pathname === '/sw.js') headers['Service-Worker-Allowed'] = '/'
    if (!route.stream) headers['Content-Length'] = String(route.bytes.length)
    response.writeHead(200, headers)
    if (!route.stream) {
      writeBytes(response, record, route.bytes)
      response.end()
      return
    }
    const split = Math.ceil(route.bytes.length / 2)
    writeBytes(response, record, route.bytes.subarray(0, split))
    const timer = setTimeout(() => {
      timers.delete(timer)
      writeBytes(response, record, route.bytes.subarray(split))
      if (!response.destroyed) response.end()
    }, STREAM_DELAY_MS)
    timers.add(timer)
    response.once('close', () => {
      clearTimeout(timer)
      timers.delete(timer)
    })
  }

  function serveProxy(request, response) {
    const reason = commonDenial(request)
    if (reason) return deny('proxy', reason, response)
    let target
    try {
      target = new URL(request.url)
    } catch {
      return deny('proxy', 'target-not-allowed', response)
    }
    if (
      target.origin !== origin ||
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      !routes.has(target.pathname) ||
      request.url !== `${origin}${target.pathname}`
    ) {
      return deny('proxy', 'target-not-allowed', response)
    }
    const record = recordRequest('proxy', target.pathname, request, response)
    const upstream = http.request(target, {
      method: 'GET',
      agent: false,
      headers: selectedHeaders(request),
    })
    upstreams.set(
      upstream,
      new Promise((resolve) =>
        upstream.once('close', () => {
          upstreams.delete(upstream)
          resolve()
        })
      )
    )
    upstream.on('socket', trackSocket)
    upstream.on('response', (incoming) => {
      const headers = { 'cache-control': 'no-store' }
      for (const name of [
        'cache-control',
        'content-type',
        'content-length',
        'service-worker-allowed',
        'x-content-type-options',
      ]) {
        if (incoming.headers[name] !== undefined) headers[name] = incoming.headers[name]
      }
      record.status = incoming.statusCode ?? 502
      response.writeHead(record.status, headers)
      incoming.on('data', (bytes) => {
        writeBytes(response, record, bytes)
        if (!response.writableEnded && !response.destroyed && response.writableNeedDrain)
          incoming.pause()
      })
      response.on('drain', () => incoming.resume())
      incoming.once('end', () => {
        if (!response.destroyed) response.end()
      })
      incoming.on('error', (error) => {
        if (state === 'open' && !record.aborted && !response.destroyed)
          retainError('proxy', 'upstream-body', error)
        response.destroy()
      })
      response.once('close', () => incoming.destroy())
    })
    upstream.on('error', (error) => {
      if (state !== 'open' || record.aborted || response.destroyed) return
      retainError('proxy', 'upstream-request', error)
      record.status = 502
      if (!response.headersSent)
        response.writeHead(502, { 'Cache-Control': 'no-store', Connection: 'close' })
      response.end()
    })
    response.once('close', () => upstream.destroy())
    upstream.end()
  }

  function makeServer(name, handler) {
    const server = http.createServer(
      { requestTimeout: 5000, headersTimeout: 5000, keepAliveTimeout: 1000 },
      handler
    )
    servers.push(server)
    server.on('connection', trackSocket)
    server.on('error', (error) => retainError(name, 'server', error))
    server.on('clientError', (_error, socket) => rejectProtocol(name, 'malformed-request', socket))
    server.on('connect', (_request, socket) => rejectProtocol(name, 'connect-not-allowed', socket))
    server.on('upgrade', (_request, socket) => rejectProtocol(name, 'upgrade-not-allowed', socket))
    server.on('checkContinue', (_request, response) =>
      deny(name, 'expectation-not-allowed', response)
    )
    server.on('checkExpectation', (_request, response) =>
      deny(name, 'expectation-not-allowed', response)
    )
    return server
  }

  function listen(server) {
    return new Promise((resolve, reject) => {
      const failed = (error) => {
        server.off('listening', listening)
        reject(error)
      }
      const listening = () => {
        server.off('error', failed)
        resolve(`http://${LOOPBACK}:${server.address().port}`)
      }
      server.once('error', failed)
      server.once('listening', listening)
      server.listen(0, LOOPBACK)
    })
  }

  function snapshot() {
    return structuredClone({
      runId,
      origin,
      proxyOrigin,
      state,
      requests,
      denied,
      errors,
      resources: {
        listeningServers: servers.filter((server) => server.listening).length,
        sockets: sockets.size,
        upstreams: upstreams.size,
        timers: timers.size,
      },
    })
  }

  function close() {
    closePromise ??= (async () => {
      state = 'closing'
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      const stopped = servers.map(
        (server, index) =>
          new Promise((resolve) => {
            if (!server.listening) return resolve()
            server.close((error) => {
              if (error) retainError(index === 0 ? 'origin' : 'proxy', 'close', error)
              resolve()
            })
          })
      )
      for (const upstream of upstreams.keys()) upstream.destroy()
      for (const socket of sockets.keys()) socket.destroy()
      await Promise.all(stopped)
      while (sockets.size || upstreams.size) {
        await Promise.all([...sockets.values(), ...upstreams.values()])
      }
      state = 'closed'
      if (failures.length)
        throw new AggregateError(failures, 'Fixture cleanup completed with retained I/O errors')
    })()
    return closePromise
  }

  try {
    origin = await listen(makeServer('origin', serveOrigin))
    proxyOrigin = await listen(makeServer('proxy', serveProxy))
    state = 'open'
  } catch {
    await close()
    throw new Error('Fixture servers failed to start')
  }
  return { origin, proxyOrigin, requests, denied, errors, close, snapshot }
}
