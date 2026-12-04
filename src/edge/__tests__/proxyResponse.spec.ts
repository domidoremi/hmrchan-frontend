import { describe, expect, it, vi } from 'vitest'

import { buildProxyResponse, shouldOmitResponseBody } from '@/edge/proxyResponse'

describe('proxyResponse helpers', () => {
  it('preserves regular response bodies and headers', async () => {
    const upstream = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    })

    const response = buildProxyResponse(upstream, new Headers(upstream.headers), 'GET')

    await expect(response.json()).resolves.toEqual({ ok: true })
    expect(response.headers.get('Content-Type')).toBe('application/json')
  })

  it('delivers chunks before upstream EOF and propagates downstream cancellation', async () => {
    const encoder = new TextEncoder()
    const cancel = vi.fn()
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const upstream = new Response(
      new ReadableStream<Uint8Array>({
        start(streamController) {
          controller = streamController
          controller.enqueue(encoder.encode('event: snapshot\ndata: {}\n\n'))
        },
        cancel,
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    )

    const response = buildProxyResponse(upstream, new Headers(upstream.headers), 'GET')
    const reader = response.body!.getReader()

    expect(new TextDecoder().decode((await reader.read()).value)).toBe(
      'event: snapshot\ndata: {}\n\n'
    )
    controller.enqueue(encoder.encode(': heartbeat\n\n'))
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(': heartbeat\n\n')
    await reader.cancel('client disconnected')
    expect(cancel).toHaveBeenCalledWith('client disconnected')
  })

  it('propagates errors after a response has begun streaming', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const upstream = new Response(
      new ReadableStream<Uint8Array>({
        start(streamController) {
          controller = streamController
          controller.enqueue(new Uint8Array([1]))
        },
      })
    )
    const response = buildProxyResponse(upstream, new Headers(), 'GET')
    const reader = response.body!.getReader()
    await expect(reader.read()).resolves.toMatchObject({ done: false })

    const failure = new Error('upstream disconnected')
    controller.error(failure)
    await expect(reader.read()).rejects.toBe(failure)
  })

  it.each([204, 205, 304])('omits response bodies for status %s', async (status) => {
    const upstream = new Response(null, { status })
    const response = buildProxyResponse(upstream, new Headers(), 'GET')

    expect(shouldOmitResponseBody('GET', status)).toBe(true)
    expect(response.status).toBe(status)
    expect(response.body).toBeNull()
    await expect(response.text()).resolves.toBe('')
  })

  it('omits HEAD bodies and cancels the unused upstream stream', async () => {
    const cancel = vi.fn()
    const upstream = new Response(new ReadableStream({ cancel }))
    const response = buildProxyResponse(upstream, new Headers(), 'HEAD')

    expect(shouldOmitResponseBody('HEAD', upstream.status)).toBe(true)
    expect(response.body).toBeNull()
    await expect(response.text()).resolves.toBe('')
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('preserves an absent upstream body', () => {
    const response = buildProxyResponse(new Response(null), new Headers(), 'GET')

    expect(response.body).toBeNull()
    expect(shouldOmitResponseBody('GET', 200)).toBe(false)
  })
})
