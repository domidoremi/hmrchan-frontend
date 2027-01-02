import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick, reactive, ref, shallowRef, type AsyncComponentLoader, type Ref } from 'vue'
import {
  createMemoryHistory,
  createRouter,
  isNavigationFailure,
  NavigationFailureType,
  type Router,
} from 'vue-router'
import {
  discussionService,
  type Discussion,
  type DiscussionListResponse,
} from '@/api/discussionService'
import {
  scheduleService,
  type ScheduleListResponse,
  type ScheduleResponse,
} from '@/api/scheduleService'
import { postService, type PostListItem } from '@/api/postService'
import { searchService } from '@/api/searchService'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { getActiveUpdateBlockerIds } from '@/utils/app-update/updateBlockers'
import { getConfig } from '../../../../scripts/generate-screenshots'
import JournalPage from '../JournalPage.vue'
import ArchiveHome from '../editions/ArchiveHome.vue'
import EditorialHome from '../editions/EditorialHome.vue'
import { journalKey, journalSavesKey, useJournalSaveScope } from '../context'
import { journalFavoriteFeedback } from '../feedback'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { journalDateLabel } from '../localizedDate'
import { journalDialogsKey } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import type { JournalDiscussion, JournalEvent, JournalPost } from '../models'
import type { JournalResourceStates } from '../resourceState'
import { prepareJournalDialogHost } from './journalDialogHost'
import { createJournalTestI18n } from './journalTestI18n'

const originalScrollIntoView = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'scrollIntoView'
)

type Edition = 'editorial' | 'archive'
type ControlledData = {
  posts: Ref<JournalPost[]>
  events: Ref<JournalEvent[]>
  discussions: Ref<JournalDiscussion[]>
  resourceStates: Ref<JournalResourceStates>
  loading: Ref<boolean>
  error: Ref<string>
  hasMore: Ref<boolean>
  fixture: Ref<boolean>
  month: Ref<string>
  load: (more?: boolean) => Promise<void>
}

const mocks = vi.hoisted(() => ({
  edition: 'editorial' as Edition,
  route: {
    path: '/explore',
    matched: [],
    hash: '',
    params: {} as Record<string, string>,
    query: {} as Record<string, string>,
  },
  data: null as ControlledData | null,
  useRealData: false,
  usedPages: [] as string[],
  load: vi.fn<(more?: boolean) => Promise<void>>(),
  router: { push: vi.fn(), replace: vi.fn() },
  useRealRouter: false,
  autoFavoriteCards: true,
  showFavoriteCards: undefined as
    ((entries: Partial<IntersectionObserverEntry>[]) => void) | undefined,
  auth: {
    user: undefined as { id: string } | undefined,
    isAuthenticated: false,
    isInitialized: true,
  },
  ensureAccount: vi.fn(),
  openDiscussion: vi.fn<(item: JournalDiscussion, onReplies?: (total: number) => void) => void>(),
  ui: { openDialog: vi.fn(), toast: vi.fn<JournalRuntime['UI']['toast']>() },
  favorites: {
    items: [] as { post_id: string; id?: string; folder_name?: string; notes?: string | null }[],
    updateFavorite: vi.fn(),
    folders: [] as { folder_name: string; count: number }[],
    tags: [] as { tag: string; count: number }[],
    fetchFolders: vi.fn(),
    fetchTags: vi.fn(),
    getFavoriteStatus: vi.fn(),
    addFavorite: vi.fn(),
    removeFavoriteByPostId: vi.fn(),
    restoreFavorite: vi.fn(),
  },
}))

vi.mock('@/config/designEdition', () => ({
  get designEdition() {
    return mocks.edition
  },
}))
vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRoute: () => (mocks.useRealRouter ? actual.useRoute() : mocks.route),
    useRouter: () => (mocks.useRealRouter ? actual.useRouter() : mocks.router),
  }
})
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
  useToastStore: () => ({ success: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ settings: { appearancePreset: 'material-expressive' } }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: mocks.ensureAccount }))
vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: () => null,
  createVisibilityObserver: (
    callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
    options?: IntersectionObserverInit
  ) => {
    if (options?.rootMargin === '100px') mocks.showFavoriteCards = callback
    return {
      observe: (target: Element) => {
        if (mocks.autoFavoriteCards && target.matches('.post-card'))
          callback([{ isIntersecting: true, target }])
      },
      unobserve: vi.fn(),
      disconnect: vi.fn(),
    }
  },
}))
vi.mock('../useJournalData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../useJournalData')>()
  return {
    useJournalData: (page: Ref<string>) => {
      mocks.usedPages.push(page.value)
      if (mocks.useRealData || page.value === 'community' || page.value === 'schedule')
        return actual.useJournalData(page)
      if (!mocks.data) throw new Error('Controlled journal data was not prepared')
      return mocks.data
    },
  }
})
vi.mock('../useJournalDialogs', () => ({ journalDialogsKey: Symbol('test-journal-dialogs') }))
vi.mock('../useJournalEvents', () => ({ journalEventsKey: Symbol('test-journal-events') }))
vi.mock('../useJournalDiscussion', () => ({
  useJournalDiscussion: () => ({ open: mocks.openDiscussion }),
}))
vi.mock('../asyncView', async () => {
  const { defineAsyncComponent } = await import('vue')
  return {
    journalAsyncView: (loader: AsyncComponentLoader) =>
      defineAsyncComponent({ loader, delay: 0, suspensible: false }),
    useJournalModuleRecovery: () => undefined,
  }
})

const wrappers: VueWrapper[] = []
let saves: ReturnType<typeof useJournalSaveScope>
function unmountPage(wrapper: VueWrapper) {
  wrapper.unmount()
  wrappers.splice(wrappers.indexOf(wrapper), 1)
}

const routes = [
  ['/explore', 'explore'],
  ['/profile/favorites', 'favorites'],
] as const

function post(id: string): JournalPost {
  return {
    id,
    title: `Original title ${id}`,
    text: `Original body ${id}`,
    author: 'Original author',
    platform: 'official',
    type: '文字',
    image: null,
    avatar: '',
    authorId: null,
    time: 'Original time',
    likes: null,
    tags: ['original-tag'],
  }
}

function controlledData(): ControlledData {
  return {
    posts: ref<JournalPost[]>([]),
    events: ref<JournalEvent[]>([]),
    discussions: ref<JournalDiscussion[]>([]),
    resourceStates: ref<JournalResourceStates>({
      posts: 'idle',
      events: 'idle',
      discussions: 'idle',
    }),
    loading: ref(false),
    error: ref(''),
    hasMore: ref(false),
    fixture: ref(false),
    month: ref('2026-11'),
    load: (more) => mocks.load(more),
  }
}

function deferred() {
  let complete!: () => void
  const promise = new Promise<void>((resolve) => {
    complete = resolve
  })
  return { promise, complete }
}

function beginRequest(data: ControlledData, more: boolean) {
  data.loading.value = true
  data.error.value = ''
  data.resourceStates.value.posts = 'loading'
  if (!more) data.posts.value = []
}

function finishRequest(data: ControlledData, state: 'ready' | 'error') {
  data.resourceStates.value.posts = state
  data.error.value = state === 'error' ? 'Controlled request failure' : ''
  data.loading.value = false
}

function reflectQueryChanges() {
  mocks.router.replace.mockImplementation(
    (location: { query: Record<string, string>; hash?: string }) => {
      mocks.route.query = location.query
      mocks.route.hash = location.hash ?? ''
      return Promise.resolve()
    }
  )
}

async function renderPage(
  edition: Edition,
  path: string,
  data: ControlledData | null,
  routerOrRuntime?: Router | JournalRuntime,
  realTransition = false
) {
  const router = routerOrRuntime && 'push' in routerOrRuntime ? routerOrRuntime : undefined
  const runtime = routerOrRuntime && !('push' in routerOrRuntime) ? routerOrRuntime : undefined
  mocks.edition = edition
  mocks.useRealRouter = Boolean(router)
  mocks.route.path = path
  if (edition === 'archive' && path !== '/') mocks.route.query['view'] ??= 'list'
  mocks.data = data
  const i18n = createJournalTestI18n('en')
  const reminders = shallowRef(new Set<string>())
  const openPost = vi.fn()
  const wrapper = mount(JournalPage, {
    attachTo: document.body,
    global: {
      plugins: [i18n, ...(router ? [router] : [])],
      provide: {
        [journalSavesKey as symbol]: saves,
        [journalKey as symbol]: shallowRef(
          runtime ??
            (path === '/community' || path === '/profile/favorites' || path === '/explore'
              ? {
                  UI: mocks.ui,
                  mount: vi.fn(),
                  Experience: { savedFeedback: vi.fn() },
                  SpatialMotion: { layout: (_root: Element, change: () => void) => change() },
                }
              : null)
        ),
        [journalDialogsKey as symbol]: { remember: vi.fn(), openPost },
        [journalEventsKey as symbol]: {
          remember: vi.fn(),
          reminders,
        },
      },
      stubs: {
        ...(realTransition ? { transition: false } : {}),
        JournalIcon: true,
        JournalImage: true,
        HomeAtmosphere: true,
        RouterLink: { template: '<a><slot /></a>' },
      },
    },
  })
  wrappers.push(wrapper)
  const section =
    path === '/' ? 'home' : ['/community', '/schedule'].includes(path) ? path.slice(1) : 'browse'
  await vi.dynamicImportSettled()
  await flushPromises()
  expect(wrapper.find(`.${edition}-${section}`).exists()).toBe(true)
  return { wrapper, i18n, reminders, openPost }
}

async function renderRoutedBrowse(edition: Edition, path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path, component: { template: '<div />' } }],
  })
  await router.push({ path, query: { view: 'list' } })
  const data = controlledData()
  data.posts.value = [post('first')]
  finishRequest(data, 'ready')
  const { wrapper, i18n } = await renderPage(edition, path, data, router)
  return { router, wrapper, i18n, data }
}

function sourceButtons(wrapper: VueWrapper) {
  return wrapper.findAll<HTMLButtonElement>('.browse-filter-row .chips .chip, .stream-tabs .chip')
}

function selectOfficialSource(wrapper: VueWrapper) {
  return sourceButtons(wrapper)
    .find((button) => button.text() === 'Official')!
    .trigger('click')
}

async function holdSearch(edition: Edition, path: string) {
  const { router, wrapper } = await renderRoutedBrowse(edition, path)
  const input = wrapper.get<HTMLInputElement>('form input[type="search"]')
  const form = wrapper.get('form:has(input[type="search"])')
  const navigation = Promise.withResolvers<boolean>()
  const entered = Promise.withResolvers<void>()
  const stop = router.beforeEach((to) => {
    if (to.query['q'] !== 'first') return
    stop()
    entered.resolve()
    return navigation.promise
  })
  await input.setValue('  first  ')
  await form.trigger('submit')
  await entered.promise
  async function finish(allowed = true) {
    navigation.resolve(allowed)
    await flushPromises()
  }
  return { wrapper, router, input, form, finish }
}

function expectFreshEnter(target: Element) {
  const enter = (repeat: boolean) =>
    new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true })
  expect(target.dispatchEvent(enter(true))).toBe(false)
  expect(target.dispatchEvent(enter(false))).toBe(true)
}

async function expectFreshArchiveOpen(wrapper: VueWrapper) {
  const row = wrapper.get('.archive-result-row:focus')
  const collection = wrapper.getComponent({ name: 'NextCollection' })
  await row.trigger('keydown', { key: 'Enter', repeat: true })
  expect(collection.emitted('open')).toBeUndefined()
  await row.trigger('keydown', { key: 'Enter', repeat: false })
  expect(collection.emitted('open')).toHaveLength(1)
}

function expectCount(
  wrapper: VueWrapper,
  edition: Edition,
  i18n: ReturnType<typeof createJournalTestI18n>,
  count: number | null
) {
  const element = wrapper.get(
    edition === 'archive' ? '.next-collection-heading .meta-count' : '.editorial-page-heading h1 em'
  )
  const expected =
    edition === 'archive'
      ? String(count ?? '—')
      : count === null
        ? '—'
        : String(count).padStart(2, '0')
  expect(element.text()).toBe(expected)
  if (edition === 'archive') {
    expect(element.attributes('aria-hidden')).toBe('true')
    const countMessage = wrapper.get('.collection-count')
    expect(countMessage.text()).toBe(
      count === null
        ? i18n.global.t('journal.browse.countUnknown')
        : i18n.global.t('journal.browse.count', { count })
    )
    return
  }
  if (count === null)
    expect(element.attributes('aria-label')).toBe(i18n.global.t('journal.browse.countUnknown'))
}

function expectArchiveSelection(wrapper: VueWrapper, id: string, originalPreview: Element) {
  expect(
    wrapper.get('.archive-result-row[aria-pressed="true"]').attributes('data-select-post')
  ).toBe(id)
  expect(wrapper.get('.archive-inspector .preview-face').attributes('data-post')).toBe(id)
  expect(wrapper.get('.archive-inspector .preview-face').element).toBe(originalPreview)
  expect(wrapper.find('.archive-loading-preview').exists()).toBe(false)
  expect(wrapper.find('.preview-empty').exists()).toBe(false)
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  })
  mocks.data = null
  mocks.useRealData = false
  mocks.usedPages.length = 0
  mocks.route = reactive({ path: '/explore', matched: [], hash: '', params: {}, query: {} })
  mocks.load.mockReset().mockResolvedValue(undefined)
  mocks.router.push.mockReset()
  mocks.router.replace.mockReset()
  mocks.useRealRouter = false
  mocks.autoFavoriteCards = true
  mocks.showFavoriteCards = undefined
  mocks.auth = reactive({ user: undefined, isAuthenticated: false, isInitialized: true })
  wrappers.push(
    mount({
      setup() {
        saves = useJournalSaveScope(() => mocks.auth.user?.id)
        return () => null
      },
    })
  )
  mocks.ensureAccount.mockReset().mockResolvedValue(undefined)
  mocks.openDiscussion.mockClear()
  mocks.ui.openDialog.mockClear()
  mocks.ui.toast.mockClear()
  mocks.favorites.items = []
  mocks.favorites.updateFavorite.mockReset().mockResolvedValue({ success: true })
  mocks.favorites.folders = []
  mocks.favorites.tags = []
  mocks.favorites.fetchFolders.mockReset().mockResolvedValue(true)
  mocks.favorites.fetchTags.mockReset().mockResolvedValue(true)
  mocks.favorites.getFavoriteStatus.mockReset().mockResolvedValue(false)
  mocks.favorites.addFavorite.mockReset().mockResolvedValue({ success: true })
  mocks.favorites.removeFavoriteByPostId
    .mockReset()
    .mockImplementation(async (post_id: string) => ({ success: true, data: { post_id } }))
  mocks.favorites.restoreFavorite.mockReset().mockResolvedValue({ success: true })
})

describe('JournalPage → archive Home search pagination', () => {
  afterEach(() => vi.restoreAllMocks())

  it('opens the current spotlight photo once per action even outside the feed filter', async () => {
    mocks.route.query = { platform: 'x' }
    const data = controlledData()
    const first = { ...post('019ab001-0000-7000-8000-000000000001'), image: '/one.webp' }
    const second = { ...post('019ab001-0000-7000-8000-000000000002'), image: '/two.webp' }
    const feed = { ...post('019ab001-0000-7000-8000-000000000003'), platform: 'x' }
    data.posts.value = [first, second, feed]
    finishRequest(data, 'ready')
    const { wrapper, openPost } = await renderPage('archive', '/', data)
    expect(wrapper.get('.next-gallery-card').attributes('data-post')).toBe(feed.id)

    await wrapper.get('.idol-photo-open').trigger('click')
    await wrapper.get('.idol-feature-frame[aria-pressed="false"]').trigger('click')
    await wrapper.get('.idol-feature-title').trigger('click')
    expect(openPost.mock.calls).toEqual([[first], [second]])
  })

  it('matches the home search field to the spotlight for a blank URL search', async () => {
    mocks.route.query = { q: '  \u3000' }
    const data = controlledData()
    data.posts.value = [post('first')]
    finishRequest(data, 'ready')
    const { wrapper, openPost } = await renderPage('archive', '/', data)
    const input = wrapper.get<HTMLInputElement>('input[type="search"]')
    expect(input.element.value).toBe('')
    expect(wrapper.find('.idol-feature').exists()).toBe(true)
    await wrapper.get('.idol-story-open').trigger('click')
    expect(openPost).toHaveBeenCalledExactlyOnceWith(data.posts.value[0])
    mocks.route.query['q'] = '  Original  '
    await nextTick()
    expect(input.element.value).toBe('Original')
    expect(wrapper.find('.idol-feature').exists()).toBe(false)
    expect(mocks.router.replace).not.toHaveBeenCalled()
  })

  it('keeps the live search timer when a delayed search lands during typing', async () => {
    const { router, input, finish } = await holdSearch('archive', '/')
    vi.useFakeTimers()
    await input.setValue('  second  ')
    await vi.advanceTimersByTimeAsync(200)
    await finish()
    expect(input.element.value).toBe('  second  ')
    await vi.advanceTimersByTimeAsync(99)
    expect(router.currentRoute.value.query['q']).toBe('first')
    await vi.advanceTimersByTimeAsync(1)
    expect(router.currentRoute.value.query['q']).toBe('second')
    expect(input.element.value).toBe('second')
  })

  it('does not reinstate a removed search chip while its navigation is pending', async () => {
    const { router, wrapper, input, finish } = await holdSearch('archive', '/')
    await finish()
    const removal = deferred()
    const stop = router.beforeEach((to) => {
      if (to.query['q'] === undefined) return removal.promise
      return undefined
    })
    vi.useFakeTimers()
    await input.setValue('second')
    await wrapper.get('.active-query-summary .chip').trigger('click')
    await vi.advanceTimersByTimeAsync(300)
    removal.complete()
    await flushPromises()
    stop()

    expect(router.currentRoute.value.query).toEqual({ view: 'list' })
    expect(input.element.value).toBe('')
    await input.setValue('third')
    await vi.advanceTimersByTimeAsync(300)
    expect(router.currentRoute.value.query['q']).toBe('third')
  })

  it('supersedes a pending search when live input returns to the current URL', async () => {
    const { router, input, finish } = await holdSearch('archive', '/')
    vi.useFakeTimers()
    await input.setValue('')
    await vi.advanceTimersByTimeAsync(300)
    await finish()
    expect(router.currentRoute.value.query).toEqual({ view: 'list' })
    expect(input.element.value).toBe('')
  })

  it('keeps an unfinished IME candidate when a pending search lands', async () => {
    const { router, input, finish } = await holdSearch('archive', '/')
    vi.useFakeTimers()
    await input.trigger('compositionstart')
    input.element.value = 'spring hua'
    await input.trigger('input', { isComposing: true })
    await finish()
    await vi.advanceTimersByTimeAsync(350)
    expect(router.currentRoute.value.query['q']).toBe('first')
    expect(input.element.value).toBe('spring hua')

    input.element.value = 'spring 花'
    await input.trigger('compositionend')
    await vi.advanceTimersByTimeAsync(300)
    expect(router.currentRoute.value.query['q']).toBe('spring 花')
  })

  it.each(['external', 'first'])(
    'cancels live search edits when an external search for %s wins navigation',
    async (q) => {
      const { router, input, finish } = await holdSearch('archive', '/')
      vi.useFakeTimers()
      await input.setValue('second')
      await router.push({ path: '/', query: { view: 'list', q } })
      await finish()
      await vi.advanceTimersByTimeAsync(350)
      expect(router.currentRoute.value.query['q']).toBe(q)
      expect(input.element.value).toBe(q)
    }
  )

  const cursor = 'home-search-next+/='
  function searchPage(ids: string[], next: string | null = null) {
    return {
      items: ids.map((id): PostListItem => ({
        id,
        platform: 'official',
        title: `Original title ${id}`,
        content: `Original body ${id}`,
        author_name: 'Original author',
        published_at: '2026-11-30T00:00:00Z',
        view_count: 0,
        like_count: 0,
        comment_count: 0,
        media_count: 0,
      })),
      has_more: next !== null,
      next_cursor: next,
    }
  }

  it.each([
    { name: 'new results', addsResult: true },
    { name: 'only duplicate results', addsResult: false },
  ])('retries a failed search continuation and completes with $name', async ({ addsResult }) => {
    mocks.useRealData = true
    mocks.route.query = { q: 'Original', month: '2026-11' }
    vi.spyOn(scheduleService, 'list').mockResolvedValue({
      calendar_month: '2026-11',
      items: [],
      has_more: false,
      next_cursor: null,
    })
    vi.spyOn(discussionService, 'list').mockResolvedValue({
      items: [],
      has_more: false,
      next_cursor: null,
    })
    const failure = Promise.withResolvers<ReturnType<typeof searchPage>>()
    const recovery = Promise.withResolvers<ReturnType<typeof searchPage>>()
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(searchPage(['first'], cursor))
      .mockReturnValueOnce(failure.promise)
      .mockReturnValueOnce(recovery.promise)
    const { wrapper, i18n } = await renderPage('archive', '/', null)
    const firstRow = wrapper.get('.next-gallery-card[data-post="first"]').element
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    expect.soft(button.text()).toContain(i18n.global.t('common.loadingMore'))
    expect.soft(button.attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    expect(search).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.next-gallery-card[data-post="first"]').element).toBe(firstRow)

    failure.reject(new Error('Search continuation unavailable'))
    await flushPromises()
    expect(wrapper.findAll('.next-gallery-card').map((row) => row.attributes('data-post'))).toEqual(
      ['first']
    )
    expect(wrapper.get('.next-gallery-card[data-post="first"]').element).toBe(firstRow)
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(document.activeElement).toBe(button.element)
    expect.soft(button.text()).toContain(i18n.global.t('common.retry'))
    await button.trigger('click')
    expect(search.mock.calls.map(([params]) => params)).toEqual([
      { q: 'Original', limit: 24, cursor: null },
      { q: 'Original', limit: 24, cursor },
      { q: 'Original', limit: 24, cursor },
    ])

    recovery.resolve(searchPage(addsResult ? ['first', 'second', 'second'] : ['first', 'first']))
    await flushPromises()
    expect(wrapper.findAll('.next-gallery-card').map((row) => row.attributes('data-post'))).toEqual(
      addsResult ? ['first', 'second'] : ['first']
    )
    expect(wrapper.get('.next-gallery-card[data-post="first"]').element).toBe(firstRow)
    expect(wrapper.find('.load-more button').exists()).toBe(false)
    const status = wrapper.find('.browse-pagination-status')
    expect
      .soft(status.exists() ? status.text() : undefined)
      .toBe(i18n.global.t('common.noMoreItems'))
    expect(
      document.activeElement?.matches(
        addsResult ? '[data-open="second"]' : '.browse-pagination-status'
      )
    ).toBe(true)
    if (addsResult) expectFreshEnter(wrapper.get('[data-open="second"]').element)
  })

  it('retries the first search page without restarting the other home sections', async () => {
    mocks.useRealData = true
    mocks.route.query = { q: 'Original', month: '2026-11' }
    const schedules = vi.spyOn(scheduleService, 'list').mockResolvedValue({
      calendar_month: '2026-11',
      items: [],
      has_more: false,
      next_cursor: null,
    })
    const pending = Promise.withResolvers<DiscussionListResponse>()
    const discussions = vi.spyOn(discussionService, 'list').mockReturnValue(pending.promise)
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockRejectedValueOnce(new Error('Search offline'))
      .mockResolvedValueOnce(searchPage(['first'], cursor))
    const { wrapper } = await renderPage('archive', '/', null)
    const retry = wrapper.get<HTMLButtonElement>('.browse-state-action')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()

    expect(search.mock.calls.map(([params]) => params.cursor)).toEqual([null, null])
    expect(schedules).toHaveBeenCalledOnce()
    expect(discussions).toHaveBeenCalledOnce()
    expect(discussions.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    expect(document.activeElement?.getAttribute('data-open')).toBe('first')
    expect(wrapper.find('.load-more button').exists()).toBe(true)

    pending.resolve({ items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(wrapper.find('.home-resource-state[data-state="loading"]').exists()).toBe(false)
    expect(wrapper.find('.next-gallery-card[data-post="first"]').exists()).toBe(true)
  })

  it('keeps all search pages and the end marker when retrying the home calendar', async () => {
    mocks.useRealData = true
    mocks.route.query = { q: 'Original', month: '2026-11' }
    const calendar = Promise.withResolvers<ScheduleListResponse>()
    const schedules = vi
      .spyOn(scheduleService, 'list')
      .mockRejectedValueOnce(new Error('Calendar offline'))
      .mockReturnValueOnce(calendar.promise)
    const discussions = vi.spyOn(discussionService, 'list').mockResolvedValue({
      items: [],
      has_more: false,
      next_cursor: null,
    })
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockImplementation(({ cursor: key }) =>
        Promise.resolve(key ? searchPage(['second']) : searchPage(['first'], cursor))
      )
    const { wrapper } = await renderPage('archive', '/', null)
    await wrapper.get('.load-more button').trigger('click')
    await flushPromises()
    const second = wrapper.get('.next-gallery-card[data-post="second"]').element
    expect(wrapper.find('.browse-pagination-status').exists()).toBe(true)

    const retry = wrapper.get<HTMLButtonElement>('.archive-agenda .home-resource-state button')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.get('.archive-agenda .home-resource-state').attributes('data-state')).toBe(
      'loading'
    )
    expect(wrapper.get('.next-gallery-card[data-post="second"]').element).toBe(second)
    expect(wrapper.find('.browse-pagination-status').exists()).toBe(true)

    calendar.resolve({ calendar_month: '2026-11', items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(wrapper.get('.archive-agenda .home-resource-state').attributes('data-state')).toBe(
      'ready'
    )
    expect(document.activeElement).toBe(wrapper.get('.archive-agenda [role="status"]').element)
    expect(schedules).toHaveBeenCalledTimes(2)
    expect(discussions).toHaveBeenCalledOnce()
    expect(search.mock.calls.map(([params]) => params.cursor)).toEqual([null, cursor])
    expect(wrapper.get('.next-gallery-card[data-post="second"]').element).toBe(second)
    expect(wrapper.find('.browse-pagination-status').exists()).toBe(true)
  })

  it('paginates search results while the home calendar is still loading', async () => {
    mocks.useRealData = true
    mocks.route.query = { q: 'Original', month: '2026-11' }
    const calendar = Promise.withResolvers<ScheduleListResponse>()
    const schedules = vi.spyOn(scheduleService, 'list').mockReturnValueOnce(calendar.promise)
    vi.spyOn(discussionService, 'list').mockResolvedValue({
      items: [],
      has_more: false,
      next_cursor: null,
    })
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(searchPage(['first'], cursor))
      .mockResolvedValueOnce(searchPage(['second']))
    const { wrapper } = await renderPage('archive', '/', null)
    expect(wrapper.find('.home-resource-state[data-state="loading"]').exists()).toBe(true)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(search.mock.calls.map(([params]) => params.cursor)).toEqual([null, cursor])
    expect(schedules.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    expect(
      wrapper.findAll('.next-gallery-card').map((card) => card.attributes('data-post'))
    ).toEqual(['first', 'second'])
    expect(wrapper.find('.browse-pagination-status').exists()).toBe(true)
    expect(document.activeElement?.getAttribute('data-open')).toBe('second')

    calendar.resolve({ calendar_month: '2026-11', items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(schedules).toHaveBeenCalledOnce()
    expect(wrapper.find('.home-resource-state[data-state="loading"]').exists()).toBe(false)
    expect(wrapper.findAll('.next-gallery-card')).toHaveLength(2)
  })

  it.each(['empty', 'error'])(
    'drops stale spotlight links when clearing search (%s)',
    async (outcome) => {
      mocks.useRealData = true
      mocks.route.query = { month: '2026-11' }
      const empty = { items: [], has_more: false, next_cursor: null }
      vi.spyOn(scheduleService, 'list').mockImplementation(async (params) => ({
        ...empty,
        calendar_month: params?.month ?? '',
      }))
      vi.spyOn(discussionService, 'list').mockResolvedValue(empty)
      vi.spyOn(searchService, 'searchPosts').mockResolvedValue(searchPage(['result']))
      const refresh = Promise.withResolvers<ReturnType<typeof searchPage>>()
      vi.spyOn(postService, 'listPosts')
        .mockResolvedValueOnce(searchPage(['original']))
        .mockReturnValueOnce(refresh.promise)
        .mockResolvedValueOnce(searchPage(['fresh']))
      const { wrapper } = await renderPage('archive', '/', null)
      expect(wrapper.get('.idol-story-open').attributes('data-open')).toBe('original')

      mocks.route.query['q'] = 'Original'
      await flushPromises()
      expect(wrapper.find('.idol-feature').exists()).toBe(false)
      expect(wrapper.find('.next-gallery-card[data-post="result"]').exists()).toBe(true)
      delete mocks.route.query['q']
      await flushPromises()
      expect.soft(wrapper.find('.idol-feature [data-open]').exists()).toBe(false)

      if (outcome === 'error') refresh.reject(new Error('Feed unavailable'))
      else refresh.resolve(empty)
      await flushPromises()
      expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe(outcome)
      expect(wrapper.find('.idol-feature [data-open]').exists()).toBe(false)
      expect(wrapper.get('.idol-story-open').element.tagName).toBe('A')

      mocks.route.query['month'] = '2026-12'
      await flushPromises()
      expect(wrapper.get('.idol-story-open').attributes('data-open')).toBe('fresh')
    }
  )

  it('leaves the new home feed alone when a continuation settles after the default month changes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-31T15:59:00Z'))
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    mocks.useRealData = true
    mocks.route.query = { q: 'Original' }
    vi.spyOn(scheduleService, 'list').mockImplementation(async (params) => ({
      calendar_month: params?.month ?? '',
      items: [],
      has_more: false,
      next_cursor: null,
    }))
    vi.spyOn(discussionService, 'list').mockResolvedValue({
      items: [],
      has_more: false,
      next_cursor: null,
    })
    const oldPage = Promise.withResolvers<ReturnType<typeof searchPage>>()
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(searchPage(['first'], cursor))
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValueOnce(searchPage(['fresh']))
    const { wrapper } = await renderPage('archive', '/', null)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    const signal = search.mock.calls[1]?.[1]?.signal
    expect(signal?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(new Date('2026-12-31T16:00:00Z').getTime() - Date.now())
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(search.mock.calls.map(([params]) => params)).toEqual([
      { q: 'Original', limit: 24, cursor: null },
      { q: 'Original', limit: 24, cursor },
      { q: 'Original', limit: 24, cursor: null },
    ])
    expect(wrapper.findAll('.next-gallery-card').map((row) => row.attributes('data-post'))).toEqual(
      ['fresh']
    )

    oldPage.resolve(searchPage(['stale']))
    await flushPromises()
    expect(wrapper.findAll('.next-gallery-card').map((row) => row.attributes('data-post'))).toEqual(
      ['fresh']
    )
    expect(wrapper.find('.browse-pagination-status').exists()).toBe(false)
    expect(document.activeElement?.getAttribute('data-open')).not.toBe('fresh')
  })
})

describe.each(['editorial', 'archive'] as const)('JournalPage → %s Schedule', (edition) => {
  afterEach(() => vi.restoreAllMocks())

  it('links every home calendar entry to the explicit month without carrying feed filters', async () => {
    mocks.useRealData = true
    mocks.route.query = { q: 'autumn', sort: 'popular', day: '17', saved: '1', month: '2026-11' }
    const empty = { items: [], has_more: false, next_cursor: null }
    vi.spyOn(scheduleService, 'list').mockImplementation(async (params) => ({
      ...empty,
      calendar_month: params?.month ?? '',
    }))
    vi.spyOn(searchService, 'searchPosts').mockResolvedValue(empty)
    vi.spyOn(discussionService, 'list').mockResolvedValue(empty)
    const { wrapper } = await renderPage(edition, '/', null)
    const destinations = () =>
      wrapper.findAll('a[to^="/schedule"]').map((link) => link.attributes('to'))
    const expected = (path: string) => (edition === 'archive' ? [path] : [path, path, path])
    expect(destinations()).toEqual(expected('/schedule?month=2026-11'))
    mocks.route.query['month'] = '2027-01'
    await flushPromises()
    expect(destinations()).toEqual(expected('/schedule?month=2027-01'))
    mocks.route.query['month'] = '2027-13'
    await flushPromises()
    expect(destinations()).toEqual(expected('/schedule'))
    delete mocks.route.query['month']
    await flushPromises()
    expect(destinations()).toEqual(expected('/schedule'))
  })

  function scheduleEvent(date: string): ScheduleResponse {
    return {
      id: `event-${date}`,
      title: 'Evening concert',
      category: 'live',
      display_day: date,
      start_date: `${date}T11:00:00Z`,
      is_all_day: false,
      is_published: true,
      created_at: `${date}T00:00:00Z`,
    }
  }

  async function renderReminders(saved = true, ids = ['first', 'middle', 'last']) {
    mocks.useRealData = true
    mocks.route.query = { month: '2026-11', ...(saved ? { saved: '1' } : {}) }
    vi.spyOn(scheduleService, 'list').mockResolvedValue({
      calendar_month: '2026-11',
      items: ids.map((id, i) => ({ ...scheduleEvent(`2026-11-${11 + i}`), id })),
      has_more: false,
      next_cursor: null,
    })
    const { wrapper, reminders } = await renderPage(edition, '/schedule', null)
    reminders.value = new Set(ids)
    await flushPromises()
    const button = (id: string) => wrapper.get<HTMLButtonElement>(`[data-remind="${id}"]`).element
    return { wrapper, reminders, button }
  }

  it('keeps a saved calendar row visible and pressed when its UUID changes case', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    const { wrapper, reminders, button } = await renderReminders(true, [id.toUpperCase(), 'first'])
    reminders.value = new Set([id, 'FIRST'])
    await flushPromises()
    expect(wrapper.findAll('[data-remind]')).toHaveLength(1)
    expect(button(id.toUpperCase()).getAttribute('aria-pressed')).toBe('true')
  })

  it('moves focus to adjacent saved reminders and then to the empty state', async () => {
    const { wrapper, reminders, button } = await renderReminders()
    button('middle').focus()
    reminders.value = new Set(['first', 'last'])
    await flushPromises()
    expect(document.activeElement).toBe(button('last'))
    expectFreshEnter(button('last'))

    reminders.value = new Set(['first'])
    await flushPromises()
    expect(document.activeElement).toBe(button('first'))
    reminders.value = new Set()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.empty-state h3').element)
  })

  it('keeps focus on the same control type when a focused saved event disappears', async () => {
    const { wrapper, reminders } = await renderReminders()
    wrapper.get<HTMLButtonElement>('[data-event="middle"]').element.focus()
    reminders.value = new Set(['first'])
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-event="first"]').element)
  })

  it('does not steal focus from the calendar during reminder removal', async () => {
    const { wrapper, reminders, button } = await renderReminders()
    button('middle').focus()
    reminders.value = new Set(['first', 'last'])
    const day = wrapper.get<HTMLButtonElement>('[data-day="12"]').element
    day.focus()
    await flushPromises()
    expect(document.activeElement).toBe(day)
  })

  it('keeps a focused reminder in the unfiltered list and ignores held Enter', async () => {
    const { reminders, button } = await renderReminders(false)
    const middle = button('middle')
    middle.focus()
    reminders.value = new Set(['first', 'last'])
    await flushPromises()
    expect(document.activeElement).toBe(middle)
    expect(middle.getAttribute('aria-pressed')).toBe('false')
    expectFreshEnter(middle)
  })

  it('preserves home panel focus while a new post search is loading', async () => {
    mocks.useRealData = true
    mocks.route.query = { month: '2026-11' }
    const empty = { items: [], has_more: false, next_cursor: null }
    vi.spyOn(postService, 'listPosts').mockResolvedValue(empty)
    vi.spyOn(discussionService, 'list').mockResolvedValue(empty)
    const search = Promise.withResolvers<typeof empty>()
    vi.spyOn(searchService, 'searchPosts').mockReturnValue(search.promise)
    vi.spyOn(scheduleService, 'list').mockResolvedValue({
      ...empty,
      calendar_month: '2026-11',
      items: [scheduleEvent('2026-11-14')],
    })
    const { wrapper } = await renderPage(edition, '/', null)
    const button = wrapper.get<HTMLButtonElement>('button[data-event]').element
    button.focus()
    mocks.route.query['q'] = 'festival'
    await flushPromises()
    expect(document.activeElement).toBe(button)
    search.resolve(empty)
    await flushPromises()
    expect(document.activeElement).toBe(button)
  })

  it('keeps focus through a failed home retry and focuses the recovered event in the same panel', async () => {
    mocks.useRealData = true
    mocks.route.query = { month: '2026-11' }
    const empty = { items: [], has_more: false, next_cursor: null }
    vi.spyOn(postService, 'listPosts').mockResolvedValue(empty)
    vi.spyOn(discussionService, 'list').mockResolvedValue(empty)
    const retry = Promise.withResolvers<ScheduleListResponse>()
    const list = vi
      .spyOn(scheduleService, 'list')
      .mockRejectedValueOnce(new Error('Calendar offline'))
      .mockReturnValueOnce(retry.promise)
      .mockResolvedValueOnce({
        ...empty,
        calendar_month: '2026-11',
        items: [scheduleEvent('2026-11-14')],
      })
    const { wrapper, i18n } = await renderPage(edition, '/', null)
    const panel = wrapper.get(
      edition === 'archive' ? '.archive-agenda' : '.editorial-calendar-body'
    )
    const button = panel.get<HTMLButtonElement>('.home-resource-state button')
    button.element.focus()
    await button.trigger('click')
    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.text()).toBe(i18n.global.t('journal.browse.retrying'))
    expect(wrapper.findAll('.home-resource-state button')).toHaveLength(1)
    await button.trigger('click')
    expect(list).toHaveBeenCalledTimes(2)

    retry.reject(new Error('Still offline'))
    await flushPromises()
    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).not.toBe('true')
    expect(button.text()).toBe(i18n.global.t('common.retry'))
    await button.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(panel.get('[data-event]').element)
    expect(list).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['2026-02', '01', '1'],
    ['2026-02', '1', '1'],
    ['2024-02', '29', '29'],
    ['2026-02', '29', null],
    ['2026-02', '0', null],
    ['2026-02', '1e0', null],
  ] as const)(
    'matches the selected date to events for %s and day=%s',
    async (month, day, selected) => {
      mocks.route.query = { month, day, calendar: 'month' }
      const last = month === '2024-02' ? '29' : '28'
      const items = [scheduleEvent(`${month}-01`), scheduleEvent(`${month}-${last}`)]
      vi.spyOn(scheduleService, 'list').mockResolvedValueOnce({
        calendar_month: month,
        items,
        has_more: false,
        next_cursor: null,
      })
      const { wrapper } = await renderPage(edition, '/schedule', null)
      const pressed = wrapper.findAll('[data-day][aria-pressed="true"]')
      expect(pressed.map((button) => button.attributes('data-day'))).toEqual(
        selected ? [selected] : []
      )
      const allDates =
        edition === 'archive'
          ? '.archive-calendar-toolbar > button:last-child'
          : '.schedule-page-tools > button:first-child'
      expect(wrapper.get(allDates).attributes('aria-pressed')).toBe(String(selected === null))
      const events = wrapper
        .findAll('[data-event]')
        .map((button) => button.attributes('data-event'))
      expect(events).toEqual(
        selected ? [`event-${month}-${selected.padStart(2, '0')}`] : items.map((item) => item.id)
      )
    }
  )

  it('keeps the selected date across Taipei midnight at the end of the default month', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-31T15:59:59Z'))
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    reflectQueryChanges()
    mocks.route.query = { calendar: 'month' }
    const event = scheduleEvent('2027-01-31')
    const list = vi.spyOn(scheduleService, 'list').mockResolvedValue({
      calendar_month: '2027-01',
      items: [event],
      has_more: false,
      next_cursor: null,
    })
    const { wrapper } = await renderPage(edition, '/schedule', null)
    const preferences = { ...mocks.route.query }
    await wrapper.get('[data-day="31"]').trigger('click')
    expect(mocks.route.query).toEqual({ ...preferences, month: '2027-01', day: '31' })

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(wrapper.get('[data-day="31"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-event]').attributes('data-event')).toBe(event.id)
    expect(list.mock.calls.map(([params]) => params?.month)).toEqual(['2027-01'])
  })

  it('drops the selected day when switching months and preserves schedule preferences', async () => {
    const preferences = {
      saved: '1',
      calendar: 'month',
      ...(edition === 'archive' ? { view: 'list' } : {}),
    }
    mocks.route.query = { month: '2026-12', day: '31', ...preferences }
    vi.spyOn(scheduleService, 'list').mockResolvedValueOnce({
      calendar_month: '2026-12',
      items: [],
      has_more: false,
      next_cursor: null,
    })
    const { wrapper } = await renderPage(edition, '/schedule', null)
    await wrapper.get('.journal-month-next').trigger('click')
    expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({
      path: '/schedule',
      query: { ...preferences, month: '2027-01' },
    })
  })

  it.each([0, 1])('waits for a successful retry before showing %i events', async (count) => {
    mocks.route.query = { month: '2026-11', day: '14' }
    const event = scheduleEvent('2026-11-14')
    const retry = Promise.withResolvers<ScheduleListResponse>()
    const list = vi
      .spyOn(scheduleService, 'list')
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(retry.promise)
    const { wrapper, i18n } = await renderPage(edition, '/schedule', null)
    const date = journalDateLabel('2026-11-14', 'en')
    const day = wrapper.get('[data-day="14"]')
    const label = () =>
      edition === 'archive' ? day.get('.month-day-context').text() : day.attributes('aria-label')
    const totalSelector =
      edition === 'archive' ? '.archive-calendar-inspector .meta-count' : 'h1 em'
    expect(wrapper.get('.journal-state p').text()).toBe(i18n.global.t('common.loadingFailed'))
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find(totalSelector).exists()).toBe(false)
    expect(label()).toBe(date)

    const button = wrapper.get<HTMLButtonElement>('.journal-state button')
    button.element.focus()
    await button.trigger('click')
    expect(list.mock.calls.map(([params]) => params?.month)).toEqual(['2026-11', '2026-11'])
    expect(wrapper.find('.journal-state').exists()).toBe(false)
    expect(wrapper.get('.empty-state').text()).toBe(i18n.global.t('common.loading'))
    expect(document.activeElement).toBe(wrapper.get('.empty-state h3').element)
    expect(wrapper.find(totalSelector).exists()).toBe(false)
    expect(label()).toBe(date)

    retry.resolve({
      calendar_month: '2026-11',
      items: count ? [event] : [],
      has_more: false,
      next_cursor: null,
    })
    await flushPromises()
    expect(wrapper.get(totalSelector).text()).toBe(
      edition === 'archive' ? String(count) : `0${count}`
    )
    expect(label()).toBe(i18n.global.t('journal.calendar.dayLabel', { date, count }))
    expect(wrapper.findAll('[data-event]').map((button) => button.text())).toEqual(
      count ? [event.title] : []
    )
    expect(wrapper.findAll('.empty-state').map((state) => state.get('h3').text())).toEqual(
      count ? [] : [i18n.global.t('journal.states.noEvents')]
    )
    expect(document.activeElement).toBe(
      wrapper.get(count ? '[data-event]' : '.empty-state h3').element
    )
  })

  it('restores the retry button after another schedule error unless the user moves focus', async () => {
    mocks.route.query = { month: '2026-11', day: '14' }
    const retry = Promise.withResolvers<ScheduleListResponse>()
    vi.spyOn(scheduleService, 'list')
      .mockRejectedValueOnce(new Error('Offline'))
      .mockRejectedValueOnce(new Error('Still offline'))
      .mockReturnValueOnce(retry.promise)
    const { wrapper } = await renderPage(edition, '/schedule', null)
    const button = wrapper.get<HTMLButtonElement>('.journal-state button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.journal-state button').element)

    await wrapper.get('.journal-state button').trigger('click')
    const day = wrapper.get<HTMLButtonElement>('[data-day="14"]')
    day.element.focus()
    retry.reject(new Error('Still offline'))
    await flushPromises()
    expect(wrapper.find('.journal-state button').exists()).toBe(true)
    expect(document.activeElement).toBe(day.element)
  })
})

describe.each(['editorial', 'archive'] as const)('JournalPage → %s Community', (edition) => {
  const rows = edition === 'archive' ? '.forum-thread' : '.editorial-discussion'
  const total = edition === 'archive' ? '.forum-threads .meta-count' : 'h1 em'
  const cursor = 'discussion-next+/='

  function discussionPage(
    id: string,
    next: string | null = null,
    category: Discussion['category'] = 'general'
  ): DiscussionListResponse {
    const discussion: Discussion = {
      id,
      title: `Discussion ${id}`,
      content: `Discussion body ${id}`,
      author: { id: 'author', username: 'Author' },
      category,
      tags: [],
      view_count: 0,
      likes_count: 0,
      comments_count: 0,
      created_at: '2026-11-30T00:00:00Z',
    }
    return { items: [discussion], has_more: next !== null, next_cursor: next }
  }

  afterEach(() => vi.restoreAllMocks())

  it('uses the matched route for community data and pagination without rewriting the URL', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/community', children: [{ path: '', component: { template: '<div />' } }] },
      ],
    })
    const url = '/Community/?view=list#Latest'
    await router.push(url)
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockResolvedValueOnce(discussionPage('second'))

    const { wrapper } = await renderPage(edition, '/community', controlledData(), router)
    expect(wrapper.get(rows).text()).toContain('Discussion first')
    await wrapper.get('.load-more button').trigger('click')
    await flushPromises()

    expect(list.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor })
    expect(wrapper.findAll(rows)).toHaveLength(2)
    expect(router.currentRoute.value.fullPath).toBe(url)
  })

  it.each(['switch accounts', 'leave', 'late failure'])(
    'ignores a pending compose request after %s',
    async (change) => {
      vi.spyOn(discussionService, 'list').mockResolvedValueOnce(discussionPage('first'))
      mocks.auth.user = { id: 'reader' }
      mocks.auth.isAuthenticated = true
      const loading = Promise.withResolvers<void>()
      mocks.ensureAccount.mockReturnValueOnce(loading.promise)
      const { wrapper } = await renderPage(edition, '/community', null)
      await wrapper.get('header button').trigger('click')
      expect(mocks.ensureAccount).toHaveBeenCalledOnce()
      if (change === 'switch accounts') mocks.auth.user = { id: 'another' }
      else unmountPage(wrapper)
      if (change === 'late failure') loading.reject(new Error('Offline'))
      else loading.resolve()
      await flushPromises()
      expect(mocks.ui.openDialog).not.toHaveBeenCalled()
      expect(mocks.ui.toast).not.toHaveBeenCalled()
      expect(mocks.router.push).not.toHaveBeenCalled()
    }
  )

  it('keeps the composer available after an initial account check fails', async () => {
    vi.spyOn(discussionService, 'list').mockResolvedValueOnce(discussionPage('first'))
    mocks.auth.isInitialized = false
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(mocks.router.push).not.toHaveBeenCalled()
    expect(mocks.ui.toast).toHaveBeenCalledWith(
      i18n.global.t('journal.toast.connectFailed'),
      undefined,
      { type: 'error' }
    )
    mocks.auth.isInitialized = true
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(mocks.ui.openDialog).toHaveBeenCalledOnce()
  })

  async function openComposer(wrapper: VueWrapper) {
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    await wrapper.get('header button').trigger('click')
    await vi.dynamicImportSettled()
    await flushPromises()
    return new DOMWrapper(document.querySelector<HTMLFormElement>('#discussion-form')!)
  }

  async function submitDiscussion(wrapper: VueWrapper, created: Discussion) {
    const form = await openComposer(wrapper)
    await form.get('input[name=title]').setValue(created.title)
    await form.get('textarea').setValue(created.content)
    await form.get('select').setValue(created.category)
    await form.trigger('submit')
    return form
  }

  async function publishDiscussion(wrapper: VueWrapper) {
    mocks.ui.openDialog.mockImplementationOnce((html: string) => {
      document.body.insertAdjacentHTML('beforeend', html)
    })
    const created = discussionPage('new').items[0]!
    vi.spyOn(discussionService, 'create').mockResolvedValueOnce(created)
    await submitDiscussion(wrapper, created)
    await flushPromises()
    expect(mocks.openDiscussion.mock.calls[0]?.[0].id).toBe(created.id)
    return mocks.openDiscussion.mock.calls[0]?.[1]
  }

  describe('closing the discussion editor', () => {
    const key = 'momichan:discussion-draft:v1:reader'
    const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    let runtime: JournalRuntime
    let dialog: HTMLDialogElement
    let close: HTMLButtonElement

    beforeEach(() => {
      dialog = prepareJournalDialogHost().dialog
      close = dialog.querySelector<HTMLButtonElement>('[data-close]')!
      vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn() }))
      runtime = createJournalRuntime(vi.fn())
      vi.spyOn(discussionService, 'list').mockResolvedValue(discussionPage('first'))
      mocks.ui.openDialog.mockImplementation(runtime.UI.openDialog)
    })

    afterEach(() => {
      runtime.dispose()
      vi.unstubAllGlobals()
      mocks.ui.openDialog.mockReset()
    })

    it.each(['close', 'cancel'])(
      'keeps unsaved text on %s if another tab replaced the draft',
      async (action) => {
        const { wrapper, i18n } = await renderPage(edition, '/community', null)
        const form = await openComposer(wrapper)
        const body = form.get<HTMLTextAreaElement>('textarea')
        await body.setValue('Only in this editor')
        if (action === 'cancel') window.dispatchEvent(new Event('pagehide'))
        const other = JSON.stringify({
          title: 'Other tab',
          content: 'Other body',
          version: 1,
          savedAt: Date.now(),
        })
        localStorage.setItem(key, other)
        if (action === 'close') close.click()
        else dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
        await flushPromises()
        expect(dialog.open).toBe(true)
        expect(dialog.querySelector('textarea')).toBe(body.element)
        expect(body.element.value).toBe('Only in this editor')
        expect(form.get('.draft-status').text()).toBe(i18n.global.t('spatial.draftFailed'))
        close.click()
        await flushPromises()
        expect(dialog.open).toBe(true)
        expect(localStorage.getItem(key)).toBe(other)

        await form.get('[data-draft-clear]').trigger('click')
        close.click()
        await flushPromises()
        expect(dialog.open).toBe(false)
        expect(localStorage.getItem(key)).toBe(other)
      }
    )

    it('saves a chosen post across closing and reopening the localized discussion dialog', async () => {
      const post = {
        id: '019ab001-0000-7000-8000-000000000009',
        platform: 'official',
        title: 'Mountain morning',
        content: 'Dawn',
        author_name: 'Original author',
        published_at: '2026-11-30T00:00:00Z',
        view_count: 0,
        like_count: 0,
        comment_count: 0,
        media_count: 0,
      }
      vi.spyOn(searchService, 'searchPosts').mockResolvedValueOnce({
        items: [post],
        next_cursor: null,
        has_more: false,
      })
      const { wrapper, i18n } = await renderPage(edition, '/community', null)
      const form = await openComposer(wrapper)
      vi.useFakeTimers()
      await form.get('.reference-toggle').trigger('click')
      const input = form.get<HTMLInputElement>('.reference-search')
      await input.setValue('mountains')
      for (const locale of ['zh-CN', 'zh-TW', 'ja', 'en'] as const) {
        i18n.global.locale.value = locale
        await nextTick()
        expect(form.get('.compose-title span').text()).toBe(
          i18n.global.t('community.discussionTitle')
        )
        expect(form.get('.compose-category span').text()).toBe(
          i18n.global.t('journal.community.categories')
        )
        expect(form.get('.compose-body span').text()).toBe(
          i18n.global.t('journal.community.bodyLabel')
        )
        expect(input.element.placeholder).toBe(i18n.global.t('journal.community.findReference'))
        expect(input.element.value).toBe('mountains')
      }
      await vi.advanceTimersByTimeAsync(300)
      await form.get('.reference-option').trigger('click')
      expect(getActiveUpdateBlockerIds()).toContain('discussion-composer:create')
      close.click()
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(localStorage.getItem(key)).not.toContain('mountains')
      vi.useRealTimers()
      const reopened = await openComposer(wrapper)
      expect(reopened.get('.reference-current').text()).toContain(post.title)
      expect(reopened.find('.reference-search').exists()).toBe(false)
      await reopened.get('.reference-remove').trigger('click')
      close.click()
      await flushPromises()
      expect(localStorage.getItem(key)).toBeNull()
    })

    it('retries a failed backdrop save and closes once storage recovers', async () => {
      const { wrapper } = await renderPage(edition, '/community', null)
      const form = await openComposer(wrapper)
      await form.get('textarea').setValue('Recoverable draft')
      const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError')
      })
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: -1 }))
      await flushPromises()
      expect(write).toHaveBeenCalledWith(key, expect.any(String))
      expect(dialog.open).toBe(true)
      write.mockRestore()
      close.click()
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ content: 'Recoverable draft' })
    })

    it('only stops unloading a saved draft if another tab replaced it and it was not cleared', async () => {
      const { wrapper, i18n } = await renderPage(edition, '/community', null)
      const form = await openComposer(wrapper)
      const body = form.get<HTMLTextAreaElement>('textarea')
      await body.setValue('Saved in this tab')
      window.dispatchEvent(new Event('pagehide'))
      await nextTick()
      expect(form.get('.draft-status').text()).toBe(i18n.global.t('spatial.draftSaved'))
      expect(canUnload()).toBe(true)

      const other = JSON.stringify({
        content: 'Saved in another tab',
        version: 1,
        savedAt: Date.now(),
      })
      localStorage.setItem(key, other)
      expect(canUnload()).toBe(false)
      await nextTick()
      expect(form.get('.draft-status').text()).toBe(i18n.global.t('spatial.draftFailed'))
      expect(canUnload()).toBe(false)
      expect(body.element.value).toBe('Saved in this tab')
      expect(localStorage.getItem(key)).toBe(other)

      await form.get('[data-draft-clear]').trigger('click')
      expect(canUnload()).toBe(true)
      expect(localStorage.getItem(key)).toBe(other)
    })

    it('stops unloading if the draft cannot be saved until the editor is unmounted', async () => {
      const { wrapper } = await renderPage(edition, '/community', null)
      const form = await openComposer(wrapper)
      const body = form.get<HTMLTextAreaElement>('textarea')
      await body.setValue('Only in the editor')
      const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError')
      })
      try {
        expect(canUnload()).toBe(false)
        expect(write).toHaveBeenCalledWith(key, expect.any(String))
        expect(body.element.value).toBe('Only in the editor')

        unmountPage(wrapper)
        write.mockClear()
        expect(canUnload()).toBe(true)
        expect(write).not.toHaveBeenCalled()
      } finally {
        write.mockRestore()
      }
    })

    it('rechecks a saved copy after a temporary read failure without rewriting it', async () => {
      const { wrapper } = await renderPage(edition, '/community', null)
      const form = await openComposer(wrapper)
      await form.get('textarea').setValue('Saved in this tab')
      window.dispatchEvent(new Event('pagehide'))
      const saved = localStorage.getItem(key)
      expect(saved).toContain('Saved in this tab')
      vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
        throw new Error('Storage temporarily unavailable')
      })
      close.click()
      await flushPromises()
      expect(dialog.open).toBe(true)
      close.click()
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(localStorage.getItem(key)).toBe(saved)
    })

    it('protects unfinished composition on cancel without blocking forced teardown', async () => {
      const { wrapper } = await renderPage(edition, '/community', null)
      const form = await openComposer(wrapper)
      const body = form.get<HTMLTextAreaElement>('textarea')
      await body.trigger('compositionstart')
      body.element.value = '草稿'
      await body.trigger('input')
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      await flushPromises()
      expect(dialog.querySelector('textarea')).toBe(body.element)
      expect(body.element.value).toBe('草稿')
      runtime.UI.closeDialog(true)
      expect(dialog.open).toBe(false)
    })
  })

  it.each(['published', 'edited while publishing', 'replaced in another editor'])(
    'retains the current draft after publishing: %s',
    async (scenario) => {
      const { dialog, content } = prepareJournalDialogHost()
      vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn() }))
      const runtime = createJournalRuntime(vi.fn())
      const key = 'momichan:discussion-draft:v1:reader'
      const created = discussionPage('new', null, 'question').items[0]!
      const pending = Promise.withResolvers<Discussion>()
      vi.spyOn(discussionService, 'list').mockResolvedValue(discussionPage('new'))
      vi.spyOn(discussionService, 'create').mockReturnValueOnce(pending.promise)
      mocks.ui.openDialog.mockImplementation(runtime.UI.openDialog)
      mocks.openDiscussion.mockImplementationOnce(({ id }) => {
        runtime.UI.openDialog('<h2 id="dialog-title">Published</h2>', 'discussion-dialog', {
          key: id,
          render: vi.fn(),
        })
      })
      try {
        const { wrapper } = await renderPage(edition, '/community', null)
        const form = await submitDiscussion(wrapper, created)
        const next = { title: 'Next note', content: 'Next discussion body', category: 'sharing' }
        if (scenario === 'edited while publishing') {
          await form.get('input').setValue(next.title)
          await form.get('textarea').setValue(next.content)
          await form.get('select').setValue(next.category)
        } else if (scenario === 'replaced in another editor') {
          localStorage.setItem(key, JSON.stringify({ ...next, version: 1, savedAt: Date.now() }))
        }
        const originalTitle = form.get<HTMLInputElement>('input').element
        originalTitle.focus()
        pending.resolve(created)
        await flushPromises()
        const empty = scenario === 'published'
        const saved = localStorage.getItem(key)
        expect(saved === null).toBe(empty)
        const keepEditing = scenario === 'edited while publishing'
        expect(mocks.openDiscussion).toHaveBeenCalledTimes(keepEditing ? 0 : 1)
        expect(content.querySelector('#dialog-title')?.textContent === 'Published').toBe(
          !keepEditing
        )
        expect(content.querySelector('#discussion-form') === form.element).toBe(keepEditing)
        expect(originalTitle.isConnected).toBe(keepEditing)
        if (!keepEditing) {
          dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
          await flushPromises()
        }
        const returned = new DOMWrapper(content)
        const title = returned.get<HTMLInputElement>('input').element
        expect(title === originalTitle).toBe(keepEditing)
        expect(title.value).toBe(empty ? '' : next.title)
        expect(returned.get<HTMLTextAreaElement>('textarea').element.value).toBe(
          empty ? '' : next.content
        )
        expect(returned.get<HTMLSelectElement>('select').element.value).toBe(
          empty ? 'general' : next.category
        )
        expect(returned.get<HTMLButtonElement>('button[type=submit]').element.disabled).toBe(empty)
        expect(document.activeElement).toBe(title)
        runtime.UI.closeDialog(true)
        expect(localStorage.getItem(key)).toBe(saved)
        expect(discussionService.create).toHaveBeenCalledOnce()
      } finally {
        runtime.dispose()
        vi.unstubAllGlobals()
        mocks.ui.openDialog.mockReset()
        mocks.openDiscussion.mockReset()
      }
    }
  )

  it('keeps unsaved edits visible when the published discussion refreshes', async () => {
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce({ items: [], has_more: false })
      .mockResolvedValueOnce(discussionPage('new'))
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    mocks.ui.openDialog.mockImplementationOnce((html: string) => {
      document.body.insertAdjacentHTML('beforeend', html)
    })
    const created = discussionPage('new').items[0]!
    const pending = Promise.withResolvers<Discussion>()
    vi.spyOn(discussionService, 'create').mockReturnValueOnce(pending.promise)
    const form = await submitDiscussion(wrapper, created)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    await form.get('textarea').setValue('Still writing the next draft')
    pending.resolve(created)
    await flushPromises()
    expect(list).toHaveBeenCalledTimes(2)
    expect(wrapper.get(rows).text()).toContain(created.title)
    expect(mocks.openDiscussion).not.toHaveBeenCalled()
    expect(form.get('.draft-status').text()).toBe(i18n.global.t('spatial.draftFailed'))
    expect(form.get<HTMLTextAreaElement>('textarea').element.value).toBe(
      'Still writing the next draft'
    )
    expect(form.get<HTMLButtonElement>('button[type=submit]').element.disabled).toBe(false)
  })

  it('refreshes the empty list in server order without delaying the new discussion', async () => {
    const refresh = Promise.withResolvers<DiscussionListResponse>()
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce({ items: [], has_more: false })
      .mockReturnValueOnce(refresh.promise)
    const { wrapper } = await renderPage(edition, '/community', null)
    expect(wrapper.find('.empty-state').exists()).toBe(true)
    const onReplies = await publishDiscussion(wrapper)
    expect(list.mock.calls[1]?.[0]).toEqual({ limit: 20 })
    onReplies?.(3)
    const pinned = { ...discussionPage('pinned').items[0]!, is_pinned: true }
    const page = discussionPage('new')
    refresh.resolve({ ...page, items: [pinned, ...page.items, ...page.items] })
    await flushPromises()
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(
      wrapper.findAll('[data-community-row]').map((row) => row.attributes('data-community-row'))
    ).toEqual(['pinned', 'new'])
    expect(wrapper.findAll(rows)[1]!.get('small').text()).toContain('3')
    onReplies?.(4)
    await flushPromises()
    expect(wrapper.findAll(rows)[1]!.get('small').text()).toContain('4')
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('retries only the list if the refresh fails and does not insert an unlisted discussion', async () => {
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first'))
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(discussionPage('listed'))
    const { wrapper } = await renderPage(edition, '/community', null)
    const onReplies = await publishDiscussion(wrapper)
    await wrapper.get('.journal-state button').trigger('click')
    await flushPromises()
    onReplies?.(4)
    await flushPromises()
    expect(list).toHaveBeenCalledTimes(3)
    expect(discussionService.create).toHaveBeenCalledOnce()
    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(wrapper.get(rows).text()).toContain('Discussion listed')
    expect(wrapper.get(rows).get('small').text()).toContain('0')
  })

  it('cancels stale pagination on publish and keeps the current category and fresh cursor', async () => {
    mocks.route.query['category'] = '提问'
    const previous = Promise.withResolvers<DiscussionListResponse>()
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('old', cursor, 'question'))
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce(discussionPage('new', 'fresh'))
      .mockResolvedValueOnce(discussionPage('answer', null, 'question'))
    const { wrapper } = await renderPage(edition, '/community', null)
    await wrapper.get('.load-more button').trigger('click')
    await publishDiscussion(wrapper)
    expect(list.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
    expect(list.mock.calls[2]?.[0]).toEqual({ limit: 20 })
    expect(wrapper.find(rows).exists()).toBe(false)
    await wrapper.get('.load-more button').trigger('click')
    await flushPromises()
    expect(list.mock.calls[3]?.[0]).toEqual({ limit: 20, cursor: 'fresh' })
    previous.resolve(discussionPage('stale', null, 'question'))
    await flushPromises()
    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(wrapper.get(rows).text()).toContain('Discussion answer')
  })

  it('waits for the final page before declaring a filtered discussion list empty', async () => {
    mocks.route.query['category'] = '提问'
    vi.spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockResolvedValueOnce(discussionPage('second', null, 'question'))
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    expect(wrapper.find(rows).exists()).toBe(false)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    const categories = wrapper.get('[role="group"]')
    expect(categories.attributes('aria-label')).toBe(i18n.global.t('journal.community.categories'))
    expect(categories.get('[aria-pressed="true"]').text()).toBe(
      i18n.global.t('journal.community.question')
    )

    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.get(rows).text()).toContain('Discussion second')
    expect(document.activeElement).toBe(wrapper.get('[data-community-row="second"]').element)
    expect(wrapper.find('.load-more').exists()).toBe(false)

    mocks.route.query['category'] = '反馈'
    await nextTick()
    expect(wrapper.find(rows).exists()).toBe(false)
    expect(wrapper.get('.empty-state').text()).toContain(
      i18n.global.t('journal.states.noDiscussions')
    )
  })

  it('retries a failed discussion continuation with the same cursor and keeps existing rows', async () => {
    const failure = Promise.withResolvers<DiscussionListResponse>()
    const secondFailure = Promise.withResolvers<DiscussionListResponse>()
    const recovery = Promise.withResolvers<DiscussionListResponse>()
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockReturnValueOnce(failure.promise)
      .mockReturnValueOnce(secondFailure.promise)
      .mockReturnValueOnce(recovery.promise)
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    const firstRow = wrapper.get(rows).element

    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    expect(wrapper.get(total).text()).toBe(edition === 'archive' ? '1' : '01')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    expect(list).toHaveBeenCalledTimes(2)

    failure.reject(new Error('Discussion page unavailable'))
    await flushPromises()
    expect(list.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor })
    const status = wrapper.get('.community-pagination-status')
    expect(status.text()).toBe(i18n.global.t('common.loadingFailed'))
    expect(wrapper.get(total).text()).toBe(edition === 'archive' ? '1' : '01')
    expect(wrapper.find('.journal-state button').exists()).toBe(false)
    expect(wrapper.get(rows).element).toBe(firstRow)
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(button.text()).toContain(i18n.global.t('common.retry'))
    expect(document.activeElement).toBe(button.element)

    await button.trigger('click')
    expect(list.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor })
    expect(wrapper.get(rows).element).toBe(firstRow)
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(document.activeElement).toBe(button.element)

    secondFailure.reject(new Error('Discussion page still unavailable'))
    await flushPromises()
    expect(status.text()).toBe(i18n.global.t('common.loadingFailed'))
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    expect(list.mock.calls[3]?.[0]).toEqual({ limit: 20, cursor })

    recovery.resolve(discussionPage('second'))
    await flushPromises()
    expect(list).toHaveBeenCalledTimes(4)
    expect(wrapper.findAll(rows)).toHaveLength(2)
    expect(wrapper.get(rows).element).toBe(firstRow)
    expect(wrapper.findAll(rows)[1]?.text()).toContain('Discussion second')
    expect(wrapper.find('.journal-state').exists()).toBe(false)
    expect(wrapper.find('.load-more').exists()).toBe(false)
    expect(wrapper.get('.community-pagination-status').element).toBe(status.element)
    expect(status.text()).toBe(i18n.global.t('common.noMoreItems'))
    expect(wrapper.findAll(rows)[1]?.element.contains(document.activeElement)).toBe(true)
  })

  it('preserves completion and focus when a discussion continuation crosses the Taipei month boundary', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-31T15:59:00Z'))
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const response = Promise.withResolvers<DiscussionListResponse>()
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockReturnValueOnce(response.promise)
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    const firstRow = wrapper.get(rows).element
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    expect(list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20 },
      { limit: 20, cursor },
    ])

    await vi.advanceTimersByTimeAsync(new Date('2026-12-31T16:00:00Z').getTime() - Date.now())
    expect(list).toHaveBeenCalledTimes(2)
    expect(list.mock.calls[1]?.[1]?.signal?.aborted).toBe(false)
    expect(document.activeElement).toBe(button.element)

    response.resolve(discussionPage('second'))
    await flushPromises()
    expect(wrapper.findAll(rows)).toHaveLength(2)
    expect(wrapper.get(rows).element).toBe(firstRow)
    expect(wrapper.findAll(rows)[1]?.text()).toContain('Discussion second')
    expect(wrapper.find('.load-more').exists()).toBe(false)
    expect
      .soft(wrapper.get('.community-pagination-status').text())
      .toBe(i18n.global.t('common.noMoreItems'))
    expect(document.activeElement).toBe(wrapper.get('[data-community-row="second"]').element)
  })

  it('focuses the first new discussion and keeps the next page available', async () => {
    const nextPage = discussionPage('second', 'last-page')
    nextPage.items.push(...discussionPage('third').items)
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockResolvedValueOnce(nextPage)
      .mockResolvedValueOnce(discussionPage('fourth'))
    const { wrapper } = await renderPage(edition, '/community', null)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.findAll(rows)).toHaveLength(3)
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBeUndefined()
    expect(wrapper.get('.community-pagination-status').text()).toBe('')
    const focusAfterNextPage = document.activeElement
    const firstNewDiscussion = wrapper.get('button[data-community-row="second"]').element
    expectFreshEnter(firstNewDiscussion)

    await button.trigger('click')
    await flushPromises()
    expect(list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20 },
      { limit: 20, cursor },
      { limit: 20, cursor: 'last-page' },
    ])
    expect(focusAfterNextPage).toBe(firstNewDiscussion)
  })

  it('uses the trimmed URL search and keeps server matches outside the displayed text', async () => {
    mocks.route.query['q'] = '  Sakura  '
    const search = vi
      .spyOn(discussionService, 'search')
      .mockResolvedValueOnce(discussionPage('first'))
    const { wrapper } = await renderPage(edition, '/community', null)
    expect(search.mock.calls[0]?.slice(0, 2)).toEqual(['Sakura', { limit: 20 }])
    expect(wrapper.get(rows).text()).toContain('Discussion first')
    expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('Sakura')
  })

  it('submits complete search text, distinguishes no matches and clears only q', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/community', component: { template: '<div />' } }],
    })
    const location = {
      path: '/community',
      query: { view: 'list', category: '提问' },
      hash: '#Latest',
    }
    await router.push(location)
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValue(discussionPage('answer', null, 'question'))
    const search = vi.spyOn(discussionService, 'search').mockResolvedValue({
      items: [],
      has_more: false,
      next_cursor: null,
    })
    const { wrapper, i18n } = await renderPage(edition, '/community', null, router)
    const form = wrapper.get('form[role="search"]')
    const input = form.get<HTMLInputElement>('input[type="search"]')
    expect(input.attributes('aria-label')).toBe(i18n.global.t('community.searchPlaceholder'))
    await input.trigger('compositionstart')
    input.element.value = 'hua'
    await input.trigger('input', { isComposing: true })
    await form.trigger('submit')
    await flushPromises()
    expect(search).not.toHaveBeenCalled()
    input.element.value = '  花 & 海  '
    await input.trigger('compositionend')
    await form.trigger('submit')
    await flushPromises()
    const q = '花 & 海'
    expect(search.mock.calls.map(([term]) => term)).toEqual([q])
    expect(router.currentRoute.value.query).toEqual({ ...location.query, q })
    expect(router.currentRoute.value.hash).toBe(location.hash)
    expect(wrapper.find(rows).exists()).toBe(false)
    expect(wrapper.get('.empty-state h3').text()).toBe(
      i18n.global.t('search.noResults', { query: q })
    )

    const clear = wrapper.get<HTMLButtonElement>('.active-query-summary button')
    expect(clear.text()).toContain(q)
    clear.element.focus()
    await clear.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(router.resolve(location).fullPath)
    expect(list).toHaveBeenCalledTimes(2)
    expect(wrapper.get(rows).text()).toContain('Discussion answer')
    expect(input.element.value).toBe('')
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.find('.active-query-summary').exists()).toBe(false)
  })

  it('lets a new search page continue without waiting for a stale continuation', async () => {
    mocks.route.query['q'] = 'old'
    reflectQueryChanges()
    const stale = Promise.withResolvers<DiscussionListResponse>()
    const fresh = Promise.withResolvers<DiscussionListResponse>()
    const search = vi
      .spyOn(discussionService, 'search')
      .mockResolvedValueOnce(discussionPage('old', cursor))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(discussionPage('new', 'new-page'))
      .mockReturnValueOnce(fresh.promise)
    const { wrapper } = await renderPage(edition, '/community', null)
    await wrapper.get('.load-more button').trigger('click')
    const form = wrapper.get('form[role="search"]')
    await form.get('input').setValue('new')
    await form.trigger('submit')
    await flushPromises()
    expect(search.mock.calls[1]?.[2]?.signal?.aborted).toBe(true)
    expect(wrapper.get(rows).text()).toContain('Discussion new')
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    expect(search.mock.calls.map(([q, params]) => [q, params])).toEqual([
      ['old', { limit: 20 }],
      ['old', { limit: 20, cursor }],
      ['new', { limit: 20 }],
      ['new', { limit: 20, cursor: 'new-page' }],
    ])
    stale.resolve(discussionPage('wrong'))
    await flushPromises()
    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBe('true')
    fresh.resolve(discussionPage('right'))
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-community-row="right"]').element)
    expect(wrapper.findAll(rows)).toHaveLength(2)
  })

  it('keeps focus on the continuation control when a search page misses the category', async () => {
    mocks.route.query = { q: 'first', category: '提问' }
    const search = vi
      .spyOn(discussionService, 'search')
      .mockResolvedValueOnce(discussionPage('first', cursor, 'question'))
      .mockResolvedValueOnce(discussionPage('second', 'last-page'))
    const { wrapper } = await renderPage(edition, '/community', null)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(search.mock.calls.map(([q, params]) => [q, params])).toEqual([
      ['first', { limit: 20 }],
      ['first', { limit: 20, cursor }],
    ])
    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(wrapper.get(rows).text()).toContain('Discussion first')
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(wrapper.get('.community-pagination-status').text()).toBe('')
    expect(document.activeElement).toBe(button.element)
    expectFreshEnter(button.element)
  })

  it('keeps focus through a duplicate-only continuation and focuses completion on a duplicate-only final page', async () => {
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockResolvedValueOnce(discussionPage('first', 'last-page'))
      .mockResolvedValueOnce(discussionPage('first'))
    const { wrapper } = await renderPage(edition, '/community', null)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(button.element)
    expect(wrapper.findAll(rows)).toHaveLength(1)

    await button.trigger('click')
    await flushPromises()
    expect(list.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'last-page' })
    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(document.activeElement).toBe(wrapper.get('.community-pagination-status').element)
  })

  it('leaves focus alone when the user moves it during a discussion continuation', async () => {
    const response = Promise.withResolvers<DiscussionListResponse>()
    vi.spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockReturnValueOnce(response.promise)
    const { wrapper } = await renderPage(edition, '/community', null)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    const category = wrapper.findAll<HTMLButtonElement>(
      '.forum-categories button, .community-index-bar .chip'
    )[0]!
    category.element.focus()
    response.resolve(discussionPage('second'))
    await flushPromises()
    expect(wrapper.findAll(rows)).toHaveLength(2)
    expect(document.activeElement).toBe(category.element)
  })

  it('retries an initial discussion failure without a cursor', async () => {
    const retry = Promise.withResolvers<DiscussionListResponse>()
    const list = vi
      .spyOn(discussionService, 'list')
      .mockRejectedValueOnce(new Error('Initial discussions unavailable'))
      .mockReturnValueOnce(retry.promise)
    const { wrapper } = await renderPage(edition, '/community', null)
    expect(wrapper.findAll(rows)).toHaveLength(0)
    expect(wrapper.find('.load-more').exists()).toBe(false)
    expect(wrapper.get(total).text()).toBe('—')

    const button = wrapper.get<HTMLButtonElement>('.journal-state button')
    button.element.focus()
    await button.trigger('click')
    expect(document.activeElement).toBe(wrapper.get('.journal-state p').element)
    expect(wrapper.get(total).text()).toBe('—')
    retry.resolve(discussionPage('first', cursor))
    await flushPromises()
    expect(list.mock.calls.map(([params]) => params)).toEqual([{ limit: 20 }, { limit: 20 }])
    expect(wrapper.get(rows).text()).toContain('Discussion first')
    expect(wrapper.find('.journal-state').exists()).toBe(false)
    expect(wrapper.get(total).text()).toBe(edition === 'archive' ? '1' : '01')
    expect(document.activeElement).toBe(wrapper.get('[data-community-row]').element)
  })

  it.each([false, true])(
    'focuses the next useful control after an empty discussion retry (more: %s)',
    async (more) => {
      mocks.route.query = { category: '反馈' }
      vi.spyOn(discussionService, 'list')
        .mockRejectedValueOnce(new Error('Offline'))
        .mockRejectedValueOnce(new Error('Still offline'))
        .mockResolvedValueOnce(discussionPage('hidden', more ? cursor : null))
      const { wrapper } = await renderPage(edition, '/community', null)
      const button = wrapper.get<HTMLButtonElement>('.journal-state button')
      button.element.focus()
      await button.trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('.journal-state button').element)
      expect(wrapper.get(total).text()).toBe('—')

      await wrapper.get('.journal-state button').trigger('click')
      await flushPromises()
      expect(wrapper.get(total).text()).toBe(edition === 'archive' ? '0' : '00')
      expect(document.activeElement).toBe(
        wrapper.get(more ? '.load-more button' : '.empty-state h3').element
      )
    }
  )

  it.each(['category', 'blur'])(
    'respects a focus change during a discussion retry: %s',
    async (change) => {
      const retry = Promise.withResolvers<DiscussionListResponse>()
      vi.spyOn(discussionService, 'list')
        .mockRejectedValueOnce(new Error('Offline'))
        .mockReturnValueOnce(retry.promise)
      const { wrapper } = await renderPage(edition, '/community', null)
      const button = wrapper.get<HTMLButtonElement>('.journal-state button')
      button.element.focus()
      await button.trigger('click')
      const category = wrapper.get<HTMLButtonElement>(
        '.forum-categories button, .community-index-bar .chip'
      )
      if (change === 'category') category.element.focus()
      else wrapper.get<HTMLElement>('.journal-state p').element.blur()
      retry.resolve(discussionPage('first'))
      await flushPromises()
      expect(document.activeElement).toBe(change === 'category' ? category.element : document.body)
    }
  )

  it('aborts a discussion continuation on exit and starts a new page without the old cursor', async () => {
    const oldPage = Promise.withResolvers<DiscussionListResponse>()
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValueOnce(discussionPage('fresh'))
    const { wrapper } = await renderPage(edition, '/community', null)
    await wrapper.get('.load-more button').trigger('click')
    expect(list.mock.calls[1]?.[1]?.signal?.aborted).toBe(false)
    unmountPage(wrapper)
    expect(list.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)

    const { wrapper: fresh } = await renderPage(edition, '/community', null)
    oldPage.reject(new Error('Old continuation returned after exit'))
    await flushPromises()
    expect(list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20 },
      { limit: 20, cursor },
      { limit: 20 },
    ])
    expect(fresh.get(rows).text()).toContain('Discussion fresh')
    expect(fresh.find('.journal-state').exists()).toBe(false)
  })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  if (originalScrollIntoView)
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  mocks.data = null
  localStorage.removeItem('momichan-journal:archive-density')
  localStorage.removeItem('momichan:discussion-draft:v1:reader')
  document.body.innerHTML = ''
})

describe('JournalPage account checks', () => {
  const id = '019ab001-0000-7000-8000-000000000001'

  async function startSave() {
    const loading = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(loading.promise)
    const data = controlledData()
    const { wrapper } = await renderPage('editorial', '/explore', data)
    data.posts.value = [post(id)]
    finishRequest(data, 'ready')
    await flushPromises()
    await wrapper.get('.post-save').trigger('click')
    expect(mocks.ensureAccount).toHaveBeenCalledOnce()
    return { loading, wrapper }
  }

  it.each(['switch accounts', 'sign back in', 'session reset', 'navigate', 'unmount'])(
    'discards a pending save after %s',
    async (change) => {
      mocks.auth.user = { id: 'reader' }
      mocks.auth.isAuthenticated = true
      const { loading, wrapper } = await startSave()
      if (change === 'switch accounts') mocks.auth.user = { id: 'another' }
      else if (change === 'sign back in') {
        mocks.auth.user = undefined
        mocks.auth.user = { id: 'reader' }
      } else if (change === 'session reset') resetPrivateSessionState()
      else if (change === 'navigate') mocks.route.path = '/profile/favorites'
      else unmountPage(wrapper)
      loading.resolve()
      await flushPromises()
      expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
      expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
      expect(mocks.router.push).not.toHaveBeenCalled()
    }
  )

  it('retains a save across initial account restoration', async () => {
    mocks.auth.isInitialized = false
    const { loading } = await startSave()
    resetPrivateSessionState()
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isInitialized = true
    mocks.auth.isAuthenticated = true
    loading.resolve()
    await flushPromises()
    expect(mocks.favorites.addFavorite).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'redirects a confirmed guest only while the page is mounted (%s)',
    async (active) => {
      mocks.auth.isInitialized = false
      const { loading, wrapper } = await startSave()
      if (!active) unmountPage(wrapper)
      resetPrivateSessionState()
      mocks.auth.isInitialized = true
      loading.resolve()
      await flushPromises()
      expect(mocks.router.push).toHaveBeenCalledTimes(active ? 1 : 0)
      expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    }
  )
})

describe('JournalPage visible favorites', () => {
  const first = '019ab001-0000-7000-8000-000000000001'
  const second = '019ab001-0000-7000-8000-000000000002'
  const third = '019ab001-0000-7000-8000-000000000003'

  beforeEach(() => {
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.getFavoriteStatus.mockImplementation(async (id: string) => id !== first)
  })

  it.each(['editorial', 'archive'] as const)(
    'checks cards when %s finishes loading after the posts',
    async (edition) => {
      mocks.route.query = { view: 'grid' }
      const data = controlledData()
      data.posts.value = [post(second)]
      finishRequest(data, 'ready')
      const { wrapper } = await renderPage(edition, '/explore', data)
      expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledExactlyOnceWith(second)
      expect(wrapper.get('.post-save').attributes('aria-pressed')).toBe('true')
    }
  )

  it.each(['editorial', 'archive'] as const)(
    'can remove a confirmed favorite with an uppercase post ID in %s',
    async (edition) => {
      const id = second.toUpperCase()
      const data = controlledData()
      data.posts.value = [post(id)]
      finishRequest(data, 'ready')
      const { wrapper } = await renderPage(edition, '/explore', data)
      const button = wrapper.get(
        edition === 'archive' ? '.preview-actions [aria-pressed]' : '.post-save'
      )
      expect(button.attributes('aria-pressed')).toBe('true')
      await button.trigger('click')
      await flushPromises()
      expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledExactlyOnceWith(
        id,
        journalFavoriteFeedback
      )
      expect(button.attributes('aria-pressed')).toBe('false')
    }
  )

  it('checks newly selected previews and only the remaining unseen gallery cards', async () => {
    const data = controlledData()
    const { wrapper } = await renderPage('archive', '/explore', data)
    data.posts.value = [post(first), post(second), post(third)]
    finishRequest(data, 'ready')
    await flushPromises()
    expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledExactlyOnceWith(first)
    await wrapper.get(`.archive-result-row[data-select-post="${second}"]`).trigger('click')
    await flushPromises()
    expect(wrapper.get('.preview-face').attributes('data-post')).toBe(second)
    expect(wrapper.get('.preview-actions [aria-pressed]').attributes('aria-pressed')).toBe('true')
    expect(mocks.favorites.getFavoriteStatus.mock.calls).toEqual([[first], [second]])
    await wrapper.get('.next-view-toggle button').trigger('click')
    await flushPromises()
    expect(
      wrapper.findAll('.post-save').map((button) => button.attributes('aria-pressed'))
    ).toEqual(['false', 'true', 'true'])
    expect(mocks.favorites.getFavoriteStatus.mock.calls).toEqual([[first], [second], [third]])
  })

  it('rechecks mounted cards on a session reset and ignores a late check from the old session', async () => {
    const old = Promise.withResolvers<boolean>()
    mocks.favorites.getFavoriteStatus.mockReturnValueOnce(old.promise)
    const data = controlledData()
    data.posts.value = [post(second)]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('editorial', '/explore', data)
    expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledExactlyOnceWith(second)
    resetPrivateSessionState()
    await flushPromises()
    expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.post-save').attributes('aria-pressed')).toBe('true')
    old.resolve(false)
    await flushPromises()
    expect(wrapper.get('.post-save').attributes('aria-pressed')).toBe('true')

    data.posts.value = []
    await nextTick()
    resetPrivateSessionState()
    await flushPromises()
    expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledTimes(2)
  })
})

describe.each(['editorial', 'archive'] as const)(
  'JournalPage → %s favorite classifications',
  (edition) => {
    beforeEach(() => {
      mocks.auth.user = { id: 'owner' }
      mocks.auth.isAuthenticated = true
      mocks.favorites.folders = [{ folder_name: 'Stage / 2026', count: 5 }]
      mocks.favorites.tags = [{ tag: 'live & stage', count: 3 }]
    })

    it('changes folder and tag in the URL without clearing other browse choices', async () => {
      const { router, wrapper } = await renderRoutedBrowse(edition, '/profile/favorites')
      await router.replace({
        query: { q: 'Original', platform: 'official', sort: 'popular', view: 'list' },
      })
      await flushPromises()
      const filters = wrapper.findAll('.journal-favorite-filters select')
      await filters[0]!.setValue('folder:Stage / 2026')
      await filters[1]!.setValue('live & stage')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({
        q: 'Original',
        platform: 'official',
        sort: 'popular',
        view: 'list',
        folder: 'Stage / 2026',
        tag: 'live & stage',
      })
      expect(mocks.favorites.fetchFolders).toHaveBeenCalledOnce()
      expect(mocks.favorites.fetchTags).toHaveBeenCalledOnce()
      await router.push({ query: { folder: 'Unlisted / フォト', tag: 'history-tag' } })
      await flushPromises()
      expect(
        wrapper
          .findAll<HTMLSelectElement>('.journal-favorite-filters select')
          .map((filter) => filter.element.value)
      ).toEqual(['folder:Unlisted / フォト', 'history-tag'])
      router.back()
      await vi.waitFor(() => expect(router.currentRoute.value.query['folder']).toBe('Stage / 2026'))
      await flushPromises()
      expect(
        wrapper
          .findAll<HTMLSelectElement>('.journal-favorite-filters select')
          .map((filter) => filter.element.value)
      ).toEqual(['folder:Stage / 2026', 'live & stage'])
    })

    it('separates uncategorized from all and named folders without losing the tag', async () => {
      mocks.favorites.folders.push(
        { folder_name: '', count: 2 },
        { folder_name: 'folder:', count: 1 }
      )
      const { router, wrapper, i18n } = await renderRoutedBrowse(edition, '/profile/favorites')
      await router.replace({ query: { folder: 'Stage / 2026', tag: 'live & stage' } })
      await flushPromises()
      const select = wrapper.get<HTMLSelectElement>('.journal-favorite-filters select')
      await select.setValue('folder:')
      await flushPromises()
      expect(select.get('option:checked').text()).toBe(i18n.global.t('favorites.uncategorized'))
      expect(router.currentRoute.value.query).toEqual({
        uncategorized: 'true',
        tag: 'live & stage',
      })
      await select.setValue('folder:folder:')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ folder: 'folder:', tag: 'live & stage' })
      await select.setValue('folder:')
      await flushPromises()
      await select.setValue('')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ tag: 'live & stage' })
    })

    it('can clear an empty uncategorized collection opened directly without metadata', async () => {
      const data = controlledData()
      finishRequest(data, 'ready')
      mocks.route.query = { uncategorized: 'true', view: 'grid' }
      reflectQueryChanges()
      const { wrapper, i18n } = await renderPage(edition, '/profile/favorites', data)
      expect(wrapper.get('.journal-favorite-filters option:checked').text()).toBe(
        i18n.global.t('favorites.uncategorized')
      )
      expect(wrapper.get('.browse-state-copy h2').text()).toBe(i18n.global.t('common.noResults'))
      await wrapper.get('.browse-state-action.button-outline').trigger('click')
      await flushPromises()
      expect(mocks.route.query).toEqual({ view: 'grid' })
    })

    it('explains an empty filtered collection and clears classifications with focus recovery', async () => {
      const data = controlledData()
      finishRequest(data, 'ready')
      mocks.route.query = { folder: 'Unlisted', tag: 'history-tag', view: 'list' }
      reflectQueryChanges()
      const { wrapper, i18n } = await renderPage(edition, '/profile/favorites', data)
      expect(wrapper.get('.browse-state-copy h2').text()).toBe(i18n.global.t('common.noResults'))
      expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noFavorites'))
      const reset = wrapper.get<HTMLButtonElement>(
        edition === 'archive'
          ? '.next-filter-selects .text-button'
          : '.browse-filter-row .text-button'
      )
      reset.element.focus()
      await reset.trigger('click')
      await flushPromises()
      expect(mocks.route.query).toEqual({ view: 'list' })
      expect(
        wrapper
          .findAll<HTMLSelectElement>('.journal-favorite-filters select')
          .map((filter) => filter.element.value)
      ).toEqual(['', ''])
      expect(wrapper.get('input[type="search"]').element).toBe(document.activeElement)
      expect(wrapper.get('.browse-state-copy h2').text()).toBe(
        i18n.global.t('journal.states.noFavorites')
      )
    })

    it('keeps private organization controls out of public browse', async () => {
      const { wrapper } = await renderRoutedBrowse(edition, '/explore')
      expect(wrapper.find('.journal-favorite-filters').exists()).toBe(false)
      expect(mocks.favorites.fetchFolders).not.toHaveBeenCalled()
      expect(mocks.favorites.fetchTags).not.toHaveBeenCalled()
    })
  }
)

describe('JournalPage → editing a favorite', () => {
  const id = '019ab001-0000-7000-8000-000000000001'
  const postId = '019ab001-0000-7000-8000-000000000101'
  const unload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

  beforeEach(() => {
    const proto = HTMLDialogElement.prototype
    for (const method of ['showModal', 'close'] as const) {
      const original = Object.getOwnPropertyDescriptor(proto, method)
      Object.defineProperty(proto, method, {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = method === 'showModal'
          if (this.open) this.querySelector('input')?.focus()
        },
      })
      onTestFinished(() => {
        if (original) Object.defineProperty(proto, method, original)
        else Reflect.deleteProperty(proto, method)
      })
    }
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.items = [{ id, post_id: postId, folder_name: 'Live' }]
    mocks.favorites.folders = [
      { folder_name: 'Live', count: 1 },
      { folder_name: '', count: 2 },
    ]
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
  })

  async function edit(edition: Edition = 'archive', view = 'list', realTransition = false) {
    const path = '/profile/favorites'
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path, component: { template: '<div />' } }],
    })
    await router.push({ path, query: { view, folder: 'Live' } })
    const data = controlledData()
    data.posts.value = [{ ...post(postId), favoriteId: id }]
    finishRequest(data, 'ready')
    const { wrapper, i18n } = await renderPage(edition, path, data, router, realTransition)
    const trigger = wrapper.get<HTMLButtonElement>('.journal-favorite-edit')
    trigger.element.focus()
    await trigger.trigger('click')
    const dialog = wrapper.get('dialog[open]')
    const folder = dialog.get<HTMLInputElement>('input')
    const notes = dialog.get<HTMLTextAreaElement>('textarea')
    const submit = () => dialog.get('form').trigger('submit')
    return { wrapper, i18n, trigger, dialog, folder, notes, submit, data, router }
  }

  it.each(['editorial', 'archive'] as const)(
    'saves only real favorite metadata from the %s preview and restores focus',
    async (edition) => {
      const { wrapper, i18n, trigger, dialog, folder, notes, submit } = await edit(edition)
      expect(trigger.attributes('aria-label')).toContain(post(postId).title)
      expect(folder.element.value).toBe('Live')
      expect(dialog.findAll('datalist option').map((option) => option.attributes('value'))).toEqual(
        ['Live']
      )
      expect(notes.element.value).toBe('')
      expect(dialog.get<HTMLButtonElement>('[type="submit"]').element.disabled).toBe(true)
      await notes.setValue('  台北\n第二天  ')
      await submit()
      await flushPromises()
      expect(mocks.favorites.updateFavorite).toHaveBeenCalledExactlyOnceWith(
        id,
        { notes: '  台北\n第二天  ' },
        { skipErrorToast: true, idempotencyKey: expect.any(String) }
      )
      expect(saves.latestChanges.get(postId)).toEqual({ id: postId, saved: true })
      expect(mocks.ui.toast).toHaveBeenCalledWith(i18n.global.t('favorites.updated'), undefined, {
        type: 'success',
      })
      expect(wrapper.find('dialog').exists()).toBe(false)
      expect(document.activeElement).toBe(trigger.element)
      expect(mocks.favorites.fetchFolders).toHaveBeenCalledOnce()
    }
  )

  it.each(['editorial', 'archive'] as const)(
    'refreshes %s folders and focuses recovery when a move empties the grid',
    async (edition) => {
      const { wrapper, folder, submit, data, router } = await edit(edition, 'grid')
      mocks.favorites.updateFavorite.mockImplementationOnce(async () => {
        mocks.favorites.items = []
        data.posts.value = []
        return { success: true }
      })
      await folder.setValue('')
      await submit()
      await flushPromises()
      expect(mocks.favorites.updateFavorite).toHaveBeenCalledWith(
        id,
        { folder_name: null },
        expect.any(Object)
      )
      expect(router.currentRoute.value.query).toEqual({ view: 'grid', folder: 'Live' })
      expect(mocks.favorites.fetchFolders).toHaveBeenCalledTimes(2)
      expect(document.activeElement).toBe(wrapper.get('.browse-state-action').element)
    }
  )

  it('moves focus past the leaving preview after moving the last item out of a folder', async () => {
    const motion = document.body.dataset['motion']
    document.body.dataset['motion'] = 'full'
    onTestFinished(() => {
      vi.useRealTimers()
      if (motion === undefined) delete document.body.dataset['motion']
      else document.body.dataset['motion'] = motion
    })
    const { wrapper, data, folder, submit, trigger } = await edit('archive', 'list', true)
    const face = wrapper.get<HTMLElement>('.preview-face').element
    Object.assign(face.style, {
      transitionProperty: 'opacity',
      transitionDuration: '0.5s',
      transitionDelay: '0s',
    })
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
    })
    mocks.favorites.updateFavorite.mockImplementationOnce(async () => {
      mocks.favorites.items = []
      data.posts.value = []
      return { success: true }
    })
    await folder.setValue('Tour')
    await submit()
    await flushPromises()
    expect(face.classList.contains('archive-preview-leave-active')).toBe(true)
    expect(trigger.element.isConnected).toBe(true)
    const reset = wrapper.get('.browse-state-action').element
    expect(document.activeElement).toBe(reset)
    await vi.advanceTimersByTimeAsync(600)
    expect(trigger.element.isConnected).toBe(false)
    expect(document.activeElement).toBe(reset)
  })

  it('does not submit a partial edit while Enter confirms a folder name', async () => {
    const { folder, notes, dialog, submit } = await edit()
    await notes.setValue('访谈笔记')
    await folder.trigger('compositionstart')
    folder.element.value = 'tai bei'
    await folder.trigger('input', { isComposing: true })
    await submit()
    expect(mocks.favorites.updateFavorite).not.toHaveBeenCalled()
    // A change event can release Vue's v-model before the actual composition ends.
    await folder.trigger('change')
    expect(dialog.get<HTMLButtonElement>('[type="submit"]').element.disabled).toBe(true)
    await submit()
    expect(mocks.favorites.updateFavorite).not.toHaveBeenCalled()
    folder.element.value = '台北'
    await folder.trigger('compositionend')
    await submit()
    expect(mocks.favorites.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      id,
      { folder_name: '台北', notes: '访谈笔记' },
      expect.any(Object)
    )
  })

  it('protects uncommitted notes from leaving and captures the final text on blur', async () => {
    const { notes, dialog, submit, router } = await edit()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    onTestFinished(() => {
      confirm.mockRestore()
    })
    notes.element.focus()
    await notes.trigger('compositionstart')
    notes.element.value = 'hua'
    await notes.trigger('input', { isComposing: true })
    expect(unload()).toBe(false)
    expect(getActiveUpdateBlockerIds()).toContain('journal-favorite-editor')
    await dialog.trigger('cancel')
    expect(confirm).toHaveBeenCalledOnce()
    expect(
      isNavigationFailure(
        await router.push({ query: { view: 'grid' } }),
        NavigationFailureType.aborted
      )
    ).toBe(true)
    notes.element.value = '花'
    notes.element.blur()
    await submit()
    expect(mocks.favorites.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      id,
      { notes: '花' },
      expect.any(Object)
    )
  })

  it('checks the folder limit in code points and preserves legal whitespace', async () => {
    const { dialog, folder, notes, submit, i18n } = await edit()
    await folder.setValue('🎬'.repeat(101))
    expect(dialog.get('[role="alert"]').text()).toBe(i18n.global.t('favorites.folderTooLong'))
    await submit()
    await folder.setValue('🎬'.repeat(100))
    await notes.setValue('bad\u0000')
    expect(dialog.get('[role="alert"]').text()).toBe(i18n.global.t('favorites.invalidText'))
    await submit()
    await notes.setValue('bad\ud800')
    await submit()
    expect(mocks.favorites.updateFavorite).not.toHaveBeenCalled()
    await notes.setValue('   ')
    await submit()
    expect(mocks.favorites.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      id,
      { folder_name: '🎬'.repeat(100), notes: '   ' },
      expect.any(Object)
    )
  })

  it('checks the UTF-8 request size including JSON escaping, then lets the user shorten the note', async () => {
    const { dialog, notes, submit, i18n } = await edit()
    await notes.setValue('電'.repeat(349520) + '\n'.repeat(8))
    await submit()
    expect(dialog.get('[role="alert"]').text()).toBe(i18n.global.t('favorites.editTooLarge'))
    expect(mocks.favorites.updateFavorite).not.toHaveBeenCalled()
    await notes.setValue('灯光')
    await submit()
    expect(mocks.favorites.updateFavorite).toHaveBeenCalledExactlyOnceWith(
      id,
      { notes: '灯光' },
      expect.any(Object)
    )
  })

  it('keeps failed drafts and only reuses the retry key for an identical request', async () => {
    mocks.favorites.items[0]!.notes = 'Old note'
    const { dialog, notes, submit, i18n } = await edit()
    mocks.favorites.updateFavorite.mockResolvedValue({ success: false })
    expect(notes.element.value).toBe('Old note')
    await notes.setValue('')
    await submit()
    await flushPromises()
    expect(dialog.get('[role="alert"]').text()).toBe(i18n.global.t('favorites.updateFailed'))
    expect(notes.element.value).toBe('')
    await submit()
    await flushPromises()
    await notes.setValue('New note')
    await submit()
    await flushPromises()
    const calls = mocks.favorites.updateFavorite.mock.calls
    expect(calls.map((call) => call[1])).toEqual([
      { notes: null },
      { notes: null },
      { notes: 'New note' },
    ])
    const keys = calls.map((call) => call[2].idempotencyKey)
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
    expect(mocks.ui.toast).not.toHaveBeenCalled()
  })

  it('reasserts a restored folder when a previous move may have committed before losing its response', async () => {
    const { folder, notes, submit } = await edit()
    mocks.favorites.updateFavorite.mockResolvedValueOnce({ success: false })
    await folder.setValue('Tour')
    await submit()
    await flushPromises()
    await folder.setValue('Live')
    await notes.setValue('Still Live')
    await submit()
    await flushPromises()
    const calls = mocks.favorites.updateFavorite.mock.calls
    expect(calls.map((call) => call[1])).toEqual([
      { folder_name: 'Tour' },
      { folder_name: 'Live', notes: 'Still Live' },
    ])
    expect(calls[1]![2].idempotencyKey).not.toBe(calls[0]![2].idempotencyKey)
  })

  it.each(['', null, '  '])(
    'can restore the exact original note %j after an unconfirmed edit',
    async (original) => {
      mocks.favorites.items[0]!.notes = original
      const { notes, dialog, submit } = await edit()
      mocks.favorites.updateFavorite.mockResolvedValueOnce({ success: false })
      await notes.setValue('Draft')
      await submit()
      await flushPromises()
      await notes.setValue(original ?? '')
      expect(dialog.get<HTMLButtonElement>('[type="submit"]').element.disabled).toBe(false)
      await submit()
      await flushPromises()
      expect(mocks.favorites.updateFavorite).toHaveBeenLastCalledWith(
        id,
        { notes: original },
        expect.any(Object)
      )
    }
  )

  it('preserves the draft without reporting success when a retry returns a newer edit', async () => {
    const { dialog, notes, submit, i18n } = await edit()
    mocks.favorites.updateFavorite.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({
      success: true,
      data: { id, notes: 'Newer edit', folder_name: 'Tour' },
    })
    await notes.setValue('My draft')
    await submit()
    await flushPromises()
    await submit()
    await flushPromises()
    expect(mocks.ui.toast).not.toHaveBeenCalled()
    expect(mocks.favorites.fetchFolders).toHaveBeenCalledTimes(2)
    expect(dialog.get('[role="alert"]').text()).toBe(i18n.global.t('favorites.changed'))
    expect(notes.element.value).toBe('My draft')
    await submit()
    expect(mocks.favorites.updateFavorite).toHaveBeenCalledTimes(2)
  })

  it('keeps a local draft but refuses to overwrite a newer change to that favorite', async () => {
    const { dialog, notes, submit, i18n } = await edit()
    await notes.setValue('My draft')
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id: postId, saved: false } })
    )
    await submit()
    expect(dialog.get('[role="alert"]').text()).toBe(i18n.global.t('favorites.changed'))
    expect(notes.element.value).toBe('My draft')
    expect(mocks.favorites.updateFavorite).not.toHaveBeenCalled()
  })

  it('protects edits across updates, reload, Escape and route changes until discarded', async () => {
    const { wrapper, notes, router, dialog } = await edit()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    onTestFinished(() => {
      confirm.mockRestore()
    })
    expect(unload()).toBe(true)
    await notes.setValue('draft')
    expect(unload()).toBe(false)
    expect(getActiveUpdateBlockerIds()).toContain('journal-favorite-editor')
    await dialog.trigger('cancel')
    expect(wrapper.find('dialog').exists()).toBe(true)
    expect(
      isNavigationFailure(
        await router.push({ query: { view: 'grid' } }),
        NavigationFailureType.aborted
      )
    ).toBe(true)
    expect(notes.element.value).toBe('draft')
    confirm.mockReturnValue(true)
    await dialog.get('button[type="button"]').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(unload()).toBe(true)
    expect(getActiveUpdateBlockerIds()).not.toContain('journal-favorite-editor')
    expect(await router.push({ query: { view: 'grid' } })).toBeUndefined()
    expect(mocks.favorites.updateFavorite).not.toHaveBeenCalled()
  })

  it('blocks duplicate edits and drops a late result even after the same user signs back in', async () => {
    const { wrapper, dialog, notes, submit, trigger, router } = await edit()
    const save = Promise.withResolvers<{ success: boolean }>()
    mocks.favorites.updateFavorite.mockReturnValueOnce(save.promise)
    await notes.setValue('draft')
    await submit()
    await submit()
    await dialog.trigger('cancel')
    expect(
      isNavigationFailure(
        await router.push({ query: { view: 'grid' } }),
        NavigationFailureType.aborted
      )
    ).toBe(true)
    expect(mocks.favorites.updateFavorite).toHaveBeenCalledOnce()
    expect(trigger.attributes('aria-busy')).toBe('true')
    expect(notes.element.readOnly).toBe(true)
    resetPrivateSessionState()
    await nextTick()
    expect(wrapper.find('dialog').exists()).toBe(false)
    saves.pending.add(postId)
    save.resolve({ success: true })
    await flushPromises()
    expect(mocks.ui.toast).not.toHaveBeenCalled()
    expect(saves.latestChanges.has(postId)).toBe(false)
    expect(saves.pending.has(postId)).toBe(true)
    expect(unload()).toBe(true)
  })
})

describe.each(['editorial', 'archive'] as const)('JournalPage → %s Browse', (edition) => {
  it('keeps the requested save direction through an unknown status and an already-saved response', async () => {
    mocks.autoFavoriteCards = false
    const id = '019ab001-0000-7000-8000-000000000001'
    const data = controlledData()
    data.posts.value = [post(id)]
    finishRequest(data, 'ready')
    mocks.auth.user = { id: 'owner' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.getFavoriteStatus
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
    const { wrapper } = await renderPage(edition, '/explore', data)
    const button = wrapper.get(
      edition === 'archive' ? '.preview-actions [aria-pressed]' : '.post-save'
    )
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
    expect(button.attributes('aria-pressed')).toBe('true')
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    expect(button.attributes('aria-pressed')).toBe('false')
  })

  it('keeps a confirmed favorite when an older card visibility check finishes', async () => {
    mocks.autoFavoriteCards = false
    const id = '019ab001-0000-7000-8000-000000000001'
    const data = controlledData()
    data.posts.value = [post(id)]
    finishRequest(data, 'ready')
    mocks.auth.user = { id: 'owner' }
    mocks.auth.isAuthenticated = true
    const check = deferred()
    mocks.favorites.getFavoriteStatus.mockReturnValueOnce(check.promise.then(() => false))
    const { wrapper } = await renderPage(edition, '/explore', data)
    const card = wrapper.get('.post-card').element
    mocks.showFavoriteCards!([{ target: card, isIntersecting: true } as IntersectionObserverEntry])
    expect(mocks.favorites.getFavoriteStatus).toHaveBeenCalledExactlyOnceWith(id)

    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id, saved: true } })
    )
    await nextTick()
    const button = wrapper.get(
      edition === 'archive' ? '.preview-actions button[aria-pressed]' : '.post-save'
    )
    expect(button.attributes('aria-pressed')).toBe('true')
    check.complete()
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
  })

  it('undoes a card removal with the server favorite even before the collection is loaded', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    const removed = {
      id: '019ab001-0000-7000-8000-000000000002',
      post_id: id,
      folder_name: 'Watch later',
      tags: ['original tag'],
      notes: 'Resume at 12:30',
      created_at: '2026-11-08T20:30:00Z',
    }
    const data = controlledData()
    data.posts.value = [post(id)]
    finishRequest(data, 'ready')
    mocks.auth.user = { id: 'owner' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    mocks.favorites.removeFavoriteByPostId.mockResolvedValueOnce({ success: true, data: removed })
    const toast = vi.fn<JournalRuntime['UI']['toast']>()
    const runtime = {
      UI: { toast },
      Experience: { savedFeedback: vi.fn() },
      SpatialMotion: {
        layout: async (_root: Element, update: () => void | Promise<void>) => update(),
        stopPreview: vi.fn(),
      },
      mount: vi.fn(),
    } as unknown as JournalRuntime
    const { wrapper, i18n } = await renderPage(edition, '/explore', data, runtime)
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id, saved: true } })
    )
    await nextTick()
    const label = i18n.global.t('journal.actions.removeFavorite', { title: post(id).title })
    const button = wrapper.get(
      edition === 'archive' ? '.preview-actions button[aria-pressed]' : '.post-save'
    )
    expect(button.attributes('aria-label')).toBe(label)
    await button.trigger('click')
    await flushPromises()
    expect(toast).toHaveBeenCalledWith(
      i18n.global.t('journal.toast.favoriteRemoved'),
      expect.objectContaining({ favoritePostId: id }),
      { type: 'success' }
    )
    await toast.mock.calls.at(-1)![1]!.run()
    await flushPromises()
    expect(mocks.favorites.restoreFavorite).toHaveBeenCalledExactlyOnceWith(
      removed,
      0,
      journalFavoriteFeedback
    )
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(button.attributes('aria-pressed')).toBe('true')
  })

  it.each(['all', 'latest', '全部', 'week'])(
    'keeps a favorite search term %s that matches another filter default',
    async (term) => {
      mocks.router.replace.mockImplementation((location: { query: Record<string, string> }) => {
        mocks.route.query = location.query
        return Promise.resolve()
      })
      const data = controlledData()
      data.posts.value = [post(term), post('other')]
      finishRequest(data, 'ready')
      mocks.route.query['q'] = 'other'
      const { wrapper } = await renderPage(edition, '/profile/favorites', data)
      const form = wrapper.get(edition === 'archive' ? '.archive-searchbar' : '.explore-search')
      const input = form.get('input[type="search"]')
      const row = (id: string) =>
        wrapper.find(
          edition === 'archive'
            ? `.archive-result-row[data-select-post="${id}"]`
            : `.editorial-grid > .post-card[data-post="${id}"]`
        )
      expect(row('other').exists()).toBe(true)
      expect(row(term).exists()).toBe(false)

      await input.setValue(term)
      await form.trigger('submit')
      await flushPromises()
      expect(mocks.route.query['q']).toBe(term)
      expect(row(term).exists()).toBe(true)
      expect(row('other').exists()).toBe(false)

      await input.setValue('')
      await form.trigger('submit')
      await flushPromises()
      expect(mocks.route.query).not.toHaveProperty('q')
      expect(row(term).exists()).toBe(true)
      expect(row('other').exists()).toBe(true)
    }
  )
  it('shares a visible card’s favorite check with dialogs before a post opens', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    mocks.route.query = { view: 'grid' }
    const data = controlledData()
    const { wrapper } = await renderPage(edition, '/explore', data)
    const updated = vi.fn()
    document.addEventListener('journalfavoritechange', updated)
    try {
      data.posts.value = [post(id)]
      finishRequest(data, 'ready')
      await flushPromises()
      expect(wrapper.get('.post-save').attributes('aria-pressed')).toBe('true')
      expect(updated).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ detail: { id, saved: true, observed: true } })
      )
    } finally {
      document.removeEventListener('journalfavoritechange', updated)
    }
  })

  it('does not start a write if the page closes during the status check', async () => {
    const { wrapper } = await openSavedCards()
    const status = Promise.withResolvers<boolean>()
    mocks.favorites.getFavoriteStatus.mockReturnValueOnce(status.promise)
    const button = wrapper.get('.post-save')
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-busy')).toBe('true')
    unmountPage(wrapper)
    status.resolve(true)
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
    expect(mocks.ui.toast).not.toHaveBeenCalled()
    const { wrapper: current } = await openSavedCards()
    expect(current.get('.post-save').attributes('aria-busy')).toBeUndefined()
  })

  it('keeps the latest confirmation if another view updates a pending card', async () => {
    const removal = Promise.withResolvers<{ success: boolean }>()
    mocks.favorites.removeFavoriteByPostId.mockReturnValueOnce(removal.promise)
    const { wrapper, ids } = await openSavedCards()
    const button = wrapper.get('.post-save')
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', {
        detail: { id: ids[0]!.toUpperCase(), saved: true },
      })
    )
    removal.resolve({ success: true })
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('aria-busy')).toBeUndefined()
  })

  it('keeps a pending save on a reopened page and permits retry after failure', async () => {
    const removal = Promise.withResolvers<{ success: boolean }>()
    mocks.favorites.removeFavoriteByPostId.mockReturnValueOnce(removal.promise)
    const { wrapper: previous } = await openSavedCards()
    await previous.get('.post-save').trigger('click')
    await flushPromises()
    unmountPage(previous)
    const { wrapper: current } = await openSavedCards()
    const button = current.get('.post-save')
    expect.soft(button.attributes('aria-busy')).toBe('true')
    expect.soft(button.attributes('aria-disabled')).toBe('true')
    expect(current.findAll('.post-save').at(1)?.attributes('aria-busy')).toBeUndefined()
    await button.trigger('click')
    await flushPromises()
    expect.soft(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    removal.resolve({ success: false })
    await flushPromises()
    expect(mocks.ui.toast).toHaveBeenCalledExactlyOnceWith(expect.any(String), undefined, {
      type: 'error',
    })
    expect(button.attributes('aria-busy')).toBeUndefined()
    expect(button.attributes('aria-disabled')).toBeUndefined()
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledTimes(2)
  })

  it('removes an already absent favorite without offering an undo and keeps keyboard focus', async () => {
    const { buttons, finish } = await startRemoval(2, 0, { alreadyAbsent: true })
    await finish()
    expect(mocks.ui.toast).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(buttons[1])
  })

  it.each([false, true])(
    'keeps an undo action after leaving only within its original session (reset: %s)',
    async (reset) => {
      const { wrapper: previous } = await openSavedCards()
      const original = { ...mocks.favorites.items[0], notes: 'New', tags: ['live'] }
      mocks.favorites.removeFavoriteByPostId.mockResolvedValueOnce({
        success: true,
        data: original,
      })
      await previous.get('.post-save').trigger('click')
      await flushPromises()
      const action = mocks.ui.toast.mock.lastCall?.[1]
      if (!action) throw new Error('Expected an undo action')
      unmountPage(previous)
      if (reset) resetPrivateSessionState()
      await action.run()
      expect(mocks.favorites.restoreFavorite.mock.calls).toEqual(
        reset ? [] : [[original, 0, { skipErrorToast: true }]]
      )
    }
  )

  it('does not unlock a newer save when the old session finishes', async () => {
    const old = Promise.withResolvers<{ success: boolean }>()
    const latest = Promise.withResolvers<void>()
    mocks.favorites.removeFavoriteByPostId
      .mockReturnValueOnce(old.promise)
      .mockImplementationOnce(async (post_id: string) => {
        await latest.promise
        return { success: true, data: { post_id } }
      })
    const { wrapper: previous } = await openSavedCards()
    await previous.get('.post-save').trigger('click')
    await flushPromises()
    unmountPage(previous)
    resetPrivateSessionState()
    const { wrapper: current } = await openSavedCards()
    const button = current.get('.post-save')
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledTimes(2)
    old.resolve({ success: true })
    await flushPromises()
    expect(mocks.ui.toast).not.toHaveBeenCalled()
    expect.soft(button.attributes('aria-busy')).toBe('true')
    latest.resolve()
    await flushPromises()
    expect(button.attributes('aria-busy')).toBeUndefined()
    expect(mocks.ui.toast).toHaveBeenCalledOnce()
  })

  async function openSavedCards(count = 2, view: 'grid' | 'list' = 'grid', hasMore = false) {
    const ids = Array.from(
      { length: count },
      (_, i) => '019ab001-0000-7000-8000-00000000000' + (i + 1)
    )
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    mocks.favorites.items = ids.map((post_id) => ({ post_id }))
    mocks.route.query = { view }
    const data = controlledData()
    data.posts.value = ids.map(post)
    data.hasMore.value = hasMore
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage(edition, '/profile/favorites', data)
    return { wrapper, ids, data }
  }

  async function startRemoval(
    count: number,
    index: number,
    {
      hasMore = false,
      view = 'grid',
      alreadyAbsent = false,
    }: { hasMore?: boolean; view?: 'grid' | 'list'; alreadyAbsent?: boolean } = {}
  ) {
    const { wrapper, ids, data } = await openSavedCards(count, view, hasMore)
    if (view === 'list') {
      await wrapper.get(`.archive-result-row[data-select-post="${ids[index]}"]`).trigger('click')
      await flushPromises()
    }
    const buttons = wrapper.findAll<HTMLButtonElement>('.post-save').map((item) => item.element)
    const source =
      view === 'list'
        ? wrapper.get<HTMLButtonElement>('.preview-actions [aria-pressed="true"]').element
        : buttons[index]
    if (!source) throw new Error('Expected a saved card at index ' + index)
    const removal = deferred()
    mocks.favorites.removeFavoriteByPostId.mockImplementationOnce(async (id: string) => {
      await removal.promise
      mocks.favorites.items = mocks.favorites.items.filter((item) => item.post_id !== id)
      data.posts.value = data.posts.value.filter((item) => item.id !== id)
      return alreadyAbsent ? { success: true } : { success: true, data: { post_id: id } }
    })
    source.focus()
    source.click()
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(source)
    async function finish() {
      removal.complete()
      await flushPromises()
      expect(source!.isConnected).toBe(false)
    }
    return { wrapper, buttons, source, finish, ids }
  }

  it.each([
    [1, 2],
    [2, 1],
  ])('moves focus from removed favorite %i to neighboring favorite %i', async (index, neighbor) => {
    const { buttons, finish } = await startRemoval(3, index)
    await finish()
    expect(document.activeElement).toBe(buttons[neighbor])
  })

  it.each([
    [true, '.load-more button'],
    [false, '.browse-state-action'],
  ] as const)(
    'focuses the remaining action after the last card is removed (more: %s)',
    async (more, selector) => {
      const { wrapper, finish } = await startRemoval(1, 0, { hasMore: more })
      await finish()
      expect(document.activeElement).toBe(wrapper.get(selector).element)
    }
  )

  describe.runIf(edition === 'archive')('favorite list preview', () => {
    it.each(['folder', 'tag'])(
      'starts at the first matching row when switching %s',
      async (key) => {
        const { wrapper, ids, data } = await openSavedCards(4, 'list')
        mocks.route.query = { view: 'list', [key]: 'travel' }
        await flushPromises()
        await wrapper.get(`[data-select-post="${ids[2]}"]`).trigger('click')
        expect(wrapper.get('[data-preview-open]').attributes('data-open')).toBe(ids[2])

        // The store drops nonmatching rows before loading the new folder or tag.
        mocks.route.query = { view: 'list', [key]: 'summer' }
        data.posts.value = data.posts.value.filter((item) => item.id !== ids[2])
        await flushPromises()
        expect(wrapper.get('[data-preview-open]').attributes('data-open')).toBe(ids[0])
      }
    )

    it.each([
      [2, 3],
      [3, 2],
    ] as const)('offers undo from the neighbor of removed preview %i', async (index, neighbor) => {
      const { wrapper, source, finish, ids } = await startRemoval(4, index, { view: 'list' })
      expect(source.getAttribute('aria-disabled')).toBe('true')
      expect(source.getAttribute('aria-busy')).toBe('true')
      let origin: Element | null = null
      mocks.ui.toast.mockImplementationOnce(() => {
        origin = document.activeElement
      })
      await finish()
      const row = wrapper.get('.archive-result-row[aria-pressed="true"]')
      expect(row.attributes('data-select-post')).toBe(ids[neighbor])
      expect(document.activeElement).toBe(row.element)
      expect(origin).toBe(row.element)
      expect(row.attributes('data-post')).toBe(wrapper.get('.preview-face').attributes('data-post'))
      const undo = mocks.ui.toast.mock.lastCall?.[1]
      expect(undo?.favoritePostId).toBe(ids[index])
      await undo!.run()
      expect(mocks.favorites.restoreFavorite).toHaveBeenCalledExactlyOnceWith(
        { post_id: ids[index] },
        index,
        journalFavoriteFeedback
      )
      expect(saves.latestChanges.get(ids[index]!)).toEqual({ id: ids[index], saved: true })
    })

    it('keeps a different selection made while removing a preview', async () => {
      const { wrapper, finish, ids } = await startRemoval(4, 2, { view: 'list' })
      const row = wrapper.get<HTMLButtonElement>(`[data-select-post="${ids[1]}"]`)
      row.element.focus()
      await row.trigger('click')
      await finish()
      expect(document.activeElement).toBe(row.element)
      expect(row.attributes('aria-pressed')).toBe('true')
      expect(wrapper.get('.preview-face').attributes('data-post')).toBe(ids[1])
    })

    it('requires a new Enter press to open the selected result', async () => {
      const { wrapper, finish } = await startRemoval(3, 1, { view: 'list' })
      await finish()
      expect(wrapper.get('.archive-result-row:focus').attributes('aria-pressed')).toBe('true')
      await expectFreshArchiveOpen(wrapper)
    })

    it.each([
      [true, '.load-more button'],
      [false, '.browse-state-action'],
    ] as const)(
      'focuses the remaining action when the last preview disappears (more: %s)',
      async (hasMore, selector) => {
        const { wrapper, finish } = await startRemoval(1, 0, { view: 'list', hasMore })
        await finish()
        expect(document.activeElement).toBe(wrapper.get(selector).element)
      }
    )

    it('preserves a change of focus while removing a preview', async () => {
      const { wrapper, finish } = await startRemoval(3, 1, { view: 'list' })
      const input = wrapper.get<HTMLInputElement>('#explore-input').element
      input.focus()
      await finish()
      expect(document.activeElement).toBe(input)
    })
  })

  it('requires a fresh Enter press to activate the newly focused favorite', async () => {
    const { wrapper, finish } = await startRemoval(3, 0)
    await finish()
    const target = wrapper.get('.post-save').element
    expect(document.activeElement).toBe(target)
    expectFreshEnter(target)
  })

  it('preserves a focus change while a favorite is being removed', async () => {
    const { wrapper, finish } = await startRemoval(3, 1)
    const input = wrapper.get<HTMLInputElement>('#explore-input').element
    input.focus()
    await finish()
    expect(document.activeElement).toBe(input)
  })

  it('does not reclaim focus after the user blurs the pending favorite button', async () => {
    const { source, finish } = await startRemoval(3, 1)
    source.blur()
    await finish()
    expect(document.activeElement).toBe(document.body)
  })

  it('does not restore focus in a different sort order after removing a favorite', async () => {
    const { finish } = await startRemoval(3, 1)
    mocks.route.query = { view: 'grid', sort: 'popular' }
    await nextTick()
    await finish()
    expect(document.activeElement).toBe(document.body)
  })

  const newPostId = '019ab001-0000-7000-8000-000000000001'
  async function addFromCard() {
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    mocks.route.query = { view: 'grid' }
    const data = controlledData()
    const { wrapper } = await renderPage(edition, '/explore', data)
    data.posts.value = [post(newPostId)]
    finishRequest(data, 'ready')
    await flushPromises()
    const button = wrapper.get('.post-save')
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.addFavorite).toHaveBeenCalledExactlyOnceWith(newPostId, undefined, {
      skipErrorToast: true,
    })
    expect(button.attributes('aria-pressed')).toBe('true')
    return button
  }

  it('adds and removes a favorite from the same card', async () => {
    const button = await addFromCard()
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    await button.trigger('click')
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledExactlyOnceWith(newPostId, {
      skipErrorToast: true,
    })
    expect(button.attributes('aria-pressed')).toBe('false')
  })

  it.each([undefined, { post_id: newPostId }, { id: newPostId, post_id: 'other' }])(
    'does not offer undo without a matching favorite receipt (%j)',
    async (data) => {
      mocks.favorites.addFavorite.mockResolvedValueOnce({ success: true, data })
      await addFromCard()
      expect(mocks.ui.toast).toHaveBeenCalledExactlyOnceWith(expect.any(String), undefined, {
        type: 'success',
      })
    }
  )

  async function addWithUndo() {
    const added = { id: '019ab001-0000-7000-8000-000000000002', post_id: newPostId }
    mocks.favorites.addFavorite.mockResolvedValueOnce({ success: true, data: added })
    const button = await addFromCard()
    const action = mocks.ui.toast.mock.lastCall?.[1]
    if (!action) throw new Error('Expected an undo action')
    return { button, action, added }
  }

  it('binds undo to the added favorite and updates the card on success', async () => {
    const { button, action, added } = await addWithUndo()
    await action.run()
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledExactlyOnceWith(
      newPostId,
      { skipErrorToast: true },
      added.id
    )
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(button.attributes('aria-busy')).toBeUndefined()
  })

  it('keeps the card saved if the favorite has changed before undo', async () => {
    const { button, action } = await addWithUndo()
    mocks.favorites.removeFavoriteByPostId.mockResolvedValueOnce({ success: false })
    await expect(action.run()).rejects.toThrow('journal-action-failed')
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('aria-busy')).toBeUndefined()
  })

  it('keeps an existing favorite when the user clicked an unchecked card', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    const check = Promise.withResolvers<boolean>()
    mocks.favorites.getFavoriteStatus.mockReturnValue(check.promise)
    mocks.route.query = { view: 'grid' }
    const data = controlledData()
    const { wrapper } = await renderPage(edition, '/explore', data)
    data.posts.value = [post(id)]
    finishRequest(data, 'ready')
    await flushPromises()
    const button = wrapper.get('.post-save')
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    check.resolve(true)
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(button.attributes('aria-pressed')).toBe('true')
  })

  it.runIf(edition === 'archive')(
    'retries a failed home post continuation without clearing existing posts',
    async () => {
      const data = controlledData()
      data.posts.value = [post('first')]
      data.hasMore.value = true
      data.resourceStates.value = { posts: 'error', events: 'ready', discussions: 'ready' }
      const request = deferred()
      mocks.load.mockImplementation((more = false) => {
        beginRequest(data, more)
        return request.promise
      })
      const { wrapper } = await renderPage(edition, '/', data)
      const retry = wrapper.get('.browse-state-action')
      await retry.trigger('click')
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true)
      expect(data.posts.value.map(({ id }) => id)).toEqual(['first'])
      expect(data.resourceStates.value.events).toBe('ready')
      expect(data.resourceStates.value.discussions).toBe('ready')

      data.posts.value.push(post('second'))
      finishRequest(data, 'ready')
      request.complete()
      await flushPromises()
      expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
      expect(data.resourceStates.value.posts).toBe('ready')
    }
  )

  it.each(routes)(
    'matches the field and local results for a padded URL search on %s',
    async (path) => {
      mocks.route.query = { view: 'list', q: '  title first\u3000' }
      const data = controlledData()
      data.fixture.value = path === '/explore'
      data.posts.value = [post('first'), post('second')]
      finishRequest(data, 'ready')
      const { wrapper, i18n } = await renderPage(edition, path, data)
      const input = wrapper.get<HTMLInputElement>('#explore-input')
      expect(input.element.value).toBe('title first')
      expectCount(wrapper, edition, i18n, 1)
      expect(wrapper.text()).toContain('Original title first')

      mocks.route.query['q'] = '  \u3000'
      await nextTick()
      expect(input.element.value).toBe('')
      expectCount(wrapper, edition, i18n, 2)
      expect(mocks.router.replace).not.toHaveBeenCalled()
    }
  )

  it('restores old Explore links and removes aliases when changing the source and layout', async () => {
    const { router, wrapper, data, i18n } = await renderRoutedBrowse(edition, '/explore')
    data.posts.value = [
      { ...post('first'), platform: 'x' },
      { ...post('second'), platform: 'youtube' },
    ]
    await router.push('/explore?source=youtube&layout=list&sort=popular&q=Stage&ref=share#results')
    await flushPromises()
    expectCount(wrapper, edition, i18n, 1)
    expect(wrapper.text()).toContain('Original title second')
    expect(wrapper.text()).not.toContain('Original title first')
    expect(wrapper.find('.layout-list, .next-index-browser').exists()).toBe(true)
    const active = () =>
      sourceButtons(wrapper).find((button) => button.attributes('aria-pressed') === 'true')
    expect(active()?.text()).toBe('YouTube')
    await sourceButtons(wrapper)[0]!.trigger('click')
    await flushPromises()
    expectCount(wrapper, edition, i18n, 2)
    expect(router.currentRoute.value.query).toEqual({
      layout: 'list',
      sort: 'popular',
      q: 'Stage',
      ref: 'share',
    })
    await wrapper.findAll('.browse-views button, .next-view-toggle button')[0]!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({
      view: 'grid',
      sort: 'popular',
      q: 'Stage',
      ref: 'share',
    })
    expect(router.currentRoute.value.hash).toBe('#results')

    await router.push('/explore?platform=twitter&source=youtube&view=list&layout=grid&sort=unknown')
    await flushPromises()
    expect(active()?.text()).toBe('X')
    expect(wrapper.text()).toContain('Original title first')
    expect(wrapper.text()).not.toContain('Original title second')
    expect(wrapper.find('.layout-list, .next-index-browser').exists()).toBe(true)
    expect(
      wrapper.get<HTMLSelectElement>('select:has(option[value="popular"])').element.value
    ).toBe('latest')
    await wrapper
      .get('.browse-filter-row .text-button, .next-filter-selects .text-button')
      .trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ view: 'list', layout: 'grid' })
    expectCount(wrapper, edition, i18n, 2)
  })

  it('keeps Explore sources available and focused while their posts load', async () => {
    const { router, wrapper, data } = await renderRoutedBrowse(edition, '/explore')
    data.posts.value = []
    await nextTick()
    const labels = () => sourceButtons(wrapper).map((source) => source.text())
    const before = labels()
    expect(before).toEqual(expect.arrayContaining(['X', 'Instagram', 'YouTube', 'TikTok']))
    const button = sourceButtons(wrapper).find((source) => source.text() === 'Instagram')!
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ view: 'list', platform: 'instagram' })
    data.posts.value = [{ ...post('second'), platform: 'instagram' }]
    await nextTick()
    expect(labels()).toEqual(before)
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(button.element)
  })

  it.each(routes)('preserves unrelated source metadata when clearing %s filters', async (path) => {
    const { router, wrapper } = await renderRoutedBrowse(edition, path)
    const source = path === '/explore' ? 'newsletter' : 'youtube'
    await router.push({ path, query: { platform: 'official', source, layout: 'custom' } })
    await flushPromises()
    await wrapper
      .get('.browse-filter-row .text-button, .next-filter-selects .text-button')
      .trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ source, layout: 'custom' })
    expect(wrapper.text()).toContain('Original title first')
  })

  it.each(routes)('preserves searches matching filter defaults on %s', async (path) => {
    reflectQueryChanges()
    mocks.route.query = { view: 'list', sort: 'popular' }
    const data = controlledData()
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage(edition, path, data)
    const input = wrapper.get('#explore-input')
    const form = wrapper.get('form:has(#explore-input)')
    for (const term of ['all', 'week', '全部', 'latest']) {
      await input.setValue(term)
      await form.trigger('submit')
      expect(mocks.route.query).toEqual({ view: 'list', sort: 'popular', q: term })
    }

    await wrapper.get('select:has(option[value="latest"])').setValue('latest')
    expect(mocks.route.query).toEqual({ view: 'list', q: 'latest' })
    await input.setValue('   ')
    await form.trigger('submit')
    expect(mocks.route.query).toEqual({ view: 'list' })
  })

  it.each(routes)('retains edits made during a delayed search on %s', async (path) => {
    const { router, input, form, finish } = await holdSearch(edition, path)
    await input.setValue('  second draft  ')
    await finish()
    expect(router.currentRoute.value.query['q']).toBe('first')
    expect(input.element.value).toBe('  second draft  ')

    await form.trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.query['q']).toBe('second draft')
    expect(input.element.value).toBe('second draft')
  })

  it('retains edits when a filter carries a pending search into a new navigation', async () => {
    const { wrapper, router, input, finish } = await holdSearch(edition, '/explore')
    await input.setValue('second draft')
    await wrapper.get('select:has(option[value="popular"])').setValue('popular')
    await flushPromises()
    await finish()
    expect(router.currentRoute.value.query).toEqual({ view: 'list', q: 'first', sort: 'popular' })
    expect(input.element.value).toBe('second draft')
  })

  it('accepts the same external search after an aborted search', async () => {
    const path = '/explore'
    const { router, input, finish } = await holdSearch(edition, path)
    await input.setValue('second draft')
    await finish(false)
    expect(router.currentRoute.value.query['q']).toBeUndefined()
    expect(input.element.value).toBe('second draft')

    await router.push({ path, query: { q: 'first' } })
    expect(input.element.value).toBe('first')
  })

  it.each(routes)(
    'preserves the current hash when browse filters change or reset on %s',
    async (path) => {
      reflectQueryChanges()
      mocks.route.query = { view: 'list' }
      mocks.route.hash = '#latest'
      const data = controlledData()
      finishRequest(data, 'ready')
      const { wrapper } = await renderPage(edition, path, data)

      await wrapper.get('select:has(option[value="popular"])').setValue('popular')
      expect(mocks.router.replace).toHaveBeenLastCalledWith({
        path,
        query: { view: 'list', sort: 'popular' },
        hash: '#latest',
      })
      expect(mocks.route.hash).toBe('#latest')

      await wrapper
        .get('.browse-filter-row .text-button, .next-filter-selects .text-button')
        .trigger('click')
      expect(mocks.router.replace).toHaveBeenLastCalledWith({
        path,
        query: { view: 'list' },
        hash: '#latest',
      })
      expect(mocks.route.hash).toBe('#latest')
    }
  )

  it.each(routes)('merges rapid filter changes before navigation settles on %s', async (path) => {
    const { router, wrapper } = await renderRoutedBrowse(edition, path)
    const navigations = [deferred(), deferred()]
    const guardEntered = vi.fn()
    const cancelled = vi.fn()
    router.beforeEach((to) => {
      if (!to.query['type']) {
        guardEntered(to.query['sort'] ? 'sort' : 'platform')
        return navigations[to.query['sort'] ? 1 : 0]!.promise
      }
      return undefined
    })
    router.afterEach((to, _from, failure) => {
      if (isNavigationFailure(failure, NavigationFailureType.cancelled)) cancelled(to.query)
    })
    try {
      await selectOfficialSource(wrapper)
      await vi.waitFor(() => expect(guardEntered).toHaveBeenCalledWith('platform'))
      await wrapper.get('select:has(option[value="popular"])').setValue('popular')
      await vi.waitFor(() => expect(guardEntered).toHaveBeenCalledWith('sort'))
      navigations[0]!.complete()
      await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce())
      expect(router.currentRoute.value.query).toEqual({ view: 'list' })
      await wrapper.get('select:has(option[value="文字"])').setValue('文字')
      await vi.waitFor(() => expect(router.currentRoute.value.query['type']).toBe('文字'))

      expect(router.currentRoute.value.query).toEqual({
        view: 'list',
        platform: 'official',
        sort: 'popular',
        type: '文字',
      })
      navigations[1]!.complete()
      await vi.waitFor(() => expect(cancelled).toHaveBeenCalledTimes(2))
      expect(router.currentRoute.value.query['sort']).toBe('popular')
    } finally {
      navigations.forEach((navigation) => navigation.complete())
      await flushPromises()
    }
  })

  it.each(routes)(
    'starts a fresh filter update after the route hash changes on %s',
    async (path) => {
      const data = controlledData()
      data.posts.value = [post('first')]
      finishRequest(data, 'ready')
      mocks.route.query = { view: 'list' }
      const navigations = [deferred(), deferred()]
      const locations: Array<{ path: string; query: Record<string, string>; hash?: string }> = []
      mocks.router.replace.mockImplementation(
        (location: { path: string; query: Record<string, string>; hash?: string }) => {
          locations.push(location)
          return navigations[locations.length - 1]!.promise
        }
      )
      const { wrapper } = await renderPage(edition, path, data)
      await selectOfficialSource(wrapper)
      mocks.route.hash = '#section'
      await wrapper.get('select:has(option[value="popular"])').setValue('popular')

      expect(locations[1]).toEqual({
        path,
        query: { view: 'list', sort: 'popular' },
        hash: '#section',
      })
      navigations[0]!.complete()
      navigations[1]!.complete()
      await flushPromises()
    }
  )

  it.each(routes)(
    'keeps an external query navigation when an earlier filter is still waiting on %s',
    async (path) => {
      const { router, wrapper } = await renderRoutedBrowse(edition, path)
      const navigation = deferred()
      const guardEntered = vi.fn()
      router.beforeEach((to) => {
        if (to.query['platform'] === 'official' && !guardEntered.mock.calls.length) {
          guardEntered()
          return navigation.promise
        }
        return undefined
      })
      try {
        await selectOfficialSource(wrapper)
        await vi.waitFor(() => expect(guardEntered).toHaveBeenCalledOnce())
        await router.push({ path, query: { view: 'list', q: 'external' } })
        await wrapper.get('select:has(option[value="popular"])').setValue('popular')
        await vi.waitFor(() => expect(router.currentRoute.value.query['sort']).toBe('popular'))

        expect(router.currentRoute.value.query).toEqual({
          view: 'list',
          q: 'external',
          sort: 'popular',
        })
      } finally {
        navigation.complete()
        await flushPromises()
      }
    }
  )

  it.each(routes)(
    'does not carry an aborted filter into the next navigation on %s',
    async (path) => {
      const { router, wrapper } = await renderRoutedBrowse(edition, path)
      const aborted = vi.fn()
      router.beforeEach((to) => to.query['platform'] !== 'official')
      router.afterEach((_to, _from, failure) => {
        if (isNavigationFailure(failure, NavigationFailureType.aborted)) aborted()
      })
      await selectOfficialSource(wrapper)
      await vi.waitFor(() => expect(aborted).toHaveBeenCalledOnce())
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ view: 'list' })
      await wrapper.get('select:has(option[value="popular"])').setValue('popular')
      await vi.waitFor(() => expect(router.currentRoute.value.query['sort']).toBe('popular'))
      expect(router.currentRoute.value.query).toEqual({ view: 'list', sort: 'popular' })
    }
  )

  it('sorts home records by popularity while retaining the recommendation collection', async () => {
    reflectQueryChanges()
    const data = controlledData()
    data.posts.value = [
      { ...post('first'), likes: 20 },
      { ...post('second'), likes: 300 },
      { ...post('third'), likes: 80 },
    ]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage(edition, '/', data)
    const grid = edition === 'archive' ? '.next-gallery' : '.home-reading-grid'
    const sort =
      edition === 'archive' ? '.next-filter-selects select' : '.editorial-source-bar select'
    const original = wrapper.findAll(`${grid} > [data-post]`).map((item) => item.element)
    mocks.router.replace.mockClear()
    await wrapper.get(sort).setValue('popular')
    await flushPromises()
    expect(mocks.router.replace).toHaveBeenCalledTimes(1)
    expect(mocks.router.replace).toHaveBeenCalledWith({
      path: '/',
      query: { sort: 'popular' },
    })
    expect(mocks.route.query['sort']).toBe('popular')
    expect(
      wrapper.findAll(`${grid} > [data-post]`).map((item) => item.attributes('data-post'))
    ).toEqual(['second', 'third', 'first'])
    expect(wrapper.findAll(`${grid} > [data-post]`).map((item) => item.element)).toEqual([
      original[1],
      original[2],
      original[0],
    ])
    expect(
      wrapper.getComponent(edition === 'archive' ? ArchiveHome : EditorialHome).props('allPosts')
    ).toEqual(data.posts.value)
  })
  it.runIf(edition === 'archive')(
    'keeps an explicit list URL and returns to the photograph gallery',
    async () => {
      reflectQueryChanges()
      const data = controlledData()
      finishRequest(data, 'ready')
      const { wrapper } = await renderPage(edition, '/', data)
      const modes = wrapper.findAll('.next-view-toggle button')
      expect(wrapper.find('.next-gallery').exists()).toBe(true)
      await modes[1]!.trigger('click')
      await flushPromises()
      expect(mocks.route.query['view']).toBe('list')
      expect(wrapper.find('.next-index-browser').exists()).toBe(true)
      await modes[0]!.trigger('click')
      await flushPromises()
      expect(mocks.route.query['view']).toBe('grid')
      expect(wrapper.find('.next-gallery').exists()).toBe(true)
    }
  )
  it.runIf(edition === 'archive')('leaves gallery arrow keys to the browser', async () => {
    const data = controlledData()
    data.posts.value = [post('first'), post('second')]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage(edition, '/', data)
    const card = wrapper.get('.next-gallery [data-select-post="first"]').element
    const key = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    card.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
  })
  it.each(routes)('passes %s idle/loading/error before confirming empty', async (path, page) => {
    const data = controlledData()
    const { wrapper, i18n } = await renderPage(edition, path, data)
    expect(mocks.usedPages).toEqual([page])
    expect(wrapper.get('.journal-page').attributes('data-journal-page')).toBe(page)
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('loading')
    expectCount(wrapper, edition, i18n, null)
    expect(wrapper.text()).not.toContain(i18n.global.t('common.noResults'))
    expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noFavorites'))
    expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
    expect(wrapper.find('.archive-navigation-hint').exists()).toBe(false)
    expect(wrapper.find('.archive-loading-preview').exists()).toBe(edition === 'archive')
    expect(wrapper.text()).not.toContain(i18n.global.t('journal.selection.empty'))

    data.loading.value = true
    await nextTick()
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('loading')
    expectCount(wrapper, edition, i18n, null)

    // Aggregate failure must not be mistaken for a ready, empty posts array.
    data.resourceStates.value.posts = 'ready'
    data.error.value = 'Controlled request failure'
    data.loading.value = false
    await nextTick()
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('error')
    expectCount(wrapper, edition, i18n, null)
    expect(wrapper.text()).not.toContain('Controlled request failure')
    expect(wrapper.text()).not.toContain(i18n.global.t('common.noResults'))
    expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noFavorites'))
    expect(wrapper.find('.archive-navigation-hint').exists()).toBe(false)
    const unavailablePreview = wrapper.find('.preview-empty')
    expect(unavailablePreview.exists()).toBe(edition === 'archive')
    expect(unavailablePreview.exists() ? unavailablePreview.text() : null).toBe(
      edition === 'archive' ? i18n.global.t('journal.selection.unavailable') : null
    )

    data.error.value = ''
    await nextTick()
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('empty')
    expectCount(wrapper, edition, i18n, 0)
    expect(wrapper.get('.browse-state-copy h2').text()).toBe(
      i18n.global.t(page === 'favorites' ? 'journal.states.noFavorites' : 'common.noResults')
    )
    const emptyPreview = wrapper.find('.preview-empty')
    expect(emptyPreview.exists()).toBe(edition === 'archive')
    expect(emptyPreview.exists() ? emptyPreview.text() : null).toBe(
      edition === 'archive' ? i18n.global.t('journal.selection.empty') : null
    )
  })

  it.each(routes)('retries %s without raw posts through load(false)', async (path) => {
    const data = controlledData()
    finishRequest(data, 'error')
    data.hasMore.value = true
    const request = deferred()
    mocks.load.mockImplementation((more = false) => {
      beginRequest(data, more)
      return request.promise
    })
    const { wrapper, i18n } = await renderPage(edition, path, data)
    expect(wrapper.find('.load-more button').exists()).toBe(false)
    const retry = wrapper.get<HTMLButtonElement>('.browse-state-action')
    retry.element.focus()
    retry.element.click()
    await nextTick()
    expect(mocks.load).toHaveBeenCalledTimes(1)
    expect(mocks.load).toHaveBeenCalledWith(false)
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('loading')
    expect(wrapper.get('.browse-state-action').element).toBe(retry.element)
    expectCount(wrapper, edition, i18n, null)

    finishRequest(data, 'ready')
    request.complete()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.load-more button').element)
    expect(wrapper.find('.journal-browse-state[data-state="empty"]').exists()).toBe(false)
    expect(wrapper.find('.browse-more-hint').exists()).toBe(path === '/explore')
    data.hasMore.value = false
    await nextTick()
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('empty')
    expect(wrapper.find('.load-more button').exists()).toBe(false)
    expectCount(wrapper, edition, i18n, 0)
  })

  it('retries a failed favorites refresh from the first page even with cached rows', async () => {
    const data = controlledData()
    data.posts.value = [post('cached')]
    finishRequest(data, 'error')
    const { wrapper, i18n } = await renderPage(edition, '/profile/favorites', data)
    expect(wrapper.text()).toContain('Original title cached')
    expect(wrapper.text()).toContain(i18n.global.t('journal.browse.retryHint'))
    expect(wrapper.find('.load-more button').exists()).toBe(false)
    await wrapper.get('.browse-state-action').trigger('click')
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('keeps remaining favorites reachable after removing every loaded favorite', async () => {
    const data = controlledData()
    data.posts.value = [post('first')]
    data.hasMore.value = true
    finishRequest(data, 'ready')
    const request = deferred()
    mocks.load.mockImplementationOnce((more = false) => {
      beginRequest(data, more)
      return request.promise
    })
    const { wrapper, i18n } = await renderPage(edition, '/profile/favorites', data)
    data.posts.value = []
    await nextTick()
    expect(wrapper.find('.journal-browse-state[data-state="empty"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noFavorites'))
    await wrapper.get('.load-more button').trigger('click')
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true)
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('loading')

    data.posts.value = [post('remaining')]
    data.hasMore.value = false
    finishRequest(data, 'ready')
    request.complete()
    await flushPromises()
    expect(wrapper.text()).toContain('Original title remaining')
    expect(wrapper.find('.load-more button').exists()).toBe(false)

    data.posts.value = []
    await nextTick()
    expect(wrapper.get('.browse-state-copy h2').text()).toBe(
      i18n.global.t('journal.states.noFavorites')
    )
  })

  it('retries an activated continuation even when the first page has no rows', async () => {
    const data = controlledData()
    data.hasMore.value = true
    finishRequest(data, 'ready')
    const failure = deferred()
    const recovery = deferred()
    for (const request of [failure, recovery]) {
      mocks.load.mockImplementationOnce((more = false) => {
        beginRequest(data, more)
        return request.promise
      })
    }
    const { wrapper, i18n } = await renderPage(edition, '/explore', data)
    expectCount(wrapper, edition, i18n, 0)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    await button.trigger('click')
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true)

    finishRequest(data, 'error')
    failure.complete()
    await flushPromises()
    expect(wrapper.findAll('.load-more button')).toHaveLength(1)
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(wrapper.find('.browse-state-action').exists()).toBe(false)
    expect(button.text()).toContain(i18n.global.t('common.retry'))
    await button.trigger('click')
    expect(mocks.load.mock.calls).toEqual([[true], [true]])

    data.hasMore.value = false
    finishRequest(data, 'ready')
    recovery.complete()
    await flushPromises()
    expect(wrapper.find('.load-more button').exists()).toBe(false)
  })

  const paginationCases = [
    ['/explore', 'list'],
    ['/profile/favorites', 'list'],
    ...(edition === 'archive' ? ([['/explore', 'grid']] as const) : []),
  ] as const

  it.each(paginationCases)(
    'preserves %s (%s) rows and screenshot readiness through pagination failure and retry',
    async (path, view) => {
      const data = controlledData()
      data.posts.value = [post('first'), post('second'), post('third')]
      data.hasMore.value = true
      finishRequest(data, 'ready')
      const firstRequest = deferred()
      const retryRequest = deferred()
      mocks.load.mockImplementationOnce((more = false) => {
        beginRequest(data, more)
        return firstRequest.promise
      })
      mocks.load.mockImplementationOnce((more = false) => {
        beginRequest(data, more)
        return retryRequest.promise
      })
      mocks.route.query['view'] = view
      const { wrapper, i18n } = await renderPage(edition, path, data)
      const row = (id: string) =>
        wrapper.get(
          edition === 'editorial'
            ? `.editorial-grid > .post-card[data-post="${id}"]`
            : view === 'grid'
              ? `.next-gallery-card[data-post="${id}"]`
              : `.archive-result-row[data-select-post="${id}"]`
        )
      const originalRows = data.posts.value.map((item) => row(item.id).element)
      vi.stubEnv('SCREENSHOT_PRESETS', '')
      vi.stubEnv('SCREENSHOT_COLOR_MODES', '')
      vi.stubEnv('SCREENSHOT_WAIT', '0')
      const captures = getConfig().screenshotConfigs.filter(({ url }) => url === '/explore')
      expect(captures).toHaveLength(2)
      const expectCaptureReady = (ready: boolean) => {
        for (const { name, waitForSelector } of captures) {
          if (!waitForSelector) throw new Error(`Missing readiness selector for ${name}`)
          const match = document.querySelector(waitForSelector)
          expect({ name, matchedRecord: match && originalRows.includes(match) }).toEqual({
            name,
            matchedRecord: ready ? true : null,
          })
        }
      }
      expectCaptureReady(path === '/explore')
      const input = wrapper.get<HTMLInputElement>('#explore-input')
      await input.setValue('Unsubmitted query')
      let originalPreview: Element | undefined
      if (edition === 'archive' && view === 'list') {
        await row('second').trigger('click')
        originalPreview = wrapper.get('.archive-inspector .preview-face').element
      }

      const button = wrapper.get<HTMLButtonElement>('.load-more button')
      button.element.focus()
      await button.trigger('click')
      expect(mocks.load).toHaveBeenNthCalledWith(1, true)
      expect(wrapper.get('.load-more button').element).toBe(button.element)
      expect(button.element.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(document.activeElement).toBe(button.element)
      await button.trigger('click')
      expect(mocks.load).toHaveBeenCalledTimes(1)
      expectCount(wrapper, edition, i18n, 3)
      expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('loading')
      expectCaptureReady(false)
      for (const [index, id] of ['first', 'second', 'third'].entries()) {
        expect(row(id).element).toBe(originalRows[index])
      }
      if (originalPreview) expectArchiveSelection(wrapper, 'second', originalPreview)

      finishRequest(data, 'error')
      firstRequest.complete()
      await flushPromises()
      expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('error')
      expect(row('first').element).toBe(originalRows[0])
      expectCaptureReady(false)
      expect(wrapper.text()).toContain(i18n.global.t('journal.browse.moreRetryHint'))
      expectCount(wrapper, edition, i18n, 3)
      if (originalPreview) expectArchiveSelection(wrapper, 'second', originalPreview)

      expect(wrapper.findAll('.load-more button')).toHaveLength(1)
      expect(wrapper.get('.load-more button').element).toBe(button.element)
      expect(wrapper.find('.browse-state-action').exists()).toBe(false)
      expect(button.text()).toContain(i18n.global.t('common.retry'))
      expect(document.activeElement).toBe(button.element)
      await button.trigger('click')
      expect(mocks.load).toHaveBeenNthCalledWith(2, true)
      expect(wrapper.get('.load-more button').element).toBe(button.element)
      expect(button.attributes('aria-disabled')).toBe('true')
      expectCount(wrapper, edition, i18n, 3)
      for (const [index, id] of ['first', 'second', 'third'].entries()) {
        expect(row(id).element).toBe(originalRows[index])
      }
      if (originalPreview) expectArchiveSelection(wrapper, 'second', originalPreview)

      input.element.focus()
      expect(document.activeElement).toBe(input.element)
      data.posts.value = [...data.posts.value, post('fourth')]
      data.hasMore.value = false
      finishRequest(data, 'ready')
      retryRequest.complete()
      await flushPromises()
      expect(mocks.load).toHaveBeenCalledTimes(2)
      expectCount(wrapper, edition, i18n, 4)
      expect(wrapper.find('.journal-browse-state').exists()).toBe(false)
      expect(wrapper.find('.load-more button').exists()).toBe(false)
      expectCaptureReady(path === '/explore')
      for (const [index, id] of ['first', 'second', 'third'].entries()) {
        expect(row(id).element).toBe(originalRows[index])
      }
      if (originalPreview) expectArchiveSelection(wrapper, 'second', originalPreview)
      expect(wrapper.get('#explore-input').element).toBe(input.element)
      expect(document.activeElement).toBe(input.element)
      expect(input.element.value).toBe('Unsubmitted query')
      expect(mocks.router.replace).not.toHaveBeenCalled()

      data.posts.value = []
      await nextTick()
      expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('empty')
      expectCaptureReady(false)
    }
  )

  it.each([
    {
      name: 'new results',
      added: [post('second'), post('third')],
      visibleIds: ['first', 'second', 'third'],
      moveFocus: false,
    },
    { name: 'overlapping results', added: [], visibleIds: ['first'], moveFocus: false },
    {
      name: 'filtered results',
      added: [{ ...post('hidden'), platform: 'x' }],
      visibleIds: ['first'],
      moveFocus: false,
    },
    {
      name: 'focus moved by the user',
      added: [post('second')],
      visibleIds: ['first', 'second'],
      moveFocus: true,
    },
  ])(
    'keeps non-final browse pagination usable ($name)',
    async ({ added, visibleIds, moveFocus }) => {
      const data = controlledData()
      data.posts.value = [post('first')]
      data.hasMore.value = true
      finishRequest(data, 'ready')
      const request = deferred()
      mocks.load.mockImplementationOnce((more = false) => {
        beginRequest(data, more)
        return request.promise
      })
      mocks.route.query = { platform: 'official', view: edition === 'editorial' ? 'list' : 'grid' }
      const { wrapper } = await renderPage(edition, '/explore', data)
      const button = wrapper.get<HTMLButtonElement>('.load-more button')
      button.element.focus()
      await button.trigger('click')
      expect(document.activeElement).toBe(button.element)

      const waitingFocus = moveFocus
        ? wrapper.get<HTMLInputElement>('#explore-input').element
        : button.element
      waitingFocus.focus()
      expect(document.activeElement).toBe(waitingFocus)
      data.posts.value = [post('first'), ...added]
      finishRequest(data, 'ready')
      request.complete()
      await flushPromises()

      const rows = edition === 'editorial' ? '.editorial-grid > .post-card' : '.next-gallery-card'
      expect(wrapper.findAll(rows).map((row) => row.attributes('data-post'))).toEqual(visibleIds)
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true)
      expect(wrapper.get('.load-more button').element).toBe(button.element)
      expect(button.element.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).not.toBe('true')
      expect(wrapper.find('.browse-pagination-status').exists()).toBe(false)
      const firstNew = visibleIds[1]
      const expectedFocus =
        firstNew && !moveFocus
          ? wrapper.get(`${rows}[data-post="${firstNew}"] button[data-open="${firstNew}"]`).element
          : waitingFocus
      expect(document.activeElement).toBe(expectedFocus)
      if (!moveFocus) expectFreshEnter(expectedFocus)
    }
  )

  it.each([
    { name: 'with a new result', addsResult: true },
    { name: 'without a new result', addsResult: false },
  ])('hands off owned focus on the final browse page ($name)', async ({ addsResult }) => {
    const data = controlledData()
    data.posts.value = [post('first')]
    data.hasMore.value = true
    finishRequest(data, 'ready')
    const request = deferred()
    mocks.load.mockImplementationOnce((more = false) => {
      beginRequest(data, more)
      return request.promise
    })
    mocks.route.query['view'] = 'list'
    const { wrapper, i18n } = await renderPage(edition, '/explore', data)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    expect(document.activeElement).toBe(button.element)

    if (addsResult) data.posts.value = [...data.posts.value, post('second')]
    data.hasMore.value = false
    finishRequest(data, 'ready')
    request.complete()
    await flushPromises()

    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true)
    expect(wrapper.find('.load-more button').exists()).toBe(false)
    const status = wrapper.get('.browse-pagination-status')
    const resultSelector =
      edition === 'editorial'
        ? '.editorial-grid button[data-open="second"]'
        : 'button.archive-result-row[data-select-post="second"]'
    const expectedFocus = addsResult ? wrapper.get(resultSelector) : status
    expect(status.text()).toBe(i18n.global.t('common.noMoreItems'))
    expect(document.activeElement).toBe(expectedFocus.element)
    if (addsResult && edition === 'archive') await expectFreshArchiveOpen(wrapper)
  })

  it.each(routes)(
    'uses raw posts to retry %s even when the current filter hides every row',
    async (path) => {
      mocks.route.query = { platform: 'x' }
      const data = controlledData()
      data.posts.value = [post('first'), post('second')]
      data.hasMore.value = true
      finishRequest(data, 'error')
      const request = deferred()
      mocks.load.mockImplementation((more = false) => {
        beginRequest(data, more)
        return request.promise
      })
      const { wrapper, i18n } = await renderPage(edition, path, data)
      const originalQuery = { ...mocks.route.query }
      expectCount(wrapper, edition, i18n, 0)
      expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('error')
      expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noFavorites'))
      await wrapper.get('.load-more button').trigger('click')
      expect(mocks.load).toHaveBeenCalledTimes(1)
      expect(mocks.load).toHaveBeenCalledWith(true)
      expect(data.posts.value).toHaveLength(2)
      expectCount(wrapper, edition, i18n, 0)
      expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('loading')

      finishRequest(data, 'ready')
      request.complete()
      await flushPromises()
      expect(wrapper.text()).not.toContain(i18n.global.t('common.noResults'))
      expect(wrapper.find('.preview-empty').exists()).toBe(false)
      expect(wrapper.get('.browse-more-hint[role="status"]').text()).toBe(
        i18n.global.t('journal.browse.moreMatchesHint')
      )
      expect(wrapper.findAll('.load-more button')).toHaveLength(1)
      expect(wrapper.find('.browse-state-action').exists()).toBe(false)
      expect(mocks.route.query).toEqual(originalQuery)

      await wrapper.get('.load-more button').trigger('click')
      expect(mocks.load).toHaveBeenNthCalledWith(2, true)
      data.hasMore.value = false
      finishRequest(data, 'ready')
      await flushPromises()
      expect(wrapper.find('.browse-more-hint, .load-more button').exists()).toBe(false)
      expect(wrapper.get('.browse-state-copy h2').text()).toBe(i18n.global.t('common.noResults'))
      expect(mocks.route.query).toEqual(originalQuery)
    }
  )
})
