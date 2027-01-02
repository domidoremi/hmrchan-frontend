import { createJournalTestI18n } from './journalTestI18n'
import { defineComponent, h, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { createMemoryHistory, createRouter, createWebHistory, type Router } from 'vue-router'
import { backOrReplace } from '@/router/backEntry'
import { postMediaLinkOpened } from '@/utils/postMediaLink'
import { subscribePostEntityInvalidation } from '@/utils/cache/postEntityRefresh'
import { getMediaStreamUrl, getMediaThumbnailUrl } from '@/utils/mediaOptimizer'
import { useJournalDialogs } from '../useJournalDialogs'
import { useJournalSaveScope } from '../context'
import type { JournalRuntime } from '../runtime'
import type { JournalPost } from '../models'
import { resetPrivateSessionState } from '@/services/privateSessionState'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'first' as string | undefined }, isAuthenticated: true, isInitialized: true },
  favorites: {
    items: [] as { post_id: string }[],
    getFavoriteStatus: vi.fn(),
    addFavorite: vi.fn(),
    removeFavoriteByPostId: vi.fn(),
  },
  listPosts: vi.fn(),
  getPost: vi.fn(),
  searchPosts: vi.fn(),
  likePost: vi.fn(),
  unlikePost: vi.fn(),
  savedFeedback: vi.fn(),
  push: vi.fn(),
  resolve: vi.fn<Router['resolve']>(),
  beforeResolve: vi.fn<Router['beforeResolve']>(),
  route: { query: {}, fullPath: '/' },
  toast: vi.fn<JournalRuntime['UI']['toast']>(),
  loadAuth: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => mocks.route,
  useRouter: () => ({
    push: mocks.push,
    resolve: mocks.resolve,
    beforeResolve: mocks.beforeResolve,
  }),
}))
vi.mock('@/services/authSurface', () => ({
  ensureAuthStoreLoaded: mocks.loadAuth,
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
vi.mock('../models', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../models')>()),
  postModel: (post: JournalPost) => post,
  platforms: { x: 'X' },
}))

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
let i18n: ReturnType<typeof createJournalTestI18n>
let swipeEnabled: boolean
function fillPostCache(offset = 0) {
  dialogs.remember(
    Array.from({ length: 120 }, (_, index) => ({ ...post(), id: `other-${index + offset}` }))
  )
}
const escape = (value: unknown) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
function start() {
  i18n = createJournalTestI18n()
  const runtime = {
    UI: {
      escape,
      icon: () => '<svg></svg>',
      hydrate: vi.fn(),
      toast: mocks.toast,
      closeDialog: () => document.querySelector('dialog')!.removeAttribute('open'),
      openDialog: (content: string, className: string) => {
        document.dispatchEvent(new Event('dialogwillchange'))
        const element = document.querySelector('dialog')!
        element.className = className
        element.setAttribute('open', '')
        document.querySelector('#dialog-content')!.innerHTML = content
      },
    },
    Experience: { savedFeedback: mocks.savedFeedback },
  } as unknown as JournalRuntime
  wrapper = mount(
    defineComponent({
      setup() {
        dialogs = useJournalDialogs(
          shallowRef(runtime),
          useJournalSaveScope(() => mocks.auth.user?.id),
          () => swipeEnabled
        )
        return () => h('div')
      },
    }),
    { attachTo: document.body, global: { plugins: [i18n] } }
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
  swipeEnabled = true
  mocks.push.mockReset()
  mocks.resolve.mockReset()
  mocks.beforeResolve.mockReset().mockReturnValue(() => {})
  mocks.route.fullPath = '/'
  document.body.innerHTML = '<dialog id="app-dialog"><div id="dialog-content"></div></dialog>'
  HTMLElement.prototype.scrollIntoView = vi.fn()
  mocks.auth = reactive({ user: { id: 'first' }, isAuthenticated: true, isInitialized: true })
  mocks.favorites.items = []
  mocks.favorites.getFavoriteStatus.mockResolvedValue(false)
  mocks.favorites.addFavorite.mockReset().mockResolvedValue({ success: true })
  mocks.favorites.removeFavoriteByPostId.mockReset().mockResolvedValue({ success: true })
  mocks.listPosts.mockResolvedValue({ items: [post()], has_more: false })
  mocks.getPost.mockReset()
  mocks.getPost.mockResolvedValue({
    ...post(),
    media_files: [
      { id: 'one', file_type: 'image/jpeg' },
      { id: 'two', file_type: 'image/png' },
    ],
  })
  start()
})
afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})
describe('photo gallery touch navigation', () => {
  const photo = () => document.querySelector<HTMLImageElement>('.gallery-image')!
  function touch(
    target: Element,
    type: 'touchstart' | 'touchend',
    clientX: number,
    clientY = 120,
    identifier = 1
  ) {
    const point = { identifier, clientX, clientY }
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      changedTouches: [point],
      touches: type === 'touchstart' ? [point] : [],
    })
    target.dispatchEvent(event)
    return event
  }
  function swipe(target: Element, end = 35) {
    expect(touch(target, 'touchstart', 160).defaultPrevented).toBe(false)
    expect(touch(target, 'touchend', end).defaultPrevented).toBe(false)
  }

  it('cycles in both directions and updates the current thumbnail and detail link', async () => {
    mocks.getPost.mockResolvedValue({
      ...post(),
      media_files: ['one', 'two', 'three'].map((id) => ({ id, file_type: 'image/jpeg' })),
    })
    await openRealGallery()
    for (const [end, item, index] of [
      [35, 'two', 1],
      [295, 'one', 0],
      [295, 'three', 2],
      [35, 'one', 0],
    ] as const) {
      swipe(photo(), end)
      expect(photo().getAttribute('src')).toBe(getMediaStreamUrl(item))
      expect(
        document
          .querySelector('.gallery-filmstrip .active')
          ?.getAttribute('data-real-gallery-index')
      ).toBe(String(index))
      expect(document.querySelector('[data-dialog-detail]')?.getAttribute('href')).toContain(
        'mediaId=' + item
      )
      expect(document.querySelector('.gallery-counter')?.textContent).toBe(
        '0' + (index + 1) + ' / 03'
      )
    }
  })

  it('reveals an off-screen thumbnail without scrolling the photo out of view', async () => {
    await openRealGallery()
    vi.mocked(HTMLElement.prototype.scrollIntoView).mockClear()
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(160)
    const bounds = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.matches('.gallery-filmstrip')) return new DOMRect(10, 300, 144, 54)
        if (this.matches('[data-real-gallery-index="1"]')) return new DOMRect(145, 300, 45, 45)
        return new DOMRect()
      })
    try {
      swipe(photo())
      const strip = document.querySelector<HTMLElement>('.gallery-filmstrip')!
      expect(strip.scrollLeft).toBeCloseTo(40)
      expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled()
    } finally {
      bounds.mockRestore()
      width.mockRestore()
    }
  })

  it('does not steal vertical scroll, taps, long presses or a cancelled gesture', async () => {
    await openRealGallery()
    const image = photo()
    swipe(image, 135)
    touch(image, 'touchstart', 160)
    touch(image, 'touchend', 35, 295)
    for (const type of ['touchcancel', 'contextmenu']) {
      touch(image, 'touchstart', 160)
      image.dispatchEvent(new Event(type, { bubbles: true }))
      touch(image, 'touchend', 35)
    }
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
    try {
      touch(image, 'touchstart', 160)
      clock.mockReturnValue(1500)
      touch(image, 'touchend', 35)
    } finally {
      clock.mockRestore()
    }
    expect(photo()).toBe(image)
    swipe(image)
    expect(photo().getAttribute('src')).toBe(getMediaStreamUrl('two'))
  })

  it('cancels a pinch even when the second finger lands outside the image and lifts first', async () => {
    const arrow = await openRealGallery()
    const image = photo()
    touch(image, 'touchstart', 160)
    arrow.dispatchEvent(
      Object.assign(new Event('touchstart', { bubbles: true }), {
        touches: [{ identifier: 1 }, { identifier: 2 }],
        changedTouches: [{ identifier: 2 }],
      })
    )
    touch(arrow, 'touchend', 165, 135, 2)
    touch(image, 'touchend', 35)
    expect(photo()).toBe(image)
    swipe(image)
    expect(photo()).not.toBe(image)
  })

  it('respects zoom and the current swipe preference at both ends of a gesture', async () => {
    await openRealGallery()
    const image = photo()
    const dialog = document.querySelector('dialog')!
    const viewport = { scale: 1 }
    vi.stubGlobal('visualViewport', viewport)
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    for (const toggle of [
      (off: boolean) => dialog.classList.toggle('gallery-zoomed', off),
      (off: boolean) => {
        viewport.scale = off ? 2 : 1
      },
      (off: boolean) => {
        swipeEnabled = !off
      },
    ]) {
      toggle(true)
      swipe(image)
      touch(image, 'touchstart', 160)
      toggle(false)
      touch(image, 'touchend', 35)
      touch(image, 'touchstart', 160)
      toggle(true)
      touch(image, 'touchend', 35)
      expect(photo()).toBe(image)
      toggle(false)
    }
    swipe(image)
    expect(photo()).not.toBe(image)
  })

  it('ignores a gesture handled by another control or interrupted by teardown', async () => {
    await openRealGallery()
    const image = photo()
    for (const type of ['touchstart', 'touchend']) {
      image.addEventListener(type, (event) => event.preventDefault(), { once: true, capture: true })
      const start = touch(image, 'touchstart', 160)
      const end = touch(image, 'touchend', 35)
      expect(type === 'touchstart' ? start.defaultPrevented : end.defaultPrevented).toBe(true)
      expect(photo()).toBe(image)
    }
    touch(image, 'touchstart', 160)
    wrapper.unmount()
    touch(image, 'touchend', 35)
    expect(photo()).toBe(image)
  })

  it('leaves the filmstrip and image retry usable without changing the selection', async () => {
    await openRealGallery()
    const image = photo()
    swipe(document.querySelector('.gallery-filmstrip img')!)
    touch(image, 'touchstart', 160)
    image.dispatchEvent(new Event('error'))
    image.dispatchEvent(new Event('error'))
    touch(image, 'touchend', 35)
    const retry = document.querySelector<HTMLButtonElement>('.dialog-image-error button')!
    swipe(retry)
    expect(photo()).toBe(image)
    retry.click()
    swipe(image)
    expect(photo()).not.toBe(image)
  })

  it('does not swipe video controls or finish a stale gesture after changing slides', async () => {
    mocks.getPost.mockResolvedValue({
      ...post(),
      media_files: [
        { id: 'one', file_type: 'image/jpeg' },
        { id: 'two', file_type: 'video' },
      ],
    })
    const next = await openRealGallery()
    const image = photo()
    touch(image, 'touchstart', 160)
    next.click()
    const video = document.querySelector('video')!
    touch(image, 'touchend', 35)
    swipe(video)
    expect(document.querySelector('video')).toBe(video)
    document.querySelector<HTMLButtonElement>('[data-real-gallery-step="-1"]')!.click()
    swipe(photo())
    expect(document.querySelector('video')).not.toBeNull()
  })

  it('leaves single photos alone', async () => {
    mocks.getPost.mockResolvedValue({
      ...post(),
      media_files: [{ id: 'one', file_type: 'image/jpeg' }],
    })
    await openRealGallery()
    const image = photo()
    swipe(image)
    expect(photo()).toBe(image)
  })
})

describe('journal dialog requests and real media', () => {
  it('falls back to the preview and lets the reader retry without losing the post', async () => {
    const photo = { ...post(), originalImage: '/full.webp' }
    mocks.getPost.mockResolvedValueOnce(photo)
    await dialogs.openPost(photo)
    const image = document.querySelector<HTMLImageElement>('.detail-photo')!
    expect(image.getAttribute('src')).toBe('/full.webp')
    image.dispatchEvent(new Event('error'))
    expect(image.getAttribute('src')).toBe('/preview.webp')
    expect(document.querySelector('.dialog-image-error')).toBeNull()
    image.dispatchEvent(new Event('error'))
    image.dispatchEvent(new Event('error'))
    expect(document.querySelectorAll('.dialog-image-error')).toHaveLength(1)
    const retry = document.querySelector<HTMLButtonElement>('.dialog-image-error button')!
    retry.focus()
    retry.click()
    expect(document.activeElement).toBe(document.querySelector('[data-dialog-gallery]'))
    expect(image.getAttribute('src')).toBe('/full.webp')
    expect(document.querySelector('.dialog-image-error')).toBeNull()
    image.dispatchEvent(new Event('error'))
    expect(image.getAttribute('src')).toBe('/preview.webp')
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })

  it('offers a retry immediately for a single source and keeps the gallery accessible', async () => {
    await dialogs.openPost(post())
    document.querySelector('.detail-photo')!.dispatchEvent(new Event('error'))
    expect(document.querySelector('.dialog-image-error button')).not.toBeNull()
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(document.querySelector('.gallery-image')?.getAttribute('src')).toBe(
      getMediaStreamUrl('one')
    )
    expect(document.querySelector('.dialog-image-error')).toBeNull()
  })

  it('keeps gallery navigation usable when both image sources and a thumbnail fail', async () => {
    const next = await openRealGallery()
    const image = document.querySelector<HTMLImageElement>('.gallery-image')!
    const zoom = document.querySelector<HTMLButtonElement>('[data-gallery-zoom]')!
    const thumb = document.querySelector<HTMLButtonElement>('[data-real-gallery-index="1"]')!
    thumb.querySelector('img')!.dispatchEvent(new Event('error'))
    expect(thumb.textContent).toBe('2')
    image.dispatchEvent(new Event('error'))
    expect(image.getAttribute('src')).toBe(getMediaThumbnailUrl('one', 'large'))
    image.dispatchEvent(new Event('error'))
    expect(zoom.disabled).toBe(true)
    expect(document.activeElement).toBe(next)
    expect(document.querySelector('.dialog-image-error [role="status"]')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('.dialog-image-error button')!.click()
    expect(image.getAttribute('src')).toBe(getMediaStreamUrl('one'))
    expect(zoom.disabled).toBe(false)
    expect(document.querySelector('.dialog-image-error')).toBeNull()
    thumb.click()
    image.dispatchEvent(new Event('error'))
    image.dispatchEvent(new Event('error'))
    expect(document.querySelector('.dialog-image-error')).toBeNull()
    expect(document.querySelector('.gallery-image')?.getAttribute('src')).toBe(
      getMediaStreamUrl('two')
    )
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('02 / 02')
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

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
      getMediaStreamUrl('updated-image')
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

  it('opens the requested gallery from a pending detail refresh without fetching twice', async () => {
    const detail = Promise.withResolvers<unknown>()
    mocks.getPost.mockReturnValue(detail.promise)
    const opening = dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    detail.resolve({
      ...post('Updated photo'),
      media_files: [{ id: 'updated', file_type: 'image/jpeg' }],
    })
    await opening
    await flushPromises()
    expect(document.querySelector('.gallery-image')?.getAttribute('src')).toBe(
      getMediaStreamUrl('updated')
    )
    expect(mocks.getPost).toHaveBeenCalledOnce()
    expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledWith(id)
  })
  function followsInApp(link: HTMLElement, options: MouseEventInit = {}, canceled = false) {
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, ...options })
    if (canceled) click.preventDefault()
    let intercepted = false
    link.ownerDocument.defaultView!.addEventListener(
      'click',
      (event) => {
        intercepted = event.defaultPrevented
        event.preventDefault()
      },
      { once: true }
    )
    ;(link.querySelector('svg') ?? link).dispatchEvent(click)
    return intercepted
  }

  async function startDetailNavigation(origin: string, history = createMemoryHistory()) {
    const router = createRouter({
      history,
      routes: [
        { path: '/explore', component: {} },
        { path: '/profile/favorites', component: {} },
        { path: '/post/:id', name: 'post-detail', component: {} },
      ],
    })
    router.afterEach(() => {
      mocks.route.fullPath = router.currentRoute.value.fullPath
    })
    await router.push(origin)
    mocks.push.mockImplementation((href: string) => router.push(href))
    mocks.resolve.mockImplementation(router.resolve)
    mocks.beforeResolve.mockImplementation((guard) => router.beforeResolve(guard))
    return router
  }

  function clipboard() {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const originalCopy = document.execCommand
    const writeText = vi.fn<Clipboard['writeText']>().mockResolvedValue(undefined)
    const legacy = vi.fn<Document['execCommand']>().mockReturnValue(false)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    document.execCommand = legacy
    onTestFinished(() => {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous)
      else Reflect.deleteProperty(navigator, 'clipboard')
      document.execCommand = originalCopy
    })
    return { writeText, legacy }
  }

  const copyButton = () => document.querySelector<HTMLButtonElement>('#dialog-copy-link')!

  it('copies the current media link without opening it or including the feed and stream parameters', async () => {
    const source = '/explore?q=summer#results'
    const router = await startDetailNavigation(source, createMemoryHistory('/photos'))
    const { writeText } = clipboard()
    const signaled = vi.fn()
    onTestFinished(postMediaLinkOpened.on(signaled))
    const movie = 'clip +&/台#1'
    mocks.getPost.mockResolvedValue({
      ...post(),
      mediaId: 'two',
      media_files: [
        { id: 'cover', file_type: 'thumbnail' },
        { id: 'one', file_type: 'image' },
        { id: 'two', file_type: 'image' },
        { id: movie, file_type: 'video', stream_url: '/uploads/watch.mp4?quality=hd' },
      ],
    })
    await dialogs.openPost(post(), { exploreFrom: 20 })
    expect(copyButton().title).toBe(i18n.global.t('journal.actions.copyImageLink'))
    copyButton().click()
    await flushPromises()
    const base = location.origin + '/photos/post/' + id
    expect(writeText).toHaveBeenCalledExactlyOnceWith(base + '?mediaId=two')
    document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    document.querySelector<HTMLButtonElement>('[data-real-gallery-step="1"]')!.click()
    const player = document.querySelector('.gallery-video')!
    expect(player).toBeInstanceOf(HTMLVideoElement)
    const button = copyButton()
    button.focus()
    for (const locale of ['zh-TW', 'ja', 'en', 'zh-CN'] as const) {
      i18n.global.locale.value = locale
      await flushPromises()
      expect(button.getAttribute('aria-label')).toBe(i18n.global.t('journal.actions.copyVideoLink'))
      expect(button.title).toBe(button.getAttribute('aria-label'))
      expect(document.activeElement).toBe(button)
    }
    button.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    const url = new URL(writeText.mock.lastCall![0])
    expect(url.origin + url.pathname).toBe(base)
    expect([...url.searchParams]).toEqual([['mediaId', movie]])
    expect(url.hash).toBe('')
    expect(router.currentRoute.value.fullPath).toBe(source)
    expect(signaled).not.toHaveBeenCalled()
    expect(document.querySelector('.gallery-video')).toBe(player)
    expect(mocks.toast.mock.lastCall?.[0]).toBe(i18n.global.t('comment.shareSuccess'))
  })

  it('only offers a post link for previews without unambiguous files and no link for local samples', async () => {
    await startDetailNavigation('/explore')
    const { writeText } = clipboard()
    const mediaId = '019ab001-0000-7000-8000-000000000002'
    const preview = { ...post(), mediaId }
    mocks.getPost.mockResolvedValue({
      ...preview,
      media_files: [
        { id: mediaId, file_type: 'image' },
        { id: mediaId.toUpperCase(), file_type: 'video' },
      ],
    })
    const opening = dialogs.openPost(preview)
    expect(copyButton().title).toBe(i18n.global.t('journal.actions.copyPostLink'))
    await opening
    document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    document.querySelector<HTMLButtonElement>('[data-real-gallery-step="1"]')!.click()
    expect(copyButton().title).toBe(i18n.global.t('journal.actions.copyPostLink'))
    copyButton().click()
    await flushPromises()
    expect(writeText).toHaveBeenCalledExactlyOnceWith(location.origin + '/post/' + id)
    await dialogs.openPost({ ...preview, id: 'sample' })
    expect(copyButton()).toBeNull()
  })

  it.each(['next', 'dismiss', 'reset', 'unmount'])(
    'cancels a pending copy on %s without late fallback or feedback',
    async (action) => {
      await startDetailNavigation('/explore')
      const { writeText, legacy } = clipboard()
      const later = Promise.withResolvers<void>()
      writeText.mockReturnValueOnce(later.promise)
      const next = await openRealGallery()
      const button = copyButton()
      button.click()
      button.click()
      expect(writeText).toHaveBeenCalledOnce()
      expect(button.getAttribute('aria-busy')).toBe('true')
      if (action === 'next') next.click()
      else if (action === 'reset') resetPrivateSessionState()
      else if (action === 'dismiss') {
        document.dispatchEvent(new Event('dialogwillchange'))
        document.querySelector('dialog')!.open = false
      } else wrapper.unmount()
      later.reject(new Error('Clipboard unavailable'))
      await flushPromises()
      expect(legacy).not.toHaveBeenCalled()
      expect(mocks.toast).not.toHaveBeenCalled()
      expect(document.querySelector('.dialog-link-field')).toBeNull()
    }
  )

  it('allows copying a new slide while ignoring a late success for the old slide', async () => {
    await startDetailNavigation('/explore')
    const { writeText } = clipboard()
    const previous = Promise.withResolvers<void>()
    const current = Promise.withResolvers<void>()
    writeText.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    const next = await openRealGallery()
    copyButton().click()
    next.click()
    copyButton().click()
    expect(writeText).toHaveBeenLastCalledWith(location.origin + '/post/' + id + '?mediaId=two')
    previous.resolve()
    await flushPromises()
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(copyButton().getAttribute('aria-busy')).toBe('true')
    current.resolve()
    await flushPromises()
    expect(mocks.toast).toHaveBeenCalledOnce()
    expect(copyButton().hasAttribute('aria-busy')).toBe(false)
  })

  it.each(['pending', 'manual'])(
    'keeps a %s copy of the same post link while the text preview hydrates',
    async (phase) => {
      await startDetailNavigation('/explore')
      const { writeText } = clipboard()
      const copy = Promise.withResolvers<void>()
      const details = Promise.withResolvers<JournalPost>()
      mocks.getPost.mockReturnValueOnce(details.promise)
      writeText.mockReturnValueOnce(copy.promise)
      const preview = { ...post(), image: null }
      const opening = dialogs.openPost(preview)
      copyButton().focus()
      copyButton().click()
      if (phase === 'manual') {
        copy.reject(new Error('Unavailable'))
        await flushPromises()
        document
          .querySelector<HTMLInputElement>('.dialog-link-field input')!
          .setSelectionRange(3, 7, 'backward')
      }
      details.resolve({ ...preview, title: 'Full post' })
      await opening
      expect(document.querySelector('#dialog-title')?.textContent).toBe('Full post')
      if (phase === 'pending') copy.reject(new Error('Unavailable'))
      await flushPromises()
      const field = document.querySelector<HTMLInputElement>('.dialog-link-field input')!
      expect(field?.value).toBe(location.origin + '/post/' + id)
      expect(document.activeElement).toBe(field)
      expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual(
        phase === 'manual' ? [3, 7, 'backward'] : [0, field.value.length, 'none']
      )
      expect(copyButton().hasAttribute('aria-busy')).toBe(false)
    }
  )

  it.each(['new media target', 'reopened preview'])(
    'ignores a late copy after a %s',
    async (reason) => {
      await startDetailNavigation('/explore')
      const { writeText, legacy } = clipboard()
      const copy = Promise.withResolvers<void>()
      writeText.mockReturnValueOnce(copy.promise)
      const mediaId = 'one'
      if (reason === 'new media target') {
        mocks.getPost.mockResolvedValueOnce({
          ...post(),
          mediaId,
          media_files: [{ id: mediaId, file_type: 'image' }],
        })
      }
      const opening = dialogs.openPost(post())
      copyButton().click()
      await opening
      if (reason === 'reopened preview') await dialogs.openPost(post())
      copy.reject(new Error('Unavailable'))
      await flushPromises()
      expect(legacy).not.toHaveBeenCalled()
      expect(document.querySelector('.dialog-link-field')).toBeNull()
      expect(copyButton().hasAttribute('aria-busy')).toBe(false)
      copyButton().click()
      await flushPromises()
      const suffix = reason === 'new media target' ? '?mediaId=one' : ''
      expect(writeText).toHaveBeenLastCalledWith(location.origin + '/post/' + id + suffix)
    }
  )

  it('offers only the post URL for an offline cover without moving focus away from other controls', async () => {
    await startDetailNavigation('/explore')
    const { writeText } = clipboard()
    const copy = Promise.withResolvers<void>()
    writeText.mockReturnValueOnce(copy.promise)
    mocks.getPost.mockRejectedValue(new Error('offline'))
    await dialogs.openPost({ ...post(), mediaId: 'stale' })
    document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(document.querySelector('.gallery-image')).not.toBeNull()
    expect(copyButton().title).toBe(i18n.global.t('journal.actions.copyPostLink'))
    copyButton().focus()
    copyButton().click()
    const zoom = document.querySelector<HTMLButtonElement>('[data-gallery-zoom]')!
    zoom.focus()
    copy.reject(new Error('Unavailable'))
    await flushPromises()
    const field = document.querySelector<HTMLInputElement>('.dialog-link-field input')!
    expect(field.value).toBe(location.origin + '/post/' + id)
    expect(document.activeElement).toBe(zoom)
  })

  it.each(['success', 'failure'])(
    'preserves keyboard focus when a manual copy is in progress at retry %s',
    async (outcome) => {
      await startDetailNavigation('/explore')
      const { writeText } = clipboard()
      const retry = Promise.withResolvers<void>()
      writeText.mockRejectedValueOnce(new Error('Unavailable')).mockReturnValueOnce(retry.promise)
      await openRealGallery()
      const button = copyButton()
      button.click()
      await flushPromises()
      const field = document.querySelector<HTMLInputElement>('.dialog-link-field input')!
      button.focus()
      button.click()
      field.focus()
      field.setSelectionRange(1, 6)
      if (outcome === 'failure') retry.reject(new Error('Unavailable'))
      else retry.resolve()
      await flushPromises()
      expect(document.activeElement).toBe(outcome === 'failure' ? field : button)
      expect(field.isConnected).toBe(outcome === 'failure')
      expect([field.selectionStart, field.selectionEnd]).toEqual([1, 6])
    }
  )

  it('offers a selectable link on copy failure, updates its label and removes it after a successful retry', async () => {
    await startDetailNavigation('/explore')
    const { writeText } = clipboard()
    writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'))
    await openRealGallery()
    const button = copyButton()
    button.focus()
    button.click()
    await flushPromises()
    const field = document.querySelector<HTMLInputElement>('.dialog-link-field input')!
    expect(field.readOnly).toBe(true)
    expect(field.value).toBe(location.origin + '/post/' + id + '?mediaId=one')
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
    expect(button.hasAttribute('aria-busy')).toBe(false)
    i18n.global.locale.value = 'en'
    await flushPromises()
    expect(field.labels![0]!.textContent).toBe(i18n.global.t('journal.actions.copyManually'))
    expect(document.activeElement).toBe(field)
    button.focus()
    button.click()
    await flushPromises()
    expect(field.isConnected).toBe(false)
    expect(mocks.toast.mock.lastCall?.[0]).toBe(i18n.global.t('comment.shareSuccess'))
  })

  it.each([
    ['explore', 'preview'],
    ['explore', 'gallery'],
    ['explore', 'back to preview'],
    ['explore', 'retry'],
    ['profile/favorites', 'preview'],
    ['profile/favorites', 'gallery'],
  ])(
    'keeps the %s origin and selected media through the %s link without changing its shareable URL',
    async (path, source) => {
      const router = await startDetailNavigation(`/${path}?view=list&platform=twitter#results`)
      if (source === 'retry')
        mocks.getPost
          .mockRejectedValueOnce(new ApiError('Unavailable', 404))
          .mockRejectedValueOnce(new ApiError('Unavailable', 404))
      const origin = path === 'explore' ? { exploreFrom: 0 } : { favoriteFrom: 0 }
      await dialogs.openPost(post(), origin)
      const dialog = document.querySelector('dialog')!
      if (source === 'retry') {
        dialog.querySelector<HTMLButtonElement>('[data-detail-retry]')!.click()
        await flushPromises()
        dialog.querySelector<HTMLButtonElement>('[data-detail-retry]')!.click()
        await flushPromises()
      }
      if (source === 'gallery' || source === 'back to preview') {
        dialog.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
        await flushPromises()
        dialog.querySelector<HTMLButtonElement>('[data-real-gallery-index="1"]')!.click()
        if (source === 'back to preview') {
          dialog.querySelector<HTMLButtonElement>('[data-dialog-post]')!.click()
          await flushPromises()
        }
      }
      const link = dialog.querySelector<HTMLAnchorElement>('a[data-dialog-detail]')!
      const href = link.getAttribute('href')!
      expect(href).toBe('/post/' + id + (source === 'gallery' ? '?mediaId=two' : ''))
      expect(followsInApp(link)).toBe(true)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(href)
      expect(router.options.history.state).toMatchObject(origin)
      expect(dialog.open).toBe(false)
    }
  )

  it('returns from a gallery link to the filtered feed and leaves a blocked dialog focused', async () => {
    const origin = '/explore?view=list&platform=twitter#results'
    const frame = document.createElement('iframe')
    frame.src = origin
    document.body.append(frame)
    const browser = frame.contentWindow!
    vi.stubGlobal('window', browser)
    vi.stubGlobal('history', browser.history)
    vi.stubGlobal('location', browser.location)
    const history = createWebHistory()
    const opened = vi.fn()
    const off = postMediaLinkOpened.on((path) => opened(path))
    try {
      const router = await startDetailNavigation(origin, history)
      await dialogs.openPost(post())
      const dialog = document.querySelector('dialog')!
      const link = dialog.querySelector<HTMLAnchorElement>('.detail-actions a')!
      link.focus()
      const unblock = router.beforeEach(() => false)
      expect(followsInApp(link)).toBe(true)
      await flushPromises()
      expect(mocks.push).toHaveBeenCalledExactlyOnceWith(link.getAttribute('href'))
      expect(router.currentRoute.value.fullPath).toBe(origin)
      expect(dialog.open).toBe(true)
      expect(document.activeElement).toBe(link)
      expect(opened).not.toHaveBeenCalled()
      unblock()
      dialog.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
      await flushPromises()
      dialog.querySelector<HTMLButtonElement>('[data-real-gallery-index="1"]')!.click()
      const target = '/post/' + id + '?mediaId=two'
      expect(followsInApp(dialog.querySelector('.gallery-toolbar a')!)).toBe(true)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(target)
      expect(dialog.open).toBe(false)
      expect(opened).toHaveBeenCalledExactlyOnceWith(target)
      const next = await openRealGallery()
      next.click()
      expect(followsInApp(dialog.querySelector('.gallery-toolbar a')!)).toBe(true)
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(opened).toHaveBeenCalledTimes(2)
      expect(browser.history.state).toMatchObject({ back: origin })
      expect(browser.history.state).not.toHaveProperty('exploreFrom')
      backOrReplace(router, '/')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(origin))
    } finally {
      off()
      history.destroy()
      vi.unstubAllGlobals()
      frame.remove()
    }
  })

  it('preserves native modified clicks and respects canceled post links', async () => {
    await dialogs.openPost(post())
    const link = document.querySelector<HTMLAnchorElement>('.detail-actions a')!
    for (const modifiers of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      expect(followsInApp(link, modifiers)).toBe(false)
    }
    followsInApp(link, {}, true)
    expect(mocks.push).not.toHaveBeenCalled()
    expect(document.querySelector('dialog')!.open).toBe(true)
  })

  it('keeps a post open and allows retry after a navigation error', async () => {
    await dialogs.openPost(post())
    const link = document.querySelector<HTMLAnchorElement>('.detail-actions a')!
    link.focus()
    mocks.push.mockRejectedValueOnce(new Error('navigation failed'))
    expect(followsInApp(link)).toBe(true)
    await flushPromises()
    expect(mocks.toast).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(link)
    mocks.route.fullPath = link.getAttribute('href')!
    expect(followsInApp(link)).toBe(true)
    await flushPromises()
    expect(document.querySelector('dialog')!.open).toBe(false)
  })

  it('closes the same post after its preview was refreshed during same-path navigation', async () => {
    const router = await startDetailNavigation('/post/' + id + '?mediaId=one')
    const navigation = Promise.withResolvers<void>()
    router.beforeEach(() => navigation.promise)
    const detail = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(detail.promise)
    const loading = dialogs.openPost({ ...post(), mediaId: 'two' })
    const link = document.querySelector<HTMLAnchorElement>('.detail-actions a')!
    expect(followsInApp(link)).toBe(true)
    await flushPromises()
    detail.resolve(post('Full post'))
    await loading
    expect(link.isConnected).toBe(false)
    expect(document.querySelector('#app-dialog[open] h2')?.textContent).toBe('Full post')
    navigation.resolve()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/post/' + id + '?mediaId=two')
    expect(document.querySelector('dialog')!.open).toBe(false)
  })

  it('cancels a slow post navigation if the reader has opened a different dialog', async () => {
    const origin = '/explore'
    const router = await startDetailNavigation(origin)
    const navigation = Promise.withResolvers<void>()
    router.beforeEach(() => navigation.promise)
    await dialogs.openPost(post())
    const link = document.querySelector<HTMLAnchorElement>('.detail-actions a')!
    expect(followsInApp(link)).toBe(true)
    await flushPromises()
    dialogs.openSearch()
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.value = 'other author'
    navigation.resolve()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(origin)
    expect(document.querySelector('#app-dialog[open] #global-search')).toBe(input)
    expect(input.value).toBe('other author')
    await router.push(link.getAttribute('href')!)
    expect(router.currentRoute.value.fullPath).toBe(link.getAttribute('href'))
  })

  it('opens the representative picture and links each item by file ID across a mixed album', async () => {
    const mediaId = '019ab001-0000-7000-8000-000000000002'
    mocks.getPost.mockResolvedValue({
      ...post(),
      mediaId: mediaId.toUpperCase(),
      media_files: [
        { id: 'first', file_type: 'image/jpeg' },
        { id: 'thumb', file_type: 'thumbnail' },
        { id: '  ', file_type: 'image' },
        {
          id: ' movie ',
          file_type: 'file',
          media_type: ' Video/MP4 ',
          stream_url: 'uploads/clip.mp4?quality=hd&start=0',
          thumbnail_url: '/uploads/movie.webp',
        },
        { id: 'captions', file_type: 'subtitle' },
        { id: mediaId, file_type: 'image' },
      ],
    })
    await dialogs.openPost(post())
    expect(document.querySelector('.detail-actions a')?.getAttribute('href')).toBe(
      '/post/' + id + '?mediaId=' + mediaId.toUpperCase()
    )
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    const destination = () => document.querySelector('.gallery-toolbar a')?.getAttribute('href')
    expect(document.querySelector('.gallery-image')?.getAttribute('src')).toBe(
      getMediaStreamUrl(mediaId)
    )
    expect(destination()).toBe('/post/' + id + '?mediaId=' + mediaId)
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('03 / 03')
    document.querySelector<HTMLElement>('[data-real-gallery-step="-1"]')!.click()
    expect(destination()).toBe('/post/' + id + '?mediaId=movie')
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('02 / 03')
    const player = document.querySelector<HTMLVideoElement>('.gallery-stage video')!
    expect(player.getAttribute('src')).toBe('/uploads/clip.mp4?quality=hd&start=0')
    expect(player.getAttribute('poster')).toBe('/uploads/movie.webp')
    expect(player.controls).toBe(true)
    expect(player.autoplay).toBe(false)
    expect(player.playsInline).toBe(true)
    expect(player.preload).toBe('none')
    expect(document.querySelector('[data-gallery-zoom]')).toBeNull()
    const current = document.querySelector<HTMLElement>('[data-real-gallery-index="1"]')!
    expect(current.getAttribute('aria-pressed')).toBe('true')
    expect(current.querySelector('svg')).not.toBeNull()
    current.click()
    expect(document.querySelector('video')).toBe(player)
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      const scrub = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      player.dispatchEvent(scrub)
      expect(scrub.defaultPrevented).toBe(false)
      expect(document.querySelector('video')).toBe(player)
    }
    Object.defineProperty(player, 'paused', { value: false })
    const pause = vi.spyOn(player, 'pause').mockImplementation(() => {})
    document.querySelector<HTMLElement>('[data-real-gallery-step="-1"]')!.click()
    expect(pause).toHaveBeenCalledOnce()
    expect(document.querySelector('video')).toBeNull()
    expect(document.querySelector('[data-gallery-zoom]')).not.toBeNull()
    expect(destination()).toBe('/post/' + id + '?mediaId=first')
    expect(document.querySelector('[data-dialog-post]')).not.toBeNull()
  })

  it('opens a video-led album without a poster and keeps the representative clip after a reorder', async () => {
    const clipId = '019ab001-0000-7000-8000-000000000003'
    const clip = {
      ...post(),
      mediaId: clipId.toUpperCase(),
      image: null,
      videoSrc: getMediaStreamUrl(clipId),
    }
    const files = [
      { id: clipId, file_type: 'video', stream_url: getMediaThumbnailUrl(clipId) },
      { id: 'photo', file_type: 'image' },
    ]
    mocks.getPost
      .mockResolvedValueOnce({ ...clip, media_files: files })
      .mockResolvedValueOnce({ ...clip, media_files: [...files].reverse() })
    const opening = dialogs.openPost(clip)
    const player = document.querySelector('video')!
    Object.defineProperty(player, 'paused', { value: false })
    const pause = vi.spyOn(player, 'pause').mockImplementation(() => {})
    await opening
    expect(document.querySelector('video')).toBe(player)
    expect(pause).not.toHaveBeenCalled()
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(pause).toHaveBeenCalledOnce()
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('02 / 02')
    expect(document.querySelector('.gallery-stage video')!.getAttribute('src')).toBe(clip.videoSrc)
    expect(document.querySelector('.gallery-toolbar a')!.getAttribute('href')).toBe(
      '/post/' + id + '?mediaId=' + clipId
    )
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    })
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      getMediaStreamUrl('photo')
    )
    expect(document.activeElement?.getAttribute('data-real-gallery-step')).toBe('1')
  })

  it.each([
    new ApiError('Service unavailable', 503),
    new ApiError('Network error', 0, undefined, undefined, 'error.networkError'),
    new ApiError('Timeout', 408),
  ])('keeps the displayed album when refreshing fails temporarily: %s', async (failure) => {
    mocks.getPost
      .mockResolvedValueOnce({
        ...post(),
        media_files: [
          { id: 'one', file_type: 'image' },
          { id: 'clip', file_type: 'video', file_path: '/uploads/old.mp4' },
        ],
      })
      .mockRejectedValueOnce(failure)
    const next = await openRealGallery()
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('01 / 02')
    next.click()
    expect(document.querySelector('video')!.getAttribute('src')).toBe('/uploads/old.mp4')
    expect(mocks.toast).toHaveBeenCalled()
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403, 404, 410])(
    'does not reopen stale media after an HTTP %i response and lets the reader retry',
    async (status) => {
      const invalidated = vi.fn()
      onTestFinished(subscribePostEntityInvalidation(invalidated))
      await dialogs.openPost(post())
      mocks.getPost.mockRejectedValueOnce(new ApiError('Unavailable', status))
      document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
      await flushPromises()
      expect(document.querySelector('.journal-real-gallery')).toBeNull()
      expect(document.querySelector('.detail-unavailable #dialog-title')).not.toBeNull()
      expect(invalidated).toHaveBeenCalledExactlyOnceWith(id)
      expect(document.querySelector('.detail-photo')).toBeNull()
      // A temporary failure on retry must not re-enable the old preview.
      mocks.getPost.mockRejectedValueOnce(new ApiError('Unavailable', 503))
      document.querySelector<HTMLElement>('[data-detail-retry]')!.click()
      await flushPromises()
      expect(document.querySelector('.journal-real-gallery')).toBeNull()
      expect(document.querySelector('.detail-photo')).toBeNull()
      mocks.getPost.mockResolvedValueOnce({
        ...post('Recovered'),
        media_files: [{ id: 'new', file_type: 'image' }],
      })
      document.querySelector<HTMLElement>('[data-detail-retry]')!.click()
      await flushPromises()
      expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
        getMediaStreamUrl('new')
      )
      expect(mocks.getPost).toHaveBeenCalledTimes(4)
      expect(invalidated).toHaveBeenCalledTimes(1)
    }
  )
  it('keeps a failed video identifiable and lets the reader retry or move to the next photo', async () => {
    mocks.getPost.mockResolvedValue({
      ...post(),
      media_files: [
        { id: 'one', file_type: 'image' },
        { id: 'clip', file_type: 'video' },
      ],
    })
    const next = await openRealGallery()
    next.click()
    const player = document.querySelector<HTMLVideoElement>('video')!
    const thumb = document.querySelector<HTMLElement>('.gallery-filmstrip .active')!
    thumb.querySelector('img')!.dispatchEvent(new Event('error'))
    expect(thumb.querySelector('svg')).not.toBeNull()
    const reload = vi.spyOn(player, 'load').mockImplementation(() => {})
    player.tabIndex = 0
    player.focus()
    player.dispatchEvent(new Event('error'))
    player.dispatchEvent(new Event('error'))
    expect(document.querySelectorAll('.dialog-video-error [role="status"]')).toHaveLength(1)
    const retry = document.querySelector<HTMLButtonElement>('.dialog-video-error button')!
    expect(document.activeElement).toBe(retry)
    retry.click()
    expect(reload).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(player)
    expect(document.querySelector('.dialog-video-error')).toBeNull()
    expect(document.querySelector('video')).toBe(player)
    const advance = document.querySelector<HTMLButtonElement>('[data-real-gallery-step="1"]')!
    advance.focus()
    player.dispatchEvent(new Event('error'))
    expect(document.querySelector('.dialog-video-error')).not.toBeNull()
    expect(document.activeElement).toBe(advance)
    advance.click()
    player.dispatchEvent(new Event('error'))
    expect(document.querySelector('.dialog-video-error')).toBeNull()
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      getMediaStreamUrl('one')
    )
  })

  it('does not show a preview when the pending detail reports that the post was removed', async () => {
    mocks.getPost.mockRejectedValueOnce(new ApiError('No longer available', 404))
    const opening = dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await opening
    expect(document.querySelector('.journal-real-gallery')).toBeNull()
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })

  it('never reuses a previously loaded album when reopening the same post offline', async () => {
    await dialogs.openPost(post())
    mocks.getPost.mockRejectedValue(new ApiError('Service unavailable', 503))
    await dialogs.openPost(post('Reopened'))
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('01 / 01')
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe('/preview.webp')
  })

  it('keeps detail and gallery navigation working when the feed replaces cached posts', async () => {
    await dialogs.openPost(post())
    fillPostCache()
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(document.querySelector('.gallery-image')?.getAttribute('src')).toBe(
      getMediaStreamUrl('one')
    )

    fillPostCache(120)
    document.querySelector<HTMLElement>('[data-dialog-post]')!.click()
    await flushPromises()
    expect(document.querySelector('.detail-photo')).not.toBeNull()
    expect(mocks.getPost).toHaveBeenCalledTimes(3)
  })
  it('shows the preview if the requested gallery shares a failed refresh', async () => {
    mocks.getPost.mockRejectedValueOnce(new Error('Offline'))
    const opening = dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await opening
    expect(document.querySelector('.gallery-image')?.getAttribute('src')).toBe('/preview.webp')
    expect(document.querySelector('.gallery-toolbar a')?.getAttribute('href')).toBe('/post/' + id)
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })
  it('shares a gallery refresh across repeated clicks only until the dialog changes', async () => {
    await dialogs.openPost(post())
    const first = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(first.promise)
    const photo = document.querySelector<HTMLElement>('[data-dialog-gallery]')!
    photo.click()
    photo.click()
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
    const signal = mocks.getPost.mock.calls[1]![1].signal as AbortSignal
    expect(signal.aborted).toBe(false)

    dialogs.openSearch()
    expect(signal.aborted).toBe(true)
    await dialogs.openPost(post())
    const next = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(next.promise)
    const reopened = document.querySelector<HTMLElement>('[data-dialog-gallery]')!
    reopened.click()
    first.resolve(post('Old photo'))
    await flushPromises()
    expect(document.querySelector('.gallery-image')).toBeNull()
    reopened.click()
    expect(mocks.getPost).toHaveBeenCalledTimes(4)
    next.resolve({ ...post(), image: '/new.webp' })
    await flushPromises()
    expect(document.querySelector('.gallery-image')?.getAttribute('src')).toBe('/new.webp')
  })
  it('discards a queued gallery opening when the dialog changes', async () => {
    const detail = Promise.withResolvers<unknown>()
    mocks.getPost.mockReturnValueOnce(detail.promise)
    const opening = dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    dialogs.openSearch()
    detail.resolve(post())
    await opening
    expect(document.querySelector('#global-search')).not.toBeNull()
    await dialogs.openPost(post())
    expect(document.querySelector('.detail-photo')).not.toBeNull()
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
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
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    dialogs.openSearch()
    await flushPromises()
    expect(mocks.listPosts).toHaveBeenCalledOnce()
    mocks.auth.user.id = 'first'
    mocks.auth.isAuthenticated = true
    mocks.auth.isInitialized = true
    await flushPromises()
    expect(document.querySelector('#app-dialog')!.hasAttribute('open')).toBe(true)
    expect(mocks.listPosts).toHaveBeenCalledOnce()
  })
  it('keeps an already open public gallery navigable on initial sign-in but closes on account switch', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    const next = await openRealGallery()
    mocks.auth.user.id = 'first'
    mocks.auth.isAuthenticated = true
    mocks.auth.isInitialized = true
    next.click()
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('02 / 02')
    mocks.auth.user.id = 'second'
    expect(document.querySelector('#app-dialog[open]')).toBeNull()
  })
  it('ignores a late gallery refresh after an account switch even when the same post reopens', async () => {
    await dialogs.openPost(post())
    const stale = Promise.withResolvers<unknown>()
    mocks.getPost.mockReturnValueOnce(stale.promise)
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    mocks.auth.user.id = 'second'
    expect(mocks.getPost.mock.calls[1]![1].signal.aborted).toBe(true)
    mocks.getPost.mockResolvedValueOnce({ ...post('Other session'), image: '/new.webp' })
    await dialogs.openPost(post())
    stale.resolve({ ...post('Previous session'), media_files: [{ id: 'old', file_type: 'video' }] })
    await flushPromises()
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Other session')
    expect(document.querySelector('.detail-photo')?.getAttribute('src')).toBe('/new.webp')
    expect(document.querySelector('video')).toBeNull()
  })
  it('retries an in-flight recent-post search after initial account restoration', async () => {
    vi.useFakeTimers()
    try {
      mocks.auth.user.id = undefined
      mocks.auth.isAuthenticated = false
      mocks.auth.isInitialized = false
      const stale = Promise.withResolvers<unknown>()
      mocks.listPosts.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({
        items: [post('Current result')],
        has_more: false,
      })
      dialogs.openSearch()
      const oldSignal = mocks.listPosts.mock.calls[0]![1].signal as AbortSignal
      mocks.auth.user.id = 'first'
      mocks.auth.isAuthenticated = true
      mocks.auth.isInitialized = true
      expect(oldSignal.aborted).toBe(true)
      await vi.advanceTimersByTimeAsync(250)
      expect(mocks.listPosts).toHaveBeenCalledTimes(2)
      stale.resolve({ items: [post('Stale result')], has_more: false })
      await flushPromises()
      const results = document.querySelector('#search-results')!.textContent
      expect(results).toContain('Current result')
      expect(results).not.toContain('Stale result')
    } finally {
      vi.useRealTimers()
    }
  })
  it('reschedules the current search text without replacing its focused input during session restoration', async () => {
    vi.useFakeTimers()
    try {
      mocks.auth.user.id = undefined
      mocks.auth.isAuthenticated = false
      mocks.auth.isInitialized = false
      mocks.searchPosts.mockResolvedValueOnce({ items: [post('Current result')], has_more: false })
      dialogs.openSearch()
      await flushPromises()
      const input = document.querySelector<HTMLInputElement>('#global-search')!
      input.value = 'current query'
      input.dispatchEvent(new Event('input'))
      mocks.auth.user.id = 'first'
      mocks.auth.isAuthenticated = true
      mocks.auth.isInitialized = true
      expect(document.querySelector('#global-search')).toBe(input)
      expect(document.activeElement).toBe(input)
      await vi.advanceTimersByTimeAsync(249)
      expect(mocks.searchPosts).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['current query'])
    } finally {
      vi.useRealTimers()
    }
  })
  it('waits for IME confirmation when session restoration cancels a pending search', async () => {
    vi.useFakeTimers()
    try {
      mocks.auth.user.id = undefined
      mocks.auth.isAuthenticated = false
      mocks.auth.isInitialized = false
      mocks.searchPosts.mockResolvedValueOnce({ items: [post('Current result')], has_more: false })
      dialogs.openSearch()
      await flushPromises()
      const input = document.querySelector<HTMLInputElement>('#global-search')!
      input.value = 'draft'
      input.dispatchEvent(new Event('input'))
      input.value = 'draft検索'
      input.dispatchEvent(new InputEvent('input', { isComposing: true }))
      mocks.auth.user.id = 'first'
      mocks.auth.isAuthenticated = true
      mocks.auth.isInitialized = true
      await vi.advanceTimersByTimeAsync(500)
      expect(mocks.searchPosts).not.toHaveBeenCalled()
      input.dispatchEvent(new CompositionEvent('compositionend'))
      await vi.advanceTimersByTimeAsync(250)
      expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['draft検索'])
    } finally {
      vi.useRealTimers()
    }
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

  it.each([true, false])(
    'skips a write when the detail already confirms the requested like state %s during the account check',
    async (requested) => {
      const detail = Promise.withResolvers<JournalPost>()
      const check = Promise.withResolvers<void>()
      mocks.getPost.mockReturnValueOnce(detail.promise)
      mocks.loadAuth.mockReturnValueOnce(check.promise)
      const opening = dialogs.openPost({ ...post(), liked: !requested })
      document.querySelector<HTMLButtonElement>('[data-dialog-like]')!.click()
      expect(mocks.loadAuth).toHaveBeenCalledOnce()
      detail.resolve({ ...post(), liked: requested, communityLikes: 7 })
      await opening
      const button = document.querySelector<HTMLButtonElement>('[data-dialog-like]')!
      expect(button.getAttribute('aria-pressed')).toBe(String(requested))
      check.resolve()
      await flushPromises()
      expect(mocks.likePost).not.toHaveBeenCalled()
      expect(mocks.unlikePost).not.toHaveBeenCalled()
      expect(button.hasAttribute('aria-busy')).toBe(false)
      expect(button.textContent).toBe('7')
    }
  )

  it('still requests an unlike when refreshed detail omits the like state', async () => {
    const check = Promise.withResolvers<void>()
    mocks.loadAuth.mockReturnValueOnce(check.promise)
    mocks.unlikePost.mockResolvedValueOnce({ is_liked: false, community_like_count: 1 })
    const opening = dialogs.openPost({ ...post(), liked: true })
    document.querySelector<HTMLButtonElement>('[data-dialog-like]')!.click()
    await opening
    check.resolve()
    await flushPromises()
    expect(mocks.likePost).not.toHaveBeenCalled()
    expect(mocks.unlikePost).toHaveBeenCalledWith(id, expect.any(Object))
    expect(document.querySelector('[data-dialog-like]')?.textContent).toBe('1')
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
    expect(oldButton.getAttribute('aria-busy')).toBe('true')
    await dialogs.openPost(post('Refreshed detail'))
    expect(oldButton.isConnected).toBe(false)
    expect(document.querySelector('[data-dialog-save]')!.hasAttribute('aria-busy')).toBe(false)
    const button = document.querySelector<HTMLElement>('[data-dialog-like]')!
    expect(button.getAttribute('aria-busy')).toBe('true')
    button.click()
    finishLike({ post_id: id, is_liked: true, community_like_count: 1 })
    await flushPromises()
    expect(mocks.likePost).toHaveBeenCalledOnce()
    expect(button.hasAttribute('aria-busy')).toBe(false)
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

  it.each(['unmount', 'switch accounts', 'sign back in'])(
    'discards dialog actions when the account check outlives the session after %s',
    async (change) => {
      await dialogs.openPost(post())
      const loading = Promise.withResolvers<void>()
      mocks.loadAuth.mockReturnValueOnce(loading.promise).mockReturnValueOnce(loading.promise)
      mocks.favorites.getFavoriteStatus.mockClear()
      mocks.likePost.mockResolvedValue({ is_liked: true, community_like_count: 1 })
      document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
      document.querySelector<HTMLElement>('[data-dialog-save]')!.click()
      expect(mocks.loadAuth).toHaveBeenCalledTimes(2)
      if (change === 'unmount') wrapper.unmount()
      else if (change === 'switch accounts') mocks.auth.user.id = 'second'
      else {
        mocks.auth.user.id = undefined
        mocks.auth.user.id = 'first'
      }
      loading.resolve()
      await flushPromises()
      expect(mocks.likePost).not.toHaveBeenCalled()
      expect(mocks.favorites.getFavoriteStatus).not.toHaveBeenCalled()
    }
  )
  it.each(['like', 'save'])(
    'keeps the post open when the %s account check is inconclusive',
    async (action) => {
      mocks.auth.user.id = undefined
      mocks.auth.isAuthenticated = false
      mocks.auth.isInitialized = false
      await dialogs.openPost(post())
      const button = document.querySelector<HTMLButtonElement>(`[data-dialog-${action}]`)!
      button.click()
      await flushPromises()
      expect(mocks.push).not.toHaveBeenCalled()
      expect(document.querySelector('dialog')!.open).toBe(true)
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
        createJournalTestI18n().global.t('journal.toast.connectFailed'),
        undefined,
        { type: 'error' }
      )
      expect(mocks.likePost).not.toHaveBeenCalled()
      expect(mocks.favorites.getFavoriteStatus).not.toHaveBeenCalled()
      expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()

      mocks.auth.isInitialized = true
      button.click()
      await flushPromises()
      expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
        path: '/login',
        query: { redirect: '/' },
      })
      expect(document.querySelector('dialog')!.open).toBe(false)
    }
  )

  it.each(['guest', 'signed in', 'offline'])(
    'ignores a pending post action after switching dialogs when the account is %s',
    async (outcome) => {
      mocks.auth.user.id = undefined
      mocks.auth.isAuthenticated = false
      mocks.auth.isInitialized = false
      await dialogs.openPost(post())
      const check = Promise.withResolvers<void>()
      mocks.loadAuth.mockReturnValueOnce(check.promise)
      document.querySelector<HTMLButtonElement>('[data-dialog-like]')!.click()
      expect(mocks.loadAuth).toHaveBeenCalledOnce()
      await dialogs.openPost({ ...post('Another post'), id: 'another' })
      mocks.auth.isInitialized = outcome !== 'offline'
      if (outcome === 'signed in') {
        mocks.auth.user.id = 'first'
        mocks.auth.isAuthenticated = true
      }
      check.resolve()
      await flushPromises()
      expect(mocks.push).not.toHaveBeenCalled()
      expect(mocks.toast).not.toHaveBeenCalled()
      expect(mocks.likePost).not.toHaveBeenCalled()
      expect(document.querySelector('dialog[open] #dialog-title')?.textContent).toBe('Another post')
    }
  )

  it('allows a click to finish after initial account restoration', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    const detail = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(detail.promise)
    const opening = dialogs.openPost(post())
    const loading = Promise.withResolvers<void>()
    mocks.loadAuth.mockReturnValueOnce(loading.promise)
    mocks.likePost.mockResolvedValueOnce({ is_liked: true, community_like_count: 1 })
    document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
    detail.resolve(post('Full post'))
    await opening
    mocks.auth.user.id = 'first'
    mocks.auth.isAuthenticated = true
    mocks.auth.isInitialized = true
    loading.resolve()
    await flushPromises()
    expect(mocks.likePost).toHaveBeenCalledOnce()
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

  it('waits for IME confirmation before searching the dialog input', async () => {
    vi.useFakeTimers()
    try {
      mocks.searchPosts.mockResolvedValueOnce({
        items: [post('Confirmed result')],
        has_more: false,
      })
      dialogs.openSearch()
      const input = document.querySelector<HTMLInputElement>('#global-search')!
      input.value = 'draft'
      input.dispatchEvent(new Event('input'))
      input.value = 'draftけん'
      input.dispatchEvent(new InputEvent('input', { isComposing: true }))
      await vi.advanceTimersByTimeAsync(300)
      expect(mocks.searchPosts).not.toHaveBeenCalled()

      input.value = 'draft検索'
      input.dispatchEvent(new CompositionEvent('compositionend'))
      await vi.advanceTimersByTimeAsync(250)
      expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['draft検索'])
      expect(document.querySelector('#search-results')!.textContent).toContain('Confirmed result')
    } finally {
      vi.useRealTimers()
    }
  })
  it('opens a cached search result after its post leaves the feed cache', async () => {
    mocks.searchPosts.mockResolvedValueOnce({ items: [post('Cached result')], has_more: false })
    dialogs.openSearch('cached')
    await flushPromises()
    await dialogs.openPost({ ...post(), id: 'another' })
    fillPostCache()
    dialogs.openSearch('cached')
    const result = document.querySelector<HTMLButtonElement>('.search-result')!
    expect(result.textContent).toContain('Cached result')
    result.click()
    await flushPromises()
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    expect(mocks.getPost).toHaveBeenCalledExactlyOnceWith(id, expect.any(Object))
    expect(document.querySelector('#dialog-title')?.textContent).toBe('A photo')
  })
  it('removes obsolete search buttons as soon as the query changes', async () => {
    mocks.searchPosts
      .mockResolvedValueOnce({ items: [post('Old result')], has_more: false })
      .mockResolvedValueOnce({ items: [post('New result')], has_more: false })
    dialogs.openSearch('old')
    await flushPromises()
    expect(document.querySelector('.search-result')!.textContent).toContain('Old result')
    vi.useFakeTimers()
    try {
      const input = document.querySelector<HTMLInputElement>('#global-search')!
      input.value = 'new'
      input.dispatchEvent(new Event('input'))
      expect(document.querySelector('.search-result')).toBeNull()
      expect(mocks.searchPosts).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(250)
      expect(document.querySelector('.search-result')!.textContent).toContain('New result')
    } finally {
      vi.useRealTimers()
    }
  })
  it('aborts a pending search before the next debounce starts', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.searchPosts.mockReturnValueOnce(pending.promise)
    dialogs.openSearch('old')
    const signal = mocks.searchPosts.mock.calls[0]![1].signal as AbortSignal
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.value = 'new'
    input.dispatchEvent(new Event('input'))
    expect(signal.aborted).toBe(true)
    input.value = 'old'
    input.dispatchEvent(new Event('input'))
    pending.resolve({ items: [post('Stale result')], has_more: false })
    await flushPromises()
    expect(document.querySelector('.search-result')).toBeNull()
  })
  it('does not restart a manual retry when the input debounce expires', async () => {
    const retry = Promise.withResolvers<unknown>()
    mocks.searchPosts.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retry.promise)
    dialogs.openSearch('old')
    await flushPromises()
    vi.useFakeTimers()
    try {
      const input = document.querySelector<HTMLInputElement>('#global-search')!
      input.value = 'new'
      input.dispatchEvent(new Event('input'))
      document.querySelector<HTMLButtonElement>('[data-search-retry]')!.click()
      expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['old', 'new'])
      await vi.advanceTimersByTimeAsync(300)
      expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
      retry.resolve({ items: [post('Retry result')], has_more: false })
      await flushPromises()
      expect(document.querySelector('#search-results')!.textContent).toContain('Retry result')
    } finally {
      vi.useRealTimers()
    }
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
  it.each([
    { altKey: true },
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { isComposing: true },
    { keyCode: 229 },
  ])('leaves gallery arrows with %o to the browser or input method', async (options) => {
    await dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true, ...options })
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(document.querySelector('.gallery-counter')!.textContent).toBe('01 / 02')
  })
  it('keeps focus and the image intact when a single photo has no next step', async () => {
    await dialogs.openPost({ ...post(), id: 'single' })
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    const zoom = document.querySelector<HTMLElement>('[data-gallery-zoom]')!
    zoom.focus()
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })
    document.dispatchEvent(event)
    expect(document.activeElement).toBe(zoom)
    expect(event.defaultPrevented).toBe(false)
  })
  it('cycles through a photo album and preserves keyboard navigation', async () => {
    await openRealGallery()
    expect(document.querySelectorAll('.gallery-filmstrip button')).toHaveLength(2)
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      getMediaStreamUrl('one')
    )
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
        getMediaStreamUrl(image)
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
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      getMediaStreamUrl('one')
    )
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
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      getMediaStreamUrl('one')
    )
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
      mocks.favorites.getFavoriteStatus.mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishCheck = resolve
        })
      )
      const opening = dialogs.openPost(post())
      await flushPromises()
      expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledTimes(1)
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

  it('keeps a favorite confirmed by the feed even if the detail request fails', async () => {
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id, saved: true } })
    )
    mocks.getPost.mockRejectedValueOnce(new Error('Offline'))
    const opening = dialogs.openPost(post())
    const button = document.querySelector<HTMLElement>('[data-dialog-save]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    await opening
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })
  it.each([true, false])(
    'honors the visible favorite action when the check returns %s',
    async (saved) => {
      mocks.favorites.getFavoriteStatus.mockResolvedValueOnce(!saved).mockResolvedValueOnce(saved)
      await dialogs.openPost(post())
      const button = document.querySelector<HTMLElement>('[data-dialog-save]')!
      expect(button.getAttribute('aria-pressed')).toBe(String(!saved))
      button.click()
      await flushPromises()
      expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
      expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
      expect(button.getAttribute('aria-pressed')).toBe(String(saved))
      expect(button.hasAttribute('aria-busy')).toBe(false)
    }
  )
  it('can save and undo a favorite while a like is pending', async () => {
    mocks.favorites.addFavorite.mockResolvedValueOnce({
      success: true,
      data: { id: '019ab001-0000-7000-8000-000000000002', post_id: id },
    })
    const like = Promise.withResolvers<{ is_liked: boolean; community_like_count: number }>()
    mocks.likePost.mockReturnValueOnce(like.promise)
    await dialogs.openPost(post())
    const heart = document.querySelector<HTMLButtonElement>('[data-dialog-like]')!
    const save = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    heart.click()
    await flushPromises()
    save.click()
    await flushPromises()
    expect(mocks.favorites.addFavorite).toHaveBeenCalledOnce()
    expect(save.getAttribute('aria-pressed')).toBe('true')
    const undo = mocks.toast.mock.calls.at(-1)?.[1]
    assert.isDefined(undo)
    await undo.run()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    expect(save.getAttribute('aria-pressed')).toBe('false')
    expect(heart.getAttribute('aria-busy')).toBe('true')
    heart.click()
    like.resolve({ is_liked: true, community_like_count: 3 })
    await flushPromises()
    expect(mocks.likePost).toHaveBeenCalledOnce()
    expect(heart.getAttribute('aria-pressed')).toBe('true')
    expect(heart.hasAttribute('aria-busy')).toBe(false)
  })

  it('can like a post without releasing its pending favorite', async () => {
    const saving = Promise.withResolvers<{ success: boolean }>()
    mocks.favorites.addFavorite.mockReturnValueOnce(saving.promise)
    mocks.likePost.mockResolvedValueOnce({ is_liked: true, community_like_count: 3 })
    await dialogs.openPost(post())
    const heart = document.querySelector<HTMLButtonElement>('[data-dialog-like]')!
    const save = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    save.click()
    await flushPromises()
    heart.click()
    await flushPromises()
    expect(mocks.likePost).toHaveBeenCalledOnce()
    expect(heart.getAttribute('aria-pressed')).toBe('true')
    expect(save.getAttribute('aria-busy')).toBe('true')
    save.click()
    saving.resolve({ success: true })
    await flushPromises()
    expect(mocks.favorites.addFavorite).toHaveBeenCalledOnce()
    expect(save.getAttribute('aria-pressed')).toBe('true')
    expect(save.hasAttribute('aria-busy')).toBe(false)
  })

  it('keeps favorite progress and feedback on the refreshed detail control', async () => {
    const detail = Promise.withResolvers<JournalPost>()
    const save = Promise.withResolvers<{ success: boolean }>()
    mocks.getPost.mockReturnValueOnce(detail.promise)
    mocks.favorites.addFavorite.mockReturnValueOnce(save.promise)
    const opening = dialogs.openPost(post())
    const original = document.querySelector<HTMLElement>('[data-dialog-save]')!
    original.click()
    await flushPromises()
    expect(original.getAttribute('aria-busy')).toBe('true')
    detail.resolve(post('Loaded detail'))
    await opening
    const current = document.querySelector<HTMLElement>('[data-dialog-save]')!
    expect(current).not.toBe(original)
    expect(current.getAttribute('aria-busy')).toBe('true')
    current.click()
    save.resolve({ success: true })
    await flushPromises()
    expect(mocks.favorites.addFavorite).toHaveBeenCalledTimes(1)
    expect(current.hasAttribute('aria-busy')).toBe(false)
    expect(current.getAttribute('aria-pressed')).toBe('true')
    expect(mocks.savedFeedback).toHaveBeenCalledWith(current, id, true)
  })
  it('clears favorite progress in the gallery after a failed save', async () => {
    await dialogs.openPost(post())
    const save = Promise.withResolvers<{ success: boolean }>()
    mocks.favorites.addFavorite.mockReturnValueOnce(save.promise)
    document.querySelector<HTMLElement>('[data-dialog-save]')!.click()
    await flushPromises()
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    const current = document.querySelector<HTMLElement>('.gallery-toolbar [data-dialog-save]')!
    expect(current.getAttribute('aria-busy')).toBe('true')
    save.resolve({ success: false })
    await flushPromises()
    expect(current.hasAttribute('aria-busy')).toBe(false)
    expect(current.getAttribute('aria-pressed')).toBe('false')
    expect(mocks.savedFeedback).not.toHaveBeenCalled()
  })
  it.each(['unmount', 'sign back in'])(
    'discards a late favorite check after %s',
    async (change) => {
      const check = Promise.withResolvers<boolean>()
      mocks.favorites.getFavoriteStatus.mockReturnValueOnce(check.promise)
      const opening = dialogs.openPost(post())
      await flushPromises()
      expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledWith(id)
      const updated = vi.fn()
      document.addEventListener('journalfavoritechange', updated)
      try {
        if (change === 'unmount') wrapper.unmount()
        else {
          mocks.auth.user.id = undefined
          mocks.auth.user.id = 'first'
        }
        check.resolve(true)
        await opening
        expect(updated).not.toHaveBeenCalled()
      } finally {
        document.removeEventListener('journalfavoritechange', updated)
      }
    }
  )
  it('does not mutate a favorite after the account changes during its check', async () => {
    await dialogs.openPost(post())
    let finish!: (value: boolean) => void
    mocks.favorites.getFavoriteStatus.mockReturnValue(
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
