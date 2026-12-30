import { readonly, ref } from 'vue'
import { reportClientEvent } from '@/utils/clientReporter'

const isOpen = ref(false)
const turnstileSiteKey = ref('')

const challengeWaiters = new Set<(value: boolean) => void>()

function settleChallengeRequests(value: boolean) {
  for (const settle of challengeWaiters) {
    settle(value)
  }
  isOpen.value = false
}

export const clientChallengeState = {
  isOpen: readonly(isOpen),
  turnstileSiteKey: readonly(turnstileSiteKey),
}

export function setClientChallengeSiteKey(siteKey?: string | null) {
  if (typeof siteKey !== 'string') return
  const normalized = siteKey.trim()
  if (!normalized) return
  turnstileSiteKey.value = normalized
}

export function requestClientChallenge(
  siteKey?: string | null,
  options: { signal?: AbortSignal | null | undefined } = {}
): Promise<boolean> {
  const { signal } = options
  if (signal?.aborted) {
    return Promise.reject(signal.reason)
  }

  setClientChallengeSiteKey(siteKey)
  reportClientEvent(
    'client.challenge.requested',
    { hasSiteKey: Boolean(siteKey?.trim()) },
    { severity: 'warn' }
  )

  return new Promise<boolean>((resolve, reject) => {
    const cleanup = () => {
      challengeWaiters.delete(settle)
      signal?.removeEventListener('abort', onAbort)
    }
    const settle = (value: boolean) => {
      cleanup()
      resolve(value)
    }
    const onAbort = () => {
      cleanup()
      reject(signal?.reason)
      if (challengeWaiters.size === 0) {
        isOpen.value = false
      }
    }
    challengeWaiters.add(settle)
    signal?.addEventListener('abort', onAbort, { once: true })
    if (challengeWaiters.size === 1) {
      isOpen.value = true
    }
  })
}

export function resolveClientChallenge() {
  if (challengeWaiters.size === 0) {
    return
  }

  reportClientEvent('client.challenge.resolved')
  settleChallengeRequests(true)
}

export function dismissClientChallenge() {
  reportClientEvent('client.challenge.dismissed', undefined, { severity: 'warn' })
  settleChallengeRequests(false)
}
