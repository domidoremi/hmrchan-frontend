import { inject, type InjectionKey, type ObjectDirective, type ShallowRef } from 'vue'
import type { JournalRuntime } from './runtime'
export const journalKey: InjectionKey<ShallowRef<JournalRuntime | null>> = Symbol('journal')
export const journalSaveTargetKey: InjectionKey<ObjectDirective<Element, string>> =
  Symbol('journal-save-target')
export function useJournalSaveTarget() {
  return inject(journalSaveTargetKey, {})
}
export function useJournal() {
  const runtime = inject(journalKey)
  if (!runtime) throw new Error('Journal shell is required')
  return runtime
}
