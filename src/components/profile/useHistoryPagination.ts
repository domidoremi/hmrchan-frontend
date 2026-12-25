import { computed, ref, shallowRef } from 'vue'
import type { CursorCollectionResponse } from '@/api'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'

export function useHistoryPagination<RecordType, Item extends { id: string }>(
  normalize: (record: RecordType) => Item
) {
  const items = shallowRef<Item[]>([])
  const nextCursor = ref<string | null>(null)
  const hasMore = computed(() => nextCursor.value !== null)
  const isEmpty = computed(() => items.value.length === 0 && !hasMore.value)
  const seenCursors = new Set<string>()

  function applyPage(page: CursorCollectionResponse<RecordType>, reset: boolean) {
    if (!Array.isArray(page.items)) throw new Error('Invalid history items')
    const next = readFeedCursor(page, reset ? undefined : seenCursors)
    const incoming = page.items.map(normalize)
    items.value = mergeById(reset ? [] : items.value, incoming)
    if (reset || !next) seenCursors.clear()
    if (next) seenCursors.add(next)
    nextCursor.value = next
  }

  function clear() {
    items.value = []
    seenCursors.clear()
    nextCursor.value = null
  }

  return { items, nextCursor, hasMore, isEmpty, applyPage, clear }
}
