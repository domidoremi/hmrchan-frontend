import { effectScope, reactive, ref, type EffectScope } from 'vue'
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
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('@/api/postService', () => ({ postService: { getPost: mocks.getPost } }))
vi.mock('../models', () => ({
  favoriteModel: (item: FavoriteResponse, detail?: { title: string }) => ({
    id: item.post_id,
    title: detail?.title ?? 'summary',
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
function start() {
  scope = effectScope()
  return scope.run(() => useJournalFavoritePosts(ref(true)))!
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth = reactive({ user: { id: 'first' }, isAuthenticated: true })
  mocks.favorites = reactive({ items: [item(photoId)] })
})
afterEach(() => scope?.stop())

describe('journal favorite detail loading', () => {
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
