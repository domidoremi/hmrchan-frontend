import {
  inject,
  shallowReactive,
  type InjectionKey,
  type ObjectDirective,
  type ShallowRef,
} from 'vue'
import type { JournalRuntime } from './runtime'
import { defaultDocument, useEventListener } from '@vueuse/core'
import { isUuidV7String, publicIdKey } from '@/types/publicId'
import type { FavoriteChange } from './feedback'
import { useJournalOperationScope } from './useJournalOperationScope'
export const journalKey: InjectionKey<ShallowRef<JournalRuntime | null>> = Symbol('journal')
export const favoriteCardKey: InjectionKey<ObjectDirective<HTMLElement, string>> =
  Symbol('favorite-card')

export function useFavoriteCard() {
  return inject(favoriteCardKey, {})
}

// A confirmed write and its undo belong to the shell's session, not to one route.
export function useJournalSaveScope(
  identity: () => string | undefined,
  dismissFavorite?: (postId: string) => void
) {
  const pending = shallowReactive(new Set<string>())
  const latestChanges = new Map<string, FavoriteChange>()
  const { capture } = useJournalOperationScope(identity, () => {
    pending.clear()
    latestChanges.clear()
  })
  useEventListener(defaultDocument, 'journalfavoritechange', (event: Event) => {
    const change = (event as CustomEvent<FavoriteChange>).detail
    if (!isUuidV7String(change?.id) || typeof change.saved !== 'boolean' || change.observed) return
    latestChanges.set(publicIdKey(change.id), change)
    // Detail and offline writes can supersede an undo without showing another one.
    dismissFavorite?.(change.id)
  })
  return { pending, capture, latestChanges }
}

export const journalSavesKey: InjectionKey<ReturnType<typeof useJournalSaveScope>> =
  Symbol('journal-saves')

export function useSaveButtonState() {
  const saves = inject(journalSavesKey, null)
  // Keep keyboard focus until the card is removed and its neighbor can take focus.
  return (id: string) =>
    saves?.pending.has(publicIdKey(id)) ? { 'aria-busy': true, 'aria-disabled': true } : {}
}

export function useJournal() {
  const runtime = inject(journalKey)
  if (!runtime) throw new Error('Journal shell is required')
  return runtime
}
