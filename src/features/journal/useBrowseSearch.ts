import { inject, ref, watch, type InjectionKey } from 'vue'
import { createSearchComposition } from './searchComposition'

export interface SearchSubmission {
  value: string
}
export const journalSearchNavigationKey: InjectionKey<{
  pending: () => SearchSubmission | undefined
  applied: () => SearchSubmission | undefined
}> = Symbol('journal-search-navigation')

export function useSearchDraft(query: () => string, submit: (value: string) => void) {
  const navigation = inject(journalSearchNavigationKey, null)
  const search = ref(query())
  let submitted: { request: SearchSubmission; draft: string } | undefined
  // Capture the draft when any local search starts, including a chip removal or filter reset.
  if (navigation) {
    watch(
      navigation.pending,
      (request) => {
        if (request) submitted = { request, draft: search.value }
      },
      { flush: 'sync' }
    )
  }
  function submitDraft() {
    submit(search.value)
  }
  function syncSearch(value: string, composing: boolean) {
    const previous = submitted
    submitted = undefined
    if (
      previous &&
      previous.request === navigation?.applied() &&
      previous.request.value === value &&
      (composing || search.value !== previous.draft)
    )
      return false
    search.value = value
    return true
  }
  const activeQuery = () => navigation?.pending()?.value ?? query()
  return { search, submitDraft, syncSearch, activeQuery }
}

export function useBrowseSearch(query: () => string, submit: (value: string) => void) {
  const searchInput = ref<HTMLInputElement>()
  const { search, submitDraft, syncSearch } = useSearchDraft(query, submit)
  const composition = createSearchComposition(
    () => undefined,
    (value) => {
      search.value = value
    }
  )
  watch(query, (value) => syncSearch(value, composition.isComposing()))
  const searchEvents = {
    input: composition.handle,
    compositionstart: composition.handle,
    compositionend: composition.handle,
    change: composition.handle,
  }
  function submitSearch() {
    if (!composition.isComposing()) submitDraft()
  }
  return { search, searchInput, searchEvents, submitSearch }
}
