import type { BrowsingHistoryItem } from '@/api'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import type { HistoryPaginationSnapshot } from './useHistoryPagination'

type HistoryReturnData = {
  pagination: HistoryPaginationSnapshot<BrowsingHistoryItem>
  total: number | null
}

let saved:
  | (HistoryReturnData & { current: string; position: number; target: string; pageSize: number })
  | undefined

export function clearHistoryReturnState() {
  saved = undefined
}

subscribeAuthSessionScope(clearHistoryReturnState)

function readHistoryEntry() {
  const entry = window.history.state as {
    current?: unknown
    position?: unknown
    forward?: unknown
  } | null
  if (!entry || typeof entry.position !== 'number' || typeof entry.current !== 'string') {
    return undefined
  }
  return { current: entry.current, position: entry.position, forward: entry.forward }
}

// Keep just one list in memory. Browser history contains no records or cursors.
export function saveHistoryReturnState(target: string, pageSize: number, data: HistoryReturnData) {
  const entry = readHistoryEntry()
  saved = entry
    ? { ...data, current: entry.current, position: entry.position, target, pageSize }
    : undefined
}

export function takeHistoryReturnState(pageSize: number) {
  const snapshot = saved
  clearHistoryReturnState()
  const entry = readHistoryEntry()
  if (
    snapshot &&
    entry &&
    snapshot.current === entry.current &&
    snapshot.position === entry.position &&
    snapshot.target === entry.forward &&
    snapshot.pageSize === pageSize
  ) {
    return snapshot
  }
  return undefined
}
