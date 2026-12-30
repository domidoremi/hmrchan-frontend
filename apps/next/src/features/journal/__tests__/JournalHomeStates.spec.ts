import { createJournalTestI18n } from './journalTestI18n'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ArchiveHome from '../editions/ArchiveHome.vue'
import EditorialHome from '../editions/EditorialHome.vue'
import ArchivePreview from '../editions/ArchivePreview.vue'
import type { JournalResourceStates } from '../resourceState'
import type { JournalPost } from '../models'

vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: () => null,
  createVisibilityObserver: () => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }),
}))
const props = (states: JournalResourceStates) => ({
  states,
  posts: [],
  allPosts: [],
  events: [],
  discussions: [],
  savedPosts: new Set<string>(),
  reminders: new Set<string>(),
  platform: 'all',
  sort: 'latest',
  month: '2026-11',
})
const global = {
  plugins: [createJournalTestI18n()],
  stubs: {
    RouterLink: { template: '<a><slot /></a>' },
    JournalIcon: true,
    JournalImage: true,
    HomeAtmosphere: true,
    SpatialCover: true,
    EditorialFilm: true,
    ArchiveSelectionDock: true,
  },
}

describe('editorial home current date', () => {
  let wrapper: VueWrapper | undefined
  let visibility: DocumentVisibilityState

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-31T15:59:59Z'))
    visibility = 'visible'
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => visibility === 'hidden')
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function mountHome() {
    wrapper = mount(EditorialHome, {
      props: props({ posts: 'ready', events: 'ready', discussions: 'ready' }),
      global: {
        plugins: [createJournalTestI18n('en')],
        stubs: { ...global.stubs, MotionTitle: true, EditorialContents: true },
      },
    })
    return wrapper.get('.journal-masthead > time')
  }

  it('updates the same date heading at Taipei midnight across New Year', async () => {
    const heading = mountHome()
    expect(heading.text()).toBe('DEC 31, 2026')

    await vi.advanceTimersByTimeAsync(999)
    expect(heading.text()).toBe('DEC 31, 2026')
    await vi.advanceTimersByTimeAsync(1)

    expect(heading.text()).toBe('JAN 01, 2027')
    expect(wrapper?.get('.journal-masthead > time').element).toBe(heading.element)
  })

  it('refreshes the date heading when the page becomes visible after a hidden rollover', async () => {
    const heading = mountHome()
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(heading.text()).toBe('DEC 31, 2026')

    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()

    expect(heading.text()).toBe('JAN 01, 2027')
    expect(wrapper?.get('.journal-masthead > time').element).toBe(heading.element)
  })
})

describe.each([
  ['archive', ArchiveHome],
  ['editorial', EditorialHome],
] as const)('%s home resource states', (_, component) => {
  it('does not announce empty records while requests are pending', () => {
    const wrapper = mount(component, {
      props: props({ posts: 'loading', events: 'loading', discussions: 'loading' }),
      global,
    })
    expect(wrapper.text()).not.toMatch(/暂无|0 条动态/)
    expect(wrapper.text()).toContain('正在加载日程')
    expect(wrapper.text()).toContain('正在加载讨论')
    expect(wrapper.find('.home-resource-state button').exists()).toBe(false)
    expect(wrapper.find('.journal-browse-state[data-state="empty"]').exists()).toBe(false)
    expect(
      wrapper.findAll('.next-collection-heading .meta-count').map((node) => node.text())
    ).toEqual(component === ArchiveHome ? ['—'] : [])
    wrapper.unmount()
  })
  it('shows independent errors, loading, and genuine empty results', async () => {
    const wrapper = mount(component, {
      props: props({ posts: 'ready', events: 'loading', discussions: 'error' }),
      global,
    })
    expect(
      wrapper.findAll('.journal-browse-state').map((node) => node.attributes('data-state'))
    ).toEqual(component === ArchiveHome ? ['empty'] : [])
    expect(wrapper.text()).toContain(
      component === ArchiveHome ? global.plugins[0]!.global.t('common.noResults') : '暂无动态'
    )
    expect(wrapper.text()).toContain('正在加载日程')
    expect(wrapper.text()).toContain('讨论暂时无法加载')
    expect(wrapper.text()).not.toContain('暂无讨论')
    await wrapper.get('button[aria-label="重新加载讨论"]').trigger('click')
    expect(wrapper.emitted('retry')).toEqual([['discussions']])
    await wrapper.setProps({ states: { posts: 'ready', events: 'ready', discussions: 'ready' } })
    expect(wrapper.text()).toContain('本月暂无日程')
    expect(wrapper.text()).toContain('暂无讨论')
    wrapper.unmount()
  })
  it('does not take focus back after the user leaves a pending discussion retry', async () => {
    const states = { posts: 'ready', events: 'error', discussions: 'error' } as const
    const wrapper = mount(component, { attachTo: document.body, props: props(states), global })
    try {
      const retry = wrapper.get<HTMLButtonElement>('button[aria-label="重新加载讨论"]')
      retry.element.focus()
      retry.element.click()
      await wrapper.setProps({ states: { ...states, discussions: 'loading' } })
      expect(document.activeElement).toBe(retry.element)
      await retry.trigger('click')
      expect(wrapper.emitted('retry')).toEqual([['discussions']])
      const other = wrapper.get<HTMLButtonElement>('button[aria-label="重新加载日程"]')
      other.element.focus()
      await wrapper.setProps({ states: { ...states, discussions: 'ready' } })
      expect(document.activeElement).toBe(other.element)
      expect(wrapper.text()).toContain('暂无讨论')
    } finally {
      wrapper.unmount()
    }
  })
})

it('offers search adjustment and the full collection when the home feed is empty', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/', '/explore', '/authors', '/schedule', '/community'].map((path) => ({
      path,
      component: { template: '<div />' },
    })),
  })
  await router.push('/')
  const wrapper = mount(ArchiveHome, {
    attachTo: document.body,
    props: props({ posts: 'ready', events: 'ready', discussions: 'ready' }),
    global: {
      plugins: [...global.plugins, router],
      stubs: { ...global.stubs, RouterLink: false },
    },
  })
  try {
    await wrapper.get('.browse-state-action').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('input[type="search"]').element)
    expect(router.currentRoute.value.path).toBe('/')
    await wrapper.get('.idol-feed-more a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/explore')
  } finally {
    wrapper.unmount()
  }
})

it('does not submit a home search draft while the destination is still loading', async () => {
  const destination = Promise.withResolvers<void>()
  const change = vi.fn()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/',
        component: ArchiveHome,
        props: {
          ...props({ posts: 'ready', events: 'ready', discussions: 'ready' }),
          onChange: change,
        },
      },
      {
        path: '/community',
        component: async () => {
          await destination.promise
          return { template: '<div />' }
        },
      },
    ],
  })
  await router.push('/')
  const wrapper = mount(RouterView, {
    global: { ...global, plugins: [...global.plugins, router] },
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const input = wrapper.get<HTMLInputElement>('.idol-feed-search input')
    await input.setValue('leaving')
    const navigation = router.push('/community')
    await vi.advanceTimersByTimeAsync(350)
    expect(router.currentRoute.value.path).toBe('/')
    expect(input.element.value).toBe('leaving')
    expect(change).not.toHaveBeenCalled()

    destination.resolve()
    await navigation
    expect(router.currentRoute.value.path).toBe('/community')
  } finally {
    destination.resolve()
    wrapper.unmount()
    vi.useRealTimers()
  }
})

it('replaces the initial preview placeholder with the first available record', async () => {
  const wrapper = mount(ArchivePreview, { props: { saved: false, state: 'loading' }, global })
  expect(wrapper.find('.archive-loading-preview').exists()).toBe(true)
  expect(wrapper.find('.preview-empty').exists()).toBe(false)
  const post: JournalPost = {
    id: 'one',
    title: 'A post',
    text: 'A post',
    image: null,
    author: 'Author',
    authorId: null,
    avatar: '',
    time: '',
    likes: null,
    platform: 'x',
    type: '文字',
    tags: [],
  }
  await wrapper.setProps({ state: 'ready', post })
  expect(wrapper.get('[data-post="one"]').text()).toContain('A post')
  expect(wrapper.find('.archive-loading-preview').exists()).toBe(false)
  wrapper.unmount()
})

it('keeps recommendations in document flow before browsing and preserves search across states', async () => {
  const post: JournalPost = {
    id: 'photo-story',
    title: 'Live photographs',
    text: 'Live photographs',
    image: null,
    author: 'Author',
    authorId: null,
    avatar: '',
    time: '',
    likes: null,
    platform: 'x',
    type: '文字',
    tags: [],
  }
  const wrapper = mount(ArchiveHome, {
    props: {
      ...props({ posts: 'ready', events: 'ready', discussions: 'ready' }),
      posts: [post],
      allPosts: [post],
      query: '',
    },
    global,
  })
  expect(wrapper.findAll('h1')).toHaveLength(1)
  expect(wrapper.find('.editorial-contents').exists()).toBe(false)
  expect(wrapper.get('.idol-feature').element.closest('.immersive-chapter')).toBeNull()
  expect(
    wrapper
      .get('.idol-feature')
      .element.compareDocumentPosition(wrapper.get('.next-collection').element)
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  const input = wrapper.get('input[type="search"]')
  await input.setValue('live')
  await wrapper.get('form[role="search"]').trigger('submit')
  expect(wrapper.emitted('change')).toContainEqual(['q', 'live'])
  await wrapper.setProps({ query: 'live' })
  expect(wrapper.find('.idol-feature').exists()).toBe(false)
  expect(wrapper.get('input[type="search"]').element).toBe(input.element)
  expect(wrapper.findAll('h1')).toHaveLength(1)
  await wrapper.setProps({ query: '' })
  expect(wrapper.find('.idol-feature').exists()).toBe(true)
  wrapper.unmount()
})

it('populates the spotlight from the full feed when home opens with a source filter', async () => {
  const photo: JournalPost = {
    id: 'recommended-photo',
    title: 'Recommended photograph',
    text: 'Recommended photograph',
    image: '/journal/recommended.webp',
    author: 'Author',
    authorId: null,
    avatar: '',
    time: '',
    likes: null,
    platform: 'official',
    type: '图片',
    tags: [],
  }
  const matching = { ...photo, id: 'filtered-record', image: null, platform: 'x' }
  const allPosts = [photo, matching]
  const wrapper = mount(ArchiveHome, {
    props: {
      ...props({ posts: 'loading', events: 'ready', discussions: 'ready' }),
      platform: 'x',
    },
    global,
  })
  try {
    expect(wrapper.find('.idol-feature-title').exists()).toBe(false)
    await wrapper.setProps({
      states: { posts: 'ready', events: 'ready', discussions: 'ready' },
      posts: [matching],
      allPosts,
    })
    expect(wrapper.get('.idol-feature-title').text()).toBe(photo.title)
    expect(wrapper.get('.idol-story-open').attributes('data-open')).toBe(photo.id)

    await wrapper.setProps({ platform: 'all', posts: allPosts })
    expect(wrapper.get('.idol-feature-title').text()).toBe(photo.title)
    expect(wrapper.get('.idol-story-open').attributes('data-open')).toBe(photo.id)
  } finally {
    wrapper.unmount()
  }
})

it('switches reduced-motion previews without waiting for an animation frame', async () => {
  document.body.dataset['motion'] = 'reduced'
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  const post: JournalPost = {
    id: 'first',
    title: 'First photograph',
    text: 'First photograph',
    image: null,
    author: '',
    authorId: null,
    avatar: '',
    time: '',
    likes: null,
    platform: 'x',
    type: '文字',
    tags: [],
  }
  const wrapper = mount(ArchivePreview, {
    props: { post, saved: false },
    global: { ...global, stubs: { ...global.stubs, transition: false } },
  })
  try {
    await wrapper.setProps({ post: { ...post, id: 'second', title: 'Second photograph' } })
    expect(wrapper.get('.preview-face').attributes('data-post')).toBe('second')
  } finally {
    wrapper.unmount()
    frame.mockRestore()
    delete document.body.dataset['motion']
  }
})
