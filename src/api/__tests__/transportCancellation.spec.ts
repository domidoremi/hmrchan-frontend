import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('transport cancellation and concurrency', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('rejects a cancelled queued request without waiting for active requests', async () => {
    const { fetchWithTransportGuards } = await import('../client/transport')
    const releases: Array<() => void> = []
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => releases.push(() => resolve(new Response())))
    )
    vi.stubGlobal('fetch', fetchMock)
    const active = Array.from({ length: 4 }, () => fetchWithTransportGuards('/active', {}))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(4)

    const controller = new AbortController()
    const queued = fetchWithTransportGuards('/cancelled', { signal: controller.signal })
    const rejected = vi.fn()
    const observed = queued.catch(rejected)
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
    expect(fetchMock).toHaveBeenCalledTimes(4)

    releases.forEach((release) => release())
    await Promise.all([...active, observed])
    fetchMock.mockResolvedValue(new Response())
    await Promise.all(Array.from({ length: 4 }, () => fetchWithTransportGuards('/next', {})))
    expect(fetchMock).toHaveBeenCalledTimes(8)
  })

  it('cancels a rate-limit wait immediately and removes its timer', async () => {
    const { fetchWithTransportGuards, setRateLimitCooldown } = await import('../client/transport')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    setRateLimitCooldown(60_000)
    const controller = new AbortController()
    const rejected = vi.fn()
    const observed = fetchWithTransportGuards('/waiting', { signal: controller.signal }).catch(
      rejected
    )
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    await observed
  })

  it.each([
    { name: 'keeps the longer existing cooldown', nextWait: 1000, remainingWait: 5000 },
    { name: 'extends to a later cooldown', nextWait: 10_000, remainingWait: 10_000 },
  ])('$name before dispatching another request', async ({ nextWait, remainingWait }) => {
    const { fetchWithTransportGuards, setRateLimitCooldown } = await import('../client/transport')
    const response = new Response()
    const fetchMock = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', fetchMock)

    setRateLimitCooldown(6000)
    await vi.advanceTimersByTimeAsync(1000)
    setRateLimitCooldown(nextWait)
    const pending = fetchWithTransportGuards('/after-rate-limit', {})

    await vi.advanceTimersByTimeAsync(remainingWait - 1)
    expect(fetchMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toBe(response)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/after-rate-limit', {})
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    { name: 'delta seconds', retryAfter: '2', waitMs: 2000 },
    { name: 'zero seconds', retryAfter: '0', waitMs: 0 },
    { name: 'a capped seconds delay', retryAfter: '120', waitMs: 60_000 },
    { name: 'a future HTTP date', retryAfter: 'Sat, 19 Dec 2026 00:00:10 GMT', waitMs: 10_000 },
    {
      name: 'an RFC 850 HTTP date',
      retryAfter: 'Saturday, 19-Dec-26 00:00:10 GMT',
      waitMs: 10_000,
    },
    { name: 'an asctime HTTP date', retryAfter: 'Sat Dec 19 00:00:10 2026', waitMs: 10_000 },
    {
      name: 'a future RFC 850 two-digit year',
      retryAfter: 'Saturday, 01-Jan-50 00:00:10 GMT',
      waitMs: 60_000,
    },
    {
      name: 'an RFC 850 date more than fifty years ahead',
      retryAfter: 'Sunday, 20-Dec-76 00:00:00 GMT',
      waitMs: 0,
    },
    {
      name: 'an RFC 850 date across a century',
      now: '2099-12-31T23:59:50Z',
      retryAfter: 'Friday, 01-Jan-00 00:00:00 GMT',
      waitMs: 10_000,
    },
    { name: 'a capped HTTP date', retryAfter: 'Sat, 19 Dec 2026 00:02:00 GMT', waitMs: 60_000 },
    { name: 'an expired HTTP date', retryAfter: 'Fri, 18 Dec 2026 23:59:59 GMT', waitMs: 0 },
    { name: 'a missing header', retryAfter: null, waitMs: 5000 },
    { name: 'an invalid date', retryAfter: 'not-a-date', waitMs: 5000 },
    { name: 'negative seconds', retryAfter: '-2', waitMs: 5000 },
    { name: 'fractional seconds', retryAfter: '2.5', waitMs: 5000 },
    { name: 'partial seconds', retryAfter: '2seconds', waitMs: 5000 },
  ])('respects $name in Retry-After before the next fetch', async ({ retryAfter, waitMs, now }) => {
    vi.setSystemTime(new Date(now ?? '2026-12-19T00:00:00Z'))
    const { fetchWithTransportGuards } = await import('../client/transport')
    const rateLimited = new Response(null, {
      status: 429,
      headers: retryAfter === null ? {} : { 'Retry-After': retryAfter },
    })
    const success = new Response()
    const fetchMock = vi.fn().mockResolvedValueOnce(rateLimited).mockResolvedValue(success)
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchWithTransportGuards('/rate-limited', {})).resolves.toBe(rateLimited)

    const controller = new AbortController()
    const pending = fetchWithTransportGuards('/after-rate-limit', {
      signal: controller.signal,
    }).catch((error: unknown) => error)
    try {
      await vi.advanceTimersByTimeAsync(Math.max(0, waitMs - 1))
      expect(fetchMock).toHaveBeenCalledTimes(waitMs > 0 ? 1 : 2)
      await vi.advanceTimersByTimeAsync(waitMs > 0 ? 1 : 0)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      await expect(pending).resolves.toBe(success)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      controller.abort()
      await pending
    }
  })

  it('does not dispatch an already aborted request', async () => {
    const { fetchWithTransportGuards } = await import('../client/transport')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    controller.abort()
    await expect(
      fetchWithTransportGuards('/cancelled', { signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('parses Retry-After delta seconds and HTTP dates', async () => {
    const { parseRetryAfterSeconds } = await import('../client/retry-after')
    const now = Date.UTC(2030, 0, 1, 12)

    expect(parseRetryAfterSeconds('12', 60, now)).toBe(12)
    expect(parseRetryAfterSeconds(new Date(now + 3000).toUTCString(), 60, now)).toBe(3)
    expect(parseRetryAfterSeconds(new Date(now - 1000).toUTCString(), 60, now)).toBe(0)
    expect(parseRetryAfterSeconds('invalid', 5, now)).toBe(5)
  })
})
