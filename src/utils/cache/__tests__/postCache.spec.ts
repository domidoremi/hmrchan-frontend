import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PostDetailResponse, PostListItem } from '@/api/postService'
import { useCachedPost } from '@/composables/useCachedPosts'
import { CACHE_TTL, generateCacheKey } from '../config'
import { idbClear, idbPruneByIndex, idbSet, STORES } from '../idb'
import { memoryCache } from '../memoryCache'
import { postCache } from '../postCache'
import { getPublicPostDetail, getPublicPostList } from '../publicContentCache'

const database = new IDBFactory()
const now = Date.UTC(2026, 11, 9)
const params = { limit: 2, cursor: null }
const common = {
  id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
  platform: 'youtube',
  view_count: 1,
  like_count: 0,
  comment_count: 0,
  media_count: 1,
}
const summary: PostListItem = { ...common, content: 'List excerpt', thumbnail_width: 160 }
const detail: PostDetailResponse = {
  ...common,
  description: 'Full description',
  created_at: '2026-12-08',
  external_links: [],
  media_files: [
    {
      id: 'media-1',
      file_path: 'preview.jpg',
      file_type: 'image',
      created_at: '2026-12-08',
      is_downloaded: true,
    },
  ],
}
const page = {
  items: [{ ...summary, id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11' }, summary],
  next_cursor: 'page-2',
  has_more: true,
}

async function offline(): Promise<never> {
  throw new Error('offline')
}

async function startColdRead() {
  memoryCache.clear()
  const reading = Promise.withResolvers<void>()
  const create = IDBDatabase.prototype.transaction
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(function (
    this: IDBDatabase,
    ...args
  ) {
    const tx = create.apply(this, args)
    reading.resolve()
    return tx
  })
  const delayed = postCache.getPostEntity(detail.id)
  await reading.promise
  return { delayed }
}

describe('post cache across list and detail requests', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', database)
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    vi.spyOn(Date, 'now').mockReturnValue(now)
    memoryCache.clear()
    await Promise.all([STORES.POSTS, STORES.POST_LISTS, STORES.META].map(idbClear))
  })

  afterEach(() => {
    memoryCache.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(['warm', 'reopened'])(
    'keeps the complete offline detail after a list refresh (%s)',
    async (mode) => {
      await getPublicPostDetail(detail.id, async () => detail)
      await getPublicPostList(params, async () => page)
      if (mode === 'reopened') memoryCache.clear()

      const post = useCachedPost<PostDetailResponse>(offline)
      expect(await post.load(detail.id)).toEqual({ data: detail, fromCache: true })
    }
  )

  it('keeps list fields, order and cursor after the detail has loaded', async () => {
    await getPublicPostList(params, async () => page)
    await useCachedPost(async () => detail).load(detail.id)
    memoryCache.clear()

    const list = await getPublicPostList(params, offline)
    expect(list.source).toBe('cache')
    expect(list.data).toEqual(page.items)
    expect(list).toMatchObject({ total: 2, next_cursor: page.next_cursor, has_more: true })
  })

  it('previews a list-only item and invalidates both representations together', async () => {
    await postCache.setList(params, [summary], 1)
    memoryCache.clear()
    expect(await postCache.getPostEntity(detail.id)).toEqual(summary)
    await postCache.setPostEntity(detail.id, detail)
    await postCache.deletePostEntity(detail.id)

    expect(await postCache.getPostEntity(detail.id)).toBeUndefined()
    memoryCache.clear()
    expect(await postCache.getPostEntity(detail.id)).toBeUndefined()
    expect(await postCache.getList(params)).toBeUndefined()
  })

  it('does not extend a near-expiry detail when a recent summary is available', async () => {
    await postCache.setPostEntity(detail.id, detail)
    memoryCache.clear()
    vi.mocked(Date.now).mockReturnValue(now + CACHE_TTL.POST_ENTITY - 1)
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
    await postCache.setList(params, [summary], 1)
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)

    vi.mocked(Date.now).mockReturnValue(now + CACHE_TTL.POST_ENTITY)
    expect(await postCache.getPostEntity(detail.id)).toEqual(summary)
  })

  it('opens existing lists stored before summaries were separated', async () => {
    await idbSet(STORES.POSTS, { uuid: 'entity:' + summary.id, data: summary, cached_at: now })
    await idbSet(STORES.POST_LISTS, {
      cache_key: generateCacheKey('post_list', params),
      uuids: [summary.id],
      total: 1,
      cached_at: now,
    })
    expect(await postCache.getList(params)).toEqual({ data: [summary], total: 1, fromCache: true })
  })

  it('uses the page snapshot rather than substituting a detail after summary eviction', async () => {
    await getPublicPostList(params, async () => ({ ...page, items: [summary] }))
    vi.mocked(Date.now).mockReturnValue(now + 1)
    await postCache.setPostEntity(detail.id, detail)
    await idbPruneByIndex(STORES.POSTS, 'cached_at', 1)
    memoryCache.clear()

    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
    const list = await getPublicPostList(params, offline)
    expect(list.source).toBe('snapshot')
    expect(list.data).toEqual([summary])
  })

  it('does not revive an invalidated detail from an in-flight disk read', async () => {
    await postCache.setPostEntity(detail.id, detail)
    const { delayed } = await startColdRead()
    const [result] = await Promise.all([delayed, postCache.deletePostEntity(detail.id)])
    expect(result).toBeUndefined()
    expect(await postCache.getPostEntity(detail.id)).toBeUndefined()
  })

  it('does not replace new data with a late IndexedDB read', async () => {
    await postCache.setPostEntity(detail.id, { ...detail, description: 'Old' })
    const { delayed } = await startColdRead()
    await postCache.setPostEntity(detail.id, detail)

    expect(await delayed).toEqual(detail)
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
  })
})
