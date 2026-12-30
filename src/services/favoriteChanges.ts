import { useEventBus } from '@vueuse/core'
import type { FavoriteResponse } from '@/api/favoriteService'

export type FavoriteChange = { id: string; saved: boolean; observed?: true }

export function announceFavorite(id: string, saved: boolean): FavoriteChange {
  const detail = { id, saved }
  document.dispatchEvent(new CustomEvent('journalfavoritechange', { detail }))
  return detail
}

export type OfflineFavoriteChange =
  | { id: string; saved: true; item: FavoriteResponse }
  | { id: string; saved: false; removed: boolean }

// Keep the full row inside the app. Only the post ID and status belong in the DOM event.
const offlineChanges = useEventBus<OfflineFavoriteChange>(Symbol('offlineFavoriteChanges'))
export const onOfflineFavoriteChange = offlineChanges.on

export function publishOfflineFavoriteChange(change: OfflineFavoriteChange): void {
  try {
    offlineChanges.emit(change)
    announceFavorite(change.id, change.saved)
  } catch (error) {
    // The queue transaction has committed; a view error must never retry the write.
    console.warn('[Sync] Could not refresh favorite views:', error)
  }
}
