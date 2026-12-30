import { onScopeDispose, toValue, watch, type MaybeRefOrGetter } from 'vue'

const activeUpdateBlockers = new Map<string, Set<symbol>>()
const manualOwner = Symbol('manual')
const blockerListeners = new Set<() => void>()

function normalizeBlockerId(value: string): string {
  return value.trim()
}

function notifyBlockerListeners(): void {
  blockerListeners.forEach((listener) => listener())
}

// Multiple reply forms can share a thread ID. Only notify when the visible IDs change.
function setBlockerOwner(id: string, owner: symbol, active: boolean): boolean {
  if (!id) return false
  const owners = activeUpdateBlockers.get(id)
  if (!active) {
    if (!owners?.delete(owner) || owners.size > 0) return false
    return activeUpdateBlockers.delete(id)
  }
  if (owners) {
    owners.add(owner)
    return false
  }
  activeUpdateBlockers.set(id, new Set([owner]))
  return true
}

export function setUpdateBlockerActive(id: string, active: boolean): void {
  if (setBlockerOwner(normalizeBlockerId(id), manualOwner, active)) {
    notifyBlockerListeners()
  }
}

export function hasActiveUpdateBlockers(): boolean {
  return activeUpdateBlockers.size > 0
}

export function getActiveUpdateBlockerIds(): string[] {
  return Array.from(activeUpdateBlockers.keys()).sort()
}

export function subscribeToUpdateBlockers(listener: () => void): () => void {
  blockerListeners.add(listener)
  return () => {
    blockerListeners.delete(listener)
  }
}

export function resetUpdateBlockersForTest(): void {
  activeUpdateBlockers.clear()
  blockerListeners.clear()
}

export function useUpdateBlocker(
  id: MaybeRefOrGetter<string>,
  active: MaybeRefOrGetter<boolean>
): void {
  const owner = Symbol()
  let currentId = ''

  function syncBlocker(nextId: string) {
    if (currentId === nextId) return
    const removed = setBlockerOwner(currentId, owner, false)
    const added = setBlockerOwner(nextId, owner, true)
    currentId = nextId
    if (removed || added) notifyBlockerListeners()
  }

  const stop = watch(() => (toValue(active) ? normalizeBlockerId(toValue(id)) : ''), syncBlocker, {
    immediate: true,
  })

  onScopeDispose(() => {
    stop()
    syncBlocker('')
  })
}
