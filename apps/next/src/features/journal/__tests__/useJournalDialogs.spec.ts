import { createJournalTestI18n } from './journalTestI18n'
import { defineComponent, h, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { useJournalDialogs } from '../useJournalDialogs'
import type { JournalRuntime } from '../runtime'
import type { JournalPost } from '../models'
import { resetPrivateSessionState } from '@/services/privateSessionState'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'first' as string | undefined }, isAuthenticated: true },
  favorites: {
    items: [] as { post_id: string }[],
    checkFavorited: vi.fn(),
    addFavorite: vi.fn(),
    removeFavoriteByPostId: vi.fn(),
  },
  listPosts: vi.fn(),
  getPost: vi.fn(),
  searchPosts: vi.fn(),
  likePost: vi.fn(),
  unlikePost: vi.fn(),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, fullPath: '/' }),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/services/authSurface', () => ({
  ensureAuthStoreLoaded: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/api/postService', () => ({
  postService: {
    listPosts: mocks.listPosts,
    getPost: mocks.getPost,
    likePost: mocks.likePost,
    unlikePost: mocks.unlikePost,
  },
}))
vi.mock('@/api/searchService', () => ({ searchService: { searchPosts: mocks.searchPosts } }))
vi.mock('@/api/authorService', () => ({ authorService: {} }))
vi.mock('@/utils/mediaOptimizer', () => ({
  getMediaStreamUrl: (id: string) => `/media/${id}/stream`,
  getMediaThumbnailUrl: (id: string) => `/media/${id}/thumbnail`,
}))
vi.mock('../models', () => ({ postModel: (post: JournalPost) => post, platforms: { x: 'X' } }))

const id = '019ab001-0000-7000-8000-000000000001'
const post = (title = 'A photo'): JournalPost => ({
  id,
  title,
  text: 'First line\nSecond line',
  image: '/preview.webp',
  author: 'Author',
  authorId: null,
  avatar: '/avatar.webp',
  time: 'Today',
  likes: 2,
  platform: 'x',
  type: '写真',
  tags: ['photo'],
})
let wrapper: VueWrapper, dialogs: ReturnType<typeof useJournalDialogs>
const escape = (value: unknown) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
function start() {
  const runtime = {
    UI: {
      escape,
      icon: () => '<svg></svg>',
      hydrate: vi.fn(),
      toast: vi.fn(),
      closeDialog: () => document.querySelector('dialog')!.removeAttribute('open'),
      openDialog: (content: string, className: string) => {
        document.dispatchEvent(new Event('dialogwillchange'))
        const element = document.querySelector('dialog')!
        element.className = className
        element.setAttribute('open', '')
        document.querySelector('#dialog-content')!.innerHTML = content
      },
    },
    Experience: { savedFeedback: vi.fn() },
  } as unknown as JournalRuntime
  wrapper = mount(
    defineComponent({
      setup() {
        dialogs = useJournalDialogs(shallowRef(runtime))
        return () => h('div')
      },
    }),
    { attachTo: document.body, global: { plugins: [createJournalTestI18n()] } }
  )
}
async function openRealGallery() {
  await dialogs.openPost(post())
  document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
  await flushPromises()
  const button = document.querySelector<HTMLButtonElement>('[data-real-gallery-step="1"]')!
  button.focus()
  return button
}
beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = '<dialog id="app-dialog"><div id="dialog-content"></div></dialog>'
  HTMLElement.prototype.scrollIntoView = vi.fn()
  mocks.auth = reactive({ user: { id: 'first' }, isAuthenticated: true })
  mocks.favorites.items = []
  mocks.favorites.checkFavorited.mockResolvedValue(false)
  mocks.listPosts.mockResolvedValue({ items: [post()], has_more: false })
  mocks.getPost.mockReset()
  mocks.getPost.mockResolvedValue({
    ...post(),
    media_files: [
      { id: 'one', file_type: 'image/jpeg' },
      { id: 'video', file_type: 'video/mp4' },
      { id: 'two', file_type: 'image/png' },
    ],
  })
  start()
})
afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})
describe('journal dialog requests and real media', () => {
  it('plays the video with its cover and keeps the player when details arrive', async () => {
    const clip = { ...post(), videoSrc: '/media/clip/stream?start=0&quality=high' }
    mocks.getPost.mockResolvedValueOnce({ ...clip, title: 'Full video' })
    const opening = dialogs.openPost(clip)
    const player = document.querySelector('video')!
    expect(player).not.toBeNull()
    expect(player.getAttribute('src')).toBe(clip.videoSrc)
    expect(player.getAttribute('poster')).toBe(clip.image)
    expect(player.controls).toBe(true)
    expect(player.hasAttribute('playsinline')).toBe(true)
    expect(player.autoplay).toBe(false)
    expect(document.querySelector('[data-dialog-gallery]')).toBeNull()
    Object.defineProperty(player, 'paused', { value: false })
    const pause = vi.spyOn(player, 'pause').mockImplementation(() => {})
    await opening
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Full video')
    expect(document.querySelector('video')).toBe(player)
    expect(pause).not.toHaveBeenCalled()
    document.dispatchEvent(new Event('dialogwillchange'))
    expect(pause).toHaveBeenCalledOnce()
  })

  it('shows a video even without a cover instead of switching to text-only layout', async () => {
    mocks.getPost.mockResolvedValueOnce({ ...post(), videoSrc: '/media/clip/stream', image: null })
    await dialogs.openPost(post())
    const player = document.querySelector('video')!
    expect(player.getAttribute('src')).toBe('/media/clip/stream')
    expect(player.hasAttribute('poster')).toBe(false)
    expect(document.querySelector('.post-detail--text')).toBeNull()
  })

  it('opens the player if an early gallery click resolves to a video', async () => {
    mocks.getPost.mockResolvedValue({ ...post(), videoSrc: '/media/clip/stream' })
    const opening = dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await opening
    await flushPromises()
    expect(document.querySelector('video')?.getAttribute('src')).toBe('/media/clip/stream')
    expect(document.querySelector('.gallery-image')).toBeNull()
  })

  it('shows identical title and body once, including surrounding whitespace', async () => {
    await dialogs.openPost({ ...post('A short update'), id: 'dedupe', text: '  A short update  ' })
    expect(document.querySelector('#dialog-title')!.textContent).toBe('A short update')
    expect(document.querySelector('.dialog-copy')).toBeNull()
  })

  it('keeps the complete body when the title is only its opening text', async () => {
    const text = 'First line\nSecond line with more information'
    await dialogs.openPost({ ...post('First line'), id: 'prefix', text })
    expect(document.querySelector('.dialog-copy')!.innerHTML).toContain(
      'Second line with more information'
    )
    expect(document.querySelector('.dialog-copy')!.textContent).toContain('First line')
  })

  it('renders text-only posts in a single reading column without repeating the body', async () => {
    await dialogs.openPost({ ...post('Text update'), id: 'text-only', image: null })
    expect(document.querySelector('.post-detail--text')).not.toBeNull()
    expect(document.querySelector('.detail-media')).toBeNull()
    expect(document.querySelector('.detail-copy')!.textContent!.split('Second line')).toHaveLength(
      2
    )
  })

  it('revalidates the same post when its backend content and photos change', async () => {
    await dialogs.openPost(post())
    const updated = { ...post('Updated content'), image: '/updated.webp', author: 'New author' }
    mocks.getPost.mockResolvedValue({
      ...updated,
      media_files: [{ id: 'updated-image', file_type: 'image/jpeg' }],
    })
    dialogs.remember([updated])
    await dialogs.openPost(updated)
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Updated content')
    expect(document.querySelector('.detail-photo')!.getAttribute('src')).toBe('/updated.webp')
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      '/media/updated-image/stream'
    )
  })

  it('does not let an older response replace the latest remembered post', async () => {
    let finish!: (value: JournalPost) => void
    mocks.getPost.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const first = dialogs.openPost(post('Old loading'))
    mocks.getPost.mockResolvedValueOnce(post('Newest content'))
    await dialogs.openPost(post('New loading'))
    finish(post('Old response'))
    await first
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Newest content')
    mocks.getPost.mockRejectedValueOnce(new Error('Offline'))
    const reopen = document.createElement('button')
    reopen.dataset['dialogPost'] = id
    document.body.append(reopen)
    reopen.click()
    await flushPromises()
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Newest content')
  })

  it('does not reuse an old gallery after the backend removes its image', async () => {
    await dialogs.openPost(post())
    mocks.getPost.mockResolvedValue({ ...post('Now text only'), image: null, media_files: [] })
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(document.querySelector('.journal-real-gallery')).toBeNull()
    expect(document.querySelector('.gallery-image')).toBeNull()
  })

  it('retries a failed detail request on the next opening', async () => {
    mocks.getPost.mockRejectedValueOnce(new Error('Offline'))
    await dialogs.openPost(post('Available preview'))
    mocks.getPost.mockResolvedValueOnce(post('Recovered content'))
    await dialogs.openPost(post('Available preview'))
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Recovered content')
  })

  it('keeps an open dialog during initial session restoration', async () => {
    mocks.auth.user.id = undefined
    await flushPromises()
    dialogs.openSearch()
    mocks.auth.user.id = 'first'
    await flushPromises()
    expect(document.querySelector('#app-dialog')!.hasAttribute('open')).toBe(true)
  })
  it('uses the confirmed community like count instead of adding to platform likes', async () => {
    mocks.getPost.mockResolvedValue({ ...post(), likes: 200, communityLikes: 3, liked: true })
    mocks.unlikePost.mockResolvedValue({ post_id: id, is_liked: false, community_like_count: 2 })
    await dialogs.openPost(post())
    const button = document.querySelector<HTMLElement>('[data-dialog-like]')!
    expect(button.textContent).toBe('3')
    button.click()
    await flushPromises()
    expect(mocks.unlikePost).toHaveBeenCalledWith(id, expect.any(Object))
    expect(button.textContent).toBe('2')
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('updates the currently rendered like control after detail refresh replaces the clicked button', async () => {
    let finishLike!: (value: unknown) => void
    mocks.likePost.mockReturnValueOnce(
      new Promise((resolve) => {
        finishLike = resolve
      })
    )
    await dialogs.openPost({ ...post(), liked: false, communityLikes: 0 })
    const oldButton = document.querySelector<HTMLElement>('[data-dialog-like]')!
    oldButton.click()
    await flushPromises()
    await dialogs.openPost(post('Refreshed detail'))
    expect(oldButton.isConnected).toBe(false)
    finishLike({ post_id: id, is_liked: true, community_like_count: 1 })
    await flushPromises()
    const button = document.querySelector<HTMLElement>('[data-dialog-like]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.textContent).toBe('1')
  })

  it('preserves a confirmed like when an older detail response arrives afterwards', async () => {
    let finishDetail!: (value: JournalPost) => void
    mocks.getPost.mockReturnValueOnce(
      new Promise((resolve) => {
        finishDetail = resolve
      })
    )
    mocks.likePost.mockResolvedValueOnce({ post_id: id, is_liked: true, community_like_count: 1 })
    const opening = dialogs.openPost({ ...post(), liked: false, communityLikes: 0 })
    document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
    await flushPromises()
    finishDetail({ ...post('Loaded detail'), liked: false, communityLikes: 0 })
    await opening
    const button = document.querySelector<HTMLElement>('[data-dialog-like]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.textContent).toBe('1')
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Loaded detail')
  })

  it('refreshes the server count on a read started after a confirmed like', async () => {
    mocks.likePost.mockResolvedValueOnce({ post_id: id, is_liked: true, community_like_count: 1 })
    await dialogs.openPost({ ...post(), liked: false, communityLikes: 0 })
    document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
    await flushPromises()
    mocks.getPost.mockResolvedValueOnce({ ...post(), liked: true, communityLikes: 4 })
    await dialogs.openPost(post())
    const button = document.querySelector<HTMLElement>('[data-dialog-like]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.textContent).toBe('4')
  })

  it('sends one mutation when repeated clicks await the same account check', async () => {
    let finishLike!: (value: unknown) => void
    mocks.likePost.mockReturnValueOnce(
      new Promise((resolve) => {
        finishLike = resolve
      })
    )
    await dialogs.openPost({ ...post(), liked: false, communityLikes: 0 })
    const button = document.querySelector<HTMLElement>('[data-dialog-like]')!
    button.click()
    button.click()
    await flushPromises()
    expect(mocks.likePost).toHaveBeenCalledTimes(1)
    finishLike({ post_id: id, is_liked: true, community_like_count: 1 })
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps the newer search when an old request finishes later', async () => {
    let finish!: (value: unknown) => void
    mocks.searchPosts
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
      .mockResolvedValueOnce({ items: [post('New result')], has_more: false })
    dialogs.openSearch('old')
    const signal = mocks.searchPosts.mock.calls[0]![1].signal
    dialogs.openSearch('new')
    await flushPromises()
    finish({ items: [post('Stale result')], has_more: false })
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(document.querySelector('#search-results')!.textContent).toContain('New result')
    expect(document.querySelector('#search-results')!.textContent).not.toContain('Stale result')
  })
  it('does not replace a later dialog with a late post response', async () => {
    let finish!: (value: unknown) => void
    mocks.getPost.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const request = dialogs.openPost(post())
    dialogs.openSearch()
    finish(post('Late detail'))
    await request
    expect(document.querySelector('#app-dialog')!.className).toBe('search-dialog')
  })
  it('uses all real photos, excludes video, and preserves keyboard navigation', async () => {
    await openRealGallery()
    expect(document.querySelectorAll('.gallery-filmstrip button')).toHaveLength(2)
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe('/media/one/stream')
    for (const [key, image, counter, index, step] of [
      ['ArrowRight', 'two', '02 / 02', 1, '1'],
      ['ArrowRight', 'one', '01 / 02', 0, '1'],
      ['ArrowLeft', 'two', '02 / 02', 1, '-1'],
      ['ArrowLeft', 'one', '01 / 02', 0, '-1'],
    ] as const) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      document.activeElement!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
        `/media/${image}/stream`
      )
      expect(document.querySelector('.gallery-counter')!.textContent).toBe(counter)
      expect(
        [...document.querySelectorAll('.gallery-filmstrip button')].map((button) =>
          button.getAttribute('aria-pressed')
        )
      ).toEqual(index === 0 ? ['true', 'false'] : ['false', 'true'])
      expect(
        document
          .querySelector('.gallery-filmstrip .active')!
          .getAttribute('data-real-gallery-index')
      ).toBe(String(index))
      expect(document.activeElement?.getAttribute('data-real-gallery-step')).toBe(step)
    }
  })
  it.each(
    (['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const).flatMap((modifier) =>
      ['ArrowLeft', 'ArrowRight'].map((key) => ({ modifier, key }))
    )
  )('keeps $modifier + $key available without changing the gallery', async ({ modifier, key }) => {
    const button = await openRealGallery()
    const image = document.querySelector('.gallery-image')!
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      [modifier]: true,
    })
    button.dispatchEvent(event)
    expect(document.querySelector('.gallery-image')).toBe(image)
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe('/media/one/stream')
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('01 / 02')
    expect(
      [...document.querySelectorAll('.gallery-filmstrip button')].map((thumbnail) =>
        thumbnail.getAttribute('aria-pressed')
      )
    ).toEqual(['true', 'false'])
    expect(document.activeElement).toBe(button)
    expect(event.defaultPrevented).toBe(false)
  })
  it('respects a target control that already prevented the arrow key without stopping propagation', async () => {
    const button = await openRealGallery()
    const image = document.querySelector('.gallery-image')!
    const bubbled = vi.fn()
    button.addEventListener('keydown', (event) => event.preventDefault(), { once: true })
    document.addEventListener('keydown', bubbled, { once: true })
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    })
    button.dispatchEvent(event)
    expect(bubbled).toHaveBeenCalledWith(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector('.gallery-image')).toBe(image)
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe('/media/one/stream')
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('01 / 02')
    expect(
      [...document.querySelectorAll('.gallery-filmstrip button')].map((thumbnail) =>
        thumbnail.getAttribute('aria-pressed')
      )
    ).toEqual(['true', 'false'])
    expect(document.activeElement).toBe(button)
  })
  it.each(['closed', 'replaced'] as const)(
    'keeps arrow keys available after the gallery is %s',
    async (state) => {
      await openRealGallery()
      if (state === 'closed') document.querySelector('dialog')!.removeAttribute('open')
      else await dialogs.openPost(post())
      const content = document.querySelector('#dialog-content')!
      const view = content.firstElementChild
      const image = document.querySelector('.gallery-image')
      const button = document.createElement('button')
      document.body.append(button)
      button.focus()
      for (const key of ['ArrowLeft', 'ArrowRight']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        button.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
        expect(content.firstElementChild).toBe(view)
        expect(document.querySelector('.gallery-image')).toBe(image)
        expect(document.activeElement).toBe(button)
      }
    }
  )
  it('escapes untrusted search titles and attributes', async () => {
    mocks.listPosts.mockResolvedValue({
      items: [post('<img id="injected" src=x onerror=alert(1)>')],
      has_more: false,
    })
    dialogs.openSearch()
    await flushPromises()
    expect(document.querySelector('#injected')).toBeNull()
    expect(document.querySelector('.search-result')!.textContent).toContain('<img id="injected"')
  })
  it.each(['newer save', 'same-account reset'] as const)(
    'does not broadcast stale favorite hydration after a %s',
    async (change) => {
      let finishCheck!: (value: boolean) => void
      mocks.favorites.checkFavorited.mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishCheck = resolve
        })
      )
      const opening = dialogs.openPost(post())
      await flushPromises()
      expect(mocks.favorites.checkFavorited).toHaveBeenCalledTimes(1)
      const changes = vi.fn()
      document.addEventListener('journalfavoritechange', changes)
      try {
        const button = document.querySelector<HTMLElement>('[data-dialog-save]')!
        if (change === 'newer save') {
          document.dispatchEvent(
            new CustomEvent('journalfavoritechange', { detail: { id, saved: true } })
          )
          changes.mockClear()
        } else {
          resetPrivateSessionState()
        }
        expect(mocks.auth.user.id).toBe('first')
        const pressed = change === 'newer save' ? 'true' : 'false'
        expect(button.getAttribute('aria-pressed')).toBe(pressed)
        finishCheck(false)

        await opening
        expect(changes).not.toHaveBeenCalled()
        expect(button.getAttribute('aria-pressed')).toBe(pressed)
      } finally {
        document.removeEventListener('journalfavoritechange', changes)
      }
    }
  )

  it('does not mutate a favorite after the account changes during its check', async () => {
    await dialogs.openPost(post())
    let finish!: (value: boolean) => void
    mocks.favorites.checkFavorited.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    document.querySelector<HTMLElement>('[data-dialog-save]')!.click()
    await flushPromises()
    mocks.auth.user.id = 'second'
    finish(false)
    await flushPromises()
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
  })
})
