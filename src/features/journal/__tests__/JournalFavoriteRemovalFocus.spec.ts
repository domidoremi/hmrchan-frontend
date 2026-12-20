import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, shallowRef, type Component } from 'vue'
import { routerKey } from 'vue-router'
import EditorialBrowse from '../editions/EditorialBrowse.vue'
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
  id: 'favorite-record',
  title: 'A saved record',
  text: 'The current record can be removed after its save event reaches the parent.',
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
const otherRecord: JournalPost = { ...record, id: 'another-record', title: 'Another saved record' }
const replacementRecord: JournalPost = {
  ...record,
  id: 'replacement-record',
  title: 'A newly saved record',
}
const searchDraft = 'Unsubmitted search draft'

async function mountBrowse(
  component: Component,
  options: { last?: boolean; favorites?: boolean } = {}
) {
  const items = options.last ? [record] : [record, otherRecord]
  const data = reactive({
    posts: items,
    allPosts: items,
    savedPosts: new Set(items.map((item) => item.id)),
    favorites: options.favorites ?? true,
    query: '',
    platform: 'all',
    sort: 'latest',
    contentType: '全部',
    layout: 'grid',
    hasMore: false,
    loading: false,
  })
  const save = vi.fn<(post: JournalPost, event: MouseEvent) => void>()
  const change = vi.fn()
  const reset = vi.fn()
  const wrapper = mount(
    defineComponent({
      setup: () => () => h(component, { ...data, onSave: save, onChange: change, onReset: reset }),
    }),
    {
      attachTo: document.body,
      global: {
        plugins: [createJournalTestI18n('en')],
        provide: {
          [journalKey as symbol]: shallowRef(null),
          [routerKey as symbol]: { push: vi.fn() },
        },
        stubs: { JournalIcon: true, JournalImage: true, PublicAuthorAvatar: true },
      },
    }
  )
  wrappers.push(wrapper)
  const input = wrapper.get<HTMLInputElement>('#explore-input')
  await input.setValue(searchDraft)
  const button = wrapper.get<HTMLButtonElement>('[data-post="favorite-record"] .post-save').element
  const nativeClick = vi.fn<(event: MouseEvent) => void>()
  button.addEventListener('click', nativeClick, { once: true })
  function activate(focused = true) {
    if (focused) button.focus()
    button.click()
    expect(nativeClick).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0]?.[0]).toBe(data.posts[0])
    expect(save.mock.calls[0]?.[1]).toBe(nativeClick.mock.calls[0]?.[0])
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(focused ? button : document.body)
  }
  function remove(id = record.id) {
    data.savedPosts.delete(id)
    data.posts = data.posts.filter((item) => item.id !== id)
    data.allPosts = data.posts
  }
  return { wrapper, data, input, button, activate, remove, change, reset }
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe.each([
  ['editorial', EditorialBrowse],
  ['archive', ArchiveBrowse],
] as const)('%s favorite grid removal focus', (_edition, component) => {
  it.each([
    { state: 'a new card fills the gap while another remains', last: false },
    { state: 'the last card is removed', last: true },
  ])('restores search focus after $state without submitting its draft', async ({ last }) => {
    const { wrapper, data, input, button, activate, remove, change, reset } = await mountBrowse(
      component,
      { last }
    )
    activate()
    await nextTick()
    expect(document.activeElement).toBe(button)
    remove()
    if (!last) {
      data.posts = [...data.posts, replacementRecord]
      data.allPosts = data.posts
      data.savedPosts.add(replacementRecord.id)
    }
    await nextTick()

    expect(button.isConnected).toBe(false)
    expect(wrapper.findAll('[data-post]').map((card) => card.attributes('data-post'))).toEqual(
      last ? [] : [otherRecord.id, replacementRecord.id]
    )
    expect({
      tag: document.activeElement?.tagName,
      isSearch: document.activeElement === input.element,
    }).toEqual({ tag: 'INPUT', isSearch: true })
    expect(input.element.value).toBe(searchDraft)
    expect(change).not.toHaveBeenCalled()
    expect(reset).not.toHaveBeenCalled()
  })

  it.each([
    'the parent keeps the item',
    'ordinary explore changes saved state',
    'another item is removed',
  ])('keeps the save control focused when %s', async (choice) => {
    const { wrapper, data, input, button, activate, remove, change } = await mountBrowse(
      component,
      { favorites: choice !== 'ordinary explore changes saved state' }
    )
    activate()
    await nextTick()
    if (choice === 'another item is removed') remove(otherRecord.id)
    else {
      if (choice === 'ordinary explore changes saved state') data.savedPosts.delete(record.id)
      data.posts = [...data.posts]
    }
    await nextTick()

    expect(wrapper.get('[data-post="favorite-record"] .post-save').element).toBe(button)
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-pressed')).toBe(
      choice === 'ordinary explore changes saved state' ? 'false' : 'true'
    )
    expect(input.element.value).toBe(searchDraft)
    expect(change).not.toHaveBeenCalled()
  })

  it.each(['another control', 'intentional blur', 'unfocused activation'])(
    'preserves user focus after %s before the parent removes the card',
    async (choice) => {
      const { wrapper, input, button, activate, remove, change } = await mountBrowse(component)
      const other = wrapper.get<HTMLSelectElement>('select').element
      activate(choice !== 'unfocused activation')
      if (choice === 'another control') other.focus()
      else if (choice === 'intentional blur') button.blur()
      await nextTick()
      remove()
      await nextTick()

      expect(button.isConnected).toBe(false)
      expect(document.activeElement).toBe(choice === 'another control' ? other : document.body)
      expect(input.element.value).toBe(searchDraft)
      expect(change).not.toHaveBeenCalled()
    }
  )
})
