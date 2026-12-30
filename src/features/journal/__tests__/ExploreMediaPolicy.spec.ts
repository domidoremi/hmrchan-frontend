import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import { journalKey } from '../context'
import type { JournalPost } from '../models'
import ArchiveBrowse from '../editions/ArchiveBrowse.vue'
import NextCollection from '../editions/NextCollection.vue'
import { createJournalTestI18n } from './journalTestI18n'

vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: () => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
  }),
  createVisibilityObserver: () => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
  }),
}))

const Browse = ArchiveBrowse
const gallery = '.next-gallery'
const wrappers: VueWrapper[] = []

function post(id: string, image: string | null = `/journal/${id}.webp`): JournalPost {
  return {
    id,
    title: `Record ${id}`,
    text: `Post content ${id}`,
    image,
    originalImage: null,
    author: '',
    authorId: null,
    avatar: null,
    time: '2026-11-11',
    publishedAt: '2026-11-11T12:00:00Z',
    likes: null,
    platform: 'official',
    type: image ? '写真' : '文字',
    tags: [],
  }
}

function global() {
  return {
    plugins: [createJournalTestI18n('en')],
    provide: { [journalKey as symbol]: shallowRef(null) },
    stubs: { JournalIcon: true },
  }
}

function keep(wrapper: VueWrapper): VueWrapper {
  wrappers.push(wrapper)
  return wrapper
}

function browseProps(posts: JournalPost[], options: { favorites?: boolean; layout?: string } = {}) {
  return {
    posts,
    allPosts: posts,
    savedPosts: new Set<string>(),
    favorites: false,
    query: '',
    platform: 'all',
    sort: 'latest',
    contentType: '全部',
    layout: 'grid',
    hasMore: false,
    loading: false,
    state: 'ready' as const,
    ...options,
  }
}

function renderBrowse(
  posts: JournalPost[],
  options: { favorites?: boolean; layout?: string } = {}
) {
  return keep(
    mount(Browse, {
      attachTo: document.body,
      props: browseProps(posts, options),
      global: global(),
    })
  )
}

function card(wrapper: VueWrapper, id: string, surface = gallery) {
  return wrapper.get<HTMLElement>(`${surface} [data-post="${id}"]`)
}

function image(wrapper: VueWrapper, id: string, surface = gallery) {
  return card(wrapper, id, surface).get<HTMLImageElement>('.journal-image > img')
}

function expectImage(
  wrapper: VueWrapper,
  id: string,
  loading: 'eager' | 'lazy',
  surface = gallery
) {
  expect(image(wrapper, id, surface).attributes()).toMatchObject({
    src: `/journal/${id}.webp`,
    loading,
    fetchpriority: 'auto',
  })
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('archive Explore image loading', () => {
  it('keeps only the first result eager when pagination appends more posts', async () => {
    const first = post('first')
    const second = post('second')
    const wrapper = renderBrowse([first, second])
    const firstCard = card(wrapper, first.id).element
    const firstImage = image(wrapper, first.id).element
    expectImage(wrapper, first.id, 'eager')
    expectImage(wrapper, second.id, 'lazy')

    const appended = post('next-page')
    const posts = [first, second, appended]
    await wrapper.setProps({ posts, allPosts: posts })
    await nextTick()

    expect(card(wrapper, first.id).element).toBe(firstCard)
    expect(image(wrapper, first.id).element).toBe(firstImage)
    expectImage(wrapper, first.id, 'eager')
    expectImage(wrapper, second.id, 'lazy')
    expectImage(wrapper, appended.id, 'lazy')
  })

  it('moves eagerness to the new first result after a filter or sort update', async () => {
    const first = post('first')
    const second = post('second')
    const wrapper = renderBrowse([first, second])
    const originalFirst = image(wrapper, first.id).element
    const originalSecond = image(wrapper, second.id).element
    expectImage(wrapper, first.id, 'eager')
    expectImage(wrapper, second.id, 'lazy')

    await wrapper.setProps({ posts: [second, first], sort: 'popular' })
    await nextTick()

    expect(image(wrapper, second.id).element).toBe(originalSecond)
    expect(image(wrapper, first.id).element).toBe(originalFirst)
    expectImage(wrapper, second.id, 'eager')
    expectImage(wrapper, first.id, 'lazy')
  })

  it('leaves a second result image lazy when the first result is text', () => {
    const text = post('text-first', null)
    const second = post('second')
    const wrapper = renderBrowse([text, second])

    expect(card(wrapper, text.id).find('.journal-image > img').exists()).toBe(false)
    expectImage(wrapper, second.id, 'lazy')
    expect(wrapper.find(`${gallery} .journal-image > img[loading="eager"]`).exists()).toBe(false)
  })

  it('keeps favorites lazy and updates the same images when the page mode changes', async () => {
    const posts = [post('first'), post('second')]
    const wrapper = renderBrowse(posts, { favorites: true })
    const firstImage = image(wrapper, 'first').element
    expectImage(wrapper, 'first', 'lazy')
    expectImage(wrapper, 'second', 'lazy')

    await wrapper.setProps({ favorites: false })
    expect(image(wrapper, 'first').element).toBe(firstImage)
    expectImage(wrapper, 'first', 'eager')
    expectImage(wrapper, 'second', 'lazy')

    await wrapper.setProps({ favorites: true })
    expect(image(wrapper, 'first').element).toBe(firstImage)
    expectImage(wrapper, 'first', 'lazy')
    expectImage(wrapper, 'second', 'lazy')
  })
})

describe('Next collection boundaries', () => {
  it('keeps the default gallery lazy for consumers that do not opt in', () => {
    const wrapper = keep(
      mount(NextCollection, {
        attachTo: document.body,
        props: browseProps([post('first'), post('second')]),
        global: global(),
      })
    )

    expectImage(wrapper, 'first', 'lazy', '.next-gallery')
    expectImage(wrapper, 'second', 'lazy', '.next-gallery')
    expect(wrapper.findAll('.next-gallery img[loading="eager"]')).toHaveLength(0)
  })

  it('keeps Browse list thumbnails lazy and preserves the selected preview priority', () => {
    const wrapper = renderBrowse([post('first'), post('second')], { layout: 'list' })

    expect(wrapper.find('.next-gallery').exists()).toBe(false)
    expectImage(wrapper, 'first', 'lazy', '.archive-result-list')
    expectImage(wrapper, 'second', 'lazy', '.archive-result-list')
    expect(
      wrapper
        .get<HTMLImageElement>('.archive-inspector .preview-media .journal-image > img')
        .attributes()
    ).toMatchObject({
      src: '/journal/first.webp',
      loading: 'eager',
      fetchpriority: 'high',
    })
  })
})
