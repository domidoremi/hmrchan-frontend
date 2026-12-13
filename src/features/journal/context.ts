import { inject, type InjectionKey, type ObjectDirective, type ShallowRef } from 'vue'
import type { JournalRuntime } from './runtime'
export const journalKey: InjectionKey<ShallowRef<JournalRuntime | null>> = Symbol('journal')
export const favoriteCardKey: InjectionKey<ObjectDirective<HTMLElement, string>> =
  Symbol('favorite-card')

export function useFavoriteCard() {
  return inject(favoriteCardKey, {})
}

export function useJournal() {
  const runtime = inject(journalKey)
  if (!runtime) throw new Error('Journal shell is required')
  return runtime
}
