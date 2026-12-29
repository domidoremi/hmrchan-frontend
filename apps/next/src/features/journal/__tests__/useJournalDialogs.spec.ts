import { createJournalTestI18n } from './journalTestI18n'
import { defineComponent, h, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { useJournalDialogs } from '../useJournalDialogs'
import type { JournalRuntime } from '../runtime'
import type { JournalPost } from '../models'

const mocks = vi.hoisted(() => ({
  route: { path: '/', fullPath: '/', query: {} },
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
  ensureAuthStoreLoaded: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ push: mocks.push }),
}))
vi.mock('@/services/authSurface', () => ({
  ensureAuthStoreLoaded: mocks.ensureAuthStoreLoaded,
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
  mocks.ensureAuthStoreLoaded.mockReset().mockResolvedValue(undefined)
  mocks.likePost.mockReset().mockResolvedValue({
    post_id: id,
    is_liked: true,
    community_like_count: 1,
  })
  mocks.favorites.addFavorite.mockReset().mockResolvedValue({ success: true })
  document.body.innerHTML = '<dialog id="app-dialog"><div id="dialog-content"></div></dialog>'
  HTMLElement.prototype.scrollIntoView = vi.fn()
  mocks.route = reactive({ path: '/', fullPath: '/', query: {} })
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

  it('falls back to the thumbnail when a detail original image fails', async () => {
    let finishDetails!: (value: unknown) => void
    mocks.getPost.mockReturnValueOnce(
      new Promise((resolve) => {
        finishDetails = resolve
      })
    )
    const opening = dialogs.openPost({ ...post(), originalImage: '/preview-original.webp' })
    const initial = document.querySelector<HTMLImageElement>('.detail-photo')!
    expect(initial.getAttribute('src')).toBe('/preview-original.webp')
    initial.dispatchEvent(new Event('error'))
    expect(initial.getAttribute('src')).toBe('/preview.webp')
    initial.dispatchEvent(new Event('error'))
    expect(initial.getAttribute('src')).toBe('/preview.webp')

    finishDetails({
      ...post(),
      originalImage: '/refreshed-original.webp',
      media_files: [],
    })
    await opening
    const refreshed = document.querySelector<HTMLImageElement>('.detail-photo')!
    refreshed.dispatchEvent(new Event('error'))
    expect(refreshed.getAttribute('src')).toBe('/preview.webp')
    refreshed.dispatchEvent(new Event('error'))
    expect(refreshed.getAttribute('src')).toBe('/preview.webp')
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

  it('keeps global search results when history restores a different page query', async () => {
    const pending = Promise.withResolvers<{ items: JournalPost[]; has_more: boolean }>()
    mocks.searchPosts.mockReturnValueOnce(pending.promise)
    dialogs.openSearch('current')
    mocks.route.query = { q: 'earlier' }
    mocks.route.fullPath = '/?q=earlier'
    await flushPromises()
    pending.resolve({ items: [post('Current result')], has_more: false })
    await flushPromises()
    expect(document.querySelector('#search-results')?.textContent).toContain('Current result')
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
  })

  it('keeps a debounced search edit when only the hash changes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      mocks.searchPosts.mockResolvedValueOnce({ items: [post('Edited result')], has_more: false })
      dialogs.openSearch()
      const input = document.querySelector<HTMLInputElement>('#global-search')!
      input.value = 'edited'
      input.dispatchEvent(new Event('input'))
      mocks.route.fullPath = '/#main-content'
      await flushPromises()
      await vi.advanceTimersByTimeAsync(250)
      expect(document.querySelector('#search-results')?.textContent).toContain('Edited result')
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels global search when the route path changes', async () => {
    const pending = Promise.withResolvers<{ items: JournalPost[]; has_more: boolean }>()
    mocks.listPosts.mockReturnValueOnce(pending.promise)
    dialogs.openSearch()
    mocks.route.path = '/explore'
    mocks.route.fullPath = '/explore'
    await flushPromises()
    expect(mocks.listPosts.mock.calls[0]![1].signal.aborted).toBe(true)
    pending.resolve({ items: [post('Stale result')], has_more: false })
    await flushPromises()
    expect(document.querySelector('.search-result')).toBeNull()
  })

  it('still cancels detail reads when only the page query changes', async () => {
    const pending = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(pending.promise)
    const opening = dialogs.openPost(post('Preview'))
    mocks.route.query = { sort: 'popular' }
    mocks.route.fullPath = '/?sort=popular'
    await flushPromises()
    pending.resolve(post('Stale detail'))
    await opening
    expect(document.querySelector('#dialog-title')?.textContent).toBe('Preview')
  })

  it('resumes an open search during initial session restoration', async () => {
    mocks.auth.user.id = undefined
    const guest = Promise.withResolvers<{ items: JournalPost[]; has_more: boolean }>()
    mocks.listPosts.mockReturnValueOnce(guest.promise)
    dialogs.openSearch()
    const input = document.querySelector('#global-search')
    mocks.auth.user.id = 'first'
    await flushPromises()
    expect(document.querySelector('#app-dialog')!.hasAttribute('open')).toBe(true)
    expect(document.querySelector('#global-search')).toBe(input)
    expect(mocks.listPosts.mock.calls[0]![1].signal.aborted).toBe(true)
    expect(document.querySelector('.search-result')?.textContent).toContain(post().title)

    guest.resolve({ items: [post('Guest result')], has_more: false })
    await flushPromises()
    expect(document.querySelector('.search-result')?.textContent).toContain(post().title)
  })
  it('resumes the edited query during initial session restoration', async () => {
    mocks.auth.user.id = undefined
    mocks.searchPosts.mockResolvedValueOnce({ items: [post('Current result')], has_more: false })
    dialogs.openSearch()
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.value = 'edited'
    input.dispatchEvent(new Event('input'))
    mocks.auth.user.id = 'first'
    await flushPromises()
    expect(input.value).toBe('edited')
    expect(document.activeElement).toBe(input)
    expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['edited'])
    expect(document.querySelector('.search-result')?.textContent).toContain('Current result')
  })
  it('waits for composition to finish when restoring a session with guest results', async () => {
    mocks.auth.user.id = undefined
    mocks.searchPosts
      .mockResolvedValueOnce({ items: [post('Guest result')], has_more: false })
      .mockResolvedValueOnce({ items: [post('Current result')], has_more: false })
    dialogs.openSearch('春')
    await flushPromises()
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.dispatchEvent(new Event('compositionstart'))
    input.value = '春t'
    input.dispatchEvent(new InputEvent('input', { isComposing: true }))
    mocks.auth.user.id = 'first'
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    input.value = '春'
    input.dispatchEvent(new Event('compositionend'))
    await vi.waitFor(() => {
      expect(document.querySelector('.search-result')?.textContent).toContain('Current result')
    })
    expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['春', '春'])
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
    expect(mocks.likePost.mock.calls[0]![1].signal.aborted).toBe(false)
    const save = document.querySelector<HTMLElement>('[data-dialog-save]')!
    expect(save.getAttribute('aria-disabled')).toBe('true')
    expect(save.hasAttribute('aria-busy')).toBe(false)
    expect(document.querySelector('[data-dialog-like]')?.getAttribute('aria-busy')).toBe('true')
    finishLike({ post_id: id, is_liked: true, community_like_count: 1 })
    await flushPromises()
    const button = document.querySelector<HTMLElement>('[data-dialog-like]')!
    expect(button.hasAttribute('aria-busy')).toBe(false)
    expect(save.hasAttribute('aria-disabled')).toBe(false)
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

  describe.each(['like', 'save'] as const)('%s action account checks', (action) => {
    async function waitForAccount() {
      await dialogs.openPost(post())
      const account = Promise.withResolvers<void>()
      mocks.ensureAuthStoreLoaded.mockReturnValueOnce(account.promise)
      mocks.favorites.checkFavorited.mockClear()
      const button = document.querySelector<HTMLElement>(`[data-dialog-${action}]`)!
      button.click()
      await flushPromises()
      return { account, button }
    }
    function expectNoOperation() {
      expect(mocks.likePost).not.toHaveBeenCalled()
      expect(mocks.unlikePost).not.toHaveBeenCalled()
      expect(mocks.favorites.checkFavorited).not.toHaveBeenCalled()
      expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
      expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
    }
    it.each(['account switch', 'session reset', 'unmount'] as const)(
      'does not start an operation after %s while loading the account',
      async (invalidation) => {
        const { account, button } = await waitForAccount()
        if (invalidation === 'account switch') mocks.auth.user.id = 'second'
        else if (invalidation === 'session reset') resetPrivateSessionState()
        else wrapper.unmount()

        account.resolve()
        await flushPromises()

        expectNoOperation()
        expect(button.hasAttribute('aria-busy')).toBe(false)
        expect(mocks.toast).not.toHaveBeenCalled()
        expect(mocks.push).not.toHaveBeenCalled()
      }
    )
    it('does not start an operation if the session resets as the account check returns', async () => {
      const { account, button } = await waitForAccount()
      void account.promise.then(resetPrivateSessionState)
      account.resolve()
      await flushPromises()

      expectNoOperation()
      expect(button.getAttribute('aria-pressed')).toBe('false')
    })
    it.each(['current account', 'restored guest'] as const)(
      'completes the operation for a %s',
      async (initialSession) => {
        if (initialSession === 'restored guest') {
          mocks.auth.user.id = undefined
          mocks.auth.isAuthenticated = false
        }
        const { account, button } = await waitForAccount()
        if (initialSession === 'restored guest') {
          resetPrivateSessionState()
          mocks.auth.user.id = 'first'
          mocks.auth.isAuthenticated = true
        }
        account.resolve()
        await flushPromises()

        const mutation = action === 'like' ? mocks.likePost : mocks.favorites.addFavorite
        expect(mutation).toHaveBeenCalledTimes(1)
        expect(mutation.mock.calls[0]?.[0]).toBe(id)
        expect(button.getAttribute('aria-pressed')).toBe('true')
        expect(button.hasAttribute('aria-busy')).toBe(false)
        expect(mocks.push).not.toHaveBeenCalled()
      }
    )
  })

  it.each(['session reset', 'unmount'] as const)(
    'does not show an account loading failure after %s',
    async (invalidation) => {
      await dialogs.openPost(post())
      const account = Promise.withResolvers<void>()
      mocks.ensureAuthStoreLoaded.mockReturnValueOnce(account.promise)
      document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
      await flushPromises()
      if (invalidation === 'session reset') resetPrivateSessionState()
      else wrapper.unmount()
      account.reject(new Error('Account loading failed'))
      await flushPromises()

      expect(mocks.toast).not.toHaveBeenCalled()
      expect(mocks.push).not.toHaveBeenCalled()
      expect(mocks.likePost).not.toHaveBeenCalled()
    }
  )
  it('does not redirect an old action after logout during account loading', async () => {
    await dialogs.openPost(post())
    const account = Promise.withResolvers<void>()
    mocks.ensureAuthStoreLoaded.mockReturnValueOnce(account.promise)
    document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
    await flushPromises()
    resetPrivateSessionState()
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    account.resolve()
    await flushPromises()

    expect(mocks.push).not.toHaveBeenCalled()
    expect(mocks.likePost).not.toHaveBeenCalled()
  })
  it('does not redirect a guest action after the dialog controller unmounts', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    await dialogs.openPost(post())
    const account = Promise.withResolvers<void>()
    mocks.ensureAuthStoreLoaded.mockReturnValueOnce(account.promise)
    document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
    await flushPromises()
    wrapper.unmount()
    account.resolve()
    await flushPromises()

    expect(mocks.push).not.toHaveBeenCalled()
    expect(mocks.likePost).not.toHaveBeenCalled()
  })
  it('shows a current account loading failure without starting the action', async () => {
    await dialogs.openPost(post())
    mocks.ensureAuthStoreLoaded.mockRejectedValueOnce(new Error('Account loading failed'))
    document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
    await flushPromises()

    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(expect.any(String), undefined, {
      type: 'error',
    })
    expect(mocks.push).not.toHaveBeenCalled()
    expect(mocks.likePost).not.toHaveBeenCalled()
  })
  it('redirects a current guest to login without starting the action', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    await dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-like]')!.click()
    await flushPromises()

    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      path: '/login',
      query: { redirect: '/' },
    })
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(mocks.likePost).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'refreshes cached search rows from remembered posts without refetching (has more: %s)',
    async (more) => {
      const original = post('Original result')
      const second = { ...post('Second result'), id: '019ab001-0000-7000-8000-000000000002' }
      const updates = [
        { ...original, title: 'First revision', image: '/first-revision.webp' },
        { ...original, title: 'Latest revision', image: '/latest-revision.webp' },
      ]
      mocks.searchPosts.mockResolvedValueOnce({ items: [original, second], has_more: more })
      dialogs.openSearch('cached')
      await flushPromises()
      expect(document.querySelector('.search-result')!.textContent).toContain(original.title)
      const summary = document.querySelector('.results-count')!.textContent

      for (const updated of updates) {
        dialogs.remember([second, updated])
        dialogs.openSearch('cached')
        await flushPromises()
        const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.search-result'))
        expect(rows.map((row) => row.dataset['dialogPost'])).toEqual([original.id, second.id])
        expect(rows[0]!.textContent).toContain(updated.title)
        expect(rows[0]!.textContent).not.toContain(original.title)
        expect(rows[0]!.querySelector('img')!.getAttribute('src')).toBe(updated.image)
        expect(rows[1]!.textContent).toContain(second.title)
        expect(document.querySelector('.results-count')!.textContent).toBe(summary)
      }
      expect(mocks.searchPosts).toHaveBeenCalledTimes(1)
      expect(mocks.listPosts).not.toHaveBeenCalled()

      const latest = updates[1]!
      mocks.getPost.mockResolvedValueOnce({ ...latest, media_files: [] })
      document.querySelector<HTMLButtonElement>('.search-result')!.click()
      expect(document.querySelector('#dialog-title')!.textContent).toBe(latest.title)
      expect(document.querySelector('.detail-photo')!.getAttribute('src')).toBe(latest.image)
      await flushPromises()
      expect(mocks.getPost).toHaveBeenCalledTimes(1)
      expect(document.querySelector('#dialog-title')!.textContent).toBe(latest.title)
      expect(document.querySelector('.detail-photo')!.getAttribute('src')).toBe(latest.image)
    }
  )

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
  it('keeps a new save busy when a previous session finishes saving the same post', async () => {
    const first = Promise.withResolvers<{ success: boolean }>()
    const second = Promise.withResolvers<{ success: boolean }>()
    mocks.favorites.addFavorite
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    await dialogs.openPost(post())
    const save = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    save.click()
    await flushPromises()
    expect(save.getAttribute('aria-busy')).toBe('true')
    resetPrivateSessionState()
    expect(save.hasAttribute('aria-busy')).toBe(false)
    expect(save.hasAttribute('aria-disabled')).toBe(false)

    save.click()
    await flushPromises()
    expect(mocks.favorites.addFavorite).toHaveBeenCalledTimes(2)
    first.resolve({ success: true })
    await flushPromises()
    expect(save.getAttribute('aria-busy')).toBe('true')
    expect(save.getAttribute('aria-pressed')).toBe('false')
    expect(mocks.toast).not.toHaveBeenCalled()

    second.resolve({ success: false })
    await flushPromises()
    expect(save.hasAttribute('aria-busy')).toBe(false)
    expect(save.hasAttribute('aria-disabled')).toBe(false)
    expect(mocks.toast).toHaveBeenCalledOnce()
  })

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
  it.each(['session reset', 'account round trip', 'unmount'] as const)(
    'does not replace current favorite state after an old detail check survives %s',
    async (invalidation) => {
      const previousCheck = Promise.withResolvers<boolean>()
      mocks.favorites.checkFavorited.mockReturnValueOnce(previousCheck.promise)
      const previous = dialogs.openPost(post())
      await flushPromises()
      expect(mocks.favorites.checkFavorited).toHaveBeenCalledTimes(1)

      if (invalidation === 'session reset') resetPrivateSessionState()
      else if (invalidation === 'account round trip') {
        mocks.auth.user.id = 'second'
        mocks.auth.user.id = 'first'
      } else {
        wrapper.unmount()
        start()
      }
      mocks.favorites.checkFavorited.mockResolvedValueOnce(true)
      await dialogs.openPost(post())
      const saveButton = () => document.querySelector<HTMLElement>('[data-dialog-save]')!
      expect(saveButton().getAttribute('aria-pressed')).toBe('true')
      const changes = vi.fn()
      document.addEventListener('journalfavoritechange', changes)

      try {
        previousCheck.resolve(false)
        await previous

        expect(saveButton().getAttribute('aria-pressed')).toBe('true')
        expect(changes).not.toHaveBeenCalled()
      } finally {
        document.removeEventListener('journalfavoritechange', changes)
      }
    }
  )
  it('confirms favorite state from a current detail check', async () => {
    mocks.favorites.checkFavorited.mockResolvedValueOnce(true)
    const changes = vi.fn()
    document.addEventListener('journalfavoritechange', changes)
    try {
      await dialogs.openPost(post())

      expect(document.querySelector('[data-dialog-save]')!.getAttribute('aria-pressed')).toBe(
        'true'
      )
      expect(changes).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ detail: { id, saved: true } })
      )
    } finally {
      document.removeEventListener('journalfavoritechange', changes)
    }
  })
})
