import type { RouteLocationNormalizedLoaded } from 'vue-router'
import JournalModuleFailure from '@/features/journal/JournalModuleFailure.vue'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'

// A fallback can commit at the requested URL. A normal legacy redirect is still a success.
export function openedNotificationTarget({
  name,
  redirectedFrom,
  matched,
}: RouteLocationNormalizedLoaded) {
  return (
    name !== 'not-found' &&
    name !== 'session-unavailable' &&
    !(name === 'login' && redirectedFrom) &&
    !(name === 'home' && redirectedFrom?.meta.guestOnly) &&
    !matched.some((record) => record.components?.['default'] === JournalModuleFailure)
  )
}

// Only keep the browser entry in memory. The live list and cursors belong to the store.
let previous: { current: string; forward: string; position: number } | undefined
subscribeAuthSessionScope(() => {
  previous = undefined
})

function historyEntry() {
  return window.history.state as {
    current?: unknown
    back?: unknown
    forward?: unknown
    position?: unknown
  } | null
}

export function rememberNotificationReturn(from: string, to: string) {
  const entry = historyEntry()
  previous =
    entry?.back === from && entry.current === to && typeof entry.position === 'number'
      ? { current: from, forward: to, position: entry.position - 1 }
      : undefined
}

export function isNotificationReturn() {
  const entry = historyEntry()
  // Forward and Back can revisit the same entry without another click on the message.
  if (
    previous &&
    entry?.current === previous.current &&
    entry.forward === previous.forward &&
    entry.position === previous.position
  )
    return true
  previous = undefined
  return false
}
