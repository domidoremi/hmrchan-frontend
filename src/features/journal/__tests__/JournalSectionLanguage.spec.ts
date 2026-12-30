import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import EditorialHome from '../editions/EditorialHome.vue'
import ArchiveHome from '../editions/ArchiveHome.vue'
import EditorialCommunity from '../editions/EditorialCommunity.vue'
import ArchiveCommunity from '../editions/ArchiveCommunity.vue'
import EditorialFilm from '../editions/EditorialFilm.vue'
import type { JournalPost, JournalDiscussion } from '../models'
import { createJournalTestI18n, type JournalTestLocale } from './journalTestI18n'
import { journalRouterAt } from './journalTestRouter'

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})

vi.mock('@/utils/modernAPIs', async () => ({
  ...(await vi.importActual<typeof import('@/utils/modernAPIs')>('@/utils/modernAPIs')),
  createVisibilityObserver: () => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
  }),
}))

const wrappers: VueWrapper[] = []
const languages: JournalTestLocale[] = ['en', 'ja', 'zh-CN', 'zh-TW']
const post: JournalPost = {
  id: 'post-one',
  title: '作者原標題「夏」',
  text: '作者原文\nSecond line',
  image: null,
  author: '作者そのまま',
  authorId: null,
  avatar: '',
  time: '作者指定時刻',
  likes: null,
  platform: 'x',
  type: '文字',
  tags: [],
  publishedAt: '2026-11-08T20:30:00Z',
}
const discussion: JournalDiscussion = {
  id: 'discussion-one',
  title: '作者の話題',
  text: 'Original discussion body',
  author: '作者の名前',
  avatar: 'A',
  category: '提问',
  tone: 'purple',
  time: '2026-11-14',
  replies: 4,
  pinned: true,
}
const stubs = {
  JournalIcon: true,
  JournalImage: true,
  HomeAtmosphere: true,
  JournalResourceState: true,
  SpatialCover: true,
  EditorialContents: true,
  EditorialFilm: true,
  JournalPostCard: true,
  JournalEventCard: true,
  ArchivePreview: true,
  ArchiveNavigationHint: true,
  ArchiveSelectionDock: true,
}
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
})

describe.each([
  ['Journal', EditorialHome],
  ['Archive', ArchiveHome],
] as const)('%s home language', (_, component) => {
  it('updates the interface in four languages while retaining the focused source and author records', async () => {
    const i18n = createJournalTestI18n('en')
    const router = await journalRouterAt('/')
    const wrapper = mount(component, {
      attachTo: document.body,
      props: {
        states: { posts: 'ready', events: 'ready', discussions: 'ready' },
        posts: [post],
        allPosts: [post],
        events: [],
        discussions: [discussion],
        savedPosts: new Set<string>(),
        reminders: new Set<string>(),
        platform: 'all',
        sort: 'latest',
        month: '2026-11',
      },
      global: { plugins: [i18n, router], stubs },
    })
    wrappers.push(wrapper)
    const source = wrapper.get<HTMLButtonElement>(
      component === EditorialHome ? '.editorial-source-bar button' : '.stream-tabs button'
    )
    source.element.focus()
    for (const language of languages) {
      i18n.global.locale.value = language
      await nextTick()
      expect(document.activeElement).toBe(source.element)
      expect(source.text()).toBe(
        i18n.global.t(component === EditorialHome ? 'common.all' : 'journal.home.allSources')
      )
      expect(wrapper.text()).toContain(i18n.global.t('journal.home.allPosts'))
      expect(wrapper.text()).toContain(i18n.global.t('journal.community.question'))
      expect(wrapper.text()).toContain(discussion.title)
      expect(wrapper.text()).toContain(discussion.author)
      expect(wrapper.emitted('platform')).toBeUndefined()
    }
  })
})

it.each(['midnight', 'visibilitychange', 'pageshow'] as const)(
  'refreshes the home masthead date after %s while preserving focus and the displayed event month',
  async (trigger) => {
    const router = await journalRouterAt('/')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:59:59.000Z'))
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    let wrapper: VueWrapper | undefined
    try {
      wrapper = mount(EditorialHome, {
        attachTo: document.body,
        props: {
          states: { posts: 'ready', events: 'ready', discussions: 'ready' },
          posts: [post],
          allPosts: [post],
          events: [],
          discussions: [],
          savedPosts: new Set<string>(),
          reminders: new Set<string>(),
          platform: 'all',
          sort: 'latest',
          month: '2026-11',
        },
        global: {
          plugins: [createJournalTestI18n('en'), router],
          stubs: {
            ...stubs,
            ImmersiveChapter: { template: '<section><slot /></section>' },
            EditorialReadingAside: true,
            HomeContentsMenu: true,
            MotionTitle: true,
          },
        },
      })
      const date = wrapper.get('.journal-masthead time')
      const source = wrapper.get<HTMLButtonElement>('.editorial-source-bar button')
      source.element.focus()
      expect(date.text()).toBe('NOV 30, 2026')
      if (trigger === 'midnight') {
        await vi.advanceTimersByTimeAsync(1000)
      } else {
        if (trigger === 'visibilitychange') {
          visibility.mockReturnValue('hidden')
          document.dispatchEvent(new Event('visibilitychange'))
        }
        vi.setSystemTime(new Date('2026-12-01T16:00:00.000Z'))
        visibility.mockReturnValue('visible')
        ;(trigger === 'visibilitychange' ? document : window).dispatchEvent(new Event(trigger))
      }
      await nextTick()
      expect(date.text()).toBe(trigger === 'midnight' ? 'DEC 01, 2026' : 'DEC 02, 2026')
      expect(wrapper.get('.journal-masthead time').element).toBe(date.element)
      expect(document.activeElement).toBe(source.element)
      expect(wrapper.get('.month-poster small').text()).toBe('2026')
      expect(wrapper.get('.month-poster b').text()).toBe('11')
      expect(wrapper.get('.month-poster span').text()).toBe('NOVEMBER')
      expect(wrapper.emitted('platform')).toBeUndefined()
      expect(wrapper.emitted('sort')).toBeUndefined()
      expect(router.currentRoute.value.fullPath).toBe('/')
    } finally {
      wrapper?.unmount()
      visibility.mockRestore()
      vi.useRealTimers()
    }
  }
)

async function mountArchiveHome() {
  const i18n = createJournalTestI18n('en')
  const router = await journalRouterAt('/')
  const wrapper = mount(ArchiveHome, {
    attachTo: document.body,
    props: {
      states: { posts: 'ready', events: 'ready', discussions: 'ready' },
      posts: [post, { ...post, id: 'post-two', title: 'Second original title' }],
      allPosts: [post],
      events: [],
      discussions: [],
      savedPosts: new Set<string>(),
      reminders: new Set<string>(),
      platform: 'all',
      sort: 'latest',
      month: '2026-11',
    },
    global: { plugins: [i18n, router], stubs },
  })
  wrappers.push(wrapper)
  return { wrapper, i18n, router }
}

it('waits for Archive home IME confirmation before debouncing the final query', async () => {
  const { wrapper } = await mountArchiveHome()
  const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
  vi.useFakeTimers()
  try {
    await input.setValue('夏')
    vi.advanceTimersByTime(100)
    await input.trigger('compositionstart')
    vi.advanceTimersByTime(350)
    expect(wrapper.emitted('change')).toBeUndefined()

    input.element.value = '夏まつ'
    input.element.dispatchEvent(new InputEvent('input', { isComposing: true }))
    await wrapper.setProps({ states: { posts: 'loading', events: 'ready', discussions: 'ready' } })
    expect(wrapper.get('.next-searchbar input').element).toBe(input.element)
    expect(input.element.value).toBe('夏まつ')
    vi.advanceTimersByTime(350)
    await wrapper.get('.next-searchbar').trigger('submit')
    expect(wrapper.emitted('change')).toBeUndefined()

    input.element.value = '夏祭り'
    await input.trigger('compositionend')
    await input.trigger('input')
    vi.advanceTimersByTime(299)
    expect(wrapper.emitted('change')).toBeUndefined()
    vi.advanceTimersByTime(301)
    expect(wrapper.emitted('change')).toEqual([['q', '夏祭り']])
  } finally {
    vi.useRealTimers()
  }
})

it('keeps Archive home form submission paused when only input reports composition', async () => {
  const { wrapper } = await mountArchiveHome()
  const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
  vi.useFakeTimers()
  try {
    input.element.value = 'hu'
    input.element.dispatchEvent(new InputEvent('input', { isComposing: true }))
    await wrapper.get('.next-searchbar').trigger('submit')
    expect(wrapper.emitted('change')).toBeUndefined()
    input.element.value = '湖'
    await input.trigger('compositionend')
    vi.advanceTimersByTime(300)
    expect(wrapper.emitted('change')).toEqual([['q', '湖']])
  } finally {
    vi.useRealTimers()
  }
})

it('submits Archive home search immediately and cancels pending queries on unmount', async () => {
  const { wrapper } = await mountArchiveHome()
  const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
  vi.useFakeTimers()
  try {
    await input.setValue('summer')
    await wrapper.get('.next-searchbar').trigger('submit')
    expect(wrapper.emitted('change')).toEqual([['q', 'summer']])
    vi.advanceTimersByTime(300)
    expect(wrapper.emitted('change')).toEqual([['q', 'summer']])
    await input.setValue('unsubmitted')
    expect(vi.getTimerCount()).toBe(1)
    wrapper.unmount()
    wrappers.splice(wrappers.indexOf(wrapper), 1)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('keeps the Archive all-posts link focused and navigable across languages', async () => {
  const { wrapper, i18n, router } = await mountArchiveHome()
  const link = wrapper.get<HTMLAnchorElement>('.next-all-posts')
  link.element.focus()
  for (const language of languages) {
    i18n.global.locale.value = language
    await nextTick()
    expect(document.activeElement).toBe(link.element)
    expect(link.text()).toContain(i18n.global.t('journal.home.allPosts'))
    expect(link.attributes('href')).toBe('/explore')
  }
  await link.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/explore')
})

it('keeps the same selected and focused Archive row when its date heading changes language', async () => {
  const { wrapper, i18n } = await mountArchiveHome()
  await wrapper.get('.next-view-toggle button:last-child').trigger('click')
  const row = wrapper.get<HTMLButtonElement>('[data-select-post="post-two"]')
  await row.trigger('click')
  row.element.focus()
  for (const language of languages) {
    i18n.global.locale.value = language
    await nextTick()
    expect(wrapper.get('[data-select-post="post-two"]').element).toBe(row.element)
    expect(document.activeElement).toBe(row.element)
    expect(row.attributes('aria-pressed')).toBe('true')
    expect(row.text()).toContain('Second original title')
  }
})

describe.each([
  ['Journal', EditorialCommunity],
  ['Archive', ArchiveCommunity],
] as const)('%s community language', (_, component) => {
  it('translates fixed categories and actions without changing the selected category or author text', async () => {
    const i18n = createJournalTestI18n('en')
    const wrapper = mount(component, {
      attachTo: document.body,
      props: {
        discussions: [discussion],
        category: '提问',
        loading: false,
        error: '',
        hasMore: true,
        loadMore: async () => undefined,
      },
      global: { plugins: [i18n], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const category = wrapper.get<HTMLButtonElement>(
      component === EditorialCommunity ? '.chips button.active' : '.forum-categories button.active'
    )
    category.element.focus()
    for (const language of languages) {
      i18n.global.locale.value = language
      await nextTick()
      expect(document.activeElement).toBe(category.element)
      expect(category.text()).toBe(i18n.global.t('journal.community.question'))
      expect(wrapper.text()).toContain(i18n.global.t('community.newDiscussion'))
      expect(wrapper.text()).toContain(i18n.global.t('journal.community.more'))
      expect(wrapper.text()).toContain(discussion.title)
      expect(wrapper.text()).toContain(discussion.text)
      expect(wrapper.emitted('category')).toBeUndefined()
    }
    await category.trigger('click')
    expect(wrapper.emitted('category')).toEqual([['提问']])
  })
})

it('updates film controls and its accessible position in place', async () => {
  const i18n = createJournalTestI18n('en')
  const wrapper = mount(EditorialFilm, {
    attachTo: document.body,
    props: { posts: [{ ...post, image: '/original.jpg' }] },
    global: { plugins: [i18n], stubs: { JournalIcon: true, JournalImage: true } },
  })
  wrappers.push(wrapper)
  const track = wrapper.get<HTMLDivElement>('.film-track')
  track.element.focus()
  for (const language of languages) {
    i18n.global.locale.value = language
    await nextTick()
    expect(document.activeElement).toBe(track.element)
    expect(track.attributes('aria-label')).toBe(i18n.global.t('journal.film.region'))
    expect(wrapper.get('input[type="range"]').attributes('aria-valuetext')).toBe(
      i18n.global.t('journal.film.position', { index: 1, total: 1 })
    )
    expect(wrapper.text()).toContain(post.title)
    expect(wrapper.text()).toContain(post.author)
  }
})
