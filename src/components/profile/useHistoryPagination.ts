import { computed, ref, shallowRef } from 'vue'
import type { CursorCollectionResponse } from '@/api'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'

export interface HistoryPaginationSnapshot<Item> {
  items: Item[]
  nextCursor: string | null
  seenCursors: string[]
}

export function useHistoryPagination<RecordType, Item extends { id: string }>(
  normalize: (record: RecordType) => Item
) {
  const items = shallowRef<Item[]>([])
  const nextCursor = ref<string | null>(null)
  const hasMore = computed(() => nextCursor.value !== null)
  const isEmpty = computed(() => items.value.length === 0 && !hasMore.value)
  const seenCursors = new Set<string>()

  function applyPage(page: CursorCollectionResponse<RecordType>, reset: boolean) {
    if (!Array.isArray(page.items) || typeof page.has_more !== 'boolean') {
      throw new Error('Invalid history page')
    }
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

  function capture(): HistoryPaginationSnapshot<Item> {
    return { items: items.value, nextCursor: nextCursor.value, seenCursors: [...seenCursors] }
  }

  function restore(snapshot: HistoryPaginationSnapshot<Item>) {
    items.value = snapshot.items
    nextCursor.value = snapshot.nextCursor
    seenCursors.clear()
    for (const cursor of snapshot.seenCursors) seenCursors.add(cursor)
  }

  return { items, nextCursor, hasMore, isEmpty, applyPage, clear, capture, restore }
}
