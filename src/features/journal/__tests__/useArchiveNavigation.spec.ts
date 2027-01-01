import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useArchiveNavigation } from '../editions/useArchiveNavigation'
import NextCollection from '../editions/NextCollection.vue'
import type { JournalPost } from '../models'
import { createJournalTestI18n } from './journalTestI18n'

const visibility = vi.hoisted(() => ({
  notify: undefined as ((entries: Partial<IntersectionObserverEntry>[]) => void) | undefined,
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}))
vi.mock('@/utils/modernAPIs', async () => ({
  ...(await vi.importActual<typeof import('@/utils/modernAPIs')>('@/utils/modernAPIs')),
  createVisibilityObserver: (notify: typeof visibility.notify) => {
    visibility.notify = notify
    return visibility
  },
}))
const post = (id: string): JournalPost => ({
  id,
  title: id,
  text: id,
  image: null,
  author: '',
  authorId: null,
  avatar: '',
  time: '',
  likes: null,
  platform: 'x',
  type: '文字',
  tags: [],
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})
describe('archive keyboard navigation', () => {
  it.each(['row', 'preview', 'last row', 'last preview', 'outside'])(
    'keeps focus usable after removing a selected favorite (%s)',
    async (focused) => {
      const posts = ref([post('one'), post('two')])
      const wrapper = mount(
        defineComponent({
          setup() {
            return { ...useArchiveNavigation(posts), posts }
          },
          template:
            '<div :ref="setRoot" tabindex="-1"><button v-for="post in posts" :key="post.id" :data-select-post="post.id" :tabindex="selectedId === post.id ? 0 : -1" @click="select(post.id)">{{ post.title }}</button><aside v-if="posts.length" :ref="setPreview" class="preview-actions"><button aria-pressed="true">Favorite</button></aside><button v-else class="browse-state-action">Browse</button></div>',
        }),
        { attachTo: document.body }
      )
      try {
        Element.prototype.scrollIntoView = vi.fn()
        const action = wrapper.get<HTMLButtonElement>(
          focused.endsWith('row') ? '[data-select-post="one"]' : '.preview-actions [aria-pressed]'
        ).element
        action.focus()

        posts.value = focused.startsWith('last') ? [] : [posts.value[1]!]
        const outside = document.createElement('button')
        if (focused === 'outside') {
          document.body.append(outside)
          outside.focus()
        }
        await nextTick()
        await nextTick()

        const expected =
          focused === 'outside'
            ? outside
            : focused.startsWith('last')
              ? wrapper.get('.browse-state-action').element
              : wrapper.get('[data-select-post="two"]').element
        expect(document.activeElement).toBe(expected)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('shows list controls only while their collection is on screen and its preview is not', async () => {
    const posts = [post('one')]
    const wrapper = mount(NextCollection, {
      attachTo: document.body,
      props: {
        posts,
        allPosts: posts,
        savedPosts: new Set<string>(),
        platform: 'all',
        sort: 'latest',
        layout: 'list',
      },
      global: {
        plugins: [createJournalTestI18n('en')],
        stubs: { JournalIcon: true, JournalImage: true, ArchivePreview: true },
      },
    })
    const root = wrapper.element
    const preview = wrapper.get('aside').element
    visibility.notify?.([
      { target: root, isIntersecting: false },
      { target: preview, isIntersecting: false },
    ])
    await nextTick()
    expect(wrapper.find('.archive-selection-dock').exists()).toBe(false)
    visibility.notify?.([{ target: root, isIntersecting: true }])
    await nextTick()
    expect(wrapper.get('.archive-selection-dock').text()).toContain('one')
    visibility.notify?.([{ target: preview, isIntersecting: true }])
    await nextTick()
    expect(wrapper.find('.archive-selection-dock').exists()).toBe(false)
    visibility.notify?.([
      { target: root, isIntersecting: false },
      { target: preview, isIntersecting: false },
    ])
    await nextTick()
    expect(wrapper.find('.archive-selection-dock').exists()).toBe(false)
    wrapper.unmount()
    expect(visibility.disconnect).toHaveBeenCalled()
  })

  it.each([
    ['ArrowDown', 'one', 'two'],
    ['ArrowUp', 'three', 'two'],
    ['ArrowRight', 'one', 'one'],
    ['ArrowRight', 'three', 'three'],
  ])(
    'handles %s from the focused row after wheel browsing changes the preview',
    async (key, id, selectedId) => {
      const frames: FrameRequestCallback[] = []
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) =>
        frames.push(callback)
      )
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      Element.prototype.scrollIntoView = vi.fn()
      const posts = [post('one'), post('two'), post('three')]
      const wrapper = mount(NextCollection, {
        attachTo: document.body,
        props: {
          posts,
          allPosts: posts,
          savedPosts: new Set<string>(),
          platform: 'all',
          sort: 'latest',
          layout: 'list',
        },
        global: {
          plugins: [createJournalTestI18n('en')],
          stubs: { JournalIcon: true, JournalImage: true, ArchivePreview: true },
        },
      })
      try {
        const list = wrapper.get('.archive-result-list')
        vi.spyOn(list.element, 'getBoundingClientRect').mockReturnValue({
          left: 100,
          right: 500,
          top: 200,
          bottom: 500,
        } as DOMRect)
        wrapper.findAll('.archive-result-row').forEach((row, index) => {
          vi.spyOn(row.element, 'getBoundingClientRect').mockReturnValue({
            top: 200 + index * 100,
            bottom: 300 + index * 100,
            height: 100,
          } as DOMRect)
        })
        const focused = wrapper.get<HTMLButtonElement>(`[data-select-post="${id}"]`)
        await focused.trigger('mousedown')
        focused.element.focus()
        await focused.trigger('click')
        // JSDOM treats programmatic focus as keyboard focus even after pointer input.
        const closest = focused.element.closest.bind(focused.element)
        vi.spyOn(focused.element, 'closest').mockImplementation((selector) =>
          selector.includes(':focus-visible') ? null : closest(selector)
        )
        list.element.dispatchEvent(
          new WheelEvent('wheel', { bubbles: true, clientX: 300, clientY: 350, deltaY: 120 })
        )
        window.dispatchEvent(new Event('scroll'))
        frames.splice(0).forEach((callback) => callback(0))
        await nextTick()
        const next = wrapper.get('[data-select-post="two"]')
        expect(next.attributes('aria-pressed')).toBe('true')
        expect(document.activeElement).toBe(focused.element)

        await focused.trigger('keydown', { key })
        const previewOpen = wrapper.get('aside [data-preview-open]')
        const selected = wrapper.get(`[data-select-post="${selectedId}"]`)
        expect(previewOpen.attributes('data-open')).toBe(selectedId)
        expect(document.activeElement).toBe(
          key === 'ArrowRight' ? previewOpen.element : selected.element
        )
        if (key === 'ArrowRight') {
          await previewOpen.trigger('keydown', { key: 'Escape' })
        }
        expect(document.activeElement).toBe(selected.element)
        expect(selected.attributes('aria-pressed')).toBe('true')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('moves focus with selection, opens the focused record, and returns from preview', async () => {
    const opened = vi.fn()
    const posts = ref([post('one'), post('two'), post('three')])
    const wrapper = mount(
      defineComponent({
        setup() {
          return { ...useArchiveNavigation(posts, opened), posts }
        },
        template: `<div :ref="setRoot" @keydown="keydown"><button v-for="post in posts" :key="post.id" :data-select-post="post.id" :tabindex="selectedId === post.id ? 0 : -1" @click="select(post.id)">{{ post.title }}</button><aside :ref="setPreview"><button id="preview-action">Open</button></aside></div>`,
      }),
      { attachTo: document.body }
    )
    Element.prototype.scrollIntoView = vi.fn()
    const first = wrapper.get('[data-select-post="one"]')
    ;(first.element as HTMLElement).focus()
    await first.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    expect((document.activeElement as HTMLElement).dataset['selectPost']).toBe('two')
    await wrapper.get('[data-select-post="two"]').trigger('keydown', { key: 'Enter' })
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ id: 'two' }))
    await wrapper.get('[data-select-post="two"]').trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement?.id).toBe('preview-action')
    await wrapper.get('#preview-action').trigger('keydown', { key: 'Escape' })
    expect((document.activeElement as HTMLElement).dataset['selectPost']).toBe('two')
    await wrapper.get('[data-select-post="two"]').trigger('keydown', { key: 'End' })
    expect((document.activeElement as HTMLElement).dataset['selectPost']).toBe('three')
    posts.value = [post('four')]
    await nextTick()
    expect(wrapper.get('[data-select-post="four"]').attributes('tabindex')).toBe('0')
    wrapper.unmount()
  })

  it.each([
    ['row', 'three', 'four'],
    ['preview', 'three', 'four'],
    ['preview', 'four', 'three'],
    ['outside', 'three', 'four'],
    ['filter', 'three', 'one'],
    ['reorder', 'three', 'two'],
    ['last row', 'one', ''],
    ['last preview', 'one', ''],
  ] as const)(
    'keeps the favorite list selection and focus in sync (%s, removing %s)',
    async (focused, selected, expectedId) => {
      const posts = (expectedId ? ['one', 'two', 'three', 'four'] : ['one']).map(post)
      const wrapper = mount(NextCollection, {
        attachTo: document.body,
        props: {
          posts,
          allPosts: posts,
          savedPosts: new Set(posts.map((item) => item.id)),
          platform: 'all',
          sort: 'latest',
          layout: 'list',
          favorites: true,
        },
        global: {
          plugins: [createJournalTestI18n('en')],
          stubs: { JournalIcon: true, JournalImage: true },
        },
      })
      Element.prototype.scrollIntoView = vi.fn()
      const row = `[data-select-post="${selected}"]`
      await wrapper.get(row).trigger('click')
      const action = wrapper.get<HTMLButtonElement>(
        focused.endsWith('row') ? row : '.preview-actions [aria-pressed]'
      ).element
      action.focus()

      const remaining =
        focused === 'reorder'
          ? ['two', 'one', 'four'].map(post)
          : posts.filter((item) => item.id !== selected)
      const updated = wrapper.setProps({
        posts: remaining,
        allPosts: focused === 'filter' ? posts : remaining,
      })
      const outside = document.createElement('button')
      if (focused === 'outside') {
        document.body.append(outside)
        outside.focus()
      }
      await updated
      await nextTick()

      const target = expectedId
        ? wrapper.get(`[data-select-post="${expectedId}"][aria-pressed="true"][tabindex="0"]`)
        : wrapper.get('.browse-state-action')
      const preview = wrapper.get<HTMLButtonElement>('[data-preview-open]')
      expect(preview.attributes('data-open')).toBe(expectedId || undefined)
      expect(preview.element.disabled).toBe(!expectedId)
      expect(document.activeElement).toBe(focused === 'outside' ? outside : target.element)
      wrapper.unmount()
    }
  )
})
