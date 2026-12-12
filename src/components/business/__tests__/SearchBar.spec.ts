import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import SearchBar from '../SearchBar.vue'

const push = vi.fn()
const route = { query: {} as Record<string, unknown> }
const getSuggestions = vi.fn()
const searchBarSource = readFileSync(
  resolve(process.cwd(), 'src/components/business/SearchBar.vue'),
  'utf8'
)

vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  useRoute: () => route,
}))

vi.mock('@/api/searchService', () => ({
  searchService: {
    getSuggestions: (...args: unknown[]) => getSuggestions(...args),
  },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: {
        search: 'Search',
        clear: 'Clear',
      },
      search: {
        placeholder: 'Search',
        history: 'History',
        clearHistory: 'Clear history',
        suggestions: 'Suggestions',
        startTyping: 'Start typing',
        type: {
          post: 'Post',
          author: 'Author',
          tag: 'Tag',
        },
      },
    },
  },
})

describe('SearchBar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    push.mockReset()
    getSuggestions.mockReset()
    route.query = {}
    getSuggestions.mockResolvedValue([{ text: 'editorial', type: 'post', label: 'editorial' }])
    localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not issue a suggestion request on mount from initial sync state', async () => {
    route.query = { q: 'editorial' }

    const wrapper = mount(SearchBar, {
      global: {
        plugins: [i18n],
        stubs: {
          AnimatedIcon: { template: '<span aria-hidden="true" />' },
        },
      },
    })

    vi.advanceTimersByTime(400)
    await nextTick()
    await Promise.resolve()

    expect(getSuggestions).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('issues only one suggestion request for a single debounced input burst', async () => {
    const wrapper = mount(SearchBar, {
      global: {
        plugins: [i18n],
        stubs: {
          AnimatedIcon: { template: '<span aria-hidden="true" />' },
        },
      },
    })

    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.setValue('editorial')

    expect(getSuggestions).not.toHaveBeenCalled()

    vi.advanceTimersByTime(300)
    await nextTick()
    await Promise.resolve()

    expect(getSuggestions).toHaveBeenCalledTimes(1)
    expect(getSuggestions).toHaveBeenCalledWith(
      'editorial',
      expect.objectContaining({ limit: 10, skipErrorToast: true })
    )

    wrapper.unmount()
  })

  function renderSearchBar(history: string[] = []) {
    localStorage.setItem(
      'search_history',
      JSON.stringify(history.map((term) => ({ term, timestamp: Date.now() })))
    )
    return mount(SearchBar, {
      global: {
        plugins: [i18n],
        stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
      },
    })
  }

  it('cycles only the displayed history entries and submits the selected entry', async () => {
    const wrapper = renderSearchBar(['one', 'two', 'three', 'four', 'five', 'hidden'])
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      expect(wrapper.findAll('.dropdown-item')).toHaveLength(5)

      await input.trigger('keydown', { key: 'ArrowUp' })
      expect(wrapper.get('.dropdown-item.selected').text()).toBe('five')
      expect(input.element.value).toBe('')
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.get('.dropdown-item.selected').text()).toBe('one')

      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'one' } })
    } finally {
      wrapper.unmount()
    }
  })

  it('selects visible suggestions without navigating through hidden history', async () => {
    const wrapper = renderSearchBar(['old search'])
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.setValue('edi')
      await vi.advanceTimersByTimeAsync(300)

      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe('editorial')
      expect(input.element.value).toBe('edi')
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'editorial' } })
    } finally {
      wrapper.unmount()
    }
  })

  it('clears the selected suggestion when the query is edited', async () => {
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.setValue('edi')
      await vi.advanceTimersByTimeAsync(300)
      await input.trigger('keydown', { key: 'ArrowDown' })
      await input.setValue('another search')
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'another search' },
      })
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    { key: 'Enter', isComposing: true },
    { key: 'Enter', keyCode: 229 },
    { key: 'Escape', isComposing: true },
    { key: 'ArrowDown', isComposing: true },
    { key: 'ArrowUp', isComposing: true },
  ])('leaves $key to the input method during composition', async (event) => {
    const wrapper = renderSearchBar(['previous search'])
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.setValue('ひめ')
      const keydown = new KeyboardEvent('keydown', { ...event, bubbles: true, cancelable: true })
      input.element.dispatchEvent(keydown)
      await nextTick()
      expect(keydown.defaultPrevented).toBe(false)
      expect(push).not.toHaveBeenCalled()
      expect(input.element.value).toBe('ひめ')
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the search input at a mobile-friendly tap height', () => {
    expect(searchBarSource).toContain('.search-input')
    expect(searchBarSource).toContain('min-block-size: 2.75rem')
  })
})
