import type { InjectionKey } from 'vue'
import type { Router } from 'vue-router'

export type ListPosition = {
  selectedId: string
  nextId: string | null
  index: number
  scrollTop: number
}
export const listPositionKey: InjectionKey<ListPosition> = Symbol('journal-list-position')
export const returnLifetime = 5 * 60 * 1000

export type ListEntry = {
  path: string
  detail: string
  position: number
  expires: number
  list: ListPosition | undefined
}

export function readList(root: HTMLElement | undefined) {
  const list = root?.querySelector<HTMLElement>('.archive-result-list')
  const row = list?.querySelector<HTMLElement>('[data-select-post][aria-pressed="true"]')
  const selectedId = row?.dataset['selectPost']
  if (!list || !row || !selectedId) return
  return {
    selectedId,
    nextId: row.nextElementSibling?.getAttribute('data-select-post') ?? null,
    index: Number(row.dataset['index']),
    scrollTop: list.scrollTop,
  }
}

export function isCurrentEntry(snapshot: ListEntry, router: Router) {
  const { current, position, forward } = router.options.history.state
  return (
    snapshot.expires > Date.now() &&
    snapshot.path === router.currentRoute.value.fullPath &&
    snapshot.path === current &&
    snapshot.position === position &&
    snapshot.detail === forward
  )
}
