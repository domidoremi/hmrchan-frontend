import { matchesPublicId } from '@/types/publicId'
import { apiClient, type RequestConfig } from './client'

export type InboxCategory = 'interaction' | 'security' | 'system'
export type InboxStatus = 'all' | 'unread' | 'archived'
export type InboxPriority = 'low' | 'normal' | 'high' | 'critical'

export interface InboxActor {
  id: string
  username: string
  avatar_url?: string | null
}

export interface InboxMessage {
  id: string
  category: InboxCategory
  event_type: string
  priority: InboxPriority
  title: string
  body: string | null
  target_type?: string | null
  target_uuid?: string | null
  action_url?: string | null
  payload?: Record<string, unknown> | null
  aggregate_count: number
  is_read: boolean
  read_at?: string | null
  archived_at?: string | null
  first_event_at: string
  last_event_at: string
  created_at: string
  updated_at: string
  last_actor?: InboxActor | null
}

export interface InboxListResponse {
  items: InboxMessage[]
  next_cursor?: string | null
  has_more: boolean
}

export interface InboxSummaryCount {
  count: number
  is_capped: boolean
}

export interface InboxSummary {
  total: InboxSummaryCount
  categories: Record<InboxCategory, InboxSummaryCount>
}

export interface InboxMessageActionResponse {
  message: InboxMessage
  summary: InboxSummary
}

export interface InboxBulkActionResponse {
  count: number
  summary: InboxSummary
}

export interface InboxPreference {
  category: InboxCategory
  inbox_enabled: boolean
  email_enabled: boolean
}

export interface InboxPreferencesResponse {
  items: InboxPreference[]
}

export interface InboxPreferencesPatch {
  [key: string]:
    | {
        inbox_enabled?: boolean
        email_enabled?: boolean
      }
    | undefined
}

export type InboxStreamEvent =
  | {
      event: 'snapshot' | 'summary.updated'
      data: InboxSummary
    }
  | {
      event: 'message.created' | 'message.updated'
      data: InboxMessage
    }
  | {
      event: 'heartbeat'
      data: null
    }

interface RawSseFrame {
  event: string
  data: string
}

const STREAM_TIMEOUT = 24 * 60 * 60 * 1000
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50

function clampLimit(limit?: number): number {
  if (!limit || Number.isNaN(limit)) return DEFAULT_LIMIT
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT)
}

function isInboxCategory(value: unknown): value is InboxCategory {
  return value === 'interaction' || value === 'security' || value === 'system'
}

function isInboxCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isSummaryCount(value: InboxSummaryCount | undefined): boolean {
  return isInboxCount(value?.count) && typeof value?.is_capped === 'boolean'
}

function isInboxSummary(value: unknown): value is InboxSummary {
  if (!value || typeof value !== 'object') return false
  const summary = value as Partial<InboxSummary>
  return (
    isSummaryCount(summary.total) &&
    isSummaryCount(summary.categories?.interaction) &&
    isSummaryCount(summary.categories?.security) &&
    isSummaryCount(summary.categories?.system)
  )
}

function isInboxMessage(value: unknown): value is InboxMessage {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<InboxMessage>
  return Boolean(
    typeof item.id === 'string' &&
    item.id.trim().length > 0 &&
    isInboxCategory(item.category) &&
    typeof item.event_type === 'string' &&
    typeof item.title === 'string' &&
    typeof item.last_event_at === 'string' &&
    typeof item.created_at === 'string' &&
    typeof item.updated_at === 'string' &&
    isInboxCount(item.aggregate_count) &&
    (item.archived_at == null || typeof item.archived_at === 'string') &&
    typeof item.is_read === 'boolean'
  )
}

function readInboxMessage(value: unknown): InboxMessage | null {
  if (!isInboxMessage(value)) return null

  // Keep readable notifications when optional navigation or avatar data is unusable.
  const message = { ...value }
  if (message.action_url != null && typeof message.action_url !== 'string') {
    message.action_url = null
  }
  const actor = message.last_actor
  if (actor != null) {
    if (typeof actor.id !== 'string' || typeof actor.username !== 'string') {
      message.last_actor = null
    } else if (actor.avatar_url != null && typeof actor.avatar_url !== 'string') {
      message.last_actor = { ...actor, avatar_url: null }
    }
  }
  return message
}

function decodeInboxStreamEvent(frame: RawSseFrame): InboxStreamEvent | null {
  const { event } = frame
  if (event === 'heartbeat') return { event, data: null }
  if (!frame.data.trim()) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(frame.data)
  } catch {
    return null
  }

  const envelope = parsed && typeof parsed === 'object' && 'type' in parsed ? parsed : null
  if (envelope && envelope.type !== event) return null

  if (event === 'snapshot' || event === 'summary.updated') {
    const data = envelope ? ('summary' in envelope ? envelope.summary : undefined) : parsed
    return isInboxSummary(data) ? { event, data } : null
  }

  if (event === 'message.created' || event === 'message.updated') {
    const data = envelope ? ('message' in envelope ? envelope.message : undefined) : parsed
    const message = readInboxMessage(data)
    return message ? { event, data: message } : null
  }

  return null
}

export const MAX_INBOX_SSE_FRAME_CHARS = 256 * 1024

function assertInboxSseFrameSize(frame: string): void {
  if (frame.length > MAX_INBOX_SSE_FRAME_CHARS) {
    throw new Error(`Inbox SSE frame exceeds ${MAX_INBOX_SSE_FRAME_CHARS} characters`)
  }
}

export function splitInboxSseFrames(buffer: string): {
  frames: RawSseFrame[]
  remainder: string
} {
  const normalized = buffer.replace(/\r\n|\r/g, '\n').replace(/^\n+/, '')
  const segments = normalized.split('\n\n')
  let remainder = segments.pop() ?? ''
  // Preserve a possible split CRLF only while its frame is incomplete.
  if (buffer.endsWith('\r') && remainder.endsWith('\n')) {
    remainder = `${remainder.slice(0, -1)}\r`
  }
  const frames: RawSseFrame[] = []

  for (const segment of segments) {
    assertInboxSseFrameSize(segment)
    const trimmed = segment.trim()
    if (!trimmed) continue

    const lines = segment.split('\n')
    let event = 'message'
    const dataLines: string[] = []

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue
      const separatorIndex = line.indexOf(':')
      const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex)
      const rawValue = separatorIndex === -1 ? '' : line.slice(separatorIndex + 1)
      const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue

      if (field === 'event' && value) {
        event = value
      }
      if (field === 'data') {
        dataLines.push(value)
      }
    }

    frames.push({
      event,
      data: dataLines.join('\n'),
    })
  }

  assertInboxSseFrameSize(remainder)
  return { frames, remainder }
}

export async function consumeInboxStream(
  response: Response,
  options: {
    signal?: AbortSignal
    onEvent: (event: InboxStreamEvent) => void | Promise<void>
  }
): Promise<void> {
  const { signal, onEvent } = options

  if (!response.body) {
    throw new Error('Inbox stream body is not readable')
  }

  const reader = response.body.getReader()
  async function readEvents() {
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (signal?.aborted) return
      buffer += decoder.decode(value, { stream: !done })
      const { frames, remainder } = splitInboxSseFrames(done ? `${buffer}\n\n` : buffer)
      buffer = remainder
      for (const frame of frames) {
        const parsed = decodeInboxStreamEvent(frame)
        if (parsed) {
          await onEvent(parsed)
          if (signal?.aborted) return
        }
      }
      if (done) return
    }
  }

  let abortHandler: (() => void) | null = null
  try {
    if (!signal) {
      await readEvents()
      return
    }
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')

    // Race once per connection, including time spent awaiting an event handler.
    const aborted = new Promise<never>((_, reject) => {
      abortHandler = () => reject(new DOMException('Aborted', 'AbortError'))
      signal.addEventListener('abort', abortHandler, { once: true })
    })
    await Promise.race([readEvents(), aborted])
  } catch (error) {
    void reader.cancel(error).catch(() => undefined)
    throw error
  } finally {
    if (signal && abortHandler) {
      signal.removeEventListener('abort', abortHandler)
    }
    reader.releaseLock()
  }
}

async function patchInboxMessage(
  messageId: string,
  action: 'read' | 'archive',
  config?: RequestConfig
): Promise<InboxMessageActionResponse> {
  const response = await apiClient.patch<InboxMessageActionResponse>(
    `/inbox/${messageId}/${action}`,
    undefined,
    config
  )
  const message = readInboxMessage(response?.message)
  if (!message || !matchesPublicId(message.id, messageId) || !isInboxSummary(response.summary)) {
    throw new Error('Invalid inbox message response')
  }
  // The list and confirmed-message cache use the original row ID as their key.
  message.id = messageId
  return { ...response, message }
}

async function postInboxBulkAction(
  action: 'read-all' | 'archive-read',
  config?: RequestConfig
): Promise<InboxBulkActionResponse> {
  const response = await apiClient.post<InboxBulkActionResponse>(
    `/inbox/${action}`,
    undefined,
    config
  )
  if (!isInboxCount(response?.count) || !isInboxSummary(response.summary)) {
    throw new Error('Invalid inbox bulk response')
  }
  // Extra fields on a bulk receipt must never identify a single row for the store.
  return { count: response.count, summary: response.summary }
}

export const inboxService = {
  async getInbox(
    options?: {
      limit?: number
      cursor?: string | null
      category?: InboxCategory | 'all'
      status?: InboxStatus
    },
    config?: RequestConfig
  ): Promise<InboxListResponse> {
    const params = new URLSearchParams({
      limit: String(clampLimit(options?.limit)),
      status: options?.status ?? 'all',
    })

    if (options?.cursor) {
      params.set('cursor', options.cursor)
    }

    if (options?.category && options.category !== 'all') {
      params.set('category', options.category)
    }

    const page = await apiClient.get<InboxListResponse>(`/inbox?${params.toString()}`, config)
    if (!Array.isArray(page?.items)) throw new Error('Invalid inbox page')
    const items = page.items.map((item) => {
      const message = readInboxMessage(item)
      if (!message) throw new Error('Invalid inbox message')
      return message
    })
    return { ...page, items }
  },

  async getInboxSummary(config?: RequestConfig): Promise<InboxSummary> {
    const summary = await apiClient.get<InboxSummary>('/inbox/summary', config)
    if (!isInboxSummary(summary)) throw new Error('Invalid inbox summary')
    return summary
  },

  async getInboxPreferences(config?: RequestConfig): Promise<InboxPreferencesResponse> {
    const response = await apiClient.get<InboxPreferencesResponse>('/inbox/preferences', config)
    if (
      !Array.isArray(response?.items) ||
      !response.items.every(
        (item) =>
          isInboxCategory(item?.category) &&
          typeof item.inbox_enabled === 'boolean' &&
          typeof item.email_enabled === 'boolean'
      )
    ) {
      throw new Error('Invalid inbox preferences')
    }
    return response
  },

  async patchInboxPreferences(
    payload: InboxPreferencesPatch,
    config?: RequestConfig
  ): Promise<InboxPreferencesResponse> {
    return apiClient.patch<InboxPreferencesResponse>('/inbox/preferences', payload, config)
  },

  async markInboxRead(
    messageId: string,
    config?: RequestConfig
  ): Promise<InboxMessageActionResponse> {
    return patchInboxMessage(messageId, 'read', config)
  },

  async markAllInboxRead(config?: RequestConfig): Promise<InboxBulkActionResponse> {
    return postInboxBulkAction('read-all', config)
  },

  async archiveInboxMessage(
    messageId: string,
    config?: RequestConfig
  ): Promise<InboxMessageActionResponse> {
    return patchInboxMessage(messageId, 'archive', config)
  },

  async archiveReadInboxMessages(config?: RequestConfig): Promise<InboxBulkActionResponse> {
    return postInboxBulkAction('archive-read', config)
  },

  async openInboxStreamResponse(config?: RequestConfig): Promise<Response> {
    return apiClient.response('/inbox/stream', {
      ...config,
      method: 'GET',
      timeout: config?.timeout ?? STREAM_TIMEOUT,
      headers: {
        Accept: 'text/event-stream',
        'Cache-Control': 'no-cache',
        ...(config?.headers ?? {}),
      },
    })
  },
}
