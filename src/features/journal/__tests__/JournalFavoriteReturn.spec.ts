import { flushPromises } from '@vue/test-utils'
import { expect, it, onTestFinished, vi } from 'vitest'
import { favoriteService, type FavoriteResponse } from '@/api/favoriteService'
import { postService, type PostDetailResponse } from '@/api/postService'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { useSettingsStore } from '@/stores/settings'
import { assertUuidV7String } from '@/types/publicId'
import { invalidatePostEntityRefresh } from '@/utils/cache/postEntityRefresh'
import { renderJournalList } from './journalListHistory'

vi.mock('@/config/designEdition', () => ({ designEdition: 'archive' }))

const created = '2026-11-30T00:00:00Z'
const list = '/profile/favorites?view=list&uncategorized=true&tag=concert#library'
function id(n: number) {
  return assertUuidV7String('019ab001-0000-7000-8000-' + String(n).padStart(12, '0'))
}
function favorite(n: number): FavoriteResponse {
  return {
    id: id(n + 100),
    post_id: id(n),
    post: { id: id(n), title: 'Saved ' + n },
    tags: ['concert'],
    created_at: created,
  }
}
function page(ids: number[], next: string | null = null) {
  return { items: ids.map(favorite), has_more: next !== null, next_cursor: next }
}
function post(key: string): PostDetailResponse {
  return {
    id: key,
    platform: 'twitter',
    title: 'Track ' + key.slice(-1),
    description: key === id(3) || key === id(5) ? 'Encore solo' : 'Encore',
    created_at: created,
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    media_count: 0,
    external_links: [],
  }
}
const detail = '/post/' + id(3) + '?mediaId=photo'
const selected = '.archive-result-row[aria-pressed="true"]'
async function setup(path = list, visible = [1, 2, 3, 4]) {
  vi.spyOn(favoriteService, 'getSummary').mockResolvedValue({ total: 5 })
  vi.spyOn(favoriteService, 'getTags').mockResolvedValue([{ tag: 'concert', count: 5 }])
  vi.spyOn(favoriteService, 'getFolders').mockResolvedValue({
    folders: [{ folder_name: '', count: 5 }],
  })
  const read = vi
    .spyOn(favoriteService, 'list')
    .mockResolvedValueOnce(page([1, 2], 'more+/='))
    .mockResolvedValueOnce(page([3, 4], 'last'))
    .mockResolvedValue(page([5]))
  const get = vi.spyOn(postService, 'getPost').mockImplementation(async (key) => post(key))
  const view = await renderJournalList(path, () => {
    const auth = useAuthStore()
    auth.user = {
      id: 'reader',
      username: 'Reader',
      email: 'reader@example.invalid',
      created_at: created,
    }
    auth.isInitialized = true
  })
  await view.more()
  const ids = () =>
    view.wrapper.findAll('[data-select-post]').map((row) => row.attributes('data-select-post'))
  expect(ids()).toEqual(visible.map(id))
  return {
    ...view,
    ids,
    favorites: useFavoritesStore(view.pinia),
    read,
    get,
    auth: useAuthStore(view.pinia),
  }
}

it('resumes filtered favorites with the failed continuation, the selected preview and scroll', async () => {
  const { wrapper, router, back, read, get, more, ids } = await setup(
    list.replace('#', '&q=encore#')
  )
  read.mockRejectedValueOnce(new Error('failed page')).mockResolvedValueOnce(page([5], 'more+/='))
  await more()
  await wrapper.get('[data-select-post="' + id(3) + '"]').trigger('click')
  wrapper.get('.archive-result-list').element.scrollTop = 170
  await router.push(detail)
  expect(wrapper.find('.archive-result-list').exists()).toBe(false)
  await back()
  expect(read).toHaveBeenCalledTimes(3)
  expect(get).toHaveBeenCalledTimes(4)
  expect(ids()).toEqual([1, 2, 3, 4].map(id))
  expect(wrapper.get(selected).attributes('data-post')).toBe(id(3))
  expect(wrapper.get('.preview-face').attributes('data-post')).toBe(id(3))
  expect(wrapper.get('.archive-result-list').element.scrollTop).toBe(170)
  expect(JSON.stringify(history.state)).not.toContain('more+/=')
  expect(JSON.stringify(history.state)).not.toContain(id(4))
  expect(wrapper.find('.journal-browse-state[data-state="error"]').exists()).toBe(true)
  await more()
  expect(ids()).not.toContain(id(5))
  await more()
  expect(read.mock.calls.map(([params]) => params?.cursor)).toEqual([
    null,
    'more+/=',
    'last',
    'last',
    'last',
  ])
  expect(read.mock.calls.at(-1)?.[0]).toMatchObject({ uncategorized: true, tag: 'concert' })
  expect(ids()).toEqual([1, 2, 3, 4, 5].map(id))
})

it('retains the list when a history-menu round trip skips the first detail', async () => {
  const { wrapper, router, traverse, ids, read, more } = await setup()
  const linked = '/post/' + id(9)
  await wrapper.get('[data-select-post="' + id(3) + '"]').trigger('click')
  await router.push(detail)
  await router.push(linked)
  await traverse(list, -2)
  await wrapper.get('[data-select-post="' + id(4) + '"]').trigger('click')
  wrapper.get('.archive-result-list').element.scrollTop = 131
  await traverse(linked, 2)
  await traverse(list, -2)
  expect(read).toHaveBeenCalledTimes(2)
  expect(ids()).toEqual([1, 2, 3, 4].map(id))
  expect(wrapper.get(selected).attributes('data-post')).toBe(id(4))
  expect(wrapper.get('.archive-result-list').element.scrollTop).toBe(131)
  await more()
  expect(read.mock.calls.at(-1)?.[0]?.cursor).toBe('last')
})

it('does not associate a later detail with a trip that left favorites for another page', async () => {
  const { router, traverse, ids, read } = await setup()
  router.addRoute({
    path: '/search',
    name: 'search',
    component: { template: '<main>Search</main>' },
  })
  await router.push('/search')
  await router.push(detail)
  await traverse(list, -2)
  expect(ids()).toEqual([id(5)])
  read.mockResolvedValueOnce(page([6]))
  await traverse(detail, 2)
  await traverse(list, -2)
  expect(ids()).toEqual([id(6)])
})

it('applies unsaves and edits made during the trip instead of reinstating private rows', async () => {
  const { favorites, wrapper, router, back, ids, read, get } = await setup()
  await wrapper.get('[data-select-post="' + id(3) + '"]').trigger('click')
  await router.push(detail)
  vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(favorite(3))
  vi.spyOn(favoriteService, 'update').mockResolvedValue({ ...favorite(4), notes: 'Updated note' })
  expect((await favorites.removeFavoriteByPostId(id(3))).success).toBe(true)
  expect((await favorites.updateFavorite(favorite(4).id, { notes: 'Updated note' })).success).toBe(
    true
  )
  await back()
  expect(read).toHaveBeenCalledTimes(2)
  expect(get).toHaveBeenCalledTimes(4)
  expect(ids()).toEqual([1, 2, 4].map(id))
  expect(wrapper.get(selected).attributes('data-post')).toBe(id(4))
  expect(wrapper.get('.preview-face').text()).toContain('Updated note')
})

// Simulate an internally scrolling, narrow list with one full row visible.
function narrowList() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.matches('.archive-result-list')) return new DOMRect(0, 150, 320, 120)
    if (!this.matches('[data-select-post]')) return new DOMRect()
    const top = 150 + Number(this.dataset['index']) * 100 - this.parentElement!.scrollTop
    return new DOMRect(0, top, 320, 100)
  })
}

it('keeps the selected post visible when saving it again changes the ID spelling and order', async () => {
  const { favorites, wrapper, router, back, ids, read } = await setup(
    '/profile/favorites?view=list'
  )
  narrowList()
  await wrapper.get('[data-select-post="' + id(3) + '"]').trigger('click')
  wrapper.get('.archive-result-list').element.scrollTop = 180
  await router.push(detail)
  const receipt = assertUuidV7String(id(3).toUpperCase())
  vi.spyOn(favoriteService, 'removeByPostId').mockResolvedValue(favorite(3))
  vi.spyOn(favoriteService, 'create').mockResolvedValue({
    ...favorite(3),
    id: id(203),
    post_id: receipt,
  })
  expect((await favorites.removeFavoriteByPostId(id(3))).success).toBe(true)
  expect((await favorites.addFavorite(id(3))).success).toBe(true)
  await back()
  expect(read).toHaveBeenCalledTimes(2)
  expect(ids()).toEqual([receipt, id(1), id(2), id(4)])
  expect(wrapper.get(selected).attributes('data-post')).toBe(receipt)
  expect(wrapper.get('.preview-face').attributes('data-post')).toBe(receipt)
  expect(wrapper.get('.archive-result-list').element.scrollTop).toBe(0)
})

it.each([
  [180, 280],
  [20, 20],
])('anchors a moved row only if visible before leaving at offset %i', async (before, after) => {
  const { favorites, wrapper, router, back, ids } = await setup('/profile/favorites?view=list')
  narrowList()
  await wrapper.get('[data-select-post="' + id(3) + '"]').trigger('click')
  wrapper.get('.archive-result-list').element.scrollTop = before
  await router.push(detail)
  vi.spyOn(favoriteService, 'create').mockResolvedValue(favorite(6))
  expect((await favorites.addFavorite(id(6))).success).toBe(true)
  await back()
  expect(ids()).toEqual([6, 1, 2, 3, 4].map(id))
  expect(wrapper.get(selected).attributes('data-post')).toBe(id(3))
  expect(wrapper.get('.archive-result-list').element.scrollTop).toBe(after)
})

it('previews the original next row after unsaving both the selection and an earlier post', async () => {
  const { favorites, wrapper, router, traverse, ids, read } = await setup()
  await wrapper.get('[data-select-post="' + id(2) + '"]').trigger('click')
  vi.spyOn(favoriteService, 'removeByPostId')
    .mockResolvedValueOnce(favorite(2))
    .mockResolvedValueOnce(favorite(1))
  for (const n of [2, 1]) {
    await router.push('/post/' + id(n))
    expect((await favorites.removeFavoriteByPostId(id(n))).success).toBe(true)
  }
  await traverse(list, -2)
  expect(read).toHaveBeenCalledTimes(2)
  expect(ids()).toEqual([3, 4].map(id))
  expect(wrapper.get(selected).attributes('data-post')).toBe(id(3))
  expect(wrapper.get('.preview-face').attributes('data-post')).toBe(id(3))
})

it.each([false, true])(
  'restores a delayed search match unless a new row was chosen (%s)',
  async (changed) => {
    const { router, back, get, ids, wrapper } = await setup(list.replace('#', '&q=encore#'))
    await wrapper.get('[data-select-post="' + id(3) + '"]').trigger('click')
    wrapper.get('.archive-result-list').element.scrollTop = 138
    await router.push(detail)
    invalidatePostEntityRefresh(id(3))
    const pending = Promise.withResolvers<PostDetailResponse>()
    get.mockReturnValueOnce(pending.promise)
    await back()
    expect(ids()).toEqual([1, 2, 4].map(id))
    if (changed) {
      await wrapper.get('[data-select-post="' + id(2) + '"]').trigger('click')
      wrapper.get('.archive-result-list').element.scrollTop = 24
    }
    pending.resolve(post(id(3)))
    await flushPromises()
    expect(ids()).toEqual([1, 2, 3, 4].map(id))
    expect(wrapper.get(selected).attributes('data-post')).toBe(id(changed ? 2 : 3))
    expect(wrapper.get('.archive-result-list').element.scrollTop).toBe(changed ? 24 : 138)
  }
)

it('keeps the pending selection when a continuation settles before the matching detail', async () => {
  const { router, back, more, get, read, ids, wrapper } = await setup(
    list.replace('#', '&q=encore#')
  )
  await wrapper.get('[data-select-post="' + id(3) + '"]').trigger('click')
  const next = Promise.withResolvers<ReturnType<typeof page>>()
  read.mockReturnValueOnce(next.promise)
  await more()
  await router.push(detail)
  invalidatePostEntityRefresh(id(3))
  const pending = Promise.withResolvers<PostDetailResponse>()
  get.mockReturnValueOnce(pending.promise)
  await back()
  next.resolve(page([5]))
  await flushPromises()
  expect(ids()).toEqual([1, 2, 4, 5].map(id))
  pending.resolve(post(id(3)))
  await flushPromises()
  expect(wrapper.get(selected).attributes('data-post')).toBe(id(3))
})

it.each(['auto', 'click', 'keyboard'])(
  'distinguishes a temporary first match from an explicit choice on return (%s)',
  async (choice) => {
    const { router, back, more, get, read, ids, wrapper } = await setup(
      list.replace('#', '&q=solo#'),
      [3]
    )
    const next = Promise.withResolvers<ReturnType<typeof page>>()
    read.mockReturnValueOnce(next.promise)
    await more()
    await router.push(detail)
    invalidatePostEntityRefresh(id(3))
    const pending = Promise.withResolvers<PostDetailResponse>()
    get.mockReturnValueOnce(pending.promise)
    await back()
    expect(ids()).toEqual([])
    next.resolve(page([5]))
    await flushPromises()
    expect(ids()).toEqual([id(5)])
    const row = wrapper.get<HTMLElement>(selected)
    const initialFocus = document.activeElement
    if (choice === 'click') await row.trigger('click')
    if (choice === 'keyboard') {
      row.element.scrollIntoView = vi.fn()
      await row.trigger('keydown', { key: 'End' })
    }
    expect(document.activeElement).toBe(choice === 'keyboard' ? row.element : initialFocus)
    pending.resolve(post(id(3)))
    await flushPromises()
    expect(ids()).toEqual([id(3), id(5)])
    expect(wrapper.get(selected).attributes('data-post')).toBe(id(choice === 'auto' ? 3 : 5))
  }
)

it('still retries the failed cursor when all loaded rows were unsaved while away', async () => {
  const { favorites, read, more, router, back, ids } = await setup()
  read.mockRejectedValueOnce(new Error('unavailable'))
  await more()
  await router.push(detail)
  const remove = vi.spyOn(favoriteService, 'removeByPostId')
  for (const n of [1, 2, 3, 4]) {
    remove.mockResolvedValueOnce(favorite(n))
    expect((await favorites.removeFavoriteByPostId(id(n))).success).toBe(true)
  }
  await back()
  expect(ids()).toEqual([])
  expect(favorites.hasPaginationError).toBe(true)
  await more()
  expect(read.mock.calls.map(([params]) => params?.cursor)).toEqual([
    null,
    'more+/=',
    'last',
    'last',
  ])
  expect(ids()).toEqual([id(5)])
})

it('follows an in-flight continuation without restarting it after returning', async () => {
  const { read, router, more, back, ids } = await setup()
  const pending = Promise.withResolvers<ReturnType<typeof page>>()
  read.mockReturnValueOnce(pending.promise)
  await more()
  await router.push(detail)
  await back()
  expect(read).toHaveBeenCalledTimes(3)
  pending.resolve(page([5]))
  await flushPromises()
  expect(ids()).toEqual([1, 2, 3, 4, 5].map(id))
  expect(read).toHaveBeenCalledTimes(3)
})

it('retries a first page that failed during the trip instead of resuming stale rows', async () => {
  const { favorites, router, back, read, ids } = await setup()
  const pending = Promise.withResolvers<ReturnType<typeof page>>()
  read.mockReturnValueOnce(pending.promise)
  const refresh = favorites.fetchFavorites(true)
  await router.push(detail)
  pending.reject(new Error('unavailable'))
  expect(await refresh).toBe(false)
  await back()
  expect(read).toHaveBeenCalledTimes(4)
  expect(read.mock.calls.at(-1)?.[0]?.cursor).toBeNull()
  expect(ids()).toEqual([id(5)])
})

it('keeps summaries when one detail becomes unavailable, without reloading the rest of the grid', async () => {
  const { router, back, get, ids, read, wrapper } = await setup('/profile/favorites?view=grid')
  await router.push(detail)
  invalidatePostEntityRefresh(id(3).toUpperCase())
  get.mockRejectedValueOnce(new Error('unavailable'))
  await back()
  expect(read).toHaveBeenCalledTimes(2)
  expect(ids()).toEqual([1, 2, 3, 4].map(id))
  expect(get.mock.calls.slice(4).map(([key]) => key)).toEqual([id(3)])
  expect(wrapper.text()).toContain('Saved 3')
  expect(wrapper.text()).not.toContain('Track 3')
})

it.each([
  'direct visit',
  'expired',
  'private reset',
  'changed account',
  'session transition',
  'different filter',
  'refresh',
  'page size',
])('reloads instead of restoring on %s', async (reason) => {
  const { router, back, favorites, read, auth, pinia, ids } = await setup()
  await router.push(detail)
  if (reason === 'expired') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300000)
  if (reason === 'private reset') resetPrivateSessionState()
  if (reason === 'changed account') auth.user = { ...auth.user!, id: 'another' }
  if (reason === 'session transition') {
    transitionAuthSessionScope('new session')
    onTestFinished(() => {
      transitionAuthSessionScope(null)
    })
  }
  if (reason === 'different filter') {
    favorites.setFilter({ tag: 'concert' }, false)
    favorites.setFilter({ folder: '', tag: 'concert' }, false)
  }
  if (reason === 'refresh') await favorites.fetchFavorites(true)
  if (reason === 'page size') useSettingsStore(pinia).settings.postsPerPage = 30
  await flushPromises()
  read.mockClear()
  if (reason === 'direct visit') {
    await router.push(list)
    await vi.dynamicImportSettled()
    await flushPromises()
  } else await back()
  expect(read).toHaveBeenCalledOnce()
  expect(read.mock.calls[0]?.[0]?.cursor).toBeNull()
  expect(ids()).toEqual([id(5)])
})
