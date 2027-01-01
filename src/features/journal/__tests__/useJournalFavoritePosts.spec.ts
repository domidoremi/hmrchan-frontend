import { effectScope, nextTick, reactive, ref, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { invalidatePostEntityRefresh } from '@/utils/cache/postEntityRefresh'
import { useJournalFavoritePosts } from '../useJournalFavoritePosts'

const photoId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a003')
const numberedId = (index: number) =>
  assertUuidV7String(`01900000-0000-7000-8000-${index.toString(16).padStart(12, '0')}`)
const postIds = {
  photo: numberedId(1000),
  other: numberedId(1001),
  second: numberedId(1002),
  third: numberedId(1003),
  next: numberedId(1004),
  last: numberedId(1005),
  copy: numberedId(1006),
  newFavorite: numberedId(1007),
}

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'first' }, isAuthenticated: true },
  favorites: { items: [] as FavoriteResponse[] },
  getPost: vi.fn(),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('@/api/postService', () => ({ postService: { getPost: mocks.getPost } }))
vi.mock('../models', () => ({
  favoriteModel: (item: FavoriteResponse, detail?: { id?: string; title: string }) => ({
    id: detail?.id ?? item.post_id,
    favoriteId: item.id,
    title: detail?.title ?? item.post?.title ?? 'summary',
    text: item.notes,
  }),
}))
let scope: EffectScope
const item = (id: FavoriteResponse['post_id']): FavoriteResponse => ({
  id,
  post_id: id,
  created_at: '2026-11-07T12:00:00Z',
})
const savedItems = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    item(assertUuidV7String(`0195fe30-6f9d-7f31-9e6f-${index.toString(16).padStart(12, '0')}`))
  )
function start(enabled = ref(true)) {
  scope = effectScope()
  return scope.run(() => useJournalFavoritePosts(enabled))!
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.getPost.mockReset()
  mocks.auth = reactive({ user: { id: 'first' }, isAuthenticated: true })
  mocks.favorites = reactive({ items: [item(photoId)] })
})
afterEach(() => scope?.stop())

describe('journal favorite detail loading', () => {
  it('drops invalidated preview details and lets the worker continue with other saves', async () => {
    const pending = Promise.withResolvers<{ title: string }>()
    const second = Promise.withResolvers<{ title: string }>()
    mocks.favorites.items = [item(photoId), item(postIds.second), item(postIds.third)]
    mocks.getPost
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce({ title: 'Third' })
    const posts = start()
    const signal = mocks.getPost.mock.calls[0]![1].signal as AbortSignal
    invalidatePostEntityRefresh(photoId.toUpperCase())
    expect(signal.aborted).toBe(true)
    expect(mocks.getPost.mock.lastCall?.[0]).toBe(postIds.third)
    pending.resolve({ title: 'Stale' })
    second.resolve({ title: 'Second' })
    await flushPromises()
    expect(posts.value.map(({ title }) => title)).toEqual(['summary', 'Second', 'Third'])
    invalidatePostEntityRefresh(postIds.second)
    expect(posts.value.map(({ title }) => title)).toEqual(['summary', 'summary', 'Third'])
    expect(mocks.getPost).toHaveBeenCalledTimes(3)
  })

  it('shares and reuses detail across UUID spellings while preserving each row identity', async () => {
    const id = assertUuidV7String('019abcde-0000-7000-8000-000000000001')
    const alias = assertUuidV7String(id.toUpperCase())
    const pending = Promise.withResolvers<{ id: string; title: string }>()
    mocks.getPost.mockReturnValueOnce(pending.promise)
    const saved = { ...item(id), post: { id, title: 'Summary' } }
    mocks.favorites.items = [saved]
    const posts = start()
    const signal = mocks.getPost.mock.calls[0]![1].signal as AbortSignal

    mocks.favorites.items = [
      { ...saved, post_id: alias, post: { ...saved.post, id: alias }, notes: 'First note' },
      { ...saved, id: postIds.copy, notes: 'Second note' },
    ]
    await nextTick()
    expect(signal.aborted).toBe(false)
    expect(mocks.getPost).toHaveBeenCalledExactlyOnceWith(id, {
      signal,
      skipErrorToast: true,
    })
    pending.resolve({ id, title: 'Shared detail' })
    await flushPromises()
    expect(posts.value.map(({ id, title, text }) => [id, title, text])).toEqual([
      [alias, 'Shared detail', 'First note'],
      [id, 'Shared detail', 'Second note'],
    ])

    mocks.favorites.items = [
      { ...saved, post_id: alias, post: { ...saved.post, id: alias }, notes: 'Edited note' },
    ]
    await flushPromises()
    expect(posts.value[0]).toMatchObject({ id: alias, title: 'Shared detail', text: 'Edited note' })
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    'refreshes detail when only the saved post URL changes, completed=%s',
    async (completed) => {
      const old = Promise.withResolvers<{ title: string }>()
      const current = Promise.withResolvers<{ title: string }>()
      mocks.getPost.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
      const saved = {
        ...item(postIds.photo),
        post: { id: postIds.photo, title: 'Summary', post_url: 'https://example.com/old' },
      }
      mocks.favorites.items = [saved]
      const posts = start()
      if (completed) {
        old.resolve({ title: 'Old detail' })
        await flushPromises()
      }
      mocks.favorites.items = [
        {
          ...saved,
          post: { ...saved.post, post_url: 'https://example.com/new' },
        },
      ]
      await nextTick()
      expect(posts.value[0]?.title).toBe('Summary')
      expect(mocks.getPost).toHaveBeenCalledTimes(2)

      old.resolve({ title: 'Old detail' })
      await flushPromises()
      expect(posts.value[0]?.title).toBe('Summary')
      current.resolve({ title: 'Current detail' })
      await flushPromises()
      expect(posts.value[0]?.title).toBe('Current detail')
    }
  )

  it('retains every active detail across the cache limit and bounds reuse after leaving', async () => {
    mocks.getPost.mockImplementation(async (id: string) => ({ title: `detail ${id}` }))
    mocks.favorites.items = Array.from({ length: 300 }, (_, i) => item(numberedId(i)))
    const enabled = ref(true)
    const posts = start(enabled)
    await flushPromises()
    expect(posts.value[0]?.title).toBe(`detail ${numberedId(0)}`)
    for (const next of [numberedId(300), numberedId(301)]) {
      mocks.favorites.items.push(item(next))
      await flushPromises()
      expect.soft(posts.value[0]?.title).toBe(`detail ${numberedId(0)}`)
      expect(posts.value.at(-1)?.title).toBe(`detail ${next}`)
    }
    expect(mocks.getPost).toHaveBeenCalledTimes(302)

    enabled.value = false
    await flushPromises()
    expect(posts.value).toEqual([])
    mocks.favorites.items = [item(numberedId(0)), item(numberedId(301))]
    enabled.value = true
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(303)
    expect(mocks.getPost.mock.lastCall?.[0]).toBe(numberedId(0))
    expect(posts.value.map((post) => post.title)).toEqual([
      `detail ${numberedId(0)}`,
      `detail ${numberedId(301)}`,
    ])
  })

  it('only replaces rows for the completed post while preserving each favorite’s notes', async () => {
    const pending = Promise.withResolvers<{ title: string }>()
    mocks.getPost.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ title: 'Other' })
    mocks.favorites.items = [
      { ...item(postIds.photo), notes: 'first note' },
      item(postIds.other),
      { ...item(postIds.photo), id: postIds.second, notes: 'second note' },
    ]
    const posts = start()
    await flushPromises()
    const other = posts.value[1]
    pending.resolve({ title: 'Shared' })
    await flushPromises()
    expect(posts.value[1]).toBe(other)
    expect(posts.value[0]).toMatchObject({ title: 'Shared', text: 'first note' })
    expect(posts.value[2]).toMatchObject({ title: 'Shared', text: 'second note' })
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

  it('retains pending details when appending, reordering and editing duplicate favorites', async () => {
    const photo = Promise.withResolvers<{ title: string }>()
    const second = Promise.withResolvers<{ title: string }>()
    mocks.getPost
      .mockReturnValueOnce(photo.promise)
      .mockReturnValueOnce(second.promise)
      .mockResolvedValue({ title: 'New page' })
    mocks.favorites.items = [item(postIds.photo), item(postIds.second)]
    const posts = start()
    const requested = () => mocks.getPost.mock.calls.map(([id]) => id)
    mocks.favorites.items.push(item(postIds.next))
    await nextTick()
    expect(requested()).toEqual([postIds.photo, postIds.second])

    mocks.favorites.items.unshift({ ...item(postIds.photo), id: postIds.copy, notes: 'new note' })
    await nextTick()
    mocks.favorites.items[1]!.notes = 'edited'
    await nextTick()
    expect(posts.value[1]?.text).toBe('edited')
    expect(requested()).toEqual([postIds.photo, postIds.second])
    photo.resolve({ title: 'Photo' })
    await flushPromises()
    expect(requested()).toEqual([postIds.photo, postIds.second, postIds.next])
    expect(posts.value.map(({ title, text }) => [title, text])).toEqual([
      ['Photo', 'new note'],
      ['Photo', 'edited'],
      ['summary', undefined],
      ['New page', undefined],
    ])
    second.resolve({ title: 'Second' })
    await flushPromises()
    expect(posts.value[2]?.title).toBe('Second')
  })

  it('only cancels a missing post and starts one queued detail in the reclaimed slot', async () => {
    mocks.getPost.mockReturnValue(new Promise(() => {}))
    mocks.favorites.items = [
      item(postIds.photo),
      { ...item(postIds.photo), id: postIds.copy },
      item(postIds.second),
      item(postIds.third),
      item(postIds.last),
    ]
    start()
    const first = mocks.getPost.mock.calls[0]![1].signal as AbortSignal
    const second = mocks.getPost.mock.calls[1]![1].signal as AbortSignal
    mocks.favorites.items.shift()
    await nextTick()
    expect(first.aborted).toBe(false)
    mocks.favorites.items.shift()
    await nextTick()
    expect(first.aborted).toBe(true)
    expect(second.aborted).toBe(false)
    expect(mocks.getPost.mock.calls.map(([id]) => id)).toEqual([
      postIds.photo,
      postIds.second,
      postIds.third,
    ])
  })

  it('reuses detail when a note update returns no embedded post', async () => {
    const pending = Promise.withResolvers<{ title: string }>()
    mocks.getPost.mockReturnValue(pending.promise)
    const photo = {
      ...item(postIds.photo),
      post: { id: postIds.photo, title: 'Post summary' },
    }
    mocks.favorites.items = [photo]
    const posts = start()

    mocks.favorites.items = [{ ...item(postIds.photo), notes: 'New note' }]
    await nextTick()
    pending.resolve({ title: 'Post detail' })
    await flushPromises()
    expect(posts.value[0]).toMatchObject({ title: 'Post detail', text: 'New note' })

    mocks.favorites.items = [{ ...photo, notes: 'New note', post: { ...photo.post } }]
    await nextTick()
    expect(posts.value[0]?.title).toBe('Post detail')
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })

  it('ignores the late completion of a replaced request without freeing the new slot', async () => {
    const old = Promise.withResolvers<{ title: string }>()
    const current = Promise.withResolvers<{ title: string }>()
    mocks.getPost
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise)
      .mockReturnValue(new Promise(() => {}))
    const posts = start()
    mocks.favorites.items = []
    await nextTick()
    mocks.favorites.items = [item(postIds.photo), item(postIds.second), item(postIds.third)]
    await nextTick()
    old.resolve({ title: 'Old detail' })
    await flushPromises()
    expect(posts.value[0]?.title).toBe('summary')
    expect(mocks.getPost).toHaveBeenCalledTimes(3)
    current.resolve({ title: 'New detail' })
    await flushPromises()
    expect(posts.value[0]?.title).toBe('New detail')
    expect(mocks.getPost.mock.calls.map(([id]) => id)).toEqual([
      photoId,
      postIds.photo,
      postIds.second,
      postIds.third,
    ])
  })

  it.each([true, false])(
    'keeps a refreshed summary when old detail completion=%s',
    async (completed) => {
      const old = Promise.withResolvers<{ title: string }>()
      const current = Promise.withResolvers<{ title: string }>()
      mocks.getPost.mockImplementation((id: string) =>
        id === postIds.other ? Promise.resolve({ title: 'Other detail' }) : old.promise
      )
      const photo = {
        ...item(postIds.photo),
        post: { id: postIds.photo, title: 'Old summary' },
      }
      mocks.favorites.items = [photo, item(postIds.other)]
      const posts = start()
      await flushPromises()
      if (completed) {
        old.resolve({ title: 'Old detail' })
        await flushPromises()
      }
      expect(posts.value[0]?.title).toBe(completed ? 'Old detail' : 'Old summary')

      mocks.getPost.mockImplementation((id: string) =>
        id === postIds.photo ? current.promise : Promise.resolve({ title: 'Unexpected refetch' })
      )
      mocks.favorites.items = [
        { ...photo, post: { ...photo.post, title: 'New summary' } },
        item(postIds.other),
      ]
      await nextTick()
      expect(posts.value.map(({ title }) => title)).toEqual(['New summary', 'Other detail'])

      old.resolve({ title: 'Old detail' })
      await flushPromises()
      expect(posts.value[0]?.title).toBe('New summary')
      expect(mocks.getPost.mock.calls.map(([id]) => id)).toEqual([
        postIds.photo,
        postIds.other,
        postIds.photo,
      ])

      current.resolve({ title: 'New detail' })
      await flushPromises()
      expect(posts.value[0]?.title).toBe('New detail')
    }
  )

  it('drains the queue on failure and retries the summary only on a subsequent update', async () => {
    mocks.getPost
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockImplementation(async (id: string) => ({ title: id }))
    mocks.favorites.items = [item(postIds.photo), item(postIds.second), item(postIds.third)]
    const posts = start()
    await flushPromises()
    expect(posts.value.map(({ title }) => title)).toEqual([
      'summary',
      postIds.second,
      postIds.third,
    ])
    expect(mocks.getPost).toHaveBeenCalledTimes(3)
    mocks.favorites.items[0]!.notes = 'updated'
    await flushPromises()
    expect(posts.value[0]).toMatchObject({ title: postIds.photo, text: 'updated' })
    expect(mocks.getPost).toHaveBeenCalledTimes(4)
  })

  it.each(['leave', 'logout', 'reset', 'dispose'])(
    'discards pending and queued details on %s',
    async (action) => {
      const pending = Promise.withResolvers<{ title: string }>()
      mocks.getPost.mockReturnValue(pending.promise)
      mocks.favorites.items = [item(postIds.photo), item(postIds.second), item(postIds.third)]
      const enabled = ref(true)
      const posts = start(enabled)
      if (action === 'leave') enabled.value = false
      if (action === 'logout') mocks.auth.isAuthenticated = false
      if (action === 'reset') resetPrivateSessionState()
      if (action === 'dispose') scope.stop()
      await nextTick()
      expect(mocks.getPost.mock.calls.map(([, config]) => config.signal.aborted)).toEqual([
        true,
        true,
      ])
      pending.resolve({ title: 'Late' })
      await flushPromises()
      expect(mocks.getPost).toHaveBeenCalledTimes(2)
      expect(posts.value.some(({ title }) => title === 'Late')).toBe(false)
    }
  )

  it('keeps a removed favorite out when its detail request finishes late', async () => {
    let finish!: (value: { title: string }) => void
    mocks.getPost.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const posts = start()
    mocks.favorites.items = []
    await flushPromises()
    finish({ title: 'Old photo' })
    await flushPromises()
    expect(posts.value).toEqual([])
    expect(mocks.getPost.mock.calls[0]![1].signal.aborted).toBe(true)
  })

  it('discards cached details across an account change', async () => {
    mocks.getPost
      .mockResolvedValueOnce({ title: 'First account detail' })
      .mockReturnValueOnce(new Promise(() => {}))
    const posts = start()
    await flushPromises()
    expect(posts.value[0]?.title).toBe('First account detail')
    mocks.auth.user.id = 'second'
    await flushPromises()
    expect(posts.value[0]?.title).toBe('summary')
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])(
    'invalidates same-account session details after completion=%s',
    async (completed) => {
      const oldDetail = Promise.withResolvers<{ title: string }>()
      const newDetail = Promise.withResolvers<{ title: string }>()
      mocks.getPost.mockReturnValueOnce(oldDetail.promise).mockReturnValueOnce(newDetail.promise)
      const posts = start()
      const oldSignal = mocks.getPost.mock.calls[0]![1].signal as AbortSignal
      oldDetail.resolve({ title: 'Old session detail' })
      if (completed) await flushPromises()

      resetPrivateSessionState()
      mocks.favorites.items = []
      mocks.auth.isAuthenticated = false
      mocks.auth.isAuthenticated = true
      mocks.favorites.items = [
        { ...item(postIds.photo), id: postIds.newFavorite, notes: 'new note' },
      ]
      await nextTick()

      expect(oldSignal.aborted).toBe(true)
      expect(mocks.getPost).toHaveBeenCalledTimes(2)
      expect(posts.value[0]).toMatchObject({
        favoriteId: postIds.newFavorite,
        title: 'summary',
        text: 'new note',
      })
      newDetail.resolve({ title: 'New session detail' })
      await flushPromises()
      expect(posts.value[0]?.title).toBe('New session detail')
    }
  )

  it('unregisters session cleanup when the owning scope stops', async () => {
    mocks.getPost.mockResolvedValue({ title: 'Loaded detail' })
    const posts = start()
    await flushPromises()
    scope.stop()
    resetPrivateSessionState()
    expect(posts.value[0]?.title).toBe('Loaded detail')
  })

  it('reuses a loaded cover after canceling and restoring a favorite', async () => {
    mocks.getPost.mockResolvedValue({ title: 'Photo with cover' })
    const posts = start()
    await flushPromises()
    mocks.favorites.items = []
    await flushPromises()
    mocks.favorites.items = [item(photoId)]
    await flushPromises()
    expect(posts.value[0]?.title).toBe('Photo with cover')
    expect(mocks.getPost).toHaveBeenCalledTimes(1)
  })

  it('keeps loaded details when pagination adds a 301st active favorite', async () => {
    const saved = savedItems(301)
    mocks.favorites.items = saved.slice(0, 300)
    mocks.getPost.mockImplementation((id: string) => Promise.resolve({ title: `Detail ${id}` }))
    const posts = start()
    await flushPromises()
    const firstPost = posts.value[0]
    expect(firstPost?.title).toBe(`Detail ${saved[0]!.post_id}`)
    expect(mocks.getPost).toHaveBeenCalledTimes(300)

    mocks.favorites.items = saved
    await flushPromises()
    expect(posts.value).toHaveLength(301)
    expect(posts.value[0]).toEqual(firstPost)
    expect(posts.value[300]?.title).toBe(`Detail ${saved[300]!.post_id}`)
    expect(mocks.getPost).toHaveBeenCalledTimes(301)
  })

  it('trims inactive details after a large active list shrinks and reuses the retained cache', async () => {
    const saved = savedItems(302)
    mocks.favorites.items = saved
    mocks.getPost.mockImplementation((id: string) => Promise.resolve({ title: `Detail ${id}` }))
    const posts = start()
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(302)

    mocks.favorites.items = saved.slice(0, 1)
    await flushPromises()
    expect(posts.value[0]?.title).toBe(`Detail ${saved[0]!.post_id}`)
    expect(mocks.getPost).toHaveBeenCalledTimes(302)
    mocks.favorites.items = []
    await flushPromises()
    expect(posts.value).toEqual([])

    mocks.favorites.items = [saved[0]!, ...saved.slice(3)]
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(302)
    expect(posts.value.every((post) => post.title === `Detail ${post.id}`)).toBe(true)

    mocks.favorites.items = saved
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(304)
    expect(posts.value[0]?.title).toBe(`Detail ${saved[0]!.post_id}`)
    expect(posts.value[1]?.title).toBe(`Detail ${saved[1]!.post_id}`)
    expect(posts.value[2]?.title).toBe(`Detail ${saved[2]!.post_id}`)
  })
})
