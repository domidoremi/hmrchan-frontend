import { ref, watch } from 'vue'
import { createSearchComposition } from './searchComposition'

export function useBrowseSearch(query: () => string, submit: (value: string) => void) {
  const searchInput = ref<HTMLInputElement>()
  const search = ref(query())
  watch(query, (value) => {
    search.value = value
  })
  const composition = createSearchComposition(
    () => undefined,
    (value) => {
      search.value = value
    }
  )
  const searchEvents = {
    input: composition.handle,
    compositionstart: composition.handle,
    compositionend: composition.handle,
    change: composition.handle,
  }
  function submitSearch() {
    if (!composition.isComposing()) submit(search.value)
  }
  return { search, searchInput, searchEvents, submitSearch }
}
