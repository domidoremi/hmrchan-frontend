import { onScopeDispose, toValue, watch, type MaybeRefOrGetter } from 'vue'

const activeUpdateBlockers = new Map<string, Set<symbol>>()
const imperativeOwner = Symbol('imperative-update-blocker')
const blockerListeners = new Set<() => void>()

function normalizeBlockerId(value: string): string {
  return value.trim()
}

function notifyBlockerListeners(): void {
  blockerListeners.forEach((listener) => listener())
}

function setOwnedUpdateBlockerActive(id: string, active: boolean, owner: symbol): void {
  const normalizedId = normalizeBlockerId(id)
  if (!normalizedId) return
  const owners = activeUpdateBlockers.get(normalizedId)

  if (active) {
    if (owners) {
      owners.add(owner)
      return
    }
    activeUpdateBlockers.set(normalizedId, new Set([owner]))
  } else {
    if (!owners?.delete(owner) || owners.size > 0) return
    activeUpdateBlockers.delete(normalizedId)
  }

  notifyBlockerListeners()
}

export function setUpdateBlockerActive(id: string, active: boolean): void {
  setOwnedUpdateBlockerActive(id, active, imperativeOwner)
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
  const owner = Symbol('scoped-update-blocker')
  let currentId = ''

  const stop = watch(
    () => ({ id: normalizeBlockerId(toValue(id)), active: Boolean(toValue(active)) }),
    (next, previous) => {
      if (previous?.id && previous.id !== next.id) {
        setOwnedUpdateBlockerActive(previous.id, false, owner)
      }

      currentId = next.id
      if (!currentId) return
      setOwnedUpdateBlockerActive(currentId, next.active, owner)
    },
    { immediate: true }
  )

  onScopeDispose(() => {
    stop()
    if (currentId) {
      setOwnedUpdateBlockerActive(currentId, false, owner)
    }
  })
}
