import { describe, expect, it, vi, beforeEach } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  response: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    patch: clientMocks.patch,
    post: clientMocks.post,
    response: clientMocks.response,
  },
}))

import {
  MAX_INBOX_SSE_FRAME_CHARS,
  consumeInboxStream,
  inboxService,
  splitInboxSseFrames,
} from '../inboxService'

describe('inboxService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('builds cursor-based inbox queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await inboxService.getInbox({
      limit: 80,
      cursor: 'cursor-1',
      category: 'security',
      status: 'archived',
    })

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/inbox?limit=50&status=archived&cursor=cursor-1&category=security',
      undefined
    )
  })

  it('sends the documented preferences patch payload', async () => {
    vi.mocked(clientMocks.patch).mockResolvedValueOnce({ items: [] })

    await inboxService.patchInboxPreferences({
      interaction: {
        inbox_enabled: true,
        email_enabled: false,
      },
    })

    expect(clientMocks.patch).toHaveBeenCalledWith(
      '/inbox/preferences',
      {
        interaction: {
          inbox_enabled: true,
          email_enabled: false,
        },
      },
      undefined
    )
  })

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ])(
    'splits SSE frames using %s line endings and preserves incomplete remainder chunks',
    (_lineEnding, lineEnding) => {
      const { frames, remainder } = splitInboxSseFrames(
        [
          'event: heartbeat',
          '',
          'event: summary.updated',
          'data: {"total":{"count":99,"is_capped":true},"categories":{"interaction":{"count":12,"is_capped":false},"security":{"count":2,"is_capped":false},"system":{"count":0,"is_capped":false}}}',
          '',
          'event: message.created',
          'data: {"id":"uuid-1"',
        ].join(lineEnding)
      )

      expect(frames).toEqual([
        { event: 'heartbeat', data: '' },
        {
          event: 'summary.updated',
          data: '{"total":{"count":99,"is_capped":true},"categories":{"interaction":{"count":12,"is_capped":false},"security":{"count":2,"is_capped":false},"system":{"count":0,"is_capped":false}}}',
        },
      ])
      expect(remainder).toBe('event: message.created\ndata: {"id":"uuid-1"')
    }
  )

  it('preserves a trailing CR when a CRLF separator spans helper calls', () => {
    const first = splitInboxSseFrames('event: heartbeat\r')
    expect(first.frames).toEqual([])
    expect(first.remainder).toBe('event: heartbeat\r')

    const second = splitInboxSseFrames(`${first.remainder}\n\r\n`)
    expect(second.frames).toEqual([{ event: 'heartbeat', data: '' }])
    expect(second.remainder).toBe('')
  })

  it.each(['complete', 'incomplete'])(
    'accepts a maximum-sized %s frame after a CRLF separator split across chunks',
    (frameState) => {
      const first = splitInboxSseFrames('event: heartbeat\r\n\r')
      const header = 'event: heartbeat\n:'
      const frame = header + 'x'.repeat(MAX_INBOX_SSE_FRAME_CHARS - header.length)
      const ending = frameState === 'complete' ? '\r\n\r\n' : ''

      expect(first.frames).toEqual([{ event: 'heartbeat', data: '' }])
      const next = splitInboxSseFrames(`${first.remainder}\n${frame}${ending}`)

      expect(next.frames).toEqual(
        frameState === 'complete' ? [{ event: 'heartbeat', data: '' }] : []
      )
      expect(next.remainder).toBe(frameState === 'complete' ? '' : frame)
    }
  )

  it.each([
    ['LF', ['\n']],
    ['CRLF', ['\r\n']],
    ['CR', ['\r']],
    ['mixed', ['\r\n', '\r', '\n']],
  ])('parses byte-by-byte SSE chunks with %s line endings', async (_label, lineEndings) => {
    const unread = { count: 1, is_capped: false }
    const summary = {
      total: unread,
      categories: { interaction: unread, security: unread, system: unread },
    }
    const lines = [
      'event: heartbeat',
      '',
      'event: summary.updated',
      `data: ${JSON.stringify(summary)}`,
      '',
      'event: heartbeat',
      '',
    ]
    const payload = lines
      .map((line, index) => line + lineEndings[index % lineEndings.length])
      .join('')
    const bytes = new TextEncoder().encode(payload)
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let index = 0; index < bytes.length; index += 1) {
            controller.enqueue(bytes.subarray(index, index + 1))
            controller.enqueue(new Uint8Array())
          }
          controller.close()
        },
      })
    )
    const onEvent = vi.fn()

    await consumeInboxStream(response, { onEvent })

    expect(onEvent.mock.calls).toEqual([
      [{ event: 'heartbeat', data: null }],
      [{ event: 'summary.updated', data: summary }],
      [{ event: 'heartbeat', data: null }],
    ])
    expect(response.body?.locked).toBe(false)
  })

  it.each(['\r\r', '\n\r', '\r\n\r'])(
    'delivers a heartbeat ending in %j while the connection remains open',
    async (lineEndings) => {
      const cancel = vi.fn()
      const response = new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`event: heartbeat${lineEndings}`))
          },
          cancel,
        })
      )
      const controller = new AbortController()
      const onEvent = vi.fn(() => controller.abort())

      await expect(
        consumeInboxStream(response, { signal: controller.signal, onEvent })
      ).rejects.toMatchObject({ name: 'AbortError' })

      expect(onEvent).toHaveBeenCalledExactlyOnceWith({ event: 'heartbeat', data: null })
      expect(cancel).toHaveBeenCalledOnce()
      expect(response.body?.locked).toBe(false)
    }
  )

  it('parses inbox SSE events from a fetch-readable stream', async () => {
    const encoder = new TextEncoder()
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('event: heartbeat\n\n'))
          controller.enqueue(
            encoder.encode(
              'event: summary.updated\ndata: {"total":{"count":2,"is_capped":false},"categories":{"interaction":{"count":1,"is_capped":false},"security":{"count":1,"is_capped":false},"system":{"count":0,"is_capped":false}}}\n\n'
            )
          )
          controller.enqueue(
            encoder.encode(
              'event: message.created\ndata: {"id":"uuid-1","category":"interaction","event_type":"comment.like","priority":"normal","title":"Test","body":"Body","aggregate_count":2,"is_read":false,"read_at":null,"archived_at":null,"first_event_at":"2026-03-31T00:00:00Z","last_event_at":"2026-03-31T01:00:00Z","created_at":"2026-03-31T00:00:00Z","updated_at":"2026-03-31T01:00:00Z","last_actor":{"id":"actor-1","username":"tester","avatar_url":null}}\n\n'
            )
          )
          controller.close()
        },
      })
    )

    const events: Array<{ event: string; data: unknown }> = []

    await consumeInboxStream(response, {
      onEvent(event) {
        events.push(event)
      },
    })

    expect(response.body?.locked).toBe(false)
    expect(events).toEqual([
      { event: 'heartbeat', data: null },
      {
        event: 'summary.updated',
        data: {
          total: { count: 2, is_capped: false },
          categories: {
            interaction: { count: 1, is_capped: false },
            security: { count: 1, is_capped: false },
            system: { count: 0, is_capped: false },
          },
        },
      },
      {
        event: 'message.created',
        data: expect.objectContaining({
          id: 'uuid-1',
          aggregate_count: 2,
          category: 'interaction',
        }),
      },
    ])
  })

  it('parses the server envelopes for inbox snapshots and read updates', async () => {
    const remainingUnread = { count: 1, is_capped: false }
    const noUnread = { count: 0, is_capped: false }
    const snapshot = {
      total: remainingUnread,
      unread_count: 1,
      unread_is_capped: false,
      categories: { interaction: remainingUnread, security: noUnread, system: noUnread },
    }
    const summary = {
      total: noUnread,
      unread_count: 0,
      unread_is_capped: false,
      categories: { interaction: noUnread, security: noUnread, system: noUnread },
    }
    const message = {
      id: '018f0000-0000-7000-8000-000000000001',
      category: 'interaction',
      event_type: 'comment.like',
      priority: 'normal',
      title: 'Test',
      aggregate_count: 2,
      is_read: true,
      read_at: '2026-03-31T02:00:00Z',
      first_event_at: '2026-03-31T00:00:00Z',
      last_event_at: '2026-03-31T01:00:00Z',
      created_at: '2026-03-31T00:00:00Z',
      updated_at: '2026-03-31T02:00:00Z',
    }
    const envelopes = [
      { type: 'snapshot', summary: snapshot },
      { type: 'message.updated', message },
      { type: 'summary.updated', summary },
    ]
    const encoder = new TextEncoder()
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const envelope of envelopes) {
            controller.enqueue(
              encoder.encode(`event: ${envelope.type}\ndata: ${JSON.stringify(envelope)}\n\n`)
            )
          }
          controller.close()
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    )
    const events: Array<{ event: string; data: unknown }> = []

    await consumeInboxStream(response, {
      onEvent: (event) => {
        events.push(event)
      },
    })

    expect(events).toEqual([
      { event: 'snapshot', data: expect.objectContaining({ total: remainingUnread }) },
      { event: 'message.updated', data: expect.objectContaining(message) },
      { event: 'summary.updated', data: expect.objectContaining({ total: noUnread }) },
    ])
  })

  it.each(['before reading', 'during a pending read'])(
    'releases the stream when aborted %s',
    async (timing) => {
      const cancel = vi.fn()
      const response = new Response(new ReadableStream<Uint8Array>({ cancel }))
      const controller = new AbortController()
      if (timing === 'before reading') controller.abort()

      const consuming = consumeInboxStream(response, {
        signal: controller.signal,
        onEvent: vi.fn(),
      })
      if (timing === 'during a pending read') controller.abort()

      await expect(consuming).rejects.toMatchObject({ name: 'AbortError' })
      expect(cancel).toHaveBeenCalledTimes(1)
      expect(response.body?.locked).toBe(false)
    }
  )

  it('stops delivering buffered events when a callback aborts the stream', async () => {
    const response = new Response('event: heartbeat\n\nevent: heartbeat\n\n')
    const controller = new AbortController()
    const onEvent = vi.fn(() => controller.abort())

    await expect(
      consumeInboxStream(response, { signal: controller.signal, onEvent })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(response.body?.locked).toBe(false)
  })

  it('accepts a large chunk containing individually bounded frames', async () => {
    const commentFrame = `: ${'x'.repeat(1024)}\n\n`
    const payload = commentFrame.repeat(
      Math.ceil(MAX_INBOX_SSE_FRAME_CHARS / commentFrame.length) + 1
    )
    const response = new Response(payload)
    const onEvent = vi.fn()

    await expect(consumeInboxStream(response, { onEvent })).resolves.toBeUndefined()
    expect(payload.length).toBeGreaterThan(MAX_INBOX_SSE_FRAME_CHARS)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('cancels the reader when an incomplete frame exceeds the size limit', async () => {
    const cancel = vi.fn()
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${'x'.repeat(MAX_INBOX_SSE_FRAME_CHARS + 1)}`))
      },
      cancel,
    })

    await expect(consumeInboxStream(new Response(stream), { onEvent: vi.fn() })).rejects.toThrow(
      'Inbox SSE frame exceeds'
    )
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(stream.locked).toBe(false)
  })
})
