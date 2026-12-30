import { effectScope, reactive, ref, watch, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'
import { useJournalFavoritePosts } from '../useJournalFavoritePosts'

const photoId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a003')

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'first' }, isAuthenticated: true },
  favorites: { items: [] as FavoriteResponse[] },
  getPost: vi.fn(),
  modelsBuilt: vi.fn(),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('@/api/postService', () => ({ postService: { getPost: mocks.getPost } }))
vi.mock('../models', () => ({
  favoriteModel: (
    item: FavoriteResponse,
    detail?: { id?: string; title: string; thumbnail_url?: string }
  ) => {
    mocks.modelsBuilt()
    return {
      id: detail?.id ?? item.post_id,
      favoriteId: item.id,
      title: detail?.title ?? item.post?.title ?? 'summary',
      image: detail?.thumbnail_url ?? item.post?.thumbnail_url ?? null,
    }
  },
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
function start() {
  scope = effectScope()
  return scope.run(() => useJournalFavoritePosts(ref(true)))!
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.auth = reactive({ user: { id: 'first' }, isAuthenticated: true })
  mocks.favorites = reactive({ items: [item(photoId)] })
})
afterEach(() => scope?.stop())

describe('journal favorite detail loading', () => {
  it('builds each saved post once for its summary and once for its loaded detail', async () => {
    const saved = savedItems(24)
    mocks.favorites.items = saved
    mocks.getPost.mockImplementation((id: string) => Promise.resolve({ title: `Detail ${id}` }))
    const posts = start()
    await flushPromises()

    expect(posts.value.map((post) => post.title)).toEqual(
      saved.map((favorite) => `Detail ${favorite.post_id}`)
    )
    expect(mocks.getPost).toHaveBeenCalledTimes(saved.length)
    expect(mocks.modelsBuilt).toHaveBeenCalledTimes(saved.length * 2)
  })

  it('publishes partial details without replacing other saved post objects', async () => {
    const saved = savedItems(3)
    mocks.favorites.items = saved
    const first = Promise.withResolvers<{ title: string }>()
    const second = Promise.withResolvers<{ title: string }>()
    const third = Promise.withResolvers<{ title: string }>()
    mocks.getPost
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
    const posts = start()
    const initial = posts.value
    const published = vi.fn()
    scope.run(() => watch(posts, published))
    expect(mocks.getPost).toHaveBeenCalledTimes(2)

    second.resolve({ title: 'Second detail' })
    await flushPromises()
    expect(posts.value).not.toBe(initial)
    expect(posts.value[0]).toBe(initial[0])
    expect(posts.value[1]?.title).toBe('Second detail')
    expect(posts.value[2]).toBe(initial[2])
    expect(published).toHaveBeenCalledOnce()
    expect(mocks.getPost).toHaveBeenCalledTimes(3)
    const afterSecond = posts.value

    first.resolve({ title: 'First detail' })
    await flushPromises()
    expect(posts.value).not.toBe(afterSecond)
    expect(posts.value[0]?.title).toBe('First detail')
    expect(posts.value[1]).toBe(afterSecond[1])
    expect(posts.value[2]).toBe(initial[2])

    third.resolve({ title: 'Third detail' })
    await flushPromises()
    expect(posts.value.map((post) => post.title)).toEqual([
      'First detail',
      'Second detail',
      'Third detail',
    ])
    expect(published).toHaveBeenCalledTimes(3)
    expect(mocks.modelsBuilt).toHaveBeenCalledTimes(6)
  })

  it('keeps both requests in flight when a page is appended or a favorite note changes', async () => {
    const saved = savedItems(3)
    mocks.favorites.items = saved.slice(0, 2)
    const first = Promise.withResolvers<{ title: string }>()
    const second = Promise.withResolvers<{ title: string }>()
    mocks.getPost
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce({ title: 'Third detail' })
    const posts = start()

    mocks.favorites.items = saved
    await flushPromises()
    for (const entry of mocks.favorites.items) entry.notes = 'Edited while loading'
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
    expect(mocks.getPost.mock.calls.every(([, options]) => !options.signal.aborted)).toBe(true)
    expect(posts.value).toHaveLength(3)

    second.resolve({ title: 'Second detail' })
    await flushPromises()
    expect(mocks.getPost.mock.calls.map(([id]) => id)).toEqual(saved.map(({ post_id }) => post_id))
    first.resolve({ title: 'First detail' })
    await flushPromises()
    expect(posts.value.map(({ title }) => title)).toEqual([
      'First detail',
      'Second detail',
      'Third detail',
    ])
  })

  it('cancels only removed entries and releases the remaining work on disposal', async () => {
    const saved = savedItems(4)
    mocks.favorites.items = saved
    const pending = Promise.withResolvers<{ title: string }>()
    mocks.getPost.mockReturnValue(pending.promise)
    const posts = start()
    mocks.favorites.items = saved.slice(1)
    await flushPromises()

    expect(mocks.getPost.mock.calls.map(([, options]) => options.signal.aborted)).toEqual([
      true,
      false,
      false,
    ])
    expect(mocks.getPost.mock.calls.map(([id]) => id)).toEqual(
      saved.slice(0, 3).map(({ post_id }) => post_id)
    )
    const beforeStop = posts.value
    scope.stop()
    expect(mocks.getPost.mock.calls.every(([, options]) => options.signal.aborted)).toBe(true)
    pending.resolve({ title: 'Late detail' })
    await flushPromises()
    expect(posts.value).toBe(beforeStop)
    expect(mocks.getPost).toHaveBeenCalledTimes(3)
  })

  it('keeps an unavailable detail as a summary while hydrating other saved posts', async () => {
    mocks.favorites.items = savedItems(2)
    mocks.getPost
      .mockRejectedValueOnce(new Error('Detail unavailable'))
      .mockResolvedValueOnce({ title: 'Available detail' })
    const posts = start()
    const unavailable = posts.value[0]
    await flushPromises()

    expect(posts.value[0]).toBe(unavailable)
    expect(posts.value.map((post) => post.title)).toEqual(['summary', 'Available detail'])
    expect(mocks.modelsBuilt).toHaveBeenCalledTimes(3)
  })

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

  it.each([
    { change: 'title', title: 'Current title', thumbnail_url: '/original.webp' },
    { change: 'cover', title: 'Original title', thumbnail_url: '/current.webp' },
  ])('refreshes cached details when the saved post $change changes', async (summary) => {
    const saved = {
      ...item(photoId),
      post: { id: photoId, title: 'Original title', thumbnail_url: '/original.webp' },
    }
    mocks.favorites.items = [saved]
    let finish!: (value: { title: string; thumbnail_url: string }) => void
    mocks.getPost
      .mockResolvedValueOnce({ title: 'Original title', thumbnail_url: '/original.webp' })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
    const posts = start()
    await flushPromises()

    mocks.favorites.items = [
      {
        ...saved,
        post: { id: photoId, title: summary.title, thumbnail_url: summary.thumbnail_url },
      },
    ]
    await flushPromises()

    expect(posts.value[0]).toMatchObject({ title: summary.title, image: summary.thumbnail_url })
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
    finish({ title: 'Refreshed detail', thumbnail_url: '/refreshed.webp' })
    await flushPromises()
    expect(posts.value[0]).toMatchObject({ title: 'Refreshed detail', image: '/refreshed.webp' })
  })

  it('reuses cached details for unchanged post summaries and changed favorite metadata', async () => {
    const saved = {
      ...item(photoId),
      post: { id: photoId, title: 'Summary title', thumbnail_url: '/summary.webp' },
    }
    mocks.favorites.items = [saved]
    mocks.getPost.mockResolvedValue({ title: 'Detailed title', thumbnail_url: '/detail.webp' })
    const posts = start()
    await flushPromises()
    const updated = {
      ...saved,
      notes: 'Updated favorite note',
      tags: ['tag'],
      post: { thumbnail_url: '/summary.webp', title: 'Summary title', id: photoId },
    }

    mocks.favorites.items = [updated]
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(1)
    mocks.favorites.items = []
    await flushPromises()
    mocks.favorites.items = [{ ...updated, post: { ...updated.post } }]
    await flushPromises()

    expect(mocks.getPost).toHaveBeenCalledTimes(1)
    expect(posts.value[0]).toMatchObject({ title: 'Detailed title', image: '/detail.webp' })
  })

  it('keeps cached details when only the saved post UUID spelling changes', async () => {
    const upper = assertUuidV7String(photoId.toUpperCase())
    const saved = { ...item(photoId), post: { id: photoId, title: 'Summary' } }
    mocks.favorites.items = [saved]
    mocks.getPost
      .mockResolvedValueOnce({ id: photoId, title: 'Detail', thumbnail_url: '/detail.webp' })
      .mockRejectedValue(new Error('Unavailable'))
    const posts = start()
    await flushPromises()

    mocks.favorites.items = [{ ...saved, post: { ...saved.post, id: upper } }]
    await flushPromises()
    expect(posts.value[0]).toMatchObject({ id: photoId, title: 'Detail', image: '/detail.webp' })
    mocks.favorites.items = []
    await flushPromises()
    mocks.favorites.items = [{ ...saved, post_id: upper }]
    await flushPromises()
    expect(posts.value[0]).toMatchObject({ id: upper, title: 'Detail', image: '/detail.webp' })
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })

  it('shares an in-flight detail across equivalent post UUIDs without mixing favorite rows', async () => {
    const upper = assertUuidV7String(photoId.toUpperCase())
    const other = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a004')
    const pending = Promise.withResolvers<{ id: string; title: string }>()
    mocks.favorites.items = [{ ...item(photoId), post_id: upper }]
    mocks.getPost.mockReturnValue(pending.promise)
    const posts = start()
    const [requested, options] = mocks.getPost.mock.calls[0]!
    expect(requested).toBe(upper)

    mocks.favorites.items = [item(photoId)]
    await flushPromises()
    expect(options.signal.aborted).toBe(false)
    mocks.favorites.items = [item(photoId), { ...item(other), post_id: upper }]
    await flushPromises()
    pending.resolve({ id: upper, title: 'Detail' })
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledOnce()
    expect(posts.value).toMatchObject([
      { id: photoId, favoriteId: photoId, title: 'Detail' },
      { id: upper, favoriteId: other, title: 'Detail' },
    ])
  })

  it('ignores an older pending detail after the same saved post receives a new summary', async () => {
    let finishOld!: (value: { title: string }) => void
    mocks.getPost
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishOld = resolve
        })
      )
      .mockResolvedValueOnce({ title: 'Current detail' })
    mocks.favorites.items = [{ ...item(photoId), post: { id: photoId, title: 'Original summary' } }]
    const posts = start()
    mocks.favorites.items = [{ ...item(photoId), post: { id: photoId, title: 'Current summary' } }]
    await flushPromises()
    expect(posts.value[0]?.title).toBe('Current detail')
    expect(mocks.getPost.mock.calls[0]![1].signal.aborted).toBe(true)

    finishOld({ title: 'Old detail' })
    await flushPromises()
    expect(posts.value[0]?.title).toBe('Current detail')
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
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
