import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { routerKey } from 'vue-router'
import ArchiveBrowse from '../editions/ArchiveBrowse.vue'
import { journalKey } from '../context'
import type { JournalPost } from '../models'
import { createJournalTestI18n } from './journalTestI18n'

vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: () => null,
  createVisibilityObserver: () => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
  }),
}))

const wrappers: VueWrapper[] = []
const record: JournalPost = {
  id: 'favorite-preview-record',
  title: 'A saved preview record',
  text: 'The focused save button belongs to this leaving preview.',
  author: 'Author',
  platform: 'official',
  type: '文字',
  tags: [],
  image: null,
  authorId: null,
  avatar: '',
  time: '2026-11-12',
  likes: null,
}
const otherRecord: JournalPost = {
  ...record,
  id: 'another-preview-record',
  title: 'Another record',
}
let bodyClass: string
let motion: string | undefined

beforeEach(() => {
  bodyClass = document.body.className
  motion = document.body.dataset['motion']
  document.body.classList.add('site-body')
  document.body.dataset['motion'] = 'full'
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.clearAllTimers()
  vi.useRealTimers()
  document.body.innerHTML = ''
  document.body.className = bodyClass
  if (motion === undefined) delete document.body.dataset['motion']
  else document.body.dataset['motion'] = motion
})

async function mountList(options: { synchronous?: boolean } = {}) {
  const data = reactive({
    posts: [record, otherRecord],
    allPosts: [record, otherRecord],
    savedPosts: new Set([record.id, otherRecord.id]),
    favorites: true,
    query: '',
    platform: 'all',
    sort: 'latest',
    contentType: '全部',
    layout: 'list',
    hasMore: false,
    loading: false,
  })
  function remove(id: string) {
    data.savedPosts.delete(id)
    data.posts = data.posts.filter((post) => post.id !== id)
    data.allPosts = data.posts
  }
  const save = vi.fn<(post: JournalPost, event: MouseEvent) => void>((post) => {
    if (options.synchronous) remove(post.id)
  })
  const change = vi.fn()
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(
          'div',
          { class: 'journal-shell' },
          h(ArchiveBrowse, { ...data, onSave: save, onChange: change })
        ),
    }),
    {
      attachTo: document.body,
      global: {
        plugins: [createJournalTestI18n('en')],
        provide: {
          [journalKey as symbol]: shallowRef(null),
          [routerKey as symbol]: { push: vi.fn() },
        },
        stubs: {
          transition: false,
          JournalIcon: true,
          JournalImage: true,
          PublicAuthorAvatar: true,
        },
      },
    }
  )
  wrappers.push(wrapper)
  expect(wrapper.find('transition-stub').exists()).toBe(false)
  const input = wrapper.get<HTMLInputElement>('#explore-input')
  await input.setValue('Unsubmitted search draft')
  const face = wrapper.get<HTMLElement>('.preview-face').element
  expect(face.dataset['post']).toBe(record.id)
  // jsdom does not expand transition shorthand or CSS variables. Supply fixed,
  // nonzero longhands; the real Vue Transition still owns timing and DOM removal.
  Object.assign(face.style, {
    transitionProperty: 'opacity, transform',
    transitionDuration: '0.3s, 0.5s',
    transitionDelay: '0s, 0s',
  })
  expect(window.getComputedStyle(face).transitionDuration).toBe('0.3s, 0.5s')
  const button = wrapper.get<HTMLButtonElement>('.preview-actions button[aria-pressed]').element
  return { wrapper, data, input, face, button, save, change, remove }
}

describe('archive favorite list removal with a real preview transition', () => {
  it.each([
    { choice: 'the leaving save button retains focus', moveFocus: false },
    { choice: 'the user selects another control', moveFocus: true },
  ])('restores focus only when $choice', async ({ moveFocus }) => {
    const { wrapper, data, input, face, button, save, change } = await mountList()
    const other = wrapper.get<HTMLSelectElement>('select').element
    button.focus()
    button.click()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0]?.[0]).toBe(data.posts[0])
    expect(document.activeElement).toBe(button)
    if (moveFocus) other.focus()

    data.savedPosts.delete(record.id)
    data.posts = data.posts.filter((post) => post.id !== record.id)
    data.allPosts = data.posts
    await nextTick()
    expect(face.classList.contains('archive-preview-leave-active')).toBe(true)
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(moveFocus ? other : input.element)

    await vi.advanceTimersByTimeAsync(40)
    expect(face.classList.contains('archive-preview-leave-to')).toBe(true)
    expect(button.isConnected).toBe(true)
    await vi.advanceTimersByTimeAsync(480)
    expect(button.isConnected).toBe(true)
    await vi.advanceTimersByTimeAsync(40)
    await nextTick()

    expect(button.isConnected).toBe(false)
    expect(wrapper.get('.preview-face').attributes('data-post')).toBe(otherRecord.id)
    expect({
      tag: document.activeElement?.tagName,
      isExpected: document.activeElement === (moveFocus ? other : input.element),
    }).toEqual({ tag: moveFocus ? 'SELECT' : 'INPUT', isExpected: true })
    expect(input.element.value).toBe('Unsubmitted search draft')
    expect(change).not.toHaveBeenCalled()
  })

  it.each([
    { timing: 'another record is removed first', synchronous: false },
    { timing: 'the parent removes the record synchronously', synchronous: true },
  ])('keeps the source identity when $timing', async ({ synchronous }) => {
    const { wrapper, data, input, face, button, save, change, remove } = await mountList({
      synchronous,
    })
    const clickedPost = data.posts[0]
    button.focus()
    button.click()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0]?.[0]).toBe(clickedPost)
    expect(document.activeElement).toBe(button)

    if (!synchronous) remove(otherRecord.id)
    await nextTick()
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(synchronous ? input.element : button)
    expect(face.classList.contains('archive-preview-leave-active')).toBe(synchronous)
    if (!synchronous) remove(record.id)
    await nextTick()
    expect(face.classList.contains('archive-preview-leave-active')).toBe(true)
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(input.element)

    await vi.advanceTimersByTimeAsync(40)
    expect(face.classList.contains('archive-preview-leave-to')).toBe(true)
    expect(button.isConnected).toBe(true)
    await vi.advanceTimersByTimeAsync(520)
    await nextTick()

    expect(button.isConnected).toBe(false)
    expect(
      wrapper.findAll('.preview-face').map((preview) => preview.attributes('data-post'))
    ).toEqual(synchronous ? [otherRecord.id] : [])
    expect(document.activeElement).toBe(input.element)
    expect(input.element.value).toBe('Unsubmitted search draft')
    expect(change).not.toHaveBeenCalled()
  })
})
