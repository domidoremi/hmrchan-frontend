import { ApiError } from '@/api/client/error-mapping'
import { publicIdKey } from '@/types/publicId'

export function isMissingPostDetail(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 410)
}

export function isPostAccessDenied(error: unknown): error is ApiError {
  return error instanceof ApiError && (error.status === 401 || error.status === 403)
}

export function shouldDiscardPostDetail(error: unknown): boolean {
  return isPostAccessDenied(error) || isMissingPostDetail(error)
}

interface PostEntityRefreshState {
  active: Set<symbol>
  current: symbol | null
}

const refreshStates = new Map<string, PostEntityRefreshState>()
const invalidationListeners = new Set<(id: string) => void>()

export function subscribePostEntityInvalidation(listener: (id: string) => void) {
  invalidationListeners.add(listener)
  return () => {
    invalidationListeners.delete(listener)
  }
}

// An uncached preview can rule out reusing a result without owning a newer cache refresh.
export function notifyPostEntityInvalidation(id: string): void {
  const key = publicIdKey(id)
  for (const notify of invalidationListeners) notify(key)
}

export function trackPostEntityRefresh(id: string) {
  const uuid = publicIdKey(id)
  const state = refreshStates.get(uuid) ?? { active: new Set<symbol>(), current: null }
  const token = Symbol(uuid)
  state.active.add(token)
  refreshStates.set(uuid, state)

  const isActive = () => refreshStates.get(uuid) === state && state.active.has(token)

  return {
    isActive,
    start: () => {
      if (isActive()) state.current = token
    },
    isCurrent: () => isActive() && state.current === token,
    dispose: () => {
      state.active.delete(token)
      if (state.current === token) state.current = null
      if (state.active.size === 0 && refreshStates.get(uuid) === state) {
        refreshStates.delete(uuid)
      }
    },
  }
}

export function invalidatePostEntityRefresh(id: string): void {
  refreshStates.delete(publicIdKey(id))
  notifyPostEntityInvalidation(id)
}
