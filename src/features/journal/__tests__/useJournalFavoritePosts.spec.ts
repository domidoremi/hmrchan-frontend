import { effectScope, nextTick, reactive, ref, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FavoriteResponse } from '@/api/favoriteService'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { useJournalFavoritePosts } from '../useJournalFavoritePosts'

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
    favoriteId: item.id,
    title: detail?.title ?? 'summary',
    text: item.notes,
  }),
}))
let scope: EffectScope
const item = (id: string): FavoriteResponse => ({
  id,
  post_id: id,
  created_at: '2026-11-07T12:00:00Z',
})
function start(enabled = ref(true)) {
  scope = effectScope()
  return scope.run(() => useJournalFavoritePosts(enabled))!
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.getPost.mockReset()
  mocks.auth = reactive({ user: { id: 'first' }, isAuthenticated: true })
  mocks.favorites = reactive({ items: [item('photo')] })
})
afterEach(() => scope?.stop())

describe('journal favorite detail loading', () => {
  it('retains every active detail across the cache limit and bounds reuse after leaving', async () => {
    mocks.getPost.mockImplementation(async (id: string) => ({ title: `detail ${id}` }))
    mocks.favorites.items = Array.from({ length: 300 }, (_, i) => item(String(i)))
    const enabled = ref(true)
    const posts = start(enabled)
    await flushPromises()
    expect(posts.value[0]?.title).toBe('detail 0')
    for (const next of ['300', '301']) {
      mocks.favorites.items.push(item(next))
      await flushPromises()
      expect.soft(posts.value[0]?.title).toBe('detail 0')
      expect(posts.value.at(-1)?.title).toBe(`detail ${next}`)
    }
    expect(mocks.getPost).toHaveBeenCalledTimes(302)

    enabled.value = false
    await flushPromises()
    expect(posts.value).toEqual([])
    mocks.favorites.items = [item('0'), item('301')]
    enabled.value = true
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(303)
    expect(mocks.getPost.mock.lastCall?.[0]).toBe('0')
    expect(posts.value.map((post) => post.title)).toEqual(['detail 0', 'detail 301'])
  })

  it('only replaces rows for the completed post while preserving each favorite’s notes', async () => {
    const pending = Promise.withResolvers<{ title: string }>()
    mocks.getPost.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ title: 'Other' })
    mocks.favorites.items = [
      { ...item('photo'), notes: 'first note' },
      item('other'),
      { ...item('photo'), id: 'second', notes: 'second note' },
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
      mocks.favorites.items = [{ ...item('photo'), id: 'new-favorite', notes: 'new note' }]
      await nextTick()

      expect(oldSignal.aborted).toBe(true)
      expect(mocks.getPost).toHaveBeenCalledTimes(2)
      expect(posts.value[0]).toMatchObject({
        favoriteId: 'new-favorite',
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
    mocks.favorites.items = [item('photo')]
    await flushPromises()
    expect(posts.value[0]?.title).toBe('Photo with cover')
    expect(mocks.getPost).toHaveBeenCalledTimes(1)
  })
})
