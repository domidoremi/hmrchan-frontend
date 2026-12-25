import { computed, ref } from 'vue'
import type { CursorCollectionResponse } from '@/api/client'
import { publicIdKey } from '@/types/publicId'

interface ProfileRow {
  id: string | number
}

export function profileRowKey(id: string | number) {
  return publicIdKey(String(id))
}

export function removeProfileRow(
  rows: ProfileRow[],
  id: string | number,
  pendingRemovals: Set<string> | null
) {
  const key = profileRowKey(id)
  pendingRemovals?.add(key)
  const index = rows.findIndex((row) => profileRowKey(row.id) === key)
  if (index >= 0) rows.splice(index, 1)
  return index
}

export function useProfilePagination() {
  const nextCursor = ref<string | null>(null)
  const hasMore = computed(() => nextCursor.value !== null)
  const seenCursors = new Set<string>()

  function clearPagination() {
    seenCursors.clear()
    nextCursor.value = null
  }

  function applyPage<T extends ProfileRow>(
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
    const ids = new Set(rows.map((row) => profileRowKey(row.id)))
    for (const item of incoming) {
      const id = profileRowKey(item.id)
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
