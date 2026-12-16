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
const FALLBACK_LEADER_ELECTION_DELAY_MS = 250
const RECENT_MESSAGE_LIMIT = 256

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
  ) {
    return false
  }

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
  private leaseStorageUnavailable = false
  private readonly fallbackCandidates = new Map<string, number>()
  private readonly fallbackLeaders = new Map<string, number>()
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private fallbackElectionTimer: ReturnType<typeof setTimeout> | null = null
  private fallbackCandidateAnnounced = false
  private fallbackCandidateEchoed = false
  private started = false
  private leadership = false
  private lastMessageCounter = 0
  private readonly recentMessages = new Set<string>()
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
    if (typeof window === 'undefined') return
    if (this.started) return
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
          // A partially initialized channel must not interrupt startup cleanup.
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
      // Channel shutdown must not interrupt coordinator cleanup.
    }
    this.channel = null
    this.started = false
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
    if (this.leaseStorageUnavailable) {
      return this.acquireBestEffortLeadership()
    }
    if (
      !currentLease ||
      currentLease.tabId === this.tabId ||
      currentLease.expiresAt <= this.now()
    ) {
      if (!this.writeLeaderLease()) {
        return this.acquireBestEffortLeadership()
      }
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
        localStorage.removeItem(this.leaderStorageKey)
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
    const id = `${this.tabId}:${this.lastMessageCounter}`
    try {
      this.channel?.postMessage({ ...message, messageId: id })
    } catch {
      try {
        this.channel?.close()
      } catch {
        // Keep the storage fallback available if the channel has failed.
      }
      this.channel = null
      if (this.leaseStorageUnavailable) {
        this.syncLeadership(false)
      }
    }

    try {
      localStorage.setItem(
        this.messageStorageKey,
        JSON.stringify({
          id,
          payload: message,
        })
      )
    } catch {
      // BroadcastChannel remains usable when the storage message bus is blocked.
    }
  }

  private heartbeat(): void {
    if (typeof window === 'undefined') return

    if (!this.isDocumentVisible()) {
      this.releaseLeadership('hidden')
      return
    }

    if (this.leadership) {
      if (!this.leaseStorageUnavailable && !this.writeLeaderLease()) {
        if (!this.channel) {
          this.syncLeadership(false)
          return
        }
      }
      this.publishHeartbeat()
      return
    }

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
        this.handleIncomingMessage(
          parsed.payload,
          typeof parsed.id === 'string' && parsed.id ? parsed.id : undefined
        )
      } catch {
        // Ignore malformed storage bus payloads.
      }
    }
  }

  private handleIncomingMessage(rawMessage: unknown, envelopeId?: string): void {
    if (!isCoordinatorMessage(rawMessage)) return
    if (rawMessage.senderTabId === this.tabId) return

    const { messageId: rawMessageId, ...messagePayload } =
      rawMessage as AppUpdateCoordinatorMessage & {
        messageId?: unknown
      }
    const messageId =
      envelopeId ?? (typeof rawMessageId === 'string' && rawMessageId ? rawMessageId : undefined)
    const message = messagePayload as AppUpdateCoordinatorMessage
    const fingerprint = JSON.stringify(message)
    const keys = [
      messageId
        ? `id:${message.senderTabId}:${messageId}`
        : `payload:${message.senderTabId}:${fingerprint}`,
    ]
    if (keys.some((key) => this.recentMessages.has(key))) return
    for (const key of keys) this.rememberMessage(key)

    if (message.type === 'leader-candidate' && this.leadership) {
      this.fallbackCandidates.clear()
      this.publishHeartbeat()
    } else if (message.type === 'leader-candidate' && this.leaseStorageUnavailable) {
      this.fallbackCandidates.set(message.senderTabId, this.now())
      if (message.senderTabId < this.tabId) {
        this.clearFallbackElection()
      }
      if (!this.fallbackCandidateEchoed) {
        this.fallbackCandidateEchoed = true
        this.publishFallbackCandidate()
      }
      if (!this.fallbackCandidateAnnounced) {
        this.announceFallbackCandidate()
      }
    }

    if (message.type === 'leader-heartbeat') {
      if (this.leaseStorageUnavailable) {
        this.fallbackLeaders.set(message.senderTabId, this.now())
        this.fallbackCandidates.clear()
        this.fallbackCandidateAnnounced = false
        this.fallbackCandidateEchoed = false
        this.clearFallbackElection()
        if (this.leadership) {
          const hasLowerPriorityLeader = [...this.fallbackLeaders.keys()].some(
            (peerTabId) => peerTabId < this.tabId
          )
          if (hasLowerPriorityLeader) {
            this.syncLeadership(false)
          } else {
            this.publishHeartbeat()
          }
        }
      } else if (this.leadership) {
        const currentLease = this.readLeaderLease()
        if (this.leaseStorageUnavailable) {
          this.fallbackLeaders.set(message.senderTabId, this.now())
          this.fallbackCandidates.clear()
          this.fallbackCandidateAnnounced = false
          this.fallbackCandidateEchoed = false
          this.clearFallbackElection()
          if (message.senderTabId < this.tabId) {
            this.syncLeadership(false)
          } else {
            this.publishHeartbeat()
          }
        } else if (currentLease?.tabId !== this.tabId) {
          this.syncLeadership(false)
        }
      }
    }

    if (message.type === 'toast-release' && this.leaseStorageUnavailable) {
      this.fallbackLeaders.delete(message.senderTabId)
      if (this.started && !this.leadership && this.isDocumentVisible()) {
        this.ensureLeadership()
      }
    }

    this.onMessage?.(message)
  }

  private rememberMessage(key: string): void {
    this.recentMessages.add(key)
    while (this.recentMessages.size > RECENT_MESSAGE_LIMIT) {
      const oldest = this.recentMessages.values().next().value
      if (oldest === undefined) return
      this.recentMessages.delete(oldest)
    }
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
      return true
    }

    this.pruneFallbackPeers()
    if (this.fallbackLeaders.size > 0) {
      this.clearFallbackElection()
      return false
    }

    const hasHigherPriorityCandidate = [...this.fallbackCandidates.keys()].some(
      (peerTabId) => peerTabId < this.tabId
    )
    if (hasHigherPriorityCandidate || this.fallbackElectionTimer) return false

    this.announceFallbackCandidate()
    this.fallbackElectionTimer = setTimeout(() => {
      this.fallbackElectionTimer = null
      this.completeFallbackElection()
    }, FALLBACK_LEADER_ELECTION_DELAY_MS)
    return false
  }

  private announceFallbackCandidate(): void {
    if (this.fallbackCandidateAnnounced) return
    this.fallbackCandidateAnnounced = true
    this.publishFallbackCandidate()
  }

  private publishFallbackCandidate(): void {
    this.publish({
      type: 'leader-candidate',
      senderTabId: this.tabId,
      timestamp: this.now(),
    })
  }

  private publishHeartbeat(): void {
    this.publish({
      type: 'leader-heartbeat',
      senderTabId: this.tabId,
      timestamp: this.now(),
    })
  }

  private completeFallbackElection(): void {
    if (
      !this.started ||
      !this.leaseStorageUnavailable ||
      !this.channel ||
      !this.isDocumentVisible()
    ) {
      return
    }

    this.pruneFallbackPeers()
    if (this.fallbackLeaders.size > 0) return

    const hasHigherPriorityCandidate = [...this.fallbackCandidates.keys()].some(
      (peerTabId) => peerTabId < this.tabId
    )
    if (hasHigherPriorityCandidate) return

    this.syncLeadership(true)
    this.fallbackCandidateAnnounced = false
    this.fallbackCandidateEchoed = false
    this.publishHeartbeat()
  }

  private pruneFallbackPeers(): void {
    const now = this.now()
    for (const [peerTabId, lastSeenAt] of this.fallbackCandidates) {
      if (now - lastSeenAt >= this.leaseTtlMs) {
        this.fallbackCandidates.delete(peerTabId)
      }
    }
    for (const [peerTabId, lastSeenAt] of this.fallbackLeaders) {
      if (now - lastSeenAt >= this.leaseTtlMs) {
        this.fallbackLeaders.delete(peerTabId)
      }
    }
  }

  private clearFallbackElection(): void {
    if (this.fallbackElectionTimer === null) return
    clearTimeout(this.fallbackElectionTimer)
    this.fallbackElectionTimer = null
    this.fallbackCandidateAnnounced = false
  }

  private writeLeaderLease(): boolean {
    try {
      localStorage.setItem(
        this.leaderStorageKey,
        JSON.stringify({
          tabId: this.tabId,
          expiresAt: this.now() + this.leaseTtlMs,
        } satisfies LeaderLease)
      )
      return true
    } catch {
      this.leaseStorageUnavailable = true
      return false
    }
  }

  private readLeaderLease(): LeaderLease | null {
    let rawValue: string | null
    try {
      rawValue = localStorage.getItem(this.leaderStorageKey)
    } catch {
      this.leaseStorageUnavailable = true
      return null
    }

    if (!rawValue) return null

    let parsed: Partial<LeaderLease>
    try {
      parsed = JSON.parse(rawValue) as Partial<LeaderLease>
    } catch {
      return null
    }

    if (
      !parsed ||
      typeof parsed.tabId !== 'string' ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt)
    ) {
      return null
    }

    return {
      tabId: parsed.tabId,
      expiresAt: parsed.expiresAt,
    }
  }
}
