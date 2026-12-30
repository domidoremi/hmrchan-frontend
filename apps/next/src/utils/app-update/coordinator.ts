export type AppUpdateCoordinatorMessage =
  | {
      type: 'leader-candidate'
      senderTabId: string
      timestamp: number
    }
  | {
      type: 'leader-heartbeat'
      senderTabId: string
      timestamp: number
    }
  | {
      type: 'update-available'
      senderTabId: string
      timestamp: number
      scriptUrl: string
    }
  | {
      type: 'activation-start'
      senderTabId: string
      timestamp: number
      scriptUrl: string
      mode: 'auto' | 'manual'
    }
  | {
      type: 'activation-complete'
      senderTabId: string
      timestamp: number
      mode: 'auto' | 'manual'
    }
  | {
      type: 'toast-release'
      senderTabId: string
      timestamp: number
      reason: string
    }

interface AppUpdateCoordinatorOptions {
  channelName?: string
  heartbeatIntervalMs?: number
  leaseTtlMs?: number
  now?: () => number
  isDocumentVisible?: () => boolean
  onLeadershipChange?: (isLeader: boolean) => void
  onMessage?: (message: AppUpdateCoordinatorMessage) => void
}

type LeaderLease = {
  tabId: string
  expiresAt: number
}

const DEFAULT_CHANNEL_NAME = 'hmrchan-app-update'
const DEFAULT_LEADER_STORAGE_KEY = '__hmrchan_app_update_leader__'
const DEFAULT_MESSAGE_STORAGE_KEY = '__hmrchan_app_update_message__'
const MAX_RECENT_MESSAGE_IDS = 256
const FALLBACK_ELECTION_DELAY_MS = 250

function createTabId(now: () => number): string {
  return `tab-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function isCoordinatorMessage(value: unknown): value is AppUpdateCoordinatorMessage {
  if (!value || typeof value !== 'object') return false
  const message = value as Record<string, unknown>
  if (
    typeof message['senderTabId'] !== 'string' ||
    !message['senderTabId'] ||
    typeof message['timestamp'] !== 'number' ||
    !Number.isFinite(message['timestamp'])
  )
    return false

  switch (message['type']) {
    case 'leader-candidate':
    case 'leader-heartbeat':
      return true
    case 'update-available':
      return typeof message['scriptUrl'] === 'string' && message['scriptUrl'].length > 0
    case 'activation-start':
      return (
        typeof message['scriptUrl'] === 'string' &&
        message['scriptUrl'].length > 0 &&
        (message['mode'] === 'auto' || message['mode'] === 'manual')
      )
    case 'activation-complete':
      return message['mode'] === 'auto' || message['mode'] === 'manual'
    case 'toast-release':
      return typeof message['reason'] === 'string'
    default:
      return false
  }
}

export class AppUpdateCoordinator {
  readonly tabId: string

  private readonly channelName: string
  private readonly heartbeatIntervalMs: number
  private readonly leaseTtlMs: number
  private readonly now: () => number
  private readonly isDocumentVisible: () => boolean
  private readonly onLeadershipChange: ((isLeader: boolean) => void) | undefined
  private readonly onMessage: ((message: AppUpdateCoordinatorMessage) => void) | undefined
  private channel: BroadcastChannel | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private started = false
  private leaseStorageUnavailable = false
  private fallbackElectionTimer: ReturnType<typeof setTimeout> | null = null
  private fallbackCandidateAnnounced = false
  private fallbackCandidateEchoed = false
  private readonly fallbackCandidates = new Map<string, number>()
  private readonly fallbackLeaders = new Map<string, number>()
  private leadership = false
  private lastMessageCounter = 0
  private readonly receivedMessageIds = new Set<string>()
  private readonly leaderStorageKey = DEFAULT_LEADER_STORAGE_KEY
  private readonly messageStorageKey = DEFAULT_MESSAGE_STORAGE_KEY
  private readonly boundHandleStorage = (event: StorageEvent) => this.handleStorage(event)
  private readonly boundHandleVisibility = () => this.handleVisibilityChange()

  constructor(options: AppUpdateCoordinatorOptions = {}) {
    this.channelName = options.channelName ?? DEFAULT_CHANNEL_NAME
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 4_000
    this.leaseTtlMs = options.leaseTtlMs ?? 12_000
    this.now = options.now ?? (() => Date.now())
    this.isDocumentVisible =
      options.isDocumentVisible ??
      (() => typeof document !== 'undefined' && document.visibilityState === 'visible')
    this.onLeadershipChange = options.onLeadershipChange
    this.onMessage = options.onMessage
    this.tabId = createTabId(this.now)
  }

  start(): void {
    if (typeof window === 'undefined' || this.started) return
    this.started = true

    if ('BroadcastChannel' in window) {
      let channel: BroadcastChannel | null = null
      try {
        channel = new BroadcastChannel(this.channelName)
        channel.addEventListener('message', (event: MessageEvent<unknown>) => {
          this.handleIncomingMessage(event.data)
        })
        this.channel = channel
      } catch {
        try {
          channel?.close()
        } catch {
          /* Startup still has the storage bus. */
        }
        this.channel = null
      }
    }

    window.addEventListener('storage', this.boundHandleStorage)
    document.addEventListener('visibilitychange', this.boundHandleVisibility)

    this.heartbeatTimer = setInterval(() => {
      this.heartbeat()
    }, this.heartbeatIntervalMs)

    this.ensureLeadership()
  }

  stop(): void {
    if (typeof window === 'undefined') return

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }

    window.removeEventListener('storage', this.boundHandleStorage)
    document.removeEventListener('visibilitychange', this.boundHandleVisibility)
    this.releaseLeadership('stop')
    try {
      this.channel?.close()
    } catch {
      /* Continue releasing all coordinator state. */
    }
    this.channel = null
    this.started = false
    this.fallbackCandidates.clear()
    this.fallbackLeaders.clear()
    this.fallbackCandidateEchoed = false
  }

  isLeader(): boolean {
    return this.leadership
  }

  ensureLeadership(): boolean {
    if (typeof window === 'undefined' || !this.isDocumentVisible()) {
      this.syncLeadership(false)
      return false
    }

    const currentLease = this.readLeaderLease()
    if (this.leaseStorageUnavailable) return this.acquireBestEffortLeadership()
    if (
      !currentLease ||
      currentLease.tabId === this.tabId ||
      currentLease.expiresAt <= this.now()
    ) {
      if (!this.writeLeaderLease()) return this.acquireBestEffortLeadership()
      this.clearFallbackElection()
      this.syncLeadership(true)
      this.publishHeartbeat()
      return true
    }

    this.syncLeadership(false)
    return false
  }

  releaseLeadership(reason: string): void {
    this.clearFallbackElection()
    const currentLease = this.readLeaderLease()
    if (currentLease?.tabId === this.tabId) {
      try {
        window.localStorage.removeItem(this.leaderStorageKey)
      } catch {
        this.leaseStorageUnavailable = true
      }
    }

    if (this.leadership) {
      this.publish({
        type: 'toast-release',
        senderTabId: this.tabId,
        timestamp: this.now(),
        reason,
      })
    }

    this.syncLeadership(false)
  }

  publish(message: AppUpdateCoordinatorMessage): void {
    if (typeof window === 'undefined') return

    this.lastMessageCounter += 1
    const messageId = `${this.tabId}:${this.lastMessageCounter}`
    try {
      this.channel?.postMessage({ ...message, messageId })
    } catch {
      try {
        this.channel?.close()
      } catch {
        /* Keep the storage bus available. */
      }
      this.channel = null
      if (this.leaseStorageUnavailable) this.syncLeadership(false)
    }

    try {
      window.localStorage.setItem(
        this.messageStorageKey,
        JSON.stringify({
          id: messageId,
          payload: message,
        })
      )
    } catch {
      /* BroadcastChannel works independently from the storage bus. */
    }
  }

  private heartbeat(): void {
    if (typeof window === 'undefined') return

    if (!this.isDocumentVisible()) {
      this.releaseLeadership('hidden')
      return
    }

    // Probe storage again so a recovered lease bus can replace the fallback election.
    this.ensureLeadership()
  }

  private handleVisibilityChange(): void {
    if (this.isDocumentVisible()) {
      this.ensureLeadership()
      return
    }

    this.releaseLeadership('hidden')
  }

  private handleStorage(event: StorageEvent): void {
    if (event.key === this.leaderStorageKey) {
      const currentLease = this.readLeaderLease()
      if (!currentLease && this.isDocumentVisible()) {
        this.ensureLeadership()
        return
      }

      if (currentLease?.tabId !== this.tabId && this.leadership) {
        this.syncLeadership(false)
      }
      return
    }

    if (event.key === this.messageStorageKey && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue) as { id?: unknown; payload?: unknown }
        this.handleIncomingMessage(parsed.payload, parsed.id)
      } catch {
        // Ignore malformed storage bus payloads.
      }
    }
  }

  private handleIncomingMessage(rawMessage: unknown, storageMessageId?: unknown): void {
    if (!isCoordinatorMessage(rawMessage)) return
    const { messageId: broadcastMessageId, ...message } =
      rawMessage as AppUpdateCoordinatorMessage & {
        messageId?: unknown
      }
    if (message.senderTabId === this.tabId) return

    const messageId = storageMessageId ?? broadcastMessageId
    if (typeof messageId === 'string' && messageId) {
      const key = `${message.senderTabId}:${messageId}`
      if (this.receivedMessageIds.has(key)) return
      this.receivedMessageIds.add(key)
      if (this.receivedMessageIds.size > MAX_RECENT_MESSAGE_IDS) {
        const oldestMessageId = this.receivedMessageIds.values().next().value
        if (oldestMessageId !== undefined) this.receivedMessageIds.delete(oldestMessageId)
      }
    }

    if (message.type === 'leader-candidate') {
      if (this.leadership) {
        this.fallbackCandidates.clear()
        this.publishHeartbeat()
      } else if (this.leaseStorageUnavailable) {
        this.fallbackCandidates.set(message.senderTabId, this.now())
        if (message.senderTabId < this.tabId) this.clearFallbackElection()
        if (!this.fallbackCandidateEchoed) {
          this.fallbackCandidateEchoed = true
          this.publishFallbackCandidate()
        }
        if (!this.fallbackCandidateAnnounced) this.announceFallbackCandidate()
      }
    }
    if (message.type === 'leader-heartbeat') {
      const currentLease = this.leaseStorageUnavailable ? null : this.readLeaderLease()
      if (this.leaseStorageUnavailable) {
        this.fallbackLeaders.set(message.senderTabId, this.now())
        this.fallbackCandidates.clear()
        this.clearFallbackElection()
        this.fallbackCandidateEchoed = false
        if (this.leadership) {
          if (message.senderTabId < this.tabId) this.syncLeadership(false)
          else this.publishHeartbeat()
        }
      } else if (this.leadership && currentLease?.tabId !== this.tabId) {
        this.syncLeadership(false)
      }
    }
    if (message.type === 'toast-release' && this.leaseStorageUnavailable) {
      this.fallbackLeaders.delete(message.senderTabId)
      if (this.started && !this.leadership && this.isDocumentVisible()) this.ensureLeadership()
    }

    this.onMessage?.(message)
  }

  private syncLeadership(nextLeadership: boolean): void {
    if (this.leadership === nextLeadership) return
    this.leadership = nextLeadership
    this.onLeadershipChange?.(nextLeadership)
  }

  private acquireBestEffortLeadership(): boolean {
    if (!this.channel || !this.isDocumentVisible()) {
      this.clearFallbackElection()
      this.syncLeadership(false)
      return false
    }
    if (this.leadership) {
      this.publishHeartbeat()
      return this.leadership
    }
    this.pruneFallbackPeers()
    if (this.fallbackLeaders.size > 0) {
      this.clearFallbackElection()
      return false
    }
    if (
      [...this.fallbackCandidates.keys()].some((id) => id < this.tabId) ||
      this.fallbackElectionTimer !== null
    )
      return false
    this.announceFallbackCandidate()
    this.fallbackElectionTimer = setTimeout(() => {
      this.fallbackElectionTimer = null
      if (
        !this.started ||
        !this.leaseStorageUnavailable ||
        !this.channel ||
        !this.isDocumentVisible()
      )
        return
      this.pruneFallbackPeers()
      if (
        this.fallbackLeaders.size ||
        [...this.fallbackCandidates.keys()].some((id) => id < this.tabId)
      )
        return
      this.syncLeadership(true)
      this.fallbackCandidateAnnounced = false
      this.fallbackCandidateEchoed = false
      this.publishHeartbeat()
    }, FALLBACK_ELECTION_DELAY_MS)
    return false
  }

  private announceFallbackCandidate(): void {
    if (this.fallbackCandidateAnnounced) return
    this.fallbackCandidateAnnounced = true
    this.publishFallbackCandidate()
  }

  private publishFallbackCandidate(): void {
    this.publish({ type: 'leader-candidate', senderTabId: this.tabId, timestamp: this.now() })
  }

  private publishHeartbeat(): void {
    this.publish({ type: 'leader-heartbeat', senderTabId: this.tabId, timestamp: this.now() })
  }

  private pruneFallbackPeers(): void {
    for (const peers of [this.fallbackCandidates, this.fallbackLeaders]) {
      for (const [id, lastSeenAt] of peers) {
        if (this.now() - lastSeenAt >= this.leaseTtlMs) peers.delete(id)
      }
    }
  }

  private clearFallbackElection(): void {
    if (this.fallbackElectionTimer !== null) clearTimeout(this.fallbackElectionTimer)
    this.fallbackElectionTimer = null
    this.fallbackCandidateAnnounced = false
  }

  private writeLeaderLease(): boolean {
    try {
      window.localStorage.setItem(
        this.leaderStorageKey,
        JSON.stringify({
          tabId: this.tabId,
          expiresAt: this.now() + this.leaseTtlMs,
        } satisfies LeaderLease)
      )
      this.leaseStorageUnavailable = false
      return true
    } catch {
      this.leaseStorageUnavailable = true
      return false
    }
  }

  private readLeaderLease(): LeaderLease | null {
    let rawValue: string | null
    try {
      rawValue = window.localStorage.getItem(this.leaderStorageKey)
      this.leaseStorageUnavailable = false
    } catch {
      this.leaseStorageUnavailable = true
      return null
    }
    if (!rawValue) return null

    try {
      const parsed = JSON.parse(rawValue) as Partial<LeaderLease>
      if (
        !parsed ||
        typeof parsed.tabId !== 'string' ||
        !parsed.tabId ||
        typeof parsed.expiresAt !== 'number' ||
        !Number.isFinite(parsed.expiresAt)
      ) {
        return null
      }

      return {
        tabId: parsed.tabId,
        expiresAt: parsed.expiresAt,
      }
    } catch {
      return null
    }
  }
}
