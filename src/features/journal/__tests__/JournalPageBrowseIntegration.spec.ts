import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defineComponent,
  h,
  nextTick,
  reactive,
  ref,
  shallowRef,
  type AsyncComponentLoader,
  type Ref,
} from 'vue'
import {
  discussionService,
  type Discussion,
  type DiscussionListResponse,
} from '@/api/discussionService'
import { postService } from '@/api/postService'
import { scheduleService } from '@/api/scheduleService'
import { getConfig } from '../../../../scripts/generate-screenshots'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import JournalPage from '../JournalPage.vue'
import ArchiveHome from '../editions/ArchiveHome.vue'
import EditorialHome from '../editions/EditorialHome.vue'
import { journalKey } from '../context'
import { journalFavoriteFeedback } from '../feedback'
import type { JournalRuntime } from '../runtime'
import { journalDialogsKey } from '../useJournalDialogs'
import { useJournalEvents } from '../useJournalEvents'
import { journalDateLabel } from '../localizedDate'
import type { JournalDiscussion, JournalEvent, JournalPost } from '../models'
import type { JournalResourceStates } from '../resourceState'
import { createJournalTestI18n } from './journalTestI18n'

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
    name: 'explore',
    params: {} as Record<string, string>,
    query: {} as Record<string, string>,
  },
  data: null as ControlledData | null,
  usedPages: [] as string[],
  load: vi.fn<(more?: boolean) => Promise<void>>(),
  openDiscussion: vi.fn<(item: JournalDiscussion) => void>(),
  publish: null as ((item: Discussion) => void) | null,
  router: { push: vi.fn(), replace: vi.fn() },
  auth: { user: undefined as { id: string } | undefined, isAuthenticated: false },
  showFavoriteCards: undefined as ((entries: IntersectionObserverEntry[]) => void) | undefined,
  favorites: {
    items: [] as { post_id: string }[],
    readFavoriteStatus: vi.fn(),
    addFavorite: vi.fn(),
    removeFavoriteByPostId: vi.fn(),
    restoreFavorite: vi.fn(),
  },
  intersections: new Map<Element, () => void>(),
}))

vi.mock('@/config/designEdition', () => ({
  get designEdition() {
    return mocks.edition
  },
}))
vi.mock('vue-router', async () => ({
  ...(await vi.importActual<typeof import('vue-router')>('vue-router')),
  useRoute: () => mocks.route,
  useRouter: () => mocks.router,
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ settings: { appearancePreset: 'fluent-workspace' } }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: vi.fn() }))
vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: () => null,
  createVisibilityObserver: (
    notify: (entries: Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>[]) => void,
    options?: IntersectionObserverInit
  ) => {
    if (options?.rootMargin === '100px')
      mocks.showFavoriteCards = notify as (entries: IntersectionObserverEntry[]) => void
    const targets = new Set<Element>()
    function unobserve(target: Element) {
      targets.delete(target)
      mocks.intersections.delete(target)
    }
    return {
      observe(target: Element) {
        targets.add(target)
        mocks.intersections.set(target, () => notify([{ target, isIntersecting: true }]))
      },
      unobserve,
      disconnect: () => targets.forEach(unobserve),
    }
  },
}))
vi.mock('../useJournalData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../useJournalData')>()
  return {
    useJournalData: (page: Ref<string>) => {
      mocks.usedPages.push(page.value)
      if (page.value === 'community' || (page.value === 'home' && !mocks.data))
        return actual.useJournalData(page)
      if (!mocks.data) throw new Error('Controlled journal data was not prepared')
      return mocks.data
    },
  }
})
vi.mock('../useJournalDialogs', () => ({ journalDialogsKey: Symbol('test-journal-dialogs') }))
vi.mock('../useJournalDiscussion', () => ({
  useJournalDiscussion: () => ({ open: mocks.openDiscussion }),
}))
vi.mock('@/components/community/DiscussionComposer.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      emits: ['created'],
      setup(_, { emit }) {
        mocks.publish = (item) => emit('created', item)
        return () => null
      },
    }),
  }
})
vi.mock('../asyncView', async () => {
  const { defineAsyncComponent } = await import('vue')
  return {
    journalAsyncView: (loader: AsyncComponentLoader) =>
      defineAsyncComponent({ loader, delay: 0, suspensible: false }),
    useJournalModuleRecovery: () => undefined,
  }
})

const wrappers: VueWrapper[] = []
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

async function renderPage(
  edition: Edition,
  path: string,
  data: ControlledData | null,
  runtime: object | null = null
) {
  mocks.edition = edition
  mocks.route.path = path
  mocks.route.name =
    path === '/' ? 'home' : path === '/profile/favorites' ? 'profile-favorites' : path.slice(1)
  if (edition === 'archive' && path !== '/') mocks.route.query['view'] ??= 'list'
  mocks.data = data
  const i18n = createJournalTestI18n('en')
  const runtimeRef = shallowRef(runtime as JournalRuntime | null)
  const host = defineComponent({
    setup() {
      useJournalEvents(runtimeRef)
      return () => h(JournalPage)
    },
  })
  const wrapper = mount(host, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      provide: {
        [journalKey as symbol]: runtimeRef,
        [journalDialogsKey as symbol]: { remember: vi.fn(), openPost: vi.fn() },
      },
      stubs: {
        JournalIcon: true,
        JournalImage: true,
        HomeAtmosphere: true,
        RouterLink: { template: '<a><slot /></a>' },
      },
    },
  })
  wrappers.push(wrapper)
  await vi.dynamicImportSettled()
  await flushPromises()
  const view = ['/', '/community', '/schedule'].includes(path) ? path.slice(1) || 'home' : 'browse'
  expect(wrapper.find(`.${edition}-${view}`).exists()).toBe(true)
  return { wrapper, i18n }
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
  mocks.data = null
  mocks.usedPages.length = 0
  mocks.route = reactive({ path: '/explore', name: 'explore', params: {}, query: {} })
  mocks.auth = reactive({ user: undefined as { id: string } | undefined, isAuthenticated: false })
  mocks.load.mockReset().mockResolvedValue(undefined)
  mocks.openDiscussion.mockReset()
  mocks.publish = null
  mocks.router.push.mockReset()
  mocks.router.replace.mockReset()
  mocks.auth.user = undefined
  mocks.auth.isAuthenticated = false
  mocks.showFavoriteCards = undefined
  mocks.favorites.items = []
  mocks.favorites.readFavoriteStatus.mockReset().mockResolvedValue(false)
  mocks.favorites.addFavorite.mockReset().mockResolvedValue({ success: true })
  mocks.favorites.removeFavoriteByPostId.mockReset().mockResolvedValue({ success: true })
  mocks.favorites.restoreFavorite.mockReset().mockResolvedValue({ success: true })
  mocks.favorites = reactive(mocks.favorites)
  mocks.intersections.clear()
})

describe.each(['editorial', 'archive'] as const)('JournalPage → %s Home retries', (edition) => {
  afterEach(() => vi.restoreAllMocks())

  it('retries only the selected home section when several requests fail', async () => {
    mocks.route.query = { month: '2026-11' }
    const empty = { items: [], has_more: false, next_cursor: null }
    const posts = vi
      .spyOn(postService, 'listPosts')
      .mockRejectedValueOnce(new Error('Posts offline'))
      .mockResolvedValue(empty)
    const events = vi
      .spyOn(scheduleService, 'list')
      .mockRejectedValueOnce(new Error('Calendar offline'))
      .mockResolvedValue({ ...empty, calendar_month: '2026-11' })
    const discussions = vi
      .spyOn(discussionService, 'list')
      .mockRejectedValueOnce(new Error('Discussion offline'))
      .mockResolvedValue(empty)
    const { wrapper } = await renderPage(edition, '/', null)

    await wrapper.get('button[aria-label="Reload Discussions"]').trigger('click')
    await flushPromises()
    expect(discussions).toHaveBeenCalledTimes(2)
    expect(events).toHaveBeenCalledOnce()
    expect(posts).toHaveBeenCalledOnce()
    expect(wrapper.find('button[aria-label="Reload Discussions"]').exists()).toBe(false)

    await wrapper.get('button[aria-label="Reload Schedule"]').trigger('click')
    await flushPromises()
    expect(events).toHaveBeenCalledTimes(2)
    expect(posts).toHaveBeenCalledOnce()
    await wrapper
      .get(edition === 'archive' ? '.browse-state-action' : 'button[aria-label="Reload Posts"]')
      .trigger('click')
    await flushPromises()
    expect(posts).toHaveBeenCalledTimes(2)
    expect(events).toHaveBeenCalledTimes(2)
    expect(discussions).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-state="error"]').exists()).toBe(false)
  })
})

describe.each(['editorial', 'archive'] as const)('JournalPage → %s Community', (edition) => {
  const rows = edition === 'archive' ? '.forum-thread' : '.editorial-discussion'
  const count =
    edition === 'archive' ? '.forum-threads .meta-count' : '.editorial-page-heading h1 em'
  const cursor = 'discussion-next+/='

  function discussion(id: string, category: Discussion['category'] = 'general'): Discussion {
    return {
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
  }

  function discussionPage(id: string, next: string | null = null): DiscussionListResponse {
    return { items: [discussion(id)], has_more: next !== null, next_cursor: next }
  }

  afterEach(() => vi.restoreAllMocks())

  it.each([
    [' \t\u3000 ', ['match', 'other']],
    [' \twinter  festival\u3000 ', ['match']],
  ] as const)('matches community discussions for a padded route query (%j)', async (query, ids) => {
    mocks.route.query['q'] = query
    const list = vi.spyOn(discussionService, 'list').mockResolvedValueOnce({
      items: [
        { ...discussion('match'), title: 'winter  festival' },
        { ...discussion('other'), title: 'winter festival' },
      ],
      has_more: false,
      next_cursor: null,
    })
    const { wrapper } = await renderPage(edition, '/community', null)

    expect(
      wrapper.findAll('[data-community-row]').map((row) => row.attributes('data-community-row'))
    ).toEqual(ids)
    expect(list).toHaveBeenCalledOnce()
    expect(mocks.route.query['q']).toBe(query)
    expect(mocks.router.replace).not.toHaveBeenCalled()
  })

  async function openComposer() {
    mocks.auth.user = { id: 'author' }
    mocks.auth.isAuthenticated = true
    const { wrapper } = await renderPage(edition, '/community', null, {
      mount: vi.fn(),
      UI: { openDialog: (html: string) => document.body.insertAdjacentHTML('beforeend', html) },
    })
    await wrapper.get('header button').trigger('click')
    await vi.waitFor(() => expect(mocks.publish).toBeTypeOf('function'))
    return wrapper
  }

  it('keeps a published discussion and its live reply count through a late first page and pagination', async () => {
    const first = Promise.withResolvers<DiscussionListResponse>()
    const next = discussionPage('published')
    next.items.push(...discussionPage('last').items)
    const list = vi
      .spyOn(discussionService, 'list')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(next)
    const wrapper = await openComposer()
    mocks.publish!(discussionPage('published').items[0]!)
    await nextTick()
    const ids = () =>
      wrapper.findAll('[data-community-row]').map((row) => row.attributes('data-community-row'))
    expect(ids()).toEqual(['published'])
    expect(mocks.openDiscussion).toHaveBeenCalledOnce()
    const opened = mocks.openDiscussion.mock.calls[0]![0]
    expect(opened.id).toBe('published')
    opened.replies = 7
    await nextTick()
    expect(wrapper.get(rows).get('small').text()).toContain('7')

    const initial = discussionPage('pinned', cursor)
    initial.items[0]!.is_pinned = true
    initial.items.push(...discussionPage('older').items)
    first.resolve(initial)
    await flushPromises()
    expect(ids()).toEqual(['pinned', 'published', 'older'])
    await wrapper.get('.load-more button').trigger('click')
    await flushPromises()
    expect(list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20 },
      { limit: 20, cursor },
    ])
    expect(ids()).toEqual(['pinned', 'published', 'older', 'last'])
    expect(wrapper.findAll(rows)[1]!.get('small').text()).toContain('7')
  })

  it('keeps the current filter and shows the published discussion once the filter matches', async () => {
    mocks.route.query['q'] = 'existing'
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('existing', cursor))
    const wrapper = await openComposer()
    mocks.publish!(discussionPage('published').items[0]!)
    await nextTick()
    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(wrapper.get(rows).text()).toContain('Discussion existing')
    expect(mocks.router.replace).not.toHaveBeenCalled()
    delete mocks.route.query['q']
    await nextTick()
    expect(wrapper.findAll(rows)).toHaveLength(2)
    expect(wrapper.get(rows).text()).toContain('Discussion published')
    expect(list).toHaveBeenCalledOnce()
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

    await button.trigger('click')
    await flushPromises()
    expect(list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20 },
      { limit: 20, cursor },
      { limit: 20, cursor: 'last-page' },
    ])
    expect(focusAfterNextPage).toBe(firstNewDiscussion)
  })

  it.each([
    ['general', '日常闲聊'],
    ['question', '提问'],
    ['sharing', '分享'],
    ['feedback', '反馈'],
  ] as const)('filters by both %s and %s links without rewriting the query', async (key, label) => {
    mocks.route.query = { category: key, q: 'match' }
    const page = discussionPage('match-general')
    page.items.push(
      discussion('match-question', 'question'),
      discussion('match-sharing', 'sharing'),
      discussion('match-feedback', 'feedback'),
      discussion('other', key)
    )
    const list = vi.spyOn(discussionService, 'list').mockResolvedValueOnce(page)
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    const categories = wrapper.findAll('.forum-categories button, .community-index-bar .chip')
    for (const value of [key, label]) {
      mocks.route.query['category'] = value
      await nextTick()
      expect(wrapper.findAll(rows)).toHaveLength(1)
      expect(wrapper.get(rows).text()).toContain(`Discussion match-${key}`)
      const active = categories.filter((button) => button.classes('active'))
      expect(active.map((button) => button.text())).toEqual([
        i18n.global.t(`journal.community.${key}`),
      ])
      for (const button of categories) {
        expect(button.attributes('aria-pressed')).toBe(String(button === active[0]))
      }
    }
    expect(list).toHaveBeenCalledOnce()
    expect(mocks.router.replace).not.toHaveBeenCalled()
  })

  it('waits for later pages before declaring a filtered discussion list empty', async () => {
    mocks.route.query['category'] = '提问'
    const last = discussionPage('later')
    last.items[0]!.category = 'question'
    vi.spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockResolvedValueOnce(last)
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    expect(wrapper.findAll(rows)).toHaveLength(0)
    expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noDiscussions'))
    expect(wrapper.find(count).exists()).toBe(false)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(wrapper.get(rows).text()).toContain('Discussion later')
    expect(wrapper.get(count).text()).toBe(edition === 'archive' ? '1' : '01')
    expect(document.activeElement).toBe(wrapper.get('[data-community-row="later"]').element)
    expect(mocks.route.query['category']).toBe('提问')
    expect(mocks.router.replace).not.toHaveBeenCalled()
  })

  it('shows a single empty state only after the search runs out of pages', async () => {
    mocks.route.query['q'] = 'missing'
    vi.spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockResolvedValueOnce(discussionPage('second'))
    const { wrapper, i18n } = await renderPage(edition, '/community', null)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    await wrapper.get('.load-more button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.empty-state')).toHaveLength(1)
    expect(wrapper.get('.empty-state').text()).toContain(
      i18n.global.t('journal.states.noDiscussions')
    )
    expect(wrapper.get(count).text()).toBe(edition === 'archive' ? '0' : '00')
    expect(wrapper.find('.load-more').exists()).toBe(false)
  })

  it('keeps focus on the continuation control when new discussions do not match the search', async () => {
    mocks.route.query['q'] = 'first'
    const list = vi
      .spyOn(discussionService, 'list')
      .mockResolvedValueOnce(discussionPage('first', cursor))
      .mockResolvedValueOnce(discussionPage('second', 'last-page'))
    const { wrapper } = await renderPage(edition, '/community', null)
    const button = wrapper.get<HTMLButtonElement>('.load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20 },
      { limit: 20, cursor },
    ])
    expect(wrapper.findAll(rows)).toHaveLength(1)
    expect(wrapper.get(rows).text()).toContain('Discussion first')
    expect(wrapper.get('.load-more button').element).toBe(button.element)
    expect(wrapper.get('.community-pagination-status').text()).toBe('')
    expect(document.activeElement).toBe(button.element)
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
    const list = vi
      .spyOn(discussionService, 'list')
      .mockRejectedValueOnce(new Error('Initial discussions unavailable'))
      .mockResolvedValueOnce(discussionPage('first'))
    const { wrapper } = await renderPage(edition, '/community', null)
    expect(wrapper.findAll(rows)).toHaveLength(0)
    expect(wrapper.find('.load-more').exists()).toBe(false)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find(count).exists()).toBe(false)

    await wrapper.get('.journal-state button').trigger('click')
    await flushPromises()
    expect(list.mock.calls.map(([params]) => params)).toEqual([{ limit: 20 }, { limit: 20 }])
    expect(wrapper.get(rows).text()).toContain('Discussion first')
    expect(wrapper.find('.journal-state').exists()).toBe(false)
  })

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
    wrapper.unmount()
    wrappers.splice(wrappers.indexOf(wrapper), 1)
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
  vi.unstubAllEnvs()
  mocks.data = null
  localStorage.removeItem('momichan-journal:archive-density')
  document.body.innerHTML = ''
})

describe.each(['editorial', 'archive'] as const)(
  'JournalPage → %s Schedule reminders',
  (edition) => {
    const reminderKey = 'momichan-journal:reminders:reader'
    const eventIds = ['first', 'second']
    let stored: string | null

    beforeEach(() => {
      mocks.auth.user = { id: 'reader' }
      stored = JSON.stringify(['first'])
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) =>
        key === reminderKey ? stored : null
      )
    })
    afterEach(() => vi.restoreAllMocks())

    async function schedule(savedOnly = false, ids = eventIds) {
      const data = controlledData()
      data.month.value = mocks.route.query['month'] ?? data.month.value
      data.events.value = ids.map((id, index) => ({
        id,
        title: `Schedule ${id}`,
        day: 15 + index,
        month: Number(data.month.value.slice(5)),
        date: `${data.month.value}-${15 + index}`,
        week: 'Sun',
        time: '18:00',
        venue: 'Test venue',
        type: 'Live',
        tone: 'live',
        description: '',
        url: null,
      }))
      data.resourceStates.value.events = 'ready'
      if (savedOnly) mocks.route.query['saved'] = '1'
      return renderPage(edition, '/schedule', data)
    }

    it.each([
      ['2026-11', '15', ['15'], ['first']],
      ['2026-11', '08', ['8'], []],
      ['2026-11', '31', [], eventIds],
      ['2026-11', '0', [], eventIds],
      ['2026-11', '15.0', [], eventIds],
      ['2026-11', 'bad', [], eventIds],
      ['2026-02', '29', [], eventIds],
      ['2028-02', '29', ['29'], []],
    ] as const)(
      'matches calendar selection to events for %s day %s',
      async (month, day, selected, events) => {
        mocks.route.query = { month, day }
        const { wrapper } = await schedule()
        expect(
          wrapper
            .findAll('[data-day][aria-pressed="true"]')
            .map((button) => button.attributes('data-day'))
        ).toEqual(selected)
        expect(
          wrapper.findAll('[data-remind]').map((card) => card.attributes('data-remind'))
        ).toEqual(events)
        expect(mocks.router.replace).not.toHaveBeenCalled()
      }
    )

    it('only announces an empty calendar and zero events after a successful retry', async () => {
      mocks.route.query = { day: '8' }
      const data = controlledData()
      data.resourceStates.value.events = 'error'
      data.error.value = 'Controlled request failure'
      const { wrapper, i18n } = await renderPage(edition, '/schedule', data)
      const count =
        edition === 'archive'
          ? '.archive-calendar-inspector .meta-count'
          : '.editorial-page-heading h1 em'
      const date = journalDateLabel('2026-11-08', 'en')
      const day = wrapper.get('[data-day="8"]')
      const dayLabel = () => {
        const label = day.attributes('aria-label')
        if (label !== undefined) return label
        const context = day.get('.month-day-context')
        expect(day.attributes('aria-labelledby')?.split(/\s+/)).toContain(context.attributes('id'))
        return context.text()
      }

      expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
      expect(wrapper.get('[role="status"]').text()).toContain(i18n.global.t('common.loadingFailed'))
      expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noEvents'))
      expect(wrapper.text()).not.toContain(data.error.value)
      expect(wrapper.find(count).exists()).toBe(false)
      expect(dayLabel()).toBe(date)

      await wrapper.get('.journal-state button').trigger('click')
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(undefined)
      data.error.value = ''
      data.loading.value = true
      data.resourceStates.value.events = 'loading'
      await nextTick()
      expect(wrapper.get('[role="status"]').text()).toContain(i18n.global.t('common.loading'))
      expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noEvents'))
      expect(wrapper.find(count).exists()).toBe(false)
      expect(dayLabel()).toBe(date)

      data.loading.value = false
      data.resourceStates.value.events = 'ready'
      await nextTick()
      expect(wrapper.get('.empty-state').text()).toContain(i18n.global.t('journal.states.noEvents'))
      expect(wrapper.get(count).text()).toBe(edition === 'archive' ? '0' : '00')
      expect(dayLabel()).toBe(i18n.global.t('journal.calendar.dayLabel', { date, count: 0 }))
      expect(day.attributes('aria-pressed')).toBe('true')
      expect(wrapper.find('.journal-state').exists()).toBe(false)
    })

    async function storage(key: string | null, storageArea: Storage | null = localStorage) {
      window.dispatchEvent(new StorageEvent('storage', { key, storageArea, newValue: stored }))
      await nextTick()
    }

    function expectSaved(
      wrapper: VueWrapper,
      i18n: ReturnType<typeof createJournalTestI18n>,
      savedOnly: boolean,
      selected: string[]
    ) {
      expect(wrapper.get('[data-action="notifications"]').text()).toBe(
        `${i18n.global.t('journal.nav.savedSchedule')} ${selected.length}`
      )
      const cards = wrapper.findAll('[data-remind]')
      expect(cards.map((card) => card.attributes('data-remind'))).toEqual(
        savedOnly ? selected : eventIds
      )
      for (const card of cards)
        expect(card.attributes('aria-pressed')).toBe(
          String(selected.some((id) => id === card.attributes('data-remind')))
        )
    }

    it('matches an equivalent UUID reminder in the saved calendar without folding other IDs', async () => {
      const id = '019ab001-0000-7000-8000-000000000001'
      stored = JSON.stringify([id, 'first', 'FIRST'])
      const selected = [id.toUpperCase(), 'first', 'FIRST']
      const { wrapper, i18n } = await schedule(true, selected)
      expectSaved(wrapper, i18n, true, selected)
      const activeReminder = wrapper.get('[data-remind]').element

      stored = JSON.stringify([id, id.toUpperCase()])
      await storage(reminderKey)
      expectSaved(wrapper, i18n, true, [id.toUpperCase()])
      expect(wrapper.get('[data-remind]').element).toBe(activeReminder)
    })

    it('counts each non-blank reminder once in the saved calendar', async () => {
      stored = JSON.stringify(['', '   ', null, 'first', 'first'])
      const { wrapper, i18n } = await schedule(true)
      expectSaved(wrapper, i18n, true, ['first'])
      expect(wrapper.find('.empty-state').exists()).toBe(false)
    })

    it.each([false, true])(
      'synchronizes changed, removed and cleared reminders with saved-only %s',
      async (savedOnly) => {
        const { wrapper, i18n } = await schedule(savedOnly)
        expectSaved(wrapper, i18n, savedOnly, ['first'])

        stored = JSON.stringify(['second'])
        await storage(reminderKey)
        expectSaved(wrapper, i18n, savedOnly, ['second'])

        stored = null
        await storage(reminderKey)
        expectSaved(wrapper, i18n, savedOnly, [])

        stored = JSON.stringify(['first'])
        await storage(reminderKey)
        expectSaved(wrapper, i18n, savedOnly, ['first'])

        stored = null
        await storage(null)
        expectSaved(wrapper, i18n, savedOnly, [])
        expect(wrapper.find('.empty-state').exists()).toBe(savedOnly)
      }
    )

    it('ignores unrelated storage and stops reading reminders after unmount', async () => {
      const { wrapper, i18n } = await schedule()
      stored = null
      for (const [key, area] of [
        ['unrelated-setting', localStorage],
        ['momichan-journal:reminders:other-reader', localStorage],
        [reminderKey, sessionStorage],
        [null, sessionStorage],
        [reminderKey, null],
        [null, null],
      ] as const) {
        await storage(key, area)
        expectSaved(wrapper, i18n, false, ['first'])
      }

      wrapper.unmount()
      wrappers.splice(wrappers.indexOf(wrapper), 1)
      const getItem = vi.mocked(Storage.prototype.getItem).mockClear()
      await storage(reminderKey)
      await storage(null)
      expect(getItem).not.toHaveBeenCalled()
    })
  }
)

describe('JournalPage → editorial Home filter reset', () => {
  it('clears every reading filter while preserving unrelated route state', async () => {
    const preserved = { view: 'list', month: '2026-11' }
    mocks.route.query = {
      ...preserved,
      type: '写真',
      q: 'missing',
      collection: 'saved',
      platform: 'official',
      sort: 'popular',
    }
    mocks.router.replace.mockImplementation((location: { query: Record<string, string> }) => {
      mocks.route.query = location.query
      return Promise.resolve()
    })
    const data = controlledData()
    data.posts.value = [post('existing')]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('editorial', '/', data)
    expect(wrapper.findAll('.home-reading-grid > [data-post]')).toHaveLength(0)
    const allSources = wrapper.get<HTMLButtonElement>(
      '.editorial-source-bar .chips > button'
    ).element
    const button = wrapper.get('.reading-filter-empty button')

    await button.trigger('click')
    await flushPromises()

    expect
      .soft(mocks.router.replace)
      .toHaveBeenCalledExactlyOnceWith({ path: '/', query: preserved })
    expect.soft(mocks.route.query).toEqual(preserved)
    expect.soft(wrapper.find('.reading-filter-empty').exists()).toBe(false)
    expect.soft(button.element.isConnected).toBe(false)
    expect(wrapper.get('.editorial-source-bar .chips > button').element).toBe(allSources)
    expect(
      wrapper
        .findAll('.home-reading-grid > [data-post]')
        .map((item) => item.attributes('data-post'))
    ).toEqual(['existing'])
  })

  it.each([
    { name: 'the reset still owns focus', moveFocus: false },
    { name: 'the user moved focus while waiting', moveFocus: true },
  ])('recovers a platform-only empty list when $name', async ({ moveFocus }) => {
    mocks.route.query = { platform: 'x' }
    const navigation = deferred()
    mocks.router.replace.mockImplementation((location: { query: Record<string, string> }) =>
      navigation.promise.then(() => {
        mocks.route.query = location.query
      })
    )
    const data = controlledData()
    data.posts.value = [post('existing')]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('editorial', '/', data)
    const allSources = wrapper.get<HTMLButtonElement>('.editorial-source-bar .chips > button')
    const button = wrapper.get<HTMLButtonElement>('.reading-filter-empty button').element
    button.focus()
    button.click()
    expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/', query: {} })
    expect(button.isConnected).toBe(true)
    expect(document.activeElement === button).toBe(true)
    const expectedFocus = moveFocus
      ? wrapper.get<HTMLSelectElement>('.editorial-source-bar select').element
      : allSources.element
    if (moveFocus) expectedFocus.focus()
    await nextTick()

    navigation.complete()
    await flushPromises()

    expect(mocks.route.query).toEqual({})
    expect(button.isConnected).toBe(false)
    expect(wrapper.get('.editorial-source-bar .chips > button').element).toBe(allSources.element)
    expect(document.activeElement === expectedFocus).toBe(true)
    expect(
      wrapper
        .findAll('.home-reading-grid > [data-post]')
        .map((item) => item.attributes('data-post'))
    ).toEqual(['existing'])
  })
})

describe('JournalPage → visible favorites', () => {
  const first = '019ab001-0000-7000-8000-000000000001'
  const second = '019ab001-0000-7000-8000-000000000002'
  const third = '019ab001-0000-7000-8000-000000000003'

  async function reveal(target: Element) {
    const notify = mocks.intersections.get(target)
    expect(notify).toBeDefined()
    notify?.()
    await flushPromises()
  }

  async function reportSaved(id: string, saved: boolean) {
    document.dispatchEvent(new CustomEvent('journalfavoritechange', { detail: { id, saved } }))
    await nextTick()
  }

  it('matches saved UUIDs across casing without folding legacy IDs or rechecking events', async () => {
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.items = [{ post_id: first }, { post_id: 'legacy' }]
    const data = controlledData()
    data.posts.value = [post(first.toUpperCase()), post('LEGACY')]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('editorial', '/explore', data)
    const card = wrapper.get('.post-card')
    const saved = () => card.get('.post-save').attributes('aria-pressed')
    expect(card.attributes('data-post')).toBe(first.toUpperCase())
    expect(saved()).toBe('true')
    expect(wrapper.get('[data-post="LEGACY"] .post-save').attributes('aria-pressed')).toBe('false')

    await reportSaved(first, false)
    expect(saved()).toBe('false')
    await reveal(card.element)
    expect(mocks.favorites.readFavoriteStatus).not.toHaveBeenCalled()
    await reportSaved(first, true)
    expect(saved()).toBe('true')
  })

  it.each(['editorial', 'archive'] as const)(
    'shows a reappearing favorite after a failed %s list refresh is retried',
    async (edition) => {
      mocks.auth.user = { id: 'reader' }
      mocks.auth.isAuthenticated = true
      mocks.favorites.items = [{ post_id: first }]
      const data = controlledData()
      data.posts.value = [post(first)]
      finishRequest(data, 'error')
      const { wrapper, i18n } = await renderPage(edition, '/profile/favorites', data)
      const button = () =>
        wrapper.get(edition === 'archive' ? '.preview-actions [aria-pressed]' : '.post-save')
      expect(button().attributes('aria-pressed')).toBe('true')

      mocks.favorites.items = []
      data.posts.value = []
      await reportSaved(first, false)
      mocks.load.mockImplementationOnce(async () => {
        mocks.favorites.items = [{ post_id: first.toUpperCase() }]
        data.posts.value = [post(first)]
        finishRequest(data, 'ready')
      })
      await wrapper.get('.browse-state-action').trigger('click')
      await flushPromises()

      expect(button().attributes('aria-pressed')).toBe('true')
      expect(button().attributes('aria-label')).toBe(
        i18n.global.t('journal.actions.removeFavorite', { title: post(first).title })
      )
      await reportSaved(first, false)
      expect(button().attributes('aria-pressed')).toBe('false')
    }
  )

  it('retries an unknown visible check when the card reappears', async () => {
    mocks.favorites.readFavoriteStatus.mockResolvedValue(true)
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.readFavoriteStatus.mockResolvedValueOnce(undefined)
    const data = controlledData()
    data.posts.value = [post(first)]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('editorial', '/explore', data)
    await reveal(wrapper.get('.post-card').element)

    data.posts.value = [post(second)]
    await nextTick()
    data.posts.value = [post(first)]
    await nextTick()
    await reveal(wrapper.get('.post-card').element)
    expect(mocks.favorites.readFavoriteStatus.mock.calls).toEqual([[first], [first]])
    expect(wrapper.get('.post-save').attributes('aria-pressed')).toBe('true')
  })

  it('shares a visible check across UUID spellings and keeps the request ID', async () => {
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    const data = controlledData()
    data.posts.value = [post(first.toUpperCase())]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('editorial', '/explore', data)
    const pending = Promise.withResolvers<boolean>()
    mocks.favorites.readFavoriteStatus.mockReturnValueOnce(pending.promise)
    await reveal(wrapper.get('.post-card').element)
    data.posts.value = [post(first)]
    await nextTick()
    await reveal(wrapper.get('.post-card').element)
    pending.resolve(true)
    await flushPromises()
    expect(mocks.favorites.readFavoriteStatus).toHaveBeenCalledExactlyOnceWith(first.toUpperCase())
    expect(wrapper.get('.post-save').attributes('aria-pressed')).toBe('true')
  })

  it('does not overwrite a newer preview change with a late visible check', async () => {
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    const data = controlledData()
    data.posts.value = [post(first)]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('archive', '/explore', data)
    const pending = Promise.withResolvers<boolean>()
    mocks.favorites.readFavoriteStatus.mockReturnValueOnce(pending.promise)
    await reveal(wrapper.get('.preview-face').element)
    const saved = () => wrapper.get('.preview-actions [aria-pressed]').attributes('aria-pressed')
    await reportSaved(first, true)
    expect(saved()).toBe('true')
    pending.resolve(false)
    await flushPromises()
    expect(saved()).toBe('true')
    await reportSaved(first.toUpperCase(), false)
    expect(saved()).toBe('false')
  })

  it('checks only visible previews and follows selection and layout changes', async () => {
    mocks.favorites.readFavoriteStatus.mockResolvedValue(true)
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    const data = controlledData()
    data.posts.value = [post(first), post(second), post(third)]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('archive', '/explore', data)
    const rows = wrapper.findAll('.archive-result-row')
    expect(rows.some((row) => mocks.intersections.has(row.element))).toBe(false)
    expect(mocks.favorites.readFavoriteStatus).not.toHaveBeenCalled()
    const saved = () => wrapper.get('.preview-actions [aria-pressed]').attributes('aria-pressed')
    await reveal(wrapper.get('.preview-face').element)
    expect(saved()).toBe('true')

    await wrapper.get(`[data-select-post="${second}"]`).trigger('click')
    expect(saved()).toBe('false')
    await reveal(wrapper.get('.preview-face').element)
    expect(saved()).toBe('true')
    expect(mocks.favorites.readFavoriteStatus.mock.calls).toEqual([[first], [second]])

    await wrapper.get('.next-view-toggle button').trigger('click')
    await flushPromises()
    const cards = wrapper.findAll('.next-gallery-card')
    expect(cards).toHaveLength(3)
    await reveal(wrapper.get(`.next-gallery-card[data-post="${third}"]`).element)
    for (const card of cards) {
      mocks.intersections.get(card.element)?.()
      expect(card.get('.post-save').attributes('aria-pressed')).toBe('true')
    }
    expect(mocks.favorites.readFavoriteStatus.mock.calls).toEqual([[first], [second], [third]])
  })

  it('rechecks a mounted card after account restoration and same-user session reset', async () => {
    mocks.favorites.readFavoriteStatus.mockResolvedValue(true)
    const data = controlledData()
    data.posts.value = [post(first)]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage('editorial', '/explore', data)
    const card = wrapper.get('.post-card')
    expect(mocks.intersections.has(card.element)).toBe(false)
    const previous = Promise.withResolvers<boolean>()
    mocks.favorites.readFavoriteStatus.mockReturnValueOnce(previous.promise)
    mocks.auth.user = { id: 'reader' }
    mocks.auth.isAuthenticated = true
    await flushPromises()
    await reveal(card.element)
    resetPrivateSessionState()
    await nextTick()
    await reveal(card.element)
    expect(mocks.favorites.readFavoriteStatus.mock.calls).toEqual([[first], [first]])
    expect(card.get('.post-save').attributes('aria-pressed')).toBe('true')
    previous.resolve(false)
    await flushPromises()
    expect(card.get('.post-save').attributes('aria-pressed')).toBe('true')
  })
})

describe.each(['editorial', 'archive'] as const)('JournalPage → %s Browse', (edition) => {
  it('keeps the requested save direction through an unknown status and an already-saved response', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    const data = controlledData()
    data.posts.value = [post(id)]
    finishRequest(data, 'ready')
    mocks.auth.user = { id: 'owner' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.readFavoriteStatus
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
    const id = '019ab001-0000-7000-8000-000000000001'
    const data = controlledData()
    data.posts.value = [post(id)]
    finishRequest(data, 'ready')
    mocks.auth.user = { id: 'owner' }
    mocks.auth.isAuthenticated = true
    const check = deferred()
    mocks.favorites.readFavoriteStatus.mockReturnValueOnce(check.promise.then(() => false))
    const { wrapper } = await renderPage(edition, '/explore', data)
    const card = wrapper.get('.post-card').element
    mocks.showFavoriteCards!([{ target: card, isIntersecting: true } as IntersectionObserverEntry])
    expect(mocks.favorites.readFavoriteStatus).toHaveBeenCalledExactlyOnceWith(id)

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
    mocks.favorites.readFavoriteStatus.mockResolvedValue(true)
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

  it.each([
    ['/explore', ' \t\u3000 ', '', ['match', 'other']],
    ['/explore', ' \twinter  festival\u3000 ', 'winter  festival', ['match', 'other']],
    ['/profile/favorites', ' \t\u3000 ', '', ['match', 'other']],
    ['/profile/favorites', ' \twinter  festival\u3000 ', 'winter  festival', ['match']],
  ] as const)(
    'normalizes the %s route query %j before displaying and matching it',
    async (path, query, search, ids) => {
      mocks.route.query = { q: query, view: 'list' }
      const data = controlledData()
      data.posts.value = [
        { ...post('match'), title: 'winter  festival' },
        { ...post('other'), title: 'winter festival' },
      ]
      finishRequest(data, 'ready')
      const { wrapper, i18n } = await renderPage(edition, path, data)

      expect(wrapper.get<HTMLInputElement>('#explore-input').element.value).toBe(search)
      expectCount(wrapper, edition, i18n, ids.length)
      const rows = edition === 'archive' ? '.archive-result-row' : '.editorial-grid > .post-card'
      expect(
        wrapper
          .findAll(rows)
          .map((row) => row.attributes(edition === 'archive' ? 'data-select-post' : 'data-post'))
      ).toEqual(ids)
      expect(mocks.route.query['q']).toBe(query)
      expect(mocks.router.replace).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['/explore', 'compositionstart'],
    ['/profile/favorites', 'input'],
  ] as const)(
    'waits for IME confirmation on %s when composition starts with %s',
    async (path, start) => {
      const filters = { platform: 'official', view: 'list' }
      mocks.route.query = { ...filters, q: 'previous' }
      const data = controlledData()
      finishRequest(data, 'ready')
      const { wrapper } = await renderPage(edition, path, data)
      const input = wrapper.get<HTMLInputElement>('#explore-input')
      await input.setValue('夏')
      if (start === 'compositionstart') await input.trigger('compositionstart')
      input.element.value = '夏まつ'
      input.element.dispatchEvent(new InputEvent('input', { isComposing: true }))
      await wrapper.get('form').trigger('submit')
      expect(mocks.router.replace).not.toHaveBeenCalled()

      input.element.value = '夏祭り'
      await input.trigger('compositionend')
      expect(mocks.router.replace).not.toHaveBeenCalled()
      await wrapper.get('form').trigger('submit')
      expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({
        path,
        query: { ...filters, q: '夏祭り' },
      })
    }
  )

  it.each([
    ['/explore', 'week', 1],
    ['/explore', 'all', 1],
    ['/explore', 'latest', 1],
    ['/profile/favorites', '全部', 1],
    ['/explore', '   ', 4],
  ] as const)(
    'submits %s search text "%s" independently of filter defaults',
    async (path, text, count) => {
      const filters = { platform: 'official', sort: 'popular', view: 'list' }
      mocks.route.query = { ...filters, q: 'previous' }
      mocks.router.replace.mockImplementation((location: { query: Record<string, string> }) => {
        mocks.route.query = location.query
        return Promise.resolve()
      })
      const data = controlledData()
      data.fixture.value = path === '/explore'
      data.posts.value = ['week', 'all', 'latest', '全部'].map(post)
      finishRequest(data, 'ready')
      const { wrapper, i18n } = await renderPage(edition, path, data)
      expectCount(wrapper, edition, i18n, 0)
      await wrapper.get('input[type="search"]').setValue(text)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({
        path,
        query: text.trim() ? { ...filters, q: text } : filters,
      })
      expectCount(wrapper, edition, i18n, count)
    }
  )

  it.runIf(edition === 'archive')('keeps a home search for the default sort name', async () => {
    const data = controlledData()
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage(edition, '/', data)
    await wrapper.get('input[type="search"]').setValue(' latest ')
    await wrapper.get('form[role="search"]').trigger('submit')
    expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({
      path: '/',
      query: { q: 'latest' },
    })
  })

  it.runIf(edition === 'archive')(
    'cancels a pending home search when filters are cleared without an active query',
    async () => {
      mocks.route.query = { platform: 'official' }
      mocks.router.replace.mockImplementation((location: { query: Record<string, string> }) => {
        mocks.route.query = location.query
        return Promise.resolve()
      })
      const data = controlledData()
      data.posts.value = [post('summer'), post('winter')]
      finishRequest(data, 'ready')
      const { wrapper, i18n } = await renderPage(edition, '/', data)
      const input = wrapper.get<HTMLInputElement>('input[type="search"]')
      vi.useFakeTimers()

      try {
        await input.setValue('summer')
        expect(mocks.router.replace).not.toHaveBeenCalled()
        const clear = wrapper.get('.next-filter-selects .text-button')
        expect(clear.text()).toContain(i18n.global.t('common.clear'))
        await clear.trigger('click')

        expect.soft(input.element.value).toBe('')
        expect(mocks.route.query).toEqual({})
        expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/', query: {} })

        await vi.advanceTimersByTimeAsync(300)
        expect.soft(mocks.route.query).toEqual({})
        expect.soft(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/', query: {} })

        await input.setValue('winter')
        await vi.advanceTimersByTimeAsync(300)
        expect(mocks.route.query).toEqual({ q: 'winter' })
        expect(mocks.router.replace).toHaveBeenLastCalledWith({
          path: '/',
          query: { q: 'winter' },
        })
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('sorts home records by popularity while retaining the recommendation collection', async () => {
    mocks.router.replace.mockImplementation((location: { query: Record<string, string> }) => {
      mocks.route.query = location.query
      return Promise.resolve()
    })
    const data = controlledData()
    data.posts.value = [
      { ...post('first'), likes: 20 },
      { ...post('second'), likes: 300 },
      { ...post('third'), likes: 80 },
      { ...post('fourth'), likes: 35 },
      { ...post('fifth'), likes: 150 },
      { ...post('sixth'), likes: 10 },
      { ...post('seventh'), likes: 7 },
    ]
    finishRequest(data, 'ready')
    const { wrapper, i18n } = await renderPage(edition, '/', data)
    const grid = edition === 'archive' ? '.archive-result-list' : '.home-reading-grid'
    const sort = wrapper.get<HTMLSelectElement>(
      edition === 'archive' ? '.next-filter-selects select' : '.editorial-sort'
    )
    const sortName =
      sort.attributes('aria-label') ??
      sort.element.labels?.[0]?.querySelector('.sr-only')?.textContent
    expect(sortName).toBe(i18n.global.t('explore.sortBy'))
    expect([...sort.element.options].map((option) => option.text)).toEqual([
      i18n.global.t('explore.newest'),
      i18n.global.t('journal.filters.mostLiked'),
    ])
    const original = wrapper.findAll(`${grid} > [data-post]`).map((item) => item.element)
    expect(original).toHaveLength(edition === 'archive' ? 7 : 6)
    mocks.router.replace.mockClear()
    await sort.setValue('popular')
    await flushPromises()
    expect(mocks.router.replace).toHaveBeenCalledTimes(1)
    expect(mocks.router.replace).toHaveBeenCalledWith({
      path: '/',
      query: { sort: 'popular' },
    })
    expect(mocks.route.query['sort']).toBe('popular')
    expect(sort.element.value).toBe('popular')
    const visible = wrapper.findAll(`${grid} > [data-post]`)
    expect(visible.map((item) => item.attributes('data-post'))).toEqual(
      edition === 'archive'
        ? ['second', 'fifth', 'third', 'fourth', 'first', 'sixth', 'seventh']
        : ['second', 'fifth', 'third', 'fourth', 'first', 'sixth']
    )
    expect([visible[0]?.element, visible[2]?.element, visible[3]?.element]).toEqual([
      original[1],
      original[2],
      original[3],
    ])
    expect(
      wrapper.getComponent(edition === 'archive' ? ArchiveHome : EditorialHome).props('allPosts')
    ).toEqual(data.posts.value)
    mocks.route.query['q'] = 'latest'
    await sort.setValue('latest')
    expect(mocks.router.replace).toHaveBeenLastCalledWith({ path: '/', query: { q: 'latest' } })
  })
  it.runIf(edition === 'archive')(
    'keeps an explicit gallery URL and returns to the default index',
    async () => {
      mocks.router.replace.mockImplementation((location: { query: Record<string, string> }) => {
        mocks.route.query = location.query
        return Promise.resolve()
      })
      const data = controlledData()
      finishRequest(data, 'ready')
      const { wrapper } = await renderPage(edition, '/', data)
      const modes = wrapper.findAll('.next-view-toggle button')
      expect(wrapper.find('.next-index-browser').exists()).toBe(true)
      await modes[0]!.trigger('click')
      await flushPromises()
      expect(mocks.route.query['view']).toBe('grid')
      expect(wrapper.find('.next-gallery').exists()).toBe(true)
      await modes[1]!.trigger('click')
      await flushPromises()
      expect(mocks.route.query['view']).toBe('list')
      expect(wrapper.find('.next-index-browser').exists()).toBe(true)
    }
  )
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
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('empty')
    expectCount(wrapper, edition, i18n, 0)
  })

  it('retries a failed favorites refresh from the first page while keeping old rows', async () => {
    const data = controlledData()
    data.posts.value = [post('old')]
    data.hasMore.value = true
    finishRequest(data, 'ready')
    const { wrapper, i18n } = await renderPage(edition, '/profile/favorites', data)
    expect(wrapper.find('.load-more button').exists()).toBe(true)

    data.hasMore.value = false
    finishRequest(data, 'error')
    await nextTick()
    expect(wrapper.text()).toContain('Original title old')
    expect(wrapper.find('.load-more button').exists()).toBe(false)
    expect(wrapper.get('.journal-browse-state').text()).toContain(
      i18n.global.t('journal.browse.retryHint')
    )

    mocks.load.mockImplementationOnce(async () => {
      data.posts.value = [post('new')]
      data.hasMore.value = true
      finishRequest(data, 'ready')
    })
    await wrapper.get('.browse-state-action').trigger('click')
    await flushPromises()
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(false)
    expect(wrapper.text()).toContain('Original title new')
    expect(wrapper.text()).not.toContain('Original title old')
    expect(wrapper.find('.browse-state-action').exists()).toBe(false)
    expect(wrapper.find('.load-more button').exists()).toBe(true)
  })

  it('keeps the next page available after the last loaded favorite is removed', async () => {
    const data = controlledData()
    data.posts.value = [post('last')]
    data.hasMore.value = true
    finishRequest(data, 'ready')
    const { wrapper, i18n } = await renderPage(edition, '/profile/favorites', data)

    data.posts.value = []
    await nextTick()
    expect(wrapper.text()).not.toContain(i18n.global.t('journal.states.noFavorites'))
    expect(wrapper.find('.browse-state-action').exists()).toBe(false)
    const button = wrapper.get('.load-more button')
    mocks.load.mockImplementationOnce(async () => finishRequest(data, 'error'))
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.get('.journal-browse-state').attributes('data-state')).toBe('error')
    expect(wrapper.find('.browse-state-action').exists()).toBe(false)
    expect(button.text()).toContain(i18n.global.t('common.retry'))

    mocks.load.mockImplementationOnce(async () => {
      data.hasMore.value = false
      data.posts.value = [post('next')]
      finishRequest(data, 'ready')
    })
    await button.trigger('click')
    await flushPromises()
    expect(mocks.load.mock.calls).toEqual([[true], [true]])
    expect(wrapper.text()).toContain('Original title next')
    expect(wrapper.find('.load-more button').exists()).toBe(false)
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

  it.runIf(edition === 'archive')(
    'uses one retry control for a failed home continuation',
    async () => {
      const data = controlledData()
      data.posts.value = [post('first'), post('second')]
      data.hasMore.value = true
      finishRequest(data, 'ready')
      const failure = deferred()
      const recovery = deferred()
      mocks.route.query['q'] = 'home continuation'
      mocks.load.mockImplementationOnce((more = false) => {
        beginRequest(data, more)
        return failure.promise
      })
      mocks.load.mockImplementationOnce((more = false) => {
        beginRequest(data, more)
        return recovery.promise
      })
      const { wrapper, i18n } = await renderPage(edition, '/', data)
      const button = wrapper.get<HTMLButtonElement>('.load-more button')
      await button.trigger('click')
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true)

      finishRequest(data, 'error')
      failure.complete()
      await flushPromises()
      expect(wrapper.findAll('.load-more button')).toHaveLength(1)
      expect(wrapper.find('.browse-state-action').exists()).toBe(false)
      expect(button.text()).toContain(i18n.global.t('common.retry'))

      await button.trigger('click')
      expect(mocks.load.mock.calls).toEqual([[true], [true]])
      data.hasMore.value = false
      finishRequest(data, 'ready')
      recovery.complete()
      await flushPromises()
      expect(wrapper.find('.load-more button').exists()).toBe(false)
    }
  )

  it.runIf(edition === 'archive').each(['loading', 'error'] as const)(
    'finishes home pagination while another section is %s',
    async (state) => {
      const data = controlledData()
      data.posts.value = [post('first')]
      data.hasMore.value = true
      data.resourceStates.value = { posts: 'ready', events: state, discussions: 'ready' }
      data.loading.value = state === 'loading'
      data.error.value = state === 'error' ? 'Calendar unavailable' : ''
      const request = deferred()
      mocks.load.mockImplementationOnce(() => {
        data.resourceStates.value.posts = 'loading'
        return request.promise
      })
      mocks.route.query = { q: 'home continuation', view: 'list' }
      const { wrapper, i18n } = await renderPage(edition, '/', data)
      const button = wrapper.get<HTMLButtonElement>('.load-more button')
      button.element.focus()
      await button.trigger('click')
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true)

      data.posts.value = [...data.posts.value, post('second')]
      data.hasMore.value = false
      data.resourceStates.value.posts = 'ready'
      request.complete()
      await flushPromises()

      expect(data.resourceStates.value.events).toBe(state)
      expect(wrapper.find('.load-more button').exists()).toBe(false)
      const status = wrapper.find('.browse-pagination-status')
      expect(status.exists()).toBe(true)
      expect(status.text()).toBe(i18n.global.t('common.noMoreItems'))
      expect(document.activeElement).toBe(
        wrapper.get('button.archive-result-row[data-select-post="second"]').element
      )
    }
  )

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

  it('resets an unfinished favorites search when the account changes', async () => {
    mocks.auth.user = { id: 'account-a' }
    mocks.auth.isAuthenticated = true
    mocks.route.query['q'] = 'submitted'
    const data = controlledData()
    data.posts.value = [post('saved')]
    finishRequest(data, 'ready')
    const { wrapper } = await renderPage(edition, '/profile/favorites', data)
    const input = wrapper.get<HTMLInputElement>('#explore-input')
    expect(input.element.value).toBe('submitted')
    await input.setValue('unfinished draft')

    mocks.auth.user = { id: 'account-b' }
    await nextTick()

    const refreshedInput = wrapper.get<HTMLInputElement>('#explore-input')
    expect(refreshedInput.element).not.toBe(input.element)
    expect(refreshedInput.element.value).toBe('submitted')
  })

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
      expect(wrapper.get('.browse-state-copy h2').text()).toBe(i18n.global.t('common.noResults'))
      expect(mocks.route.query).toEqual(originalQuery)
    }
  )
})
