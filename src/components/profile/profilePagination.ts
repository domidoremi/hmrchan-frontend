import { computed, ref } from 'vue'
import type { CursorCollectionResponse } from '@/api/client'
import { publicIdKey } from '@/types/publicId'
import { readOptionalFeedCursor } from '@/utils/feedCursor'

interface ProfileRow {
  id: string | number
}

export interface ProfilePaginationSnapshot<Item> {
  items: Item[]
  nextCursor: string | null
  seenCursors: string[]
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
    const cursor = readOptionalFeedCursor(page, reset ? new Set<string>() : seenCursors)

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

  function capture<T extends ProfileRow>(items: readonly T[]): ProfilePaginationSnapshot<T> {
    return { items: [...items], nextCursor: nextCursor.value, seenCursors: [...seenCursors] }
  }

  function restore<T extends ProfileRow>(snapshot: ProfilePaginationSnapshot<T>): T[] {
    nextCursor.value = snapshot.nextCursor
    seenCursors.clear()
    for (const cursor of snapshot.seenCursors) seenCursors.add(cursor)
    return [...snapshot.items]
  }

  return { nextCursor, hasMore, applyPage, clearPagination, capture, restore }
}
