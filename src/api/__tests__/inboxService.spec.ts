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

  it('accepts empty and partial inbox preferences with boolean switches', async () => {
    const config = { skipErrorToast: true }
    const row = { category: 'security', inbox_enabled: false, email_enabled: false }
    for (const items of [[], [row]]) {
      clientMocks.get.mockResolvedValueOnce({ items })
      await expect(inboxService.getInboxPreferences(config)).resolves.toEqual({ items })
      expect(clientMocks.get).toHaveBeenLastCalledWith('/inbox/preferences', config)
    }
  })

  it.each([
    null,
    { items: { length: 0 } },
    { items: [null] },
    { items: [{ category: 'other', inbox_enabled: true, email_enabled: false }] },
    { items: [{ category: 'security', inbox_enabled: 1, email_enabled: true }] },
    { items: [{ category: 'system', inbox_enabled: true, email_enabled: 'false' }] },
    { items: [{ category: 'interaction', inbox_enabled: true }] },
  ])('rejects malformed inbox preferences (%#)', async (response) => {
    clientMocks.get.mockResolvedValueOnce(response)
    await expect(inboxService.getInboxPreferences()).rejects.toThrow('Invalid inbox preferences')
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

  describe('inbox response validation', () => {
    const none = { count: 0, is_capped: false }
    const summary = { total: none, categories: { interaction: none, security: none, system: none } }
    const message = {
      id: '018f0000-0000-7000-8000-000000000001',
      category: 'interaction',
      event_type: 'comment.like',
      priority: 'normal',
      title: 'Test',
      body: null,
      aggregate_count: 1,
      is_read: true,
      first_event_at: '2026-03-31T00:00:00Z',
      last_event_at: '2026-03-31T00:00:00Z',
      created_at: '2026-03-31T00:00:00Z',
      updated_at: '2026-03-31T01:00:00Z',
    }

    it('keeps readable rows and strips invalid inbox links and actor fields from a page', async () => {
      const actor = { id: 'actor', username: 'Reader' }
      const items = [
        { ...message, action_url: 42, last_actor: { ...actor, username: 7 } },
        { ...message, id: 'next', action_url: '/post', last_actor: { ...actor, avatar_url: {} } },
        { ...message, id: 'valid', last_actor: { ...actor, avatar_url: '/avatar.png' } },
      ]
      clientMocks.get.mockResolvedValueOnce({ items, has_more: true, next_cursor: 'next' })
      await expect(inboxService.getInbox()).resolves.toEqual({
        items: [
          { ...message, action_url: null, last_actor: null },
          {
            ...message,
            id: 'next',
            action_url: '/post',
            last_actor: { ...actor, avatar_url: null },
          },
          items[2],
        ],
        has_more: true,
        next_cursor: 'next',
      })
    })

    it.each([
      null,
      { ...message, id: ' ' },
      { ...message, archived_at: true },
      { ...message, aggregate_count: -1 },
    ])('rejects a malformed inbox row before accepting any page changes (%#)', async (bad) => {
      clientMocks.get.mockResolvedValueOnce({ items: [message, bad], has_more: false })
      await expect(inboxService.getInbox({ cursor: 'page' })).rejects.toThrow(
        'Invalid inbox message'
      )
    })

    it('rejects incomplete or invalid unread counts without suppressing the next valid snapshot', async () => {
      const invalid = [
        null,
        { total: none },
        { ...summary, total: { ...none, count: -1 } },
        { ...summary, categories: { ...summary.categories, interaction: { ...none, count: 1.5 } } },
      ]
      for (const data of invalid) {
        clientMocks.get.mockResolvedValueOnce(data)
        await expect(inboxService.getInboxSummary()).rejects.toThrow('Invalid inbox summary')
      }
      clientMocks.get.mockResolvedValueOnce(summary)
      await expect(inboxService.getInboxSummary()).resolves.toEqual(summary)

      const onEvent = vi.fn()
      const frames = [...invalid, summary].map(
        (data) => `event: snapshot\ndata: ${JSON.stringify(data)}\n\n`
      )
      await consumeInboxStream(new Response(frames.join('')), { onEvent })
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({ event: 'snapshot', data: summary })
    })

    it('flushes a final unterminated message split inside a UTF-8 character', async () => {
      const data = { ...message, title: '新回复' }
      const bytes = new TextEncoder().encode(
        `event: message.created\ndata: ${JSON.stringify(data)}`
      )
      const split = bytes.findIndex((byte) => byte > 127) + 1
      const response = new Response(
        new ReadableStream<Uint8Array>({
          start(stream) {
            stream.enqueue(bytes.subarray(0, split))
            stream.enqueue(bytes.subarray(split))
            stream.close()
          },
        })
      )
      const onEvent = vi.fn()
      await consumeInboxStream(response, { onEvent, signal: new AbortController().signal })
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({ event: 'message.created', data })
    })

    it('normalizes optional inbox fields in a write receipt and a stream update', async () => {
      const row = { ...message, action_url: {}, last_actor: true }
      const expected = { ...message, action_url: null, last_actor: null }
      clientMocks.patch.mockResolvedValueOnce({ message: row, summary })
      await expect(inboxService.markInboxRead(message.id)).resolves.toEqual({
        message: expected,
        summary,
      })

      const onEvent = vi.fn()
      const frames = [{ ...message, id: '' }, row].map(
        (data) => `event: message.updated\ndata: ${JSON.stringify(data)}\n\n`
      )
      await consumeInboxStream(new Response(frames.join('')), { onEvent })
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({ event: 'message.updated', data: expected })
    })

    describe.each([
      { method: 'markInboxRead', path: 'read' },
      { method: 'archiveInboxMessage', path: 'archive' },
    ] as const)('$method', ({ method, path }) => {
      it('rejects a receipt for another row, including case changes to non-UUID IDs', async () => {
        clientMocks.patch.mockResolvedValueOnce({ message, summary })
        await expect(inboxService[method]('018f0000-0000-7000-8000-000000000002')).rejects.toThrow(
          'Invalid inbox message response'
        )
        clientMocks.patch.mockResolvedValueOnce({ message: { ...message, id: 'A' }, summary })
        await expect(inboxService[method]('a')).rejects.toThrow('Invalid inbox message response')
      })

      it('preserves the requested spelling of an equivalent UUID and forwards cancellation', async () => {
        const id = message.id.toUpperCase()
        const config = { signal: new AbortController().signal, skipErrorToast: true }
        clientMocks.patch.mockResolvedValueOnce({ message, summary })
        await expect(inboxService[method](id, config)).resolves.toEqual({
          message: { ...message, id },
          summary,
        })
        expect(clientMocks.patch).toHaveBeenCalledExactlyOnceWith(
          `/inbox/${id}/${path}`,
          undefined,
          config
        )
      })

      it('rejects incomplete receipts before applying either the row or the summary', async () => {
        clientMocks.patch.mockResolvedValueOnce({ message: { id: message.id }, summary })
        await expect(inboxService[method](message.id)).rejects.toThrow(
          'Invalid inbox message response'
        )
        clientMocks.patch.mockResolvedValueOnce({ message, summary: {} })
        await expect(inboxService[method](message.id)).rejects.toThrow(
          'Invalid inbox message response'
        )
      })
    })

    it.each([
      { method: 'markAllInboxRead', path: 'read-all' },
      { method: 'archiveReadInboxMessages', path: 'archive-read' },
    ] as const)('$method never supplies a row to the store', async ({ method, path }) => {
      clientMocks.post.mockResolvedValueOnce({ message, summary })
      await expect(inboxService[method]()).rejects.toThrow('Invalid inbox bulk response')
      clientMocks.post.mockResolvedValueOnce({ count: -1, summary })
      await expect(inboxService[method]()).rejects.toThrow('Invalid inbox bulk response')
      clientMocks.post.mockResolvedValueOnce({ count: 1, summary: null })
      await expect(inboxService[method]()).rejects.toThrow('Invalid inbox bulk response')
      const config = { signal: new AbortController().signal }
      clientMocks.post.mockResolvedValueOnce({ count: 0, message, summary })
      await expect(inboxService[method](config)).resolves.toEqual({ count: 0, summary })
      expect(clientMocks.post).toHaveBeenLastCalledWith(`/inbox/${path}`, undefined, config)
    })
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

  it('releases the stream reader lock after normal completion', async () => {
    const response = new Response('')

    await consumeInboxStream(response, { onEvent: vi.fn() })

    expect(response.body?.locked).toBe(false)
  })

  it('releases the stream reader lock when the signal is already aborted', async () => {
    const response = new Response('')
    const controller = new AbortController()
    controller.abort()

    await expect(
      consumeInboxStream(response, { signal: controller.signal, onEvent: vi.fn() })
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(response.body?.locked).toBe(false)
  })

  it('releases the stream reader lock when an active read is aborted', async () => {
    const cancel = vi.fn()
    const response = new Response(new ReadableStream<Uint8Array>({ cancel }))
    const controller = new AbortController()
    const consumption = consumeInboxStream(response, {
      signal: controller.signal,
      onEvent: vi.fn(),
    })

    controller.abort()

    await expect(consumption).rejects.toMatchObject({ name: 'AbortError' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(response.body?.locked).toBe(false)
  })

  it('stops dispatching buffered events when the first callback aborts the reader', async () => {
    const controller = new AbortController()
    const response = new Response('event: heartbeat\n\nevent: heartbeat\n\n')
    const onEvent = vi.fn(() => controller.abort())
    await expect(
      consumeInboxStream(response, { signal: controller.signal, onEvent })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(onEvent).toHaveBeenCalledOnce()
    expect(response.body?.locked).toBe(false)
  })

  it.each(['read', 'callback'] as const)(
    'releases the inbox reader during a pending %s without waiting for cancellation',
    async (phase) => {
      const cancellation = Promise.withResolvers<void>()
      const handler = Promise.withResolvers<void>()
      const started = Promise.withResolvers<void>()
      const cancel = vi.fn(() => cancellation.promise)
      const controller = new AbortController()
      const response = new Response(
        new ReadableStream<Uint8Array>({
          start(stream) {
            if (phase === 'callback') {
              stream.enqueue(new TextEncoder().encode('event: heartbeat\n\nevent: heartbeat\n\n'))
            }
          },
          cancel,
        })
      )
      const onEvent = vi.fn(() => {
        started.resolve()
        return handler.promise
      })
      const result = consumeInboxStream(response, { signal: controller.signal, onEvent }).catch(
        (error: unknown) => error
      )
      if (phase === 'callback') await started.promise
      controller.abort()
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      try {
        expect(cancel).toHaveBeenCalledOnce()
        expect(response.body?.locked).toBe(false)
      } finally {
        cancellation.resolve()
        handler.resolve()
        expect(await result).toMatchObject({ name: 'AbortError' })
      }
      expect(onEvent).toHaveBeenCalledTimes(phase === 'callback' ? 1 : 0)
    }
  )

  it('cancels the reader when an incomplete frame exceeds the size limit', async () => {
    const cancel = vi.fn()
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${'x'.repeat(MAX_INBOX_SSE_FRAME_CHARS + 1)}`))
      },
      cancel,
    })

    const response = new Response(stream)
    await expect(consumeInboxStream(response, { onEvent: vi.fn() })).rejects.toThrow(
      'Inbox SSE frame exceeds'
    )
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(response.body?.locked).toBe(false)
  })
})
