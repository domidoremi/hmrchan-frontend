import {
  inject,
  shallowReactive,
  type InjectionKey,
  type ObjectDirective,
  type ShallowRef,
} from 'vue'
import type { JournalRuntime } from './runtime'
import { useJournalOperationScope } from './useJournalOperationScope'
export const journalKey: InjectionKey<ShallowRef<JournalRuntime | null>> = Symbol('journal')
export const favoriteCardKey: InjectionKey<ObjectDirective<HTMLElement, string>> =
  Symbol('favorite-card')

export function useFavoriteCard() {
  return inject(favoriteCardKey, {})
}

// A confirmed write and its undo belong to the shell's session, not to one route.
export function useJournalSaveScope(identity: () => string | undefined) {
  const pending = shallowReactive(new Set<string>())
  const { capture } = useJournalOperationScope(identity, () => pending.clear())
  return { pending, capture }
}

export const journalSavesKey: InjectionKey<ReturnType<typeof useJournalSaveScope>> =
  Symbol('journal-saves')

export function useSaveButtonState() {
  const saves = inject(journalSavesKey, null)
  // Keep keyboard focus until the card is removed and its neighbor can take focus.
  return (id: string) =>
    saves?.pending.has(id) ? { 'aria-busy': true, 'aria-disabled': true } : {}
}

export function useJournal() {
  const runtime = inject(journalKey)
  if (!runtime) throw new Error('Journal shell is required')
  return runtime
}
