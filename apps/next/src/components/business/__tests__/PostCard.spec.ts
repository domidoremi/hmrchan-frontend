import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import {
  createApp,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  ref,
  shallowReactive,
  type App,
  type Ref,
} from 'vue'
import { createI18n } from 'vue-i18n'
import type { PostListItem } from '@/api'
import * as performanceUtils from '@/utils/performance'
import { thumbnailCache } from '@/utils/thumbnailCache'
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

function mountPostCard(
  post: PostListItem,
  props: {
    preferOriginalImage?: boolean
    showContent?: boolean
    showExcerpt?: boolean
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
      ja: { post: { viewDetail: '詳細を表示', views: '閲覧数', likes: 'いいね数' } },
    },
  })

  const app = createApp(
    defineComponent({
      setup() {
        const handleClick = (postId: string, thumbnailSrc: string | null) => {
          emitted.push([postId, thumbnailSrc])
        }

        const card = () =>
          h(PostCard, {
            ...cardProps,
            onClick: handleClick,
          })
        return () => (active ? h(KeepAlive, () => (active.value ? card() : null)) : card())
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
  vi.useRealTimers()
  thumbnailCache.clear()
})

describe('PostCard', () => {
  it('updates cover dimensions on replacement, load and late metadata', async () => {
    const portrait = createPost({
      thumbnail_url: '/portrait.jpg',
      thumbnail_width: 600,
      thumbnail_height: 1200,
      media_count: 1,
    })
    const { host, setProps } = mountPostCard(portrait)
    const wrapper = host.querySelector<HTMLElement>('.post-image-wrapper')
    expect(wrapper?.style.aspectRatio).toBe('0.5 / 1')

    const landscape = createPost({ thumbnail_url: '/landscape.jpg', media_count: 1 })
    await setProps({ post: landscape })
    const image = host.querySelector<HTMLImageElement>('.post-image')
    expect(wrapper?.style.aspectRatio).toBe('16 / 9')
    expect(image?.width).toBe(640)
    expect(image?.height).toBe(360)

    Object.defineProperties(image, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 800 },
    })
    image?.dispatchEvent(new Event('load'))
    await nextTick()
    expect(wrapper?.style.aspectRatio).toBe('2 / 1')

    await setProps({ post: { ...landscape, thumbnail_width: 1200, thumbnail_height: 900 } })
    expect(host.querySelector('.post-image')).toBe(image)
    expect(image?.width).toBe(1200)
    expect(image?.height).toBe(900)
    expect(wrapper?.style.aspectRatio).toBe('1.3333 / 1')

    await setProps({ post: { ...landscape, thumbnail_url: '/next.jpg' } })
    expect(wrapper?.style.aspectRatio).toBe('16 / 9')
  })

  it('warms each replacement cover once across hover and focus', async () => {
    const warm = vi.spyOn(performanceUtils, 'warmDecodedImage').mockResolvedValue(undefined)
    const first = '/api/v1/media/123e4567-e89b-12d3-a456-426614174011/thumbnail'
    const second = '/api/v1/media/123e4567-e89b-12d3-a456-426614174012/thumbnail'
    const post = createPost({ thumbnail_url: first, media_count: 1 })
    const { host, setProps } = mountPostCard(post, { preloadLargeImageOnHover: true })
    const button = host.querySelector('button')
    button?.dispatchEvent(new Event('mouseenter'))
    button?.dispatchEvent(new Event('focus'))
    await setProps({ post: { ...post, thumbnail_url: second } })
    button?.dispatchEvent(new Event('focus'))
    button?.dispatchEvent(new Event('mouseenter'))

    expect(warm).toHaveBeenCalledTimes(2)
    expect(warm).toHaveBeenNthCalledWith(1, expect.stringContaining(first + '?size=large'))
    expect(warm).toHaveBeenNthCalledWith(2, expect.stringContaining(second + '?size=large'))
  })

  it('does not retry a failed thumbnail during its cooldown, then retries after expiry', async () => {
    const mediaId = '123e4567-e89b-12d3-a456-426614174099'
    const post = createPost({
      thumbnail_url: `/api/v1/media/${mediaId}/thumbnail`,
      media_count: 1,
    })
    thumbnailCache.clear()
    vi.useFakeTimers()

    const firstCard = mountPostCard(post)
    firstCard.host.querySelector('.post-image')?.dispatchEvent(new Event('error'))
    await nextTick()

    const secondCard = mountPostCard(post)
    expect(secondCard.host.querySelector('.post-image')).toBeNull()

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1)
    const thirdCard = mountPostCard(post)
    expect(thirdCard.host.querySelector('.post-image')).not.toBeNull()
  })

  it.each([false, true])(
    'recovers failed card images online without clearing shared cooldowns (original: %s)',
    async (preferOriginalImage) => {
      const addListener = vi.spyOn(window, 'addEventListener')
      const removeListener = vi.spyOn(window, 'removeEventListener')
      const mediaId = '123e4567-e89b-12d3-a456-426614174101'
      const post = createPost({
        thumbnail_url: `/api/v1/media/${mediaId}/thumbnail`,
        media_type: 'image',
        media_count: 1,
      })
      const { host, setProps } = mountPostCard(post, { preferOriginalImage })
      const firstImage = host.querySelector<HTMLImageElement>('.post-image')!
      const firstSource = firstImage.getAttribute('src')

      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBe(firstImage)
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)

      firstImage.dispatchEvent(new Event('error'))
      await nextTick()
      const fallbackSource = expect.stringContaining(`/api/v1/media/${mediaId}/thumbnail`)
      expect(host.querySelector('.post-image')?.getAttribute('src') ?? null).toEqual(
        preferOriginalImage ? fallbackSource : null
      )
      if (preferOriginalImage) {
        host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
        await nextTick()
      }
      expect(host.querySelector('.post-image')).toBeNull()
      expect(thumbnailCache.isFailureCoolingDown(mediaId, 'large')).toBe(true)
      const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]
      const blocked = preferOriginalImage ? undefined : mountPostCard(post)
      expect(blocked?.host.querySelector('.post-image') ?? null).toBeNull()

      window.dispatchEvent(new Event('online'))
      await nextTick()
      const recoveredImage = host.querySelector<HTMLImageElement>('.post-image')!
      expect(recoveredImage).not.toBeNull()
      expect(recoveredImage.getAttribute('src')).toBe(firstSource)
      expect(recoveredImage).not.toBe(firstImage)
      expect(thumbnailCache.isFailureCoolingDown(mediaId, 'large')).toBe(true)
      expect(firstRetry).toEqual(expect.any(Function))
      expect(removeListener).toHaveBeenCalledWith('online', firstRetry)
      expect(blocked?.host.querySelector('.post-image') ?? null).toBeNull()
      const anotherBlocked = preferOriginalImage ? undefined : mountPostCard(post)
      expect(anotherBlocked?.host.querySelector('.post-image') ?? null).toBeNull()

      firstImage.dispatchEvent(new Event('error'))
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBe(recoveredImage)
      recoveredImage.dispatchEvent(new Event('error'))
      await nextTick()
      if (preferOriginalImage) {
        host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
        await nextTick()
      }
      expect(host.querySelector('.post-image')).toBeNull()
      const retries = addListener.mock.calls.filter(([type]) => type === 'online')
      expect(retries).toHaveLength(2)

      await setProps({ post: { ...post, thumbnail_url: '/replacement.jpg' } })
      const replacement = host.querySelector('.post-image')
      expect(replacement?.getAttribute('src')).toBe('/replacement.jpg')
      expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBe(replacement)
    }
  )

  it.each(['/healthy.jpg', null])(
    'keeps healthy or absent media unchanged across activation (%s)',
    async (thumbnailUrl) => {
      const addListener = vi.spyOn(window, 'addEventListener')
      const active = ref(true)
      const { host } = mountPostCard(createPost({ thumbnail_url: thumbnailUrl }), {}, active)
      const image = host.querySelector('.post-image')
      image?.dispatchEvent(new Event('load'))
      await nextTick()

      active.value = false
      await nextTick()
      window.dispatchEvent(new Event('online'))
      active.value = true
      await nextTick()

      expect(host.querySelector('.post-image')).toBe(image)
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)
    }
  )

  it('recovers cached cards on activation and releases inactive or unmounted retry listeners', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const active = ref(true)
    const { host } = mountPostCard(createPost({ thumbnail_url: '/offline.jpg' }), {}, active)
    host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBeNull()
    const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]

    active.value = false
    await nextTick()
    window.dispatchEvent(new Event('online'))
    active.value = true
    await nextTick()
    expect(host.querySelector('.post-image')?.getAttribute('src')).toBe('/offline.jpg')
    expect(firstRetry).toEqual(expect.any(Function))
    expect(removeListener).toHaveBeenCalledWith('online', firstRetry)
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)

    const image = host.querySelector('.post-image')!
    active.value = false
    await nextTick()
    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)
    active.value = true
    await nextTick()
    expect(host.querySelector('.post-image')?.getAttribute('src')).toBe('/offline.jpg')

    host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
    await nextTick()
    const retries = addListener.mock.calls.filter(([type]) => type === 'online')
    expect(retries).toHaveLength(2)
    const entry = mountedApps.pop()
    expect(entry).toBeDefined()
    entry?.app.unmount()
    entry?.host.remove()
    expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
  })

  it('ignores a pending quality probe after a failed card retries', async () => {
    const probe = Promise.withResolvers<Response>()
    const fetchMock = vi.fn(() => probe.promise)
    vi.stubGlobal('fetch', fetchMock)
    const mediaId = '123e4567-e89b-12d3-a456-426614174102'
    const { host } = mountPostCard(
      createPost({ thumbnail_url: `/api/v1/media/${mediaId}/thumbnail`, media_count: 1 })
    )
    const firstImage = host.querySelector<HTMLImageElement>('.post-image')!
    for (const [property, value] of Object.entries({
      naturalWidth: 200,
      naturalHeight: 200,
      clientWidth: 400,
      clientHeight: 400,
    })) {
      Object.defineProperty(firstImage, property, { value })
    }
    firstImage.dispatchEvent(new Event('load'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    firstImage.dispatchEvent(new Event('error'))
    await nextTick()
    window.dispatchEvent(new Event('online'))
    await nextTick()
    const recoveredImage = host.querySelector('.post-image')
    expect(recoveredImage?.getAttribute('src')).toContain('/thumbnail?size=large')

    probe.resolve(new Response(null, { headers: { 'Content-Type': 'image/jpeg' } }))
    await flushPromises()
    expect(host.querySelector('.post-image')).toBe(recoveredImage)
    expect(recoveredImage?.getAttribute('src')).toContain('/thumbnail?size=large')
    expect(recoveredImage?.classList.contains('is-loaded')).toBe(false)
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

  it('includes localized labels with each statistic and updates them when the locale changes', async () => {
    const { host, i18n } = mountPostCard(createPost({ view_count: 123, like_count: 45 }))
    const statTexts = () =>
      Array.from(host.querySelectorAll('.post-stats .post-stat'), (stat) => stat.textContent)

    expect
      .soft(statTexts())
      .toEqual([expect.stringContaining('Views'), expect.stringContaining('Likes')])
    expect(statTexts()).toEqual([expect.stringContaining('123'), expect.stringContaining('45')])

    i18n.global.locale.value = 'ja'
    await nextTick()

    expect
      .soft(statTexts())
      .toEqual([expect.stringContaining('閲覧数'), expect.stringContaining('いいね数')])
    expect(statTexts()).toEqual([expect.stringContaining('123'), expect.stringContaining('45')])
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

  it('keeps the video poster when a previous post sharing its thumbnail finishes probing', async () => {
    const probe = Promise.withResolvers<Response>()
    const fetchMock = vi.fn(() => probe.promise)
    vi.stubGlobal('fetch', fetchMock)
    const thumbnail = '/api/v1/media/123e4567-e89b-12d3-a456-426614174089/thumbnail?size=large'
    const post = createPost({ thumbnail_url: thumbnail, media_count: 1 })
    const { host, setProps } = mountPostCard(post)
    const image = host.querySelector<HTMLImageElement>('.post-image')
    Object.defineProperties(image, {
      naturalWidth: { value: 200 },
      naturalHeight: { value: 200 },
      clientWidth: { value: 400 },
      clientHeight: { value: 400 },
    })
    image?.dispatchEvent(new Event('load'))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await setProps({ post: { ...post, id: 'post-2', media_type: 'video', duration: 30 } })
    const poster = host.querySelector('.post-image')
    expect(poster).not.toBe(image)
    image?.dispatchEvent(new Event('load'))
    await nextTick()
    expect(poster?.classList.contains('is-loaded')).toBe(false)
    image?.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBe(poster)
    poster?.dispatchEvent(new Event('load'))
    probe.resolve(new Response(null, { headers: { 'Content-Type': 'image/jpeg' } }))
    await flushPromises()

    expect(host.querySelector('.post-image')?.getAttribute('src')).toContain(thumbnail)
    expect(poster?.classList.contains('is-loaded')).toBe(true)
  })

  it('ignores a preferred original probe if the same post is identified as a video', async () => {
    const probe = Promise.withResolvers<Response>()
    const fetchMock = vi.fn(() => probe.promise)
    vi.stubGlobal('fetch', fetchMock)
    const thumbnail = '/api/v1/media/123e4567-e89b-12d3-a456-426614174090/thumbnail?size=large'
    const post = createPost({ thumbnail_url: thumbnail, media_count: 1 })
    const { host, setProps } = mountPostCard(post, { preferOriginalImage: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await setProps({ post: { ...post, media_type: 'video' } })
    expect(host.querySelector('.post-image')?.getAttribute('src')).toContain(thumbnail)
    probe.resolve(new Response(null, { headers: { 'Content-Type': 'image/jpeg' } }))
    await flushPromises()

    expect(host.querySelector('.post-image')?.getAttribute('src')).toContain(thumbnail)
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
    const image = host.querySelector<HTMLImageElement>('.post-image')
    expect(image).not.toBeNull()
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 400 })
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 600 })
    Object.defineProperty(image, 'clientWidth', { configurable: true, value: 600 })
    Object.defineProperty(image, 'clientHeight', { configurable: true, value: 400 })

    image?.dispatchEvent(new Event('load'))
    await vi.waitFor(() => {
      expect(host.querySelector<HTMLImageElement>('.post-image')?.src).toContain(
        `/api/v1/media/${mediaId}/stream`
      )
    })

    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/media/${mediaId}/stream`, {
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

  it.each([
    { mediaType: 'video', preferOriginalImage: false },
    { mediaType: ' VIDEO/MP4 ', preferOriginalImage: true },
  ])(
    'skips original probes for $mediaType without duration',
    async ({ mediaType, preferOriginalImage }) => {
      const fetchMock = vi.fn().mockRejectedValue(new Error('Unexpected video stream request'))
      vi.stubGlobal('fetch', fetchMock)
      const { host } = mountPostCard(
        createPost({
          media_count: 1,
          media_type: mediaType,
          thumbnail_url: '/api/v1/media/123e4567-e89b-12d3-a456-426614174091/thumbnail',
        }),
        { preferOriginalImage }
      )
      await flushPromises()
      const image = host.querySelector<HTMLImageElement>('.post-image')
      Object.defineProperties(image, {
        naturalWidth: { value: 200 },
        naturalHeight: { value: 200 },
        clientWidth: { value: 400 },
        clientHeight: { value: 400 },
      })
      image?.dispatchEvent(new Event('load'))
      await flushPromises()

      expect(fetchMock).not.toHaveBeenCalled()
      expect(image?.src).toContain('/thumbnail?size=large')
      expect(image?.classList.contains('is-loaded')).toBe(true)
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
    const image = host.querySelector<HTMLImageElement>('.post-image')
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 400 })
    Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 225 })
    Object.defineProperty(image, 'clientWidth', { configurable: true, value: 600 })
    Object.defineProperty(image, 'clientHeight', { configurable: true, value: 400 })

    image?.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(image?.classList.contains('is-loaded')).toBe(true))

    expect(image?.src).toContain('/thumbnail?size=large')
  })

  it('uses the original image stream before any thumbnail when requested', async () => {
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
