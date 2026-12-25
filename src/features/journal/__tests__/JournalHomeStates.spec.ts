import { createJournalTestI18n } from './journalTestI18n'
import { mount } from '@vue/test-utils'
import { nextTick, toRaw } from 'vue'
import { routerKey } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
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
  provide: { [routerKey]: { push: vi.fn() } },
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
    expect(wrapper.emitted('retry')).toHaveLength(1)
    await wrapper.setProps({ states: { posts: 'ready', events: 'ready', discussions: 'ready' } })
    expect(wrapper.text()).toContain('本月暂无日程')
    expect(wrapper.text()).toContain('暂无讨论')
    wrapper.unmount()
  })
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

it('keeps a leaving preview favorite action attached to its displayed record', async () => {
  const previousMotion = document.body.dataset['motion']
  document.body.dataset['motion'] = 'full'
  const frames: FrameRequestCallback[] = []
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback)
    return frames.length
  })
  const first: JournalPost = {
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
  const second = { ...first, id: 'second', title: 'Second photograph' }
  const wrapper = mount(ArchivePreview, {
    props: { post: first, saved: false },
    global: { ...global, stubs: { ...global.stubs, transition: false } },
  })
  try {
    const firstSave = wrapper.get('.preview-actions button:nth-child(2)')
    await firstSave.trigger('click')
    expect(toRaw(wrapper.emitted('save')?.[0]?.[0])).toBe(first)

    await wrapper.setProps({ post: second, saved: true })
    const leaving = wrapper.get('.preview-face')
    expect(leaving.attributes('data-post')).toBe(first.id)
    expect(leaving.classes()).toContain('archive-preview-leave-active')
    expect(firstSave.attributes('aria-pressed')).toBe('false')
    await firstSave.trigger('click')
    expect(toRaw(wrapper.emitted('save')?.[1]?.[0])).toBe(first)

    frames.shift()?.(0)
    frames.shift()?.(16)
    await nextTick()
    expect(wrapper.get('.preview-face').attributes('data-post')).toBe(second.id)
    const secondSave = wrapper.get('.preview-actions button:nth-child(2)')
    expect(secondSave.attributes('aria-pressed')).toBe('true')
    await secondSave.trigger('click')
    expect(toRaw(wrapper.emitted('save')?.[2]?.[0])).toBe(second)
  } finally {
    wrapper.unmount()
    frame.mockRestore()
    if (previousMotion === undefined) delete document.body.dataset['motion']
    else document.body.dataset['motion'] = previousMotion
  }
})
