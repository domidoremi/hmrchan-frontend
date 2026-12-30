import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, shallowRef, type Component } from 'vue'
import EditorialBrowse from '../editions/EditorialBrowse.vue'
import ArchiveBrowse from '../editions/ArchiveBrowse.vue'
import ArchiveHome from '../editions/ArchiveHome.vue'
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
  id: 'filter-record',
  title: 'Readable record',
  text: 'Author content remains available while filters change.',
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

function mountBrowse(component: Component) {
  const data = reactive({
    posts: [record],
    allPosts: [record],
    savedPosts: new Set<string>(),
    favorites: false,
    query: '',
    platform: 'all',
    sort: 'popular',
    contentType: '全部',
    layout: 'grid',
    hasMore: false,
    loading: false,
  })
  const reset = vi.fn()
  const change = vi.fn()
  const host = defineComponent({
    setup() {
      return () =>
        h(component, {
          ...data,
          ...(component === ArchiveHome
            ? {
                states: { posts: 'ready', events: 'ready', discussions: 'ready' },
                events: [],
                discussions: [],
                reminders: new Set<string>(),
                month: '2026-11',
              }
            : {}),
          onReset: reset,
          onChange: change,
        })
    },
  })
  const wrapper = mount(host, {
    attachTo: document.body,
    global: {
      plugins: [createJournalTestI18n('en')],
      provide: {
        [journalKey as symbol]: shallowRef(null),
      },
      stubs: {
        JournalIcon: true,
        JournalImage: true,
        HomeAtmosphere: true,
        JournalPostCard: true,
        RouterLink: { template: '<a><slot /></a>' },
      },
    },
  })
  wrappers.push(wrapper)
  return { wrapper, data, reset, change }
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
  document.body.innerHTML = ''
  localStorage.removeItem('momichan-journal:archive-density')
  vi.clearAllMocks()
})

describe.each([
  ['editorial', EditorialBrowse, '.browse-filter-row > .text-button', '#explore-input'],
  ['archive', ArchiveBrowse, '.archive-querybar > .text-button', '#explore-input'],
  ['next home', ArchiveHome, '.next-filter-selects > .text-button', '.next-searchbar input'],
] as const)('%s browse filters', (_edition, component, resetSelector, inputSelector) => {
  it('does not submit an unfinished IME candidate on Enter', async () => {
    vi.useFakeTimers()
    const { wrapper, change } = mountBrowse(component)
    const input = wrapper.get<HTMLInputElement>(inputSelector)
    const form = wrapper.get('form:has(input[type="search"])')
    await input.setValue('spring ')
    await input.trigger('compositionstart')
    input.element.value = 'spring hua'
    await input.trigger('input', { isComposing: true })
    // Chromium can dispatch change and submit before compositionend.
    await input.trigger('change')
    await form.trigger('submit')
    await vi.advanceTimersByTimeAsync(350)
    expect(change).not.toHaveBeenCalled()

    input.element.value = 'spring 花'
    await input.trigger('input', { isComposing: true })
    await input.trigger('compositionend')
    const live = component === ArchiveHome
    await vi.advanceTimersByTimeAsync(live ? 299 : 350)
    expect(change).not.toHaveBeenCalled()
    if (live) await vi.advanceTimersByTimeAsync(1)
    else await form.trigger('submit')
    expect(change).toHaveBeenCalledExactlyOnceWith('q', 'spring 花')
  })

  it('accepts a new search if focus left the IME without a compositionend event', async () => {
    const { wrapper, change } = mountBrowse(component)
    const input = wrapper.get<HTMLInputElement>(inputSelector)
    input.element.focus()
    await input.trigger('compositionstart')
    await input.trigger('change')
    input.element.blur()
    input.element.focus()
    await input.setValue('  new query  ')
    await wrapper.get('form:has(input[type="search"])').trigger('submit')
    expect(change).toHaveBeenCalledExactlyOnceWith('q', 'new query')
  })

  it('returns focus to search when resetting an empty result removes the focused action', async () => {
    const { wrapper, data, reset } = mountBrowse(component)
    data.query = 'unmatched'
    data.posts = []
    await nextTick()
    const input = wrapper.get<HTMLInputElement>(inputSelector).element
    input.scrollIntoView = vi.fn()
    const button = wrapper.get<HTMLButtonElement>('.browse-state-actions .button-outline').element
    button.focus()
    button.click()
    expect(reset).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(button)

    data.query = ''
    data.sort = 'latest'
    data.posts = [record]
    await nextTick()
    expect(button.isConnected).toBe(false)
    expect(document.activeElement).toBe(input)
  })

  it('offers reset for sorting alone and returns focus only after the reset is applied', async () => {
    const { wrapper, data, reset } = mountBrowse(component)
    const input = wrapper.get<HTMLInputElement>(inputSelector)
    await input.setValue('Unsubmitted search draft')
    const button = wrapper.get<HTMLButtonElement>(resetSelector).element
    button.focus()
    button.click()

    expect(reset).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(button)
    expect(button.isConnected).toBe(true)

    data.sort = 'latest'
    await nextTick()
    expect(button.isConnected).toBe(false)
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.get(inputSelector).element).toBe(input.element)
    expect(input.element.value).toBe('Unsubmitted search draft')
    expect(data.posts[0]?.id).toBe(record.id)
  })

  it('keeps the focus the user chose while the parent applies a delayed reset', async () => {
    const { wrapper, data } = mountBrowse(component)
    const button = wrapper.get<HTMLButtonElement>(resetSelector).element
    button.focus()
    button.click()
    const input = wrapper.get<HTMLInputElement>(inputSelector).element
    input.focus()

    data.sort = 'latest'
    await nextTick()
    expect(document.activeElement).toBe(input)
  })

  it('does not reclaim focus after a different focused control is removed', async () => {
    const { wrapper, data } = mountBrowse(component)
    const button = wrapper.get<HTMLButtonElement>(resetSelector).element
    button.focus()
    button.click()
    const outside = document.createElement('button')
    outside.textContent = 'Another task'
    document.body.append(outside)
    outside.focus()
    outside.remove()
    expect(document.activeElement).toBe(document.body)

    data.sort = 'latest'
    await nextTick()
    expect(document.activeElement).toBe(document.body)
  })

  it('preserves an intentional blur while a reset is pending', async () => {
    const { wrapper, data } = mountBrowse(component)
    const button = wrapper.get<HTMLButtonElement>(resetSelector).element
    button.focus()
    button.click()
    button.blur()

    data.sort = 'latest'
    await nextTick()
    expect(button.isConnected).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })

  it('does not move focus when activation did not focus the reset button', async () => {
    const { wrapper, data, reset } = mountBrowse(component)
    const button = wrapper.get<HTMLButtonElement>(resetSelector).element
    button.click()

    data.sort = 'latest'
    await nextTick()
    expect(reset).toHaveBeenCalledOnce()
    expect(button.isConnected).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })
})

describe.each([
  ['editorial', EditorialBrowse],
  ['archive', ArchiveBrowse],
] as const)('%s empty-result filter reset focus', (_edition, component) => {
  it.each([
    { name: 'reset still owns focus', moveFocus: false },
    { name: 'the user chose another control', moveFocus: true },
  ])('preserves the search draft when $name', async ({ moveFocus }) => {
    const { wrapper, data, reset, change } = mountBrowse(component)
    data.posts = []
    data.platform = 'x'
    await nextTick()
    const input = wrapper.get<HTMLInputElement>('#explore-input')
    await input.setValue('Unsubmitted search draft')
    const button = wrapper.get<HTMLButtonElement>('.journal-browse-state .button-outline').element
    button.focus()
    button.click()

    expect(reset).toHaveBeenCalledOnce()
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(button)
    const expectedFocus = moveFocus
      ? wrapper.get<HTMLSelectElement>('select').element
      : input.element
    if (moveFocus) expectedFocus.focus()

    data.platform = 'all'
    data.sort = 'latest'
    data.posts = [record]
    await nextTick()

    expect(button.isConnected).toBe(false)
    expect(document.activeElement).toBe(expectedFocus)
    expect(wrapper.get('#explore-input').element).toBe(input.element)
    expect(input.element.value).toBe('Unsubmitted search draft')
    expect(data.query).toBe('')
    expect(change).not.toHaveBeenCalled()
  })
})

describe('archive removable filter focus', () => {
  it('returns focus from a removed sort chip without submitting the search draft', async () => {
    const { wrapper, data, change, reset } = mountBrowse(ArchiveBrowse)
    const input = wrapper.get<HTMLInputElement>('#explore-input')
    await input.setValue('Keep this query unsubmitted')
    const chip = wrapper.get<HTMLButtonElement>('.active-query-summary > button').element
    chip.focus()
    chip.click()

    expect(change).toHaveBeenCalledExactlyOnceWith('sort', 'latest')
    expect(document.activeElement).toBe(chip)
    data.sort = 'latest'
    await nextTick()

    expect(chip.isConnected).toBe(false)
    expect(document.activeElement).toBe(input.element)
    expect(input.element.value).toBe('Keep this query unsubmitted')
    expect(reset).not.toHaveBeenCalled()
  })

  it('leaves a remaining chip focused when the user moves to it before the update', async () => {
    const { wrapper, data } = mountBrowse(ArchiveBrowse)
    data.platform = 'official'
    await nextTick()
    const chips = wrapper.findAll<HTMLButtonElement>('.active-query-summary > button')
    const source = chips[0]!.element
    const sort = chips[1]!.element
    sort.focus()
    sort.click()
    source.focus()

    data.sort = 'latest'
    await nextTick()
    expect(sort.isConnected).toBe(false)
    expect(source.isConnected).toBe(true)
    expect(document.activeElement).toBe(source)
  })
})

describe('home search debounce', () => {
  it('pauses the previous draft as soon as IME composition starts', async () => {
    vi.useFakeTimers()
    const { wrapper, change } = mountBrowse(ArchiveHome)
    const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
    await input.setValue('previous draft')
    await vi.advanceTimersByTimeAsync(290)
    await input.trigger('compositionstart')
    await vi.advanceTimersByTimeAsync(350)
    expect(change).not.toHaveBeenCalled()

    await input.trigger('compositionend')
    await vi.advanceTimersByTimeAsync(300)
    expect(change).toHaveBeenCalledExactlyOnceWith('q', 'previous draft')
  })

  it('cancels the queued search while preserving the draft for an explicit submission', async () => {
    vi.useFakeTimers()
    const { wrapper, data, reset, change } = mountBrowse(ArchiveHome)
    data.platform = 'official'
    data.sort = 'latest'
    await nextTick()
    const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
    await input.setValue('  Pending search draft  ')
    const button = wrapper.get<HTMLButtonElement>('.next-filter-selects > .text-button')
    button.element.focus()
    await button.trigger('click')
    data.platform = 'all'
    await nextTick()

    expect(reset).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(input.element)
    expect(input.element.value).toBe('  Pending search draft  ')
    await vi.advanceTimersByTimeAsync(350)
    expect(change).not.toHaveBeenCalled()

    await wrapper.get('form[role="search"]').trigger('submit')
    expect(change).toHaveBeenCalledExactlyOnceWith('q', 'Pending search draft')
  })

  it('debounces new input normally after resetting filters', async () => {
    vi.useFakeTimers()
    const { wrapper, data, change } = mountBrowse(ArchiveHome)
    const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
    await input.setValue('Old draft')
    await wrapper.get('.next-filter-selects > .text-button').trigger('click')
    data.sort = 'latest'
    await nextTick()
    await input.setValue('New draft')

    await vi.advanceTimersByTimeAsync(299)
    expect(change).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(change).toHaveBeenCalledExactlyOnceWith('q', 'New draft')
  })
})
