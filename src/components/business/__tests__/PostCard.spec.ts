import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createApp,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  reactive,
  shallowReactive,
  ref,
  type App,
  type Ref,
} from 'vue'
import { createI18n } from 'vue-i18n'
import type { PostListItem } from '@/api'
import { warmDecodedImage } from '@/utils/performance'
import { thumbnailCache } from '@/utils/thumbnailCache'

const prefetch = vi.hoisted(() => ({
  prefetchPostDetail:
    vi.fn<(id: string, options: { canStart: () => boolean }) => Promise<boolean>>(),
  prefetchRoute: vi.fn(),
}))

vi.mock('@/utils/prefetch', () => prefetch)

vi.mock('@/utils/performance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/performance')>()),
  warmDecodedImage: vi.fn().mockResolvedValue(true),
}))

import PostCard from '../PostCard.vue'

function createPost(overrides: Partial<PostListItem> = {}): PostListItem {
  return {
    id: 'post-1',
    platform: 'youtube',
    title: 'Post title',
    description: 'Post description',
    thumbnail_url: null,
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    media_count: 0,
    author_name: 'Test Author',
    author_avatar_url: 'https://example.com/avatar.jpg',
    tags: [],
    external_links: [],
    ...overrides,
  }
}

const mountedApps: Array<{ app: App; host: HTMLDivElement }> = []

const restrictedNetworks = [
  { onLine: false },
  { onLine: true, connection: { saveData: true } },
  { onLine: true, connection: { effectiveType: '2g' } },
  { onLine: true, connection: { effectiveType: 'slow-2g' } },
]

function loadSmallThumbnail(host: HTMLElement) {
  const image = host.querySelector<HTMLImageElement>('.post-image')
  if (!image) throw new Error('Missing thumbnail')
  Object.defineProperties(image, {
    naturalWidth: { value: 400 },
    naturalHeight: { value: 225 },
    clientWidth: { value: 600 },
    clientHeight: { value: 400 },
  })
  image.dispatchEvent(new Event('load'))
  return image
}

function mountPostCard(
  post: PostListItem,
  props: {
    showExcerpt?: boolean
    showContent?: boolean
    thumbnailSize?: 'small' | 'medium' | 'large' | 'responsive'
    preferOriginalImage?: boolean
    prefetchOnHover?: boolean
    preloadLargeImageOnHover?: boolean
  } = {},
  active?: Ref<boolean>
) {
  const emitted: Array<[string, string | null]> = []
  const host = document.createElement('div')
  document.body.appendChild(host)
  const cardProps = shallowReactive({ post, ...props })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: { post: { viewDetail: 'View details', views: 'Views', likes: 'Likes' } },
      'zh-CN': { post: { viewDetail: '查看详情', views: '浏览', likes: '赞' } },
    },
  })

  const app = createApp(
    defineComponent({
      setup() {
        const handleClick = (postId: string, thumbnailSrc: string | null) => {
          emitted.push([postId, thumbnailSrc])
        }

        const renderCard = () =>
          h(PostCard, {
            ...cardProps,
            onClick: handleClick,
          })
        return () =>
          active
            ? h(KeepAlive, null, { default: () => (active.value ? renderCard() : null) })
            : renderCard()
      },
    })
  )

  app.use(i18n)
  app.mount(host)
  mountedApps.push({ app, host })

  const setProps = async (updates: Partial<typeof cardProps>) => {
    Object.assign(cardProps, updates)
    await nextTick()
  }

  return { emitted, host, i18n, setProps }
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const entry = mountedApps.pop()
    entry?.app.unmount()
    entry?.host.remove()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  thumbnailCache.clear()
  vi.mocked(warmDecodedImage).mockClear()
  prefetch.prefetchPostDetail.mockReset()
  prefetch.prefetchRoute.mockReset()
})

describe('PostCard', () => {
  it('retries only its failed thumbnail when the network is restored', async () => {
    const mediaId = '123e4567-e89b-12d3-a456-426614174000'
    const { host } = mountPostCard(
      createPost({ thumbnail_url: `/api/v1/media/${mediaId}/stream` }),
      { thumbnailSize: 'small' }
    )
    thumbnailCache.markFailure('unrelated', 'small')
    host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBeNull()
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(host.querySelector('.post-image')?.getAttribute('src')).toContain('size=small')
    expect(thumbnailCache.isFailed(mediaId, 'small')).toBe(false)
    expect(thumbnailCache.isFailed('unrelated', 'small')).toBe(true)
  })

  it('retries a failed thumbnail when the cached card is activated again', async () => {
    const active = ref(true)
    const { host } = mountPostCard(createPost({ thumbnail_url: '/thumbnail.jpg' }), {}, active)
    host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
    await nextTick()
    active.value = false
    await nextTick()
    window.dispatchEvent(new Event('online'))
    active.value = true
    await nextTick()
    expect(host.querySelector('.post-image')?.getAttribute('src')).toBe('/thumbnail.jpg')
  })

  it('updates displayed metadata and the platform fallback when the post changes', async () => {
    const { host, setProps } = mountPostCard(createPost({ tags: ['#first', 'second', 'third'] }))

    expect(host.querySelector('.post-author')?.textContent).toBe('Test Author')
    expect(host.querySelector('.post-title')?.textContent).toBe('Post title')
    expect(Array.from(host.querySelectorAll('.post-tag'), (tag) => tag.textContent)).toEqual([
      '#first',
      '#second',
    ])
    expect(host.querySelector('.platform-label')?.textContent).toBe('YouTube')

    await setProps({
      post: createPost({
        author_name: ' ',
        author_username: 'updated_author',
        title: 'Updated title',
        tags: ['#updated', ' ', 'next tag', 'ignored'],
        platform: 'custom-platform',
      }),
    })

    expect(host.querySelector('.post-author')?.textContent).toBe('@updated_author')
    expect(host.querySelector('.post-title')?.textContent).toBe('Updated title')
    expect(Array.from(host.querySelectorAll('.post-tag'), (tag) => tag.textContent)).toEqual([
      '#updated',
      '#next tag',
    ])
    expect(host.querySelector('.platform-label')?.textContent).toBe('Custom Platform')
    expect(host.querySelector('.platform-badge .lucide-globe')).not.toBeNull()
  })

  it('updates the accessible card label with the locale, action name, and subject fallback', async () => {
    const { host, i18n, setProps } = mountPostCard(createPost(), { showContent: false })

    expect(host.querySelector('.sr-only')?.textContent).toBe('Post title · View details')

    i18n.global.locale.value = 'zh-CN'
    await nextTick()
    expect(host.querySelector('.sr-only')?.textContent).toBe('Post title · 查看详情')

    i18n.global.mergeLocaleMessage('zh-CN', { post: { viewDetail: '打开帖子' } })
    await nextTick()
    expect(host.querySelector('.sr-only')?.textContent).toBe('Post title · 打开帖子')

    await setProps({
      post: createPost({ title: '', description: '', platform: 'custom-platform' }),
    })
    expect(host.querySelector('.sr-only')?.textContent).toBe('Custom Platform · 打开帖子')

    await setProps({ post: createPost({ title: '', description: '', platform: '' }) })
    expect(host.querySelector('.sr-only')?.textContent).toBe('打开帖子')
  })

  it('updates excerpt visibility when content and excerpt options change', async () => {
    const { host, setProps } = mountPostCard(createPost(), { showExcerpt: false })

    expect(host.querySelector('.post-excerpt')).toBeNull()

    await setProps({ showExcerpt: true })
    expect(host.querySelector('.post-excerpt')?.textContent?.trim()).toBe('Post description')

    await setProps({ showContent: false })
    expect(host.querySelector('.post-content')).toBeNull()
    expect(host.querySelector('.post-excerpt')).toBeNull()

    await setProps({ showContent: true, post: createPost({ description: 'Updated description' }) })
    expect(host.querySelector('.post-excerpt')?.textContent?.trim()).toBe('Updated description')
  })

  it('exposes exact labelled counts without adding tab stops or repeating the title and author', () => {
    const { host } = mountPostCard(
      createPost({ thumbnail_url: '/thumbnail.jpg', view_count: 1567, like_count: 26 })
    )
    const button = host.querySelector('button')
    button?.focus()
    expect(document.activeElement).toBe(button)
    expect(host.querySelectorAll('button, a, [tabindex]')).toHaveLength(1)
    expect(host.querySelector('.post-image')?.getAttribute('alt')).toBe('')
    expect(host.querySelector('.post-title')?.textContent).toBe('Post title')
    expect(host.querySelector('.post-author-avatar')?.getAttribute('alt')).toBe('')
    expect(host.querySelector('.post-author')?.textContent).toBe('Test Author')
    const counts = host.querySelectorAll('.post-stats .sr-only')
    expect(Array.from(counts, (node) => node.textContent)).toEqual(['1567 Views', '26 Likes'])
    const visible = host.querySelectorAll('.post-stat[aria-hidden="true"]')
    expect(Array.from(visible, (node) => node.textContent?.trim())).toEqual(['1.6K', '26'])
  })

  it('keeps the title and action available on an image-only card', () => {
    const { host } = mountPostCard(createPost({ thumbnail_url: '/thumbnail.jpg' }), {
      showContent: false,
    })
    expect(host.querySelector('.post-image')?.getAttribute('alt')).toBe('')
    expect(host.querySelector('.sr-only')?.textContent).toBe('Post title · View details')
  })

  it('retries a skipped hover prefetch on focus, but not while pending or after success', async () => {
    const pending = Promise.withResolvers<boolean>()
    prefetch.prefetchPostDetail.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(true)
    const { host } = mountPostCard(createPost(), { prefetchOnHover: true })
    const button = host.querySelector('button')
    button?.dispatchEvent(new MouseEvent('mouseenter'))
    button?.dispatchEvent(new Event('focus'))
    expect(prefetch.prefetchPostDetail).toHaveBeenCalledOnce()
    const options = prefetch.prefetchPostDetail.mock.calls[0]?.[1]
    expect(options?.canStart()).toBe(true)
    expect(prefetch.prefetchRoute).toHaveBeenCalledExactlyOnceWith(
      'post-detail',
      expect.any(Function),
      options
    )

    pending.resolve(false)
    await flushPromises()
    expect(options?.canStart()).toBe(true)
    button?.dispatchEvent(new Event('focus'))
    expect(prefetch.prefetchPostDetail).toHaveBeenCalledTimes(2)
    await flushPromises()
    button?.dispatchEvent(new MouseEvent('mouseenter'))
    expect(prefetch.prefetchPostDetail).toHaveBeenCalledTimes(2)
    expect(prefetch.prefetchRoute).toHaveBeenCalledTimes(2)
  })

  it('cancels queued detail work on unmount even if the data prefetch was skipped', async () => {
    prefetch.prefetchPostDetail.mockResolvedValueOnce(false)
    const { host } = mountPostCard(createPost(), { prefetchOnHover: true })
    host.querySelector('button')?.dispatchEvent(new Event('focus'))
    await flushPromises()
    const options = prefetch.prefetchPostDetail.mock.calls[0]?.[1]
    expect(options?.canStart()).toBe(true)
    const mounted = mountedApps.pop()
    mounted?.app.unmount()
    host.remove()
    expect(options?.canStart()).toBe(false)
  })

  it('ignores a late skip from a previous post when the card is reused', async () => {
    const pending = Promise.withResolvers<boolean>()
    prefetch.prefetchPostDetail.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(true)
    const post = reactive(createPost())
    const { host } = mountPostCard(post, { prefetchOnHover: true })
    const button = host.querySelector('button')
    button?.dispatchEvent(new MouseEvent('mouseenter'))
    post.id = 'post-2'
    await nextTick()
    expect(prefetch.prefetchPostDetail.mock.calls[0]?.[1].canStart()).toBe(false)
    button?.dispatchEvent(new Event('focus'))
    pending.resolve(false)
    await flushPromises()
    button?.dispatchEvent(new MouseEvent('mouseenter'))
    expect(prefetch.prefetchPostDetail.mock.calls.map(([id]) => id)).toEqual(['post-1', 'post-2'])
  })

  it('removes the published-time badge when a card receives an invalid date', async () => {
    const post = reactive(createPost({ published_at: new Date().toISOString() }))
    const { host } = mountPostCard(post)
    expect(host.querySelector('.time-badge')?.textContent).toContain('common.justNow')

    post.published_at = 'not-a-date'
    await nextTick()
    expect(host.querySelector('.time-badge')).toBeNull()
  })

  it('emits the post id and thumbnail source when clicked', () => {
    const { emitted, host } = mountPostCard(createPost())

    host.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(emitted).toEqual([['post-1', null]])
  })

  it('keeps whole-card navigation unchanged when external links are present', () => {
    const { emitted, host } = mountPostCard(
      createPost({
        external_links: [{ platform: 'youtube', url: 'https://youtu.be/video' }],
      })
    )

    expect(host.querySelectorAll('a')).toHaveLength(0)
    expect(host.querySelectorAll('button')).toHaveLength(1)
    host.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(emitted).toEqual([['post-1', null]])
  })

  it('falls back to the shared avatar fallback when author image loading fails', async () => {
    const { host } = mountPostCard(createPost())

    const img = host.querySelector('.post-author-avatar')

    expect(img).not.toBeNull()

    img?.dispatchEvent(new Event('error'))
    await nextTick()

    expect(host.querySelector('.post-author-avatar')?.getAttribute('src')).toBe(
      '/journal/mascot.webp'
    )
  })

  it.each(['small', 'medium', 'large', 'responsive'] as const)(
    'waits for the failed %s thumbnail cooldown before retrying a remounted card',
    async (thumbnailSize) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const post = createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174040/thumbnail',
        media_type: 'image',
        media_count: 1,
      })
      const size = thumbnailSize === 'responsive' ? 'large' : thumbnailSize
      const first = mountPostCard(post, { thumbnailSize })
      const image = first.host.querySelector<HTMLImageElement>('.post-image')
      expect(image?.src).toContain('/thumbnail?size=' + size)
      image?.dispatchEvent(new Event('error'))
      await nextTick()
      expect(first.host.querySelector('.post-image')).toBeNull()
      mountedApps.pop()?.app.unmount()
      first.host.remove()

      for (const elapsed of [5 * 60 * 1000 - 1, 5 * 60 * 1000]) {
        clock.mockReturnValue(now + elapsed)
        const blocked = mountPostCard(post, { thumbnailSize })
        expect(blocked.host.querySelector('.post-image')).toBeNull()
        expect(blocked.host.querySelector('.post-image-placeholder--media')).not.toBeNull()
        mountedApps.pop()?.app.unmount()
        blocked.host.remove()
      }

      clock.mockReturnValue(now + 5 * 60 * 1000 + 1)
      const retried = mountPostCard(post, { thumbnailSize })
      const retriedImage = retried.host.querySelector<HTMLImageElement>('.post-image')
      expect(retriedImage?.src).toContain('/thumbnail?size=' + size)
      retriedImage?.dispatchEvent(new Event('load'))
      await nextTick()
      expect(retried.host.querySelector('.post-image.is-loaded')).not.toBeNull()
    }
  )

  it.each(['load', 'error'])(
    'ignores a late %s from a removed image after replacement',
    async (event) => {
      const mediaId = '123e4567-e89b-12d3-a456-426614174042'
      const post = reactive(createPost({ thumbnail_url: '/old.jpg' }))
      const { host } = mountPostCard(post, { thumbnailSize: 'medium' })
      const previous = host.querySelector('.post-image')
      if (!previous) throw new Error('Missing original image')
      post.thumbnail_url = null
      await nextTick()
      expect(previous.isConnected).toBe(false)
      post.thumbnail_url = '/api/v1/media/' + mediaId + '/thumbnail'
      await nextTick()
      const replacement = host.querySelector('.post-image')
      if (!replacement) throw new Error('Missing replacement image')

      previous.dispatchEvent(new Event(event))
      await nextTick()
      expect(thumbnailCache.isFailed(mediaId, 'medium')).toBe(false)
      expect(host.querySelector('.post-image')).toBe(replacement)
      expect(host.querySelector('.glass-skeleton')).not.toBeNull()
      replacement.dispatchEvent(new Event('load'))
      await nextTick()
      expect(host.querySelector('.post-image.is-loaded')).toBe(replacement)
    }
  )

  it('does not start a failure cooldown after the card has been unmounted', async () => {
    const mediaId = '123e4567-e89b-12d3-a456-426614174043'
    const post = createPost({ thumbnail_url: '/api/v1/media/' + mediaId + '/thumbnail' })
    const { host } = mountPostCard(post)
    const image = host.querySelector('.post-image')
    if (!image) throw new Error('Missing thumbnail')
    mountedApps.pop()?.app.unmount()
    host.remove()
    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(mountPostCard(post).host.querySelector('.post-image')).not.toBeNull()
  })

  it('keeps failure cooldowns separate when a card switches thumbnail quality', async () => {
    const props = { thumbnailSize: 'small' as const }
    const { host, setProps } = mountPostCard(
      createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174041/thumbnail',
        media_type: 'image',
        media_count: 1,
      }),
      props
    )
    host.querySelector('.post-image')?.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBeNull()

    await setProps({ thumbnailSize: 'large' })
    expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
      '/thumbnail?size=large'
    )

    await setProps({ thumbnailSize: 'small' })
    expect(host.querySelector('.post-image')).toBeNull()
  })

  it('upgrades undersized large thumbnails to an image stream', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
        {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const mediaId = '123e4567-e89b-12d3-a456-426614174000'
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
        media_count: 1,
      })
    )
    const image = loadSmallThumbnail(host)
    await vi.waitFor(() => {
      expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
        `/api/v1/media/${mediaId}/stream`
      )
    })

    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(image.src).toContain('/thumbnail?size=large')
    expect(image.classList.contains('is-loaded')).toBe(true)
    image.dispatchEvent(new Event('load'))
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`/api/v1/media/${mediaId}/stream`, {
      headers: { Range: 'bytes=0-15' },
      credentials: 'same-origin',
      signal: expect.any(AbortSignal),
    })
  })

  it.each([1, 2])(
    'selects card media for a %i× screen without unnecessary original downloads',
    async (pixelRatio) => {
      vi.stubGlobal('devicePixelRatio', pixelRatio)
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        })
      )
      vi.stubGlobal('fetch', fetchMock)
      const mediaId =
        pixelRatio === 1
          ? '123e4567-e89b-12d3-a456-426614174011'
          : '123e4567-e89b-12d3-a456-426614174012'
      const { host } = mountPostCard(
        createPost({
          thumbnail_url: `/api/v1/media/${mediaId}/thumbnail`,
          media_count: 1,
        })
      )
      const image = host.querySelector<HTMLImageElement>('.post-image')!
      expect(image.src).toContain('/thumbnail?size=large')
      for (const [property, value] of Object.entries({
        naturalWidth: 400,
        naturalHeight: 600,
        clientWidth: 300,
        clientHeight: 180,
      })) {
        Object.defineProperty(image, property, { configurable: true, value })
      }
      image.dispatchEvent(new Event('load'))
      await nextTick()
      const expectedSource = pixelRatio === 1 ? '/thumbnail?size=large' : '/stream'
      await vi.waitFor(() =>
        expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(expectedSource)
      )
      expect(fetchMock).toHaveBeenCalledTimes(pixelRatio === 1 ? 0 : 1)
    }
  )

  it.each(restrictedNetworks)('retries large images after network recovery from %j', (network) => {
    const mediaId = '123e4567-e89b-12d3-a456-426614174036'
    const { host } = mountPostCard(
      createPost({ thumbnail_url: `/api/v1/media/${mediaId}/thumbnail` }),
      { preloadLargeImageOnHover: true }
    )
    const button = host.querySelector('button')
    vi.stubGlobal('navigator', network)
    button?.dispatchEvent(new MouseEvent('mouseenter'))
    expect(warmDecodedImage).not.toHaveBeenCalled()

    vi.stubGlobal('navigator', { onLine: true, connection: { effectiveType: '4g' } })
    button?.dispatchEvent(new Event('focus'))
    button?.dispatchEvent(new MouseEvent('mouseenter'))
    expect(warmDecodedImage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`/media/${mediaId}/thumbnail?size=large`)
    )
  })

  it('retries failed large image warming while deduplicating pending and successful requests', async () => {
    let finishWarm!: (success: boolean) => void
    vi.mocked(warmDecodedImage).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishWarm = resolve
        })
    )
    const { host } = mountPostCard(
      createPost({ thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174039/thumbnail' }),
      { preloadLargeImageOnHover: true }
    )
    const button = host.querySelector('button')!
    button.dispatchEvent(new Event('focus'))
    button.dispatchEvent(new MouseEvent('mouseenter'))
    expect(warmDecodedImage).toHaveBeenCalledTimes(1)

    finishWarm(false)
    await flushPromises()
    button.dispatchEvent(new Event('focus'))
    expect(warmDecodedImage).toHaveBeenCalledTimes(2)
    await flushPromises()
    button.dispatchEvent(new MouseEvent('mouseenter'))
    expect(warmDecodedImage).toHaveBeenCalledTimes(2)
  })

  it('preloads each new large image even if the first thumbnail has no media ID', async () => {
    const post = reactive(createPost({ thumbnail_url: '/placeholder.webp' }))
    const { host } = mountPostCard(post, { preloadLargeImageOnHover: true })
    const button = host.querySelector('button')
    button?.dispatchEvent(new Event('focus'))
    expect(warmDecodedImage).not.toHaveBeenCalled()

    for (const id of [
      '123e4567-e89b-12d3-a456-426614174037',
      '123e4567-e89b-12d3-a456-426614174038',
    ]) {
      post.thumbnail_url = `/api/v1/media/${id}/thumbnail`
      await nextTick()
      button?.dispatchEvent(new Event('focus'))
      expect(warmDecodedImage).toHaveBeenLastCalledWith(
        expect.stringContaining(`/media/${id}/thumbnail?size=large`)
      )
    }
    expect(warmDecodedImage).toHaveBeenCalledTimes(2)
  })

  it.each(restrictedNetworks)(
    'skips automatic original probes on a restricted network %j',
    async (network) => {
      const fetchMock = vi.fn<typeof fetch>()
      vi.stubGlobal('fetch', fetchMock)
      const { host } = mountPostCard(
        createPost({
          thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174034/thumbnail',
          media_type: 'image',
        })
      )
      vi.stubGlobal('navigator', network)
      const image = loadSmallThumbnail(host)
      await nextTick()
      expect(fetchMock).not.toHaveBeenCalled()
      expect(image.src).toContain('/thumbnail?size=large')
      expect(image.classList.contains('is-loaded')).toBe(true)
    }
  )

  it('keeps the thumbnail if data saver is enabled during the original probe', async () => {
    const pending = Promise.withResolvers<Response>()
    const fetchMock = vi.fn<typeof fetch>().mockReturnValue(pending.promise)
    vi.stubGlobal('fetch', fetchMock)
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174035/thumbnail',
      })
    )
    const image = loadSmallThumbnail(host)
    expect(fetchMock).toHaveBeenCalledOnce()
    vi.stubGlobal('navigator', { onLine: true, connection: { saveData: true } })
    pending.resolve(new Response(null, { headers: { 'Content-Type': 'image/png' } }))
    await flushPromises()
    expect(image.src).toContain('/thumbnail?size=large')
    expect(image.classList.contains('is-loaded')).toBe(true)
  })

  it.each([
    { mediaType: 'video', preferOriginalImage: false },
    { mediaType: 'Video/MP4', preferOriginalImage: true },
  ])(
    'skips original image probes for $mediaType without a duration or post type',
    async ({ mediaType, preferOriginalImage }) => {
      const fetchMock = vi.fn<typeof fetch>()
      vi.stubGlobal('fetch', fetchMock)
      const { host } = mountPostCard(
        createPost({
          thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174036/thumbnail',
          media_type: mediaType,
        }),
        { preferOriginalImage }
      )
      const image = loadSmallThumbnail(host)
      await nextTick()
      expect(fetchMock).not.toHaveBeenCalled()
      expect(image.src).toContain('/thumbnail?size=large')
    }
  )

  it('keeps the thumbnail when the media stream is not an image', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      )
    )

    const mediaId = '123e4567-e89b-12d3-a456-426614174000'
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
        media_count: 1,
      })
    )
    const image = loadSmallThumbnail(host)
    await flushPromises()
    expect(image.classList.contains('is-loaded')).toBe(true)
    expect(image.src).toContain('/thumbnail?size=large')
  })

  it('uses the original image stream when explicitly requested even with data saver', async () => {
    vi.stubGlobal('navigator', { onLine: true, connection: { saveData: true }, userAgent: '' })
    const mediaId = '223e4567-e89b-12d3-a456-426614174000'
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
        media_type: 'image',
        media_count: 1,
      }),
      { preferOriginalImage: true }
    )
    await nextTick()
    const image = host.querySelector<HTMLImageElement>('.post-image')

    expect(image?.src).toContain(`/api/v1/media/${mediaId}/stream`)
  })

  it.each([
    ['small', 'image'],
    ['medium', 'image'],
    ['small', 'video'],
    ['medium', 'video'],
  ] as const)(
    'keeps a failed original-mode %s %s fallback separate from untried thumbnail sizes',
    async (thumbnailSize, mediaType) => {
      const mediaId = '223e4567-e89b-12d3-a456-426614174001'
      const post = createPost({
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail`,
        media_type: mediaType,
        media_count: 1,
      })
      const props = { thumbnailSize, preferOriginalImage: true }
      const { host, setProps } = mountPostCard(post, props)
      const image = host.querySelector<HTMLImageElement>('.post-image')
      expect(image).not.toBeNull()
      const initialResource = mediaType === 'image' ? 'stream' : 'thumbnail?size=large'
      expect(image?.src).toContain(`/api/v1/media/${mediaId}/${initialResource}`)

      if (mediaType === 'image') {
        image?.dispatchEvent(new Event('error'))
        await nextTick()
      }
      expect(image?.src).toContain('/thumbnail?size=large')

      image?.dispatchEvent(new Event('error'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBeNull()

      await setProps({ preferOriginalImage: false })
      expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
        `/api/v1/media/${mediaId}/thumbnail?size=${thumbnailSize}`
      )

      const failedLarge = mountPostCard(post, { thumbnailSize: 'large' })
      expect(failedLarge.host.querySelector('.post-image')).toBeNull()
      expect(failedLarge.host.querySelector('.post-image-placeholder--media')).not.toBeNull()
    }
  )

  it.each([{ media_type: 'video' }, { duration: 30 }, { post_type: 'short' }])(
    'keeps the loaded thumbnail and cancels a pending upgrade when video metadata arrives %j',
    async (metadata) => {
      const pending = Promise.withResolvers<Response>()
      const fetchMock = vi.fn<typeof fetch>().mockReturnValue(pending.promise)
      vi.stubGlobal('fetch', fetchMock)
      const post = reactive(
        createPost({
          thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174031/thumbnail',
          media_count: 1,
        })
      )
      const { host } = mountPostCard(post)
      const image = loadSmallThumbnail(host)
      await nextTick()
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(image.classList.contains('is-loaded')).toBe(true)
      expect(host.querySelector('.glass-skeleton')).toBeNull()

      Object.assign(post, metadata)
      await nextTick()
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      pending.resolve(new Response(null, { headers: { 'Content-Type': 'image/png' } }))
      await flushPromises()
      expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
        '/thumbnail?size=large'
      )
      expect(host.querySelector('.post-image.is-loaded')).not.toBeNull()
    }
  )

  it('keeps an explicit image MIME type ahead of the post duration in original mode', () => {
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174038/thumbnail',
        media_type: ' IMAGE/jpeg ',
        duration: 30,
      }),
      { preferOriginalImage: true }
    )
    expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
      '/api/v1/media/123e4567-e89b-12d3-a456-426614174038/stream'
    )
  })

  it('uses a thumbnail without probing a replay when the media type is missing', () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174037/thumbnail',
        post_type: 'live_replay',
      }),
      { preferOriginalImage: true }
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
      '/thumbnail?size=large'
    )
  })

  it('keeps a newly confirmed original when an earlier probe reports a non-image', async () => {
    const pending = Promise.withResolvers<Response>()
    const fetchMock = vi.fn(() => pending.promise)
    vi.stubGlobal('fetch', fetchMock)
    const post = reactive(
      createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174032/thumbnail',
        media_count: 1,
      })
    )
    const { host } = mountPostCard(post, { preferOriginalImage: true })
    expect(fetchMock).toHaveBeenCalledOnce()
    post.media_type = 'image'
    await nextTick()
    expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain('/stream')

    pending.resolve(new Response(null, { headers: { 'Content-Type': 'video/mp4' } }))
    await flushPromises()
    expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain('/stream')
  })

  it.each([false, true])(
    'pauses an image probe while cached and retries after activation (original mode: %s)',
    async (preferOriginalImage) => {
      const pending = Promise.withResolvers<Response>()
      const resumed = Promise.withResolvers<Response>()
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockReturnValueOnce(pending.promise)
        .mockReturnValue(resumed.promise)
      vi.stubGlobal('fetch', fetchMock)
      const active = ref(true)
      const { host } = mountPostCard(
        createPost({
          thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174039/thumbnail',
          media_count: 1,
        }),
        { preferOriginalImage },
        active
      )
      if (!preferOriginalImage) loadSmallThumbnail(host)
      const card = host.querySelector('.post-card')!
      const initialSrc = card.querySelector('img.post-image')?.getAttribute('src')
      expect(fetchMock).toHaveBeenCalledOnce()

      active.value = false
      await nextTick()
      expect.soft(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      pending.resolve(new Response(null, { headers: { 'Content-Type': 'image/png' } }))
      await flushPromises()
      expect.soft(card.querySelector('img.post-image')?.getAttribute('src')).toBe(initialSrc)

      vi.stubGlobal('navigator', { onLine: true, connection: { saveData: true }, userAgent: '' })
      active.value = true
      await nextTick()
      expect(fetchMock).toHaveBeenCalledTimes(preferOriginalImage ? 2 : 1)
      if (!preferOriginalImage) {
        active.value = false
        await nextTick()
        vi.stubGlobal('navigator', { onLine: true, userAgent: '' })
        active.value = true
        await nextTick()
      }
      expect.soft(fetchMock).toHaveBeenCalledTimes(2)
      resumed.resolve(new Response(null, { headers: { 'Content-Type': 'image/png' } }))
      await flushPromises()
      expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain('/stream')
    }
  )

  it('waits until activation to probe replacement media on a cached card', async () => {
    const pending = Promise.withResolvers<Response>()
    const replacement = Promise.withResolvers<Response>()
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(pending.promise)
      .mockReturnValue(replacement.promise)
    vi.stubGlobal('fetch', fetchMock)
    const post = reactive(
      createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174040/thumbnail',
      })
    )
    const active = ref(true)
    const { host } = mountPostCard(post, { preferOriginalImage: true }, active)
    expect(fetchMock).toHaveBeenCalledOnce()
    active.value = false
    await nextTick()
    post.thumbnail_url = '/api/v1/media/123e4567-e89b-12d3-a456-426614174041/thumbnail'
    await nextTick()
    expect(fetchMock).toHaveBeenCalledOnce()

    active.value = true
    await nextTick()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toContain('426614174041/stream')
    pending.resolve(new Response(null, { headers: { 'Content-Type': 'image/png' } }))
    await flushPromises()
    expect(host.querySelector('.post-image')).toBeNull()
    replacement.resolve(new Response(null, { headers: { 'Content-Type': 'image/png' } }))
    await flushPromises()
    expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
      '426614174041/stream'
    )
  })

  it('aborts a pending thumbnail upgrade on unmount', async () => {
    const pending = Promise.withResolvers<Response>()
    const fetchMock = vi.fn<typeof fetch>().mockReturnValue(pending.promise)
    vi.stubGlobal('fetch', fetchMock)
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174033/thumbnail',
        media_count: 1,
      })
    )
    loadSmallThumbnail(host)
    const signal = fetchMock.mock.calls[0]?.[1]?.signal
    expect(signal?.aborted).toBe(false)
    mountedApps.pop()?.app.unmount()
    host.remove()
    const aborted = signal?.aborted
    pending.resolve(new Response(null, { status: 404 }))
    await flushPromises()
    expect(aborted).toBe(true)
  })
})

describe('PostCard no-media semantics', () => {
  it('renders no media placeholder for a text-only post with an inflated media_count', () => {
    // Production shape: backend counts a metadata record in file_count, so a
    // text-only post may surface media_count=1 without any thumbnail or stream.
    const { host } = mountPostCard(
      createPost({
        title: '@saara_hazuki すきー！！！',
        description: '@saara_hazuki すきー！！！',
        content: '@saara_hazuki すきー！！！',
        media_type: 'text',
        media_count: 1,
        thumbnail_url: null,
      })
    )

    expect(host.querySelector('.post-image')).toBeNull()
    expect(host.querySelector('.post-image-placeholder--media')).toBeNull()
    expect(host.textContent).toContain('@saara_hazuki すきー！！！')
  })

  it('renders no media placeholder when media_count is positive but the post is not media-typed', () => {
    const postWithNullDescription = {
      ...createPost({
        media_count: 2,
        media_type: null,
        thumbnail_url: null,
        content: null,
      }),
      description: null,
    }
    // Preserve the runtime null while checking the rest of the post contract.
    const post: Omit<PostListItem, 'description'> = postWithNullDescription
    const { host } = mountPostCard(post)

    expect(host.querySelector('.post-image')).toBeNull()
    expect(host.querySelector('.post-image-placeholder--media')).toBeNull()
    expect(host.querySelector('.post-image-placeholder--empty')).not.toBeNull()
  })

  it('renders no image for an empty-string thumbnail url', () => {
    const { host } = mountPostCard(createPost({ thumbnail_url: '', media_count: 1 }))

    expect(host.querySelector('.post-image')).toBeNull()
    expect(host.querySelector('.post-image-placeholder--media')).toBeNull()
  })

  it('still renders an image for a post with a genuine thumbnail', () => {
    const { host } = mountPostCard(
      createPost({
        thumbnail_url: 'https://img.example.com/cover.jpg',
        media_count: 1,
      })
    )

    const image = host.querySelector<HTMLImageElement>('.post-image')
    expect(image?.src).toContain('https://img.example.com/cover.jpg')
  })

  it('still marks a video post with a thumbnail as having media', () => {
    const mediaId = '123e4567-e89b-12d3-a456-426614174000'
    const { host } = mountPostCard(
      createPost({
        media_count: 1,
        media_type: 'video',
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail?size=small`,
        duration: 12,
      })
    )

    const image = host.querySelector<HTMLImageElement>('.post-image')
    expect(image).not.toBeNull()
  })
})
