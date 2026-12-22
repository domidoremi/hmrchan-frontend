import { onBeforeUnmount, ref, watch } from 'vue'

export function useBrowseSearch(
  query: () => string,
  submit: (value: string) => void,
  mode: 'manual' | 'live' = 'manual'
) {
  const search = ref(query())
  const searchInput = ref<HTMLInputElement>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let composing = false

  function cancelSearch() {
    clearTimeout(timer)
  }

  function commitSearch() {
    cancelSearch()
    if (composing) return
    const value = search.value.trim()
    if (mode === 'manual' || value !== query()) submit(value)
  }

  function scheduleSearch(event?: Event) {
    cancelSearch()
    if (mode === 'manual' || composing || (event instanceof InputEvent && event.isComposing)) return
    timer = setTimeout(commitSearch, 300)
  }

  // Enter can fire change (and a v-model input) and submit before compositionend.
  function finishComposition() {
    if (!composing) return
    composing = false
    if (searchInput.value) search.value = searchInput.value.value
    scheduleSearch()
  }

  const searchEvents = {
    compositionstart() {
      composing = true
      cancelSearch()
    },
    compositionend: finishComposition,
    blur: finishComposition,
    input: scheduleSearch,
  }

  watch(query, (value) => {
    cancelSearch()
    search.value = value
  })
  onBeforeUnmount(cancelSearch)

  return { search, searchInput, searchEvents, commitSearch, cancelSearch }
}
