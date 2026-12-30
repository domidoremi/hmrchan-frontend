import { inject, nextTick, onBeforeUnmount, ref, watch, type InjectionKey } from 'vue'

export type PendingSearch = { value: string; applied?: boolean }
export const pendingSearchKey: InjectionKey<() => PendingSearch | undefined> =
  Symbol('pendingSearch')

export function useBrowseSearch(
  query: () => string,
  submit: (value: string) => void,
  mode: 'manual' | 'live' = 'manual'
) {
  const search = ref(query())
  const searchInput = ref<HTMLInputElement>()
  const pendingSearch = inject(pendingSearchKey, () => undefined)
  let editedDuring: PendingSearch | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let composing: 'started' | 'inferred' | undefined

  function cancelSearch() {
    clearTimeout(timer)
  }

  function commitSearch() {
    cancelSearch()
    if (composing) return
    const value = search.value.trim()
    if (mode === 'manual' || value !== (pendingSearch()?.value ?? query())) {
      editedDuring = undefined
      submit(value)
    }
  }

  function scheduleSearch(event?: Event) {
    editedDuring = pendingSearch()
    cancelSearch()
    if (event instanceof InputEvent) {
      if (composing === 'started') return
      if (event.isComposing) {
        composing = 'inferred'
        return
      }
      composing = undefined
    }
    if (mode === 'manual' || composing) return
    timer = setTimeout(commitSearch, 300)
  }

  // Enter can fire change (and a v-model input) and submit before compositionend.
  function finishComposition() {
    if (!composing) return
    composing = undefined
    if (searchInput.value) search.value = searchInput.value.value
    scheduleSearch()
  }

  const searchEvents = {
    compositionstart() {
      composing = 'started'
      editedDuring = pendingSearch()
      cancelSearch()
    },
    compositionend: finishComposition,
    blur: finishComposition,
    input: scheduleSearch,
  }

  watch(query, async (value) => {
    const pending = editedDuring
    editedDuring = undefined
    if (pending?.value === value && pending.applied !== false) {
      // Router updates the route before settling replace. An external navigation can have the same URL.
      await nextTick()
      if (pending.applied || !searchInput.value || query() !== value) return
    }
    cancelSearch()
    search.value = value
  })
  onBeforeUnmount(cancelSearch)

  return { search, searchInput, searchEvents, commitSearch, cancelSearch }
}
