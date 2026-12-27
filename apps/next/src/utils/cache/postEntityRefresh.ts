import { ApiError } from '@/api/client/error-mapping'

export function isMissingPostDetail(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 410)
}

interface PostEntityRefreshState {
  active: Set<symbol>
  current: symbol | null
}

const refreshStates = new Map<string, PostEntityRefreshState>()

export function trackPostEntityRefresh(uuid: string) {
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

export function invalidatePostEntityRefresh(uuid: string): void {
  refreshStates.delete(uuid)
}
