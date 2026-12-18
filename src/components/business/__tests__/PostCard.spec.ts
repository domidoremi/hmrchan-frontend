import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import {
  createApp,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  reactive,
  ref,
  type App,
  type Ref,
} from 'vue'
import { createI18n } from 'vue-i18n'
import type { PostListItem } from '@/api'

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

interface CardTestProps {
  preferOriginalImage?: boolean
  showContent?: boolean
  showExcerpt?: boolean
  onHeightChange?: () => void
}

function mountPostCard(post: PostListItem, props: CardTestProps = {}, active?: Ref<boolean>) {
  const emitted: Array<[string, string | null]> = []
  const host = document.createElement('div')
  document.body.appendChild(host)
  const state = reactive({ post, ...props })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    fallbackLocale: 'en',
    missingWarn: false,
    fallbackWarn: false,
    messages: {
      en: { post: { viewDetail: 'View details', views: 'Views', likes: 'Likes' } },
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
            ...state,
            onClick: handleClick,
          })
        return () => (active ? h(KeepAlive, () => (active.value ? card() : null)) : card())
      },
    })
  )

  app.use(i18n)
  app.mount(host)
  mountedApps.push({ app, host })

  return {
    emitted,
    host,
    locale: i18n.global.locale,
    updateProps: (patch: Partial<CardTestProps & { post: PostListItem }>) =>
      Object.assign(state, patch),
  }
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const entry = mountedApps.pop()
    entry?.app.unmount()
    entry?.host.remove()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PostCard', () => {
  it('updates cover dimensions on replacement, load and late metadata', async () => {
    const portrait = createPost({
      thumbnail_url: '/portrait.jpg',
      thumbnail_width: 600,
      thumbnail_height: 1200,
      media_count: 1,
    })
    const { host, updateProps } = mountPostCard(portrait)
    const wrapper = host.querySelector<HTMLElement>('.post-image-wrapper')
    expect(wrapper?.style.aspectRatio).toBe('0.5 / 1')

    const landscape = createPost({ thumbnail_url: '/landscape.jpg', media_count: 1 })
    updateProps({ post: landscape })
    await nextTick()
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

    updateProps({ post: { ...landscape, thumbnail_width: 1200, thumbnail_height: 900 } })
    await nextTick()
    expect(host.querySelector('.post-image')).toBe(image)
    expect(image?.width).toBe(1200)
    expect(image?.height).toBe(900)
    expect(wrapper?.style.aspectRatio).toBe('1.3333 / 1')

    updateProps({ post: { ...landscape, thumbnail_url: '/next.jpg' } })
    await nextTick()
    expect(wrapper?.style.aspectRatio).toBe('16 / 9')
  })

  it('updates the visible title, author, tags and platform when the post changes', async () => {
    const { host, updateProps } = mountPostCard(
      createPost({ tags: ['#first', ' ', '#second', 'third'] })
    )

    expect(host.querySelector('.post-title')?.textContent).toBe('Post title')
    expect(host.querySelector('.post-author')?.textContent).toBe('Test Author')
    expect([...host.querySelectorAll('.post-tag')].map((tag) => tag.textContent)).toEqual([
      '#first',
      '#second',
    ])
    expect(host.querySelector('.platform-label')?.textContent).toBe('YouTube')

    updateProps({
      post: createPost({
        id: 'updated-post',
        title: 'Updated title',
        author_name: ' ',
        author_username: 'updated_author',
        tags: ['#updated ', '#next', '#hidden'],
        platform: 'custom-platform',
      }),
    })
    await nextTick()

    expect(host.querySelector('.post-title')?.textContent).toBe('Updated title')
    expect(host.querySelector('.post-author')?.textContent).toBe('@updated_author')
    expect(host.querySelector('.post-author-avatar')?.getAttribute('alt')).toBe('@updated_author')
    expect([...host.querySelectorAll('.post-tag')].map((tag) => tag.textContent)).toEqual([
      '#updated',
      '#next',
    ])
    expect(host.querySelector('.platform-label')?.textContent).toBe('Custom Platform')
  })

  it('updates excerpts as content and excerpt visibility change', async () => {
    const { host, updateProps } = mountPostCard(createPost(), { showExcerpt: true })

    expect(host.querySelector('.post-excerpt')?.textContent).toBe('Post description')
    updateProps({ showExcerpt: false })
    await nextTick()
    expect(host.querySelector('.post-excerpt')).toBeNull()

    updateProps({ showExcerpt: true, showContent: false })
    await nextTick()
    expect(host.querySelector('.post-content')).toBeNull()

    updateProps({ showContent: true, post: createPost({ description: 'Updated description' }) })
    await nextTick()
    expect(host.querySelector('.post-excerpt')?.textContent).toBe('Updated description')

    updateProps({ post: createPost({ title: '', description: 'Content becomes the title' }) })
    await nextTick()
    expect(host.querySelector('.post-title')?.textContent).toBe('Content becomes the title')
    expect(host.querySelector('.post-excerpt')).toBeNull()
  })

  it('updates the media-only accessible name with post fallbacks and the active language', async () => {
    const { host, locale, updateProps } = mountPostCard(createPost(), { showContent: false })

    expect(host.querySelector('.sr-only')?.textContent).toBe('Post title · View details')
    updateProps({ post: createPost({ title: '', description: '', platform: 'custom-platform' }) })
    await nextTick()
    expect(host.querySelector('.sr-only')?.textContent).toBe('Custom Platform · View details')

    locale.value = 'ja'
    await nextTick()
    expect(host.querySelector('.sr-only')?.textContent).toBe('Custom Platform · 詳細を表示')

    updateProps({ post: createPost({ title: '', description: '', platform: '' }) })
    await nextTick()
    expect(host.querySelector('.sr-only')?.textContent).toBe('詳細を表示')
  })

  it('includes localized labels with each statistic and updates them when the locale changes', async () => {
    const { host, locale } = mountPostCard(createPost({ view_count: 123, like_count: 45 }))
    const statTexts = () =>
      Array.from(host.querySelectorAll('.post-stats .post-stat'), (stat) => stat.textContent)

    expect
      .soft(statTexts())
      .toEqual([expect.stringContaining('Views'), expect.stringContaining('Likes')])
    expect(statTexts()).toEqual([expect.stringContaining('123'), expect.stringContaining('45')])

    locale.value = 'ja'
    await nextTick()

    expect
      .soft(statTexts())
      .toEqual([expect.stringContaining('閲覧数'), expect.stringContaining('いいね数')])
    expect(statTexts()).toEqual([expect.stringContaining('123'), expect.stringContaining('45')])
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

  it('falls back to the brand mascot when author image loading fails', async () => {
    const { host } = mountPostCard(createPost())

    const img = host.querySelector('.post-author-avatar')

    expect(img).not.toBeNull()

    img?.dispatchEvent(new Event('error'))
    await nextTick()

    expect(host.querySelector('.post-author-avatar')?.getAttribute('src')).toBe(
      '/journal/mascot.webp'
    )
  })

  it.each([false, true])(
    'recovers an exhausted poster online (prefer original: %s)',
    async (preferOriginalImage) => {
      const addListener = vi.spyOn(window, 'addEventListener')
      const removeListener = vi.spyOn(window, 'removeEventListener')
      const post = createPost({
        thumbnail_url: '/temporary-poster.jpg',
        media_type: 'video',
        media_count: 1,
        duration: 10,
      })
      const { host, updateProps } = mountPostCard(post, { preferOriginalImage })
      const firstImage = host.querySelector<HTMLImageElement>('.post-image')!
      firstImage.dispatchEvent(new Event('load'))
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBe(firstImage)
      expect(firstImage.classList.contains('is-loaded')).toBe(true)
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)

      firstImage.dispatchEvent(new Event('error'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBeNull()
      const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]
      window.dispatchEvent(new Event('online'))
      await nextTick()
      const recovered = host.querySelector<HTMLImageElement>('.post-image')
      expect(recovered?.getAttribute('src')).toBe('/temporary-poster.jpg')
      expect(recovered).not.toBe(firstImage)
      expect(recovered?.getAttribute('loading')).toBe('lazy')
      expect(firstRetry).toEqual(expect.any(Function))
      expect(removeListener).toHaveBeenCalledWith('online', firstRetry)

      firstImage.dispatchEvent(new Event('error'))
      firstImage.dispatchEvent(new Event('load'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBe(recovered)
      expect(recovered?.classList.contains('is-loaded')).toBe(false)
      recovered?.dispatchEvent(new Event('load'))
      await nextTick()
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBe(recovered)
      expect(recovered?.classList.contains('is-loaded')).toBe(true)

      recovered?.dispatchEvent(new Event('error'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBeNull()
      const retries = addListener.mock.calls.filter(([type]) => type === 'online')
      expect(retries).toHaveLength(2)
      updateProps({ post: { ...post, thumbnail_url: '/replacement-poster.jpg' } })
      await nextTick()
      const replacement = host.querySelector('.post-image')
      expect(replacement?.getAttribute('src')).toBe('/replacement-poster.jpg')
      expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('.post-image')).toBe(replacement)
    }
  )

  it('recovers cached cards on reactivation and releases inactive or unmounted listeners', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const active = ref(true)
    const { host } = mountPostCard(
      createPost({ thumbnail_url: '/kept-poster.jpg', media_type: 'video', duration: 10 }),
      {},
      active
    )
    host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBeNull()
    const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]
    active.value = false
    await nextTick()
    window.dispatchEvent(new Event('online'))
    await nextTick()
    active.value = true
    await nextTick()
    expect(host.querySelector('.post-image')?.getAttribute('src')).toBe('/kept-poster.jpg')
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

    const empty = mountPostCard(createPost()).host
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(empty.querySelector('.post-image')).toBeNull()
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
  })

  it('preserves a remaining fallback until all image candidates fail', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const { host } = mountPostCard(
      createPost({
        media_type: 'image',
        stream_url: '/original.jpg',
        thumbnail_url: '/poster.jpg',
      }),
      { preferOriginalImage: true }
    )
    host.querySelector('.post-image')!.dispatchEvent(new Event('error'))
    await nextTick()
    const fallback = host.querySelector('.post-image')!
    expect(fallback.getAttribute('src')).toBe('/poster.jpg')
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBe(fallback)
    expect(fallback.getAttribute('src')).toBe('/poster.jpg')
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)
    fallback.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBeNull()
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(host.querySelector('.post-image')?.getAttribute('src')).toBe('/original.jpg')
  })

  it('isolates a previous quality probe while the recovered thumbnail waits to load', async () => {
    const probe = Promise.withResolvers<Response>()
    const fetchMock = vi.fn(() => probe.promise)
    vi.stubGlobal('fetch', fetchMock)
    const media = '/api/v1/media/123e4567-e89b-12d3-a456-426614174096'
    const { host } = mountPostCard(
      createPost({ thumbnail_url: media + '/thumbnail', media_count: 1 })
    )
    const oldImage = host.querySelector<HTMLImageElement>('.post-image')!
    const dimensions = {
      naturalWidth: 200,
      naturalHeight: 200,
      clientWidth: 400,
      clientHeight: 400,
    }
    for (const [key, value] of Object.entries(dimensions))
      Object.defineProperty(oldImage, key, { value })
    oldImage.dispatchEvent(new Event('load'))
    expect(fetchMock).toHaveBeenCalledOnce()
    oldImage.dispatchEvent(new Event('error'))
    await nextTick()
    window.dispatchEvent(new Event('online'))
    await nextTick()
    const image = host.querySelector<HTMLImageElement>('.post-image')
    expect(image?.getAttribute('src')).toContain(media + '/thumbnail')
    probe.resolve(new Response(null, { headers: { 'Content-Type': 'image/jpeg' } }))
    await flushPromises()
    expect(host.querySelector('.post-image')).toBe(image)
    expect(image?.getAttribute('src')).toContain(media + '/thumbnail')
    expect(image?.classList.contains('is-loaded')).toBe(false)
    for (const [key, value] of Object.entries(dimensions))
      Object.defineProperty(image!, key, { value })
    image!.dispatchEvent(new Event('load'))
    await flushPromises()
    expect(host.querySelector('.post-image')?.getAttribute('src')).toBe(media + '/stream')
  })

  it('keeps the video poster when a previous post sharing its thumbnail finishes probing', async () => {
    const probe = Promise.withResolvers<Response>()
    const fetchMock = vi.fn(() => probe.promise)
    vi.stubGlobal('fetch', fetchMock)
    const thumbnail = '/api/v1/media/123e4567-e89b-12d3-a456-426614174089/thumbnail?size=large'
    const post = createPost({ thumbnail_url: thumbnail, media_count: 1 })
    const { host, updateProps } = mountPostCard(post)
    const image = host.querySelector<HTMLImageElement>('.post-image')
    Object.defineProperties(image, {
      naturalWidth: { value: 200 },
      naturalHeight: { value: 200 },
      clientWidth: { value: 400 },
      clientHeight: { value: 400 },
    })
    image?.dispatchEvent(new Event('load'))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    updateProps({ post: { ...post, id: 'post-2', media_type: 'video', duration: 30 } })
    await nextTick()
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

  it('shows an undersized image when its thumbnail and original have the same URL', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('Unexpected request'))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('devicePixelRatio', 1)

    const source = '/journal/himeri-garden.webp'
    const onHeightChange = vi.fn()
    const { host } = mountPostCard(
      createPost({
        platform: 'instagram',
        thumbnail_url: source,
        stream_url: source,
        media_type: 'image',
        media_count: 1,
        author_avatar_url: null,
      }),
      { onHeightChange }
    )
    const image = host.querySelector<HTMLImageElement>('.post-image')!
    expect(image.getAttribute('src')).toBe(source)
    for (const [property, value] of Object.entries({
      naturalWidth: 300,
      naturalHeight: 400,
      clientWidth: 420,
      clientHeight: 525,
    })) {
      Object.defineProperty(image, property, { configurable: true, value })
    }

    image.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(image.classList.contains('is-loaded')).toBe(true))

    expect(host.querySelector('.post-image')).toBe(image)
    expect(image.getAttribute('src')).toBe(source)
    expect(host.querySelector('.post-image-placeholder')).toBeNull()
    expect(onHeightChange).toHaveBeenCalledOnce()
    expect(fetchMock).not.toHaveBeenCalled()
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

    const mediaId = '3a1f5c8e-2b6d-4f90-8a3b-1c2d3e4f5a6b'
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

    // The non-image stream probe must not replace the rendered thumbnail with /stream.
    expect(image?.src).not.toContain('/stream')
    expect(image?.src).toContain(`/media/${mediaId}/thumbnail`)
  })

  it('shows a late original without retrying a poster that already failed', async () => {
    const probe = Promise.withResolvers<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => probe.promise)
    )
    const media = '/api/v1/media/123e4567-e89b-12d3-a456-426614174092'
    const { host } = mountPostCard(
      createPost({ thumbnail_url: media + '/thumbnail', media_count: 1 }),
      { preferOriginalImage: true }
    )
    const poster = host.querySelector('.post-image')
    expect(poster?.getAttribute('src')).toContain(media + '/thumbnail')
    poster?.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBeNull()

    probe.resolve(new Response(null, { headers: { 'Content-Type': 'image/jpeg' } }))
    await flushPromises()
    const original = host.querySelector('.post-image')
    expect(original?.getAttribute('src')).toContain(media + '/stream')
    expect(original?.classList.contains('is-loaded')).toBe(false)
    original?.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('.post-image')).toBeNull()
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

    image?.dispatchEvent(new Event('error'))
    await nextTick()
    const fallback = host.querySelector<HTMLImageElement>('.post-image')
    expect(fallback?.src).toContain(`/api/v1/media/${mediaId}/thumbnail?size=small`)
    fallback?.dispatchEvent(new Event('load'))
    await nextTick()
    expect(fallback?.classList.contains('is-loaded')).toBe(true)
  })
})

describe('PostCard no-media semantics', () => {
  it('renders no media placeholder for a text-only post with an inflated media_count', () => {
    // Production shape: backend counts a metadata record in file_count, posts may
    // surface media_count=1 while having neither thumbnail nor stream media.
    const { host } = mountPostCard(
      createPost({
        title: '@saara_hazuki すきー！！！',
        description: '@saara_hazuki すきー！！！',
        content: '@saara_hazuki すきー！！！',
        media_type: 'text',
        media_count: 1,
        thumbnail_url: null,
        stream_url: null,
        media_id: null,
      })
    )

    expect(host.querySelector('.post-image')).toBeNull()
    expect(host.querySelector('.post-image-placeholder--media')).toBeNull()
    expect(host.textContent).toContain('@saara_hazuki すきー！！！')
  })

  it('renders no media placeholder when media_count is positive but no source resolves', () => {
    const postWithNullDescription = {
      ...createPost({
        media_count: 2,
        media_type: null,
        thumbnail_url: null,
        stream_url: '',
        media_id: null,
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
