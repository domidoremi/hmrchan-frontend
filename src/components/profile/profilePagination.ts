import { computed, ref } from 'vue'
import type { CursorCollectionResponse } from '@/api/client'
import { publicIdKey } from '@/types/publicId'

function rowKey(row: { id: string | number }) {
  return publicIdKey(String(row.id))
}

export function useProfilePagination() {
  const nextCursor = ref<string | null>(null)
  const hasMore = computed(() => nextCursor.value !== null)
  const seenCursors = new Set<string>()

  function clearPagination() {
    seenCursors.clear()
    nextCursor.value = null
  }

  function applyPage<T extends { id: string | number }>(
    page: CursorCollectionResponse<unknown>,
    current: readonly T[],
    incoming: readonly T[],
    reset: boolean
  ): T[] {
    // A malformed response must not replace the current list or consume its retry cursor.
    if (!Array.isArray(page.items) || typeof page.has_more !== 'boolean') {
      throw new Error('Invalid profile pagination response')
    }

    // A missing cursor ends the list even if the endpoint still reports has_more.
    const cursor = page.has_more ? (page.next_cursor ?? null) : null
    if (
      cursor !== null &&
      (typeof cursor !== 'string' || !cursor.trim() || (!reset && seenCursors.has(cursor)))
    ) {
      throw new Error('Invalid profile pagination cursor')
    }

    const rows = reset ? [] : [...current]
    const ids = new Set(rows.map(rowKey))
    for (const item of incoming) {
      const id = rowKey(item)
      if (ids.has(id)) continue
      ids.add(id)
      rows.push(item)
    }

    if (reset || cursor === null) seenCursors.clear()
    if (cursor !== null) seenCursors.add(cursor)
    nextCursor.value = cursor
    return rows
  }

  return { nextCursor, hasMore, applyPage, clearPagination }
}
