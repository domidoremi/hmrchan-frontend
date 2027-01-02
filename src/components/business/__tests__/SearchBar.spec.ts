import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick, shallowReactive } from 'vue'
import SearchBar from '../SearchBar.vue'

const push = vi.fn()
const route = shallowReactive({ query: {} as Record<string, unknown> })
const getSuggestions = vi.fn()
const toastError = vi.fn()
const searchBarSource = readFileSync(
  resolve(process.cwd(), 'src/components/business/SearchBar.vue'),
  'utf8'
)

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push }),
  useRoute: () => route,
}))

vi.mock('@/api/searchService', () => ({
  searchService: {
    getSuggestions: (...args: unknown[]) => getSuggestions(...args),
  },
}))

vi.mock('@/stores/toast', () => ({ useToastStore: () => ({ error: toastError }) }))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      toast: { actionFailed: 'Please try again.' },
      common: {
        search: 'Search',
        clear: 'Clear',
      },
      search: {
        placeholder: 'Search',
        history: 'History',
        clearHistory: 'Clear history',
        suggestions: 'Suggestions',
        tab: { posts: 'Posts', authors: 'Authors' },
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
    toastError.mockReset()
    route.query = {}
    getSuggestions.mockResolvedValue([{ text: 'editorial', type: 'post', label: 'editorial' }])
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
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

  function renderSearchBar(history: string[] = [], attachToDocument = false) {
    return renderStoredSearchBar(
      history.map((term) => ({ term, timestamp: Date.now() })),
      attachToDocument
    )
  }

  function renderStoredSearchBar(records: unknown[], attachToDocument = false) {
    localStorage.setItem('search_history', JSON.stringify(records))
    return mount(SearchBar, {
      ...(attachToDocument ? { attachTo: document.body } : {}),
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
      expect(wrapper.get('[role="status"]').text()).toBe('History five (5/5)')
      expect(input.element.value).toBe('')
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.get('.dropdown-item.selected').text()).toBe('one')
      expect(wrapper.get('[role="status"]').text()).toBe('History one (1/5)')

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
      expect(wrapper.get('[role="status"]').text()).toBe('Post editorial (1/1)')
      expect(input.element.value).toBe('edi')
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'editorial', tab: 'posts' },
      })
    } finally {
      wrapper.unmount()
    }
  })

  it('displays, announces and submits the label when the suggestion text is blank', async () => {
    getSuggestions.mockResolvedValueOnce([
      { type: 'post', id: '1', label: 'Ocean', text: 'Ocean' },
      { type: 'author', id: '1', label: ' Ocean ', text: '  ' },
    ])
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.setValue('oc')
      await vi.advanceTimersByTimeAsync(300)

      expect(wrapper.findAll('.dropdown-item .item-text').map((item) => item.text())).toEqual([
        'Ocean',
        'Ocean',
      ])
      await input.trigger('keydown', { key: 'ArrowUp' })
      expect(wrapper.get('[role="status"]').text()).toBe('Author Ocean (2/2)')
      await wrapper.get('.dropdown-item.selected').trigger('click')
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'Ocean', tab: 'authors' },
      })
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    ['loaded', 50],
    ['pending', 50],
    ['loaded', 200],
    ['pending', 200],
  ] as const)(
    'discards %s suggestions when the route replaces the query %i ms after blur',
    async (state, delay) => {
      const request = Promise.withResolvers<unknown>()
      if (state === 'pending') getSuggestions.mockReturnValueOnce(request.promise)
      const wrapper = renderSearchBar()
      try {
        const input = wrapper.get<HTMLInputElement>('input')
        await input.trigger('focus')
        await input.setValue('edi')
        await vi.advanceTimersByTimeAsync(300)
        expect(wrapper.find('.search-dropdown').exists()).toBe(true)
        await input.trigger('blur')
        await vi.advanceTimersByTimeAsync(delay)

        route.query = { q: 'new term' }
        await nextTick()
        expect(input.element.value).toBe('new term')
        expect(getSuggestions.mock.calls[0]?.[1].signal.aborted).toBe(state === 'pending')
        request.resolve([{ id: '1', type: 'post', label: 'editorial' }])
        await flushPromises()
        await input.trigger('focus')
        expect(wrapper.find('.search-dropdown').exists()).toBe(false)
        expect(getSuggestions).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['debouncing', 'requesting'])(
    'stops %s suggestions while cached and restores the route query on return',
    async (phase) => {
      const request = Promise.withResolvers<unknown>()
      getSuggestions.mockReturnValueOnce(request.promise)
      route.query = { q: 'original' }
      const wrapper = mount(
        {
          components: { SearchBar },
          data: () => ({ visible: true }),
          template: '<KeepAlive><SearchBar v-if="visible" /></KeepAlive>',
        },
        { global: { plugins: [i18n], stubs: { AnimatedIcon: true } } }
      )
      try {
        const input = wrapper.get<HTMLInputElement>('input')
        await input.trigger('focus')
        await input.setValue('unfinished')
        await vi.advanceTimersByTimeAsync(phase === 'debouncing' ? 100 : 300)
        await wrapper.setData({ visible: false })
        await vi.advanceTimersByTimeAsync(300)
        expect(getSuggestions.mock.calls.map(([, config]) => config.signal.aborted)).toEqual(
          phase === 'debouncing' ? [] : [true]
        )

        request.resolve([{ type: 'post', label: 'outdated' }])
        await flushPromises()
        await wrapper.setData({ visible: true })
        expect(wrapper.get('input').element).toBe(input.element)
        expect(input.element.value).toBe('original')
        expect(wrapper.get('.search-bar').classes()).not.toContain('focused')
        await input.trigger('focus')
        expect(wrapper.find('.search-dropdown').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['history', 'suggestion'])(
    'retains a selected %s type for retry, but not after editing',
    async (source) => {
      route.query = { tab: 'posts' }
      getSuggestions.mockResolvedValue([{ type: 'author', id: '1', label: 'Ocean' }])
      push.mockRejectedValue(new Error('Navigation failed'))
      const wrapper = renderSearchBar()
      try {
        await wrapper.setProps({ accountHistory: [{ term: 'Ocean', tab: 'authors' }] })
        const input = wrapper.get('input')
        await input.trigger('focus')
        if (source === 'suggestion') {
          await input.setValue('Oc')
          await vi.advanceTimersByTimeAsync(300)
        }
        await wrapper.get('.dropdown-item').trigger('click')
        await flushPromises()
        await input.trigger('keydown', { key: 'Enter' })
        await flushPromises()
        const destination = { name: 'search', query: { q: 'Ocean', tab: 'authors' } }
        expect(push).toHaveBeenCalledTimes(2)
        expect(push).toHaveBeenNthCalledWith(1, destination)
        expect(push).toHaveBeenNthCalledWith(2, destination)
        await input.setValue('Wave')
        await wrapper.get('.search-submit-btn').trigger('click')
        expect(push).toHaveBeenLastCalledWith({
          name: 'search',
          query: { q: 'Wave', tab: 'posts' },
        })
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps the selected author on repeated Enter while opening a guest history item', async () => {
    const navigation = Promise.withResolvers<void>()
    push.mockReturnValueOnce(navigation.promise)
    const item = { term: 'Ocean', tab: 'authors', timestamp: Date.now() }
    const wrapper = renderStoredSearchBar([item])
    try {
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.trigger('keydown', { key: 'ArrowDown' })
      await input.trigger('keydown', { key: 'Enter' })
      await input.trigger('keydown', { key: 'Enter', repeat: true })
      await flushPromises()

      const destination = { name: 'search', query: { q: 'Ocean', tab: 'authors' } }
      expect(push).toHaveBeenNthCalledWith(1, destination)
      expect(push).toHaveBeenLastCalledWith(destination)
      expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([item])

      await input.trigger('focus')
      await input.setValue('Wave')
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenLastCalledWith({ name: 'search', query: { q: 'Wave' } })
    } finally {
      navigation.resolve()
      wrapper.unmount()
    }
  })

  it('preserves edits made while a submitted search is navigating', async () => {
    const navigation = Promise.withResolvers<void>()
    push.mockReturnValueOnce(navigation.promise)
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.setValue('first query')
      await input.trigger('keydown', { key: 'Enter' })

      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'first query' },
      })

      await input.setValue('new query')
      route.query = { q: 'first query' }
      navigation.resolve()
      await navigation.promise
      await nextTick()

      expect(input.element.value).toBe('new query')
      expect(wrapper.find('.search-dropdown').exists()).toBe(true)
      await vi.advanceTimersByTimeAsync(300)
      expect(getSuggestions).toHaveBeenCalledExactlyOnceWith(
        'new query',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['aborted', 'cancelled'])(
    'preserves an %s search until retry succeeds',
    async (reason) => {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/search', name: 'search', component: SearchBar }],
      })
      await router.push('/search')
      const guard = Promise.withResolvers<boolean>()
      const removeGuard = router.beforeEach(() => guard.promise)
      push.mockImplementation(router.push)
      const wrapper = renderSearchBar()
      try {
        const input = wrapper.get<HTMLInputElement>('input')
        await input.trigger('focus')
        await input.setValue('editorial')
        await input.trigger('keydown', { key: 'Enter' })
        await flushPromises()
        removeGuard()
        if (reason === 'cancelled') await router.push('/search')
        guard.resolve(reason === 'cancelled')
        await flushPromises()

        expect(router.currentRoute.value.fullPath).toBe('/search')
        expect(input.element.value).toBe('editorial')
        expect(wrapper.find('.search-dropdown').exists()).toBe(false)
        expect(toastError).not.toHaveBeenCalled()

        await input.trigger('keydown', { key: 'Enter' })
        await flushPromises()
        expect(router.currentRoute.value.query['q']).toBe('editorial')
        expect(input.element.value).toBe('')

        await input.trigger('focus')
        await input.setValue('editorial')
        await input.trigger('keydown', { key: 'Enter' })
        await flushPromises()
        expect(input.element.value).toBe('')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('stops loading and lets the user retry when a search guard throws', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/search', name: 'search', component: SearchBar }],
    })
    await router.push('/search')
    const onError = vi.fn()
    router.onError(onError)
    const removeGuard = router.beforeEach(() => {
      throw new Error('Navigation failed')
    })
    push.mockImplementation(router.push)
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.setValue('editorial')
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(onError).toHaveBeenCalledOnce()
      expect(input.element.value).toBe('editorial')
      expect(wrapper.find('.search-dropdown').exists()).toBe(false)
      expect(toastError).toHaveBeenCalledExactlyOnceWith('Please try again.', undefined, {
        title: 'Search',
      })

      removeGuard()
      await wrapper.get('.search-submit-btn').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.query['q']).toBe('editorial')
      expect(input.element.value).toBe('')
    } finally {
      wrapper.unmount()
    }
  })

  it('ignores a rejected submission after the user starts a new search', async () => {
    const navigation = Promise.withResolvers<void>()
    push.mockReturnValueOnce(navigation.promise)
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.setValue('first query')
      await wrapper.get('.search-submit-btn').trigger('click')
      await input.setValue('edi')
      await vi.advanceTimersByTimeAsync(300)
      await input.trigger('keydown', { key: 'ArrowDown' })

      navigation.reject(new Error('Previous navigation failed'))
      await flushPromises()
      expect(input.element.value).toBe('edi')
      expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe('editorial')
      expect(toastError).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('waits for the latest submission of the same query before closing', async () => {
    const older = Promise.withResolvers<void>()
    const latest = Promise.withResolvers<void>()
    push.mockReturnValueOnce(older.promise).mockReturnValueOnce(latest.promise)
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.setValue('same query')
      await input.trigger('keydown', { key: 'Enter' })
      await input.trigger('keydown', { key: 'Enter' })

      older.resolve()
      await older.promise
      await nextTick()
      expect(input.element.value).toBe('same query')
      expect(wrapper.find('.search-dropdown').exists()).toBe(true)

      latest.resolve()
      await latest.promise
      await nextTick()
      expect(input.element.value).toBe('')
      expect(wrapper.find('.search-dropdown').exists()).toBe(false)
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
      expect(wrapper.get('[role="status"]').text()).toBe('')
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
    { key: 'ArrowDown', shiftKey: true },
    { key: 'ArrowUp', ctrlKey: true },
    { key: 'ArrowDown', altKey: true },
    { key: 'ArrowUp', metaKey: true },
    { key: 'Enter', ctrlKey: true },
    { key: 'Escape', shiftKey: true },
    { key: 'ArrowDown', prevented: true },
    { key: 'Enter', prevented: true },
    { key: 'Escape', prevented: true },
  ])('preserves the selected suggestion for an owned or modified key (%j)', async (shortcut) => {
    const wrapper = renderSearchBar(['one', 'two'])
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      await input.trigger('focus')
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe('one')
      const keydown = new KeyboardEvent('keydown', { ...shortcut, bubbles: true, cancelable: true })
      const prevented = 'prevented' in shortcut
      if (prevented) keydown.preventDefault()
      input.element.dispatchEvent(keydown)
      await nextTick()

      expect(keydown.defaultPrevented).toBe(prevented)
      expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe('one')
      expect(input.element.value).toBe('')
      expect(push).not.toHaveBeenCalled()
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

  it('still searches and clears in-memory history when storage access is denied', async () => {
    const storage = vi.spyOn(window, 'localStorage', 'get')
    const wrapper = renderSearchBar()
    try {
      storage.mockImplementation(() => {
        throw new DOMException('Storage denied', 'SecurityError')
      })
      await wrapper.get('input').setValue('offline search')
      await wrapper.get('input').trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'offline search' },
      })
      await wrapper.get('input').trigger('focus')
      expect(wrapper.get('.dropdown-item .item-text').text()).toBe('offline search')
      await wrapper.get('.clear-history-btn').trigger('click')
      expect(wrapper.find('.dropdown-item').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('mounts and accepts input when the browser denies storage from the start', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const wrapper = mount(SearchBar, {
      global: {
        plugins: [i18n],
        stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
      },
    })
    try {
      await wrapper.get('input').setValue('new search')
      expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('new search')
    } finally {
      wrapper.unmount()
    }
  })

  it('recovers valid searches around damaged, expired and duplicate history entries', async () => {
    const now = Date.now()
    const first = { term: 'cats', timestamp: now - 1000 }
    const wrapper = renderStoredSearchBar([
      first,
      null,
      { term: 'expired', timestamp: now - 30 * 24 * 60 * 60 * 1000 },
      { term: 'wrong time', timestamp: String(now) },
      { term: 3, timestamp: now },
      { term: '  ', timestamp: now },
      ' cats ',
      ' dogs ',
    ])
    try {
      const input = wrapper.get('input')
      await input.trigger('focus')
      expect(wrapper.findAll('.dropdown-item .item-text').map((item) => item.text())).toEqual([
        'cats',
        'dogs',
      ])
      expect(localStorage.getItem('search_history')).toBe(
        JSON.stringify([first, { term: 'dogs', timestamp: now }])
      )
      await input.trigger('keydown', { key: 'ArrowUp' })
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'dogs' } })
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps both kinds of a guest search and reopens the selected one after reload', async () => {
    const timestamp = Date.now()
    const authors = { term: 'Ocean', timestamp, tab: 'authors' }
    const posts = { term: 'Ocean', timestamp, tab: 'posts' }
    const wrapper = renderStoredSearchBar([
      authors,
      posts,
      authors,
      { term: 'Music', timestamp, tab: ['posts'] },
    ])
    try {
      const input = wrapper.get('input')
      await input.trigger('focus')
      expect(wrapper.findAll('.dropdown-item').map((item) => item.text())).toEqual([
        'OceanAuthors',
        'OceanPosts',
        'Music',
      ])
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.get('[role="status"]').text()).toBe('History Authors Ocean (1/3)')
      await input.trigger('keydown', { key: 'ArrowDown' })
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'Ocean', tab: 'posts' },
      })
      expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([
        posts,
        authors,
        { term: 'Music', timestamp },
      ])
    } finally {
      wrapper.unmount()
    }
  })

  it('reopens untyped history from an author search without changing its category on retry', async () => {
    route.query = { q: 'Ocean', tab: 'authors' }
    const timestamp = Date.now()
    const authors = { term: 'Ocean', tab: 'authors', timestamp: timestamp - 1 }
    const plain = { term: 'Ocean', timestamp }
    push.mockRejectedValueOnce(new Error('Navigation failed'))
    const wrapper = renderStoredSearchBar([authors, plain])
    try {
      const input = wrapper.get('input')
      await input.trigger('focus')
      await wrapper.get('.clear-btn').trigger('click')
      await input.trigger('keydown', { key: 'ArrowDown' })
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.get('[role="status"]').text()).toBe('History Ocean (2/2)')
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      await wrapper.get('.search-submit-btn').trigger('click')
      await flushPromises()
      const target = { name: 'search', query: { q: 'Ocean' } }
      expect(push.mock.calls).toEqual([[target], [target]])
      expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([plain, authors])
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the explicit tab on plain submission but ignores invalid URL values', async () => {
    route.query = { q: 'before', tab: 'authors' }
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get('input')
      await input.setValue('  after  ')
      await wrapper.get('.search-submit-btn').trigger('click')
      await flushPromises()
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'after', tab: 'authors' },
      })
      expect(JSON.parse(localStorage.getItem('search_history')!)[0].tab).toBe('authors')
      route.query = { q: 'after', tab: ['authors', 'posts'] }
      await nextTick()
      await input.setValue(' plain ')
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenLastCalledWith({ name: 'search', query: { q: 'plain' } })
    } finally {
      wrapper.unmount()
    }
  })

  it('limits migrated legacy history to ten unique terms in storage', () => {
    const terms = Array.from({ length: 12 }, (_, index) => `term-${index}`)
    const wrapper = renderStoredSearchBar(['term-0', ...terms])
    try {
      const expected = terms.slice(0, 10).map((term) => ({ term, timestamp: Date.now() }))
      expect(localStorage.getItem('search_history')).toBe(JSON.stringify(expected))
    } finally {
      wrapper.unmount()
    }
  })

  it('persists new history without losing timestamps or duplicating existing entries', async () => {
    const wrapper = renderSearchBar(['previous search'])
    try {
      const previous = JSON.parse(localStorage.getItem('search_history')!)[0]
      vi.advanceTimersByTime(1000)
      await wrapper.get('input').setValue('new search')
      await wrapper.get('input').trigger('keydown', { key: 'Enter' })
      expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([
        { term: 'new search', timestamp: Date.now() },
        previous,
      ])
      await wrapper.get('input').setValue('previous search')
      await wrapper.get('input').trigger('keydown', { key: 'Enter' })
      expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([
        { term: 'previous search', timestamp: Date.now() },
        { term: 'new search', timestamp: Date.now() },
      ])
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps current history usable when persistence runs out of space', async () => {
    const wrapper = renderSearchBar(['previous search'])
    try {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Storage full', 'QuotaExceededError')
      })
      await wrapper.get('input').setValue('new search')
      await wrapper.get('input').trigger('keydown', { key: 'Enter' })
      await wrapper.get('input').trigger('focus')
      expect(wrapper.findAll('.dropdown-item .item-text').map((item) => item.text())).toEqual([
        'new search',
        'previous search',
      ])
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['clear button', 'empty input', 'escape'])(
    'fetches suggestions again for the same query after %s',
    async (reset) => {
      const wrapper = renderSearchBar()
      try {
        const input = wrapper.get('input')
        await input.trigger('focus')
        await input.setValue('editorial')
        await vi.advanceTimersByTimeAsync(300)
        expect(getSuggestions).toHaveBeenCalledOnce()

        if (reset === 'clear button') await wrapper.get('.clear-btn').trigger('click')
        else if (reset === 'empty input') await input.setValue('')
        else {
          await input.trigger('keydown', { key: 'Escape' })
          await input.trigger('focus')
        }
        await input.setValue('editorial')
        await vi.advanceTimersByTimeAsync(300)
        expect(getSuggestions).toHaveBeenCalledTimes(2)
        expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
        expect(wrapper.get('.dropdown-item .item-text').text()).toBe('editorial')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('recovers suggestions when an edit is undone within the debounce delay', async () => {
    const first = Promise.withResolvers<unknown>()
    getSuggestions.mockReturnValueOnce(first.promise)
    const wrapper = renderSearchBar()
    try {
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.setValue('edi')
      await vi.advanceTimersByTimeAsync(300)
      await input.setValue('edit')
      await vi.advanceTimersByTimeAsync(100)
      await input.setValue('edi')
      await vi.advanceTimersByTimeAsync(299)
      expect(getSuggestions).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)

      expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
      expect(getSuggestions.mock.calls.map(([keyword]) => keyword)).toEqual(['edi', 'edi'])
      first.resolve([{ text: 'obsolete', type: 'post' }])
      await flushPromises()
      expect(wrapper.get('.dropdown-item .item-text').text()).toBe('editorial')
    } finally {
      wrapper.unmount()
    }
  })

  it('submits the typed query after leaving and reopening the suggestion list', async () => {
    const wrapper = renderSearchBar([], true)
    try {
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.setValue('edi')
      await vi.advanceTimersByTimeAsync(300)
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe('editorial')

      input.element.blur()
      await vi.advanceTimersByTimeAsync(200)
      expect(wrapper.find('.search-dropdown').exists()).toBe(false)
      input.element.focus()
      await nextTick()
      expect(wrapper.get('.dropdown-item .item-text').text()).toBe('editorial')
      expect.soft(wrapper.find('.dropdown-item.selected').exists()).toBe(false)
      expect.soft(wrapper.get('[role="status"]').text()).toBe('')
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'edi' } })
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the suggestion list open when focus returns before the blur delay', async () => {
    const wrapper = renderSearchBar(['previous search'])
    try {
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.trigger('keydown', { key: 'ArrowDown' })
      await input.trigger('blur')
      await vi.advanceTimersByTimeAsync(100)
      await input.trigger('focus')
      await vi.advanceTimersByTimeAsync(200)
      expect(wrapper.get('.dropdown-item.selected').text()).toBe('previous search')
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    {
      selector: '.dropdown-item',
      navigation: [[{ name: 'search', query: { q: 'previous search' } }]],
      remainingHistory: ['previous search'],
    },
    { selector: '.clear-history-btn', navigation: [], remainingHistory: [] },
  ])(
    'keeps search history open while keyboard focus moves to $selector',
    async ({ selector, navigation, remainingHistory }) => {
      const wrapper = renderSearchBar(['previous search'], true)
      try {
        wrapper.get<HTMLInputElement>('input').element.focus()
        await nextTick()
        const control = wrapper.get<HTMLButtonElement>(selector)
        control.element.focus()
        await vi.advanceTimersByTimeAsync(300)

        expect(document.activeElement).toBe(control.element)
        expect(wrapper.find('.search-dropdown').exists()).toBe(true)
        await control.trigger('click')
        expect(push.mock.calls).toEqual(navigation)
        await wrapper.get('input').trigger('focus')
        expect(wrapper.findAll('.dropdown-item .item-text').map((item) => item.text())).toEqual(
          remainingHistory
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('closes search history when focus leaves a history button', async () => {
    const wrapper = renderSearchBar(['previous search'], true)
    try {
      wrapper.get<HTMLInputElement>('input').element.focus()
      await nextTick()
      const control = wrapper.get<HTMLButtonElement>('.dropdown-item')
      control.element.focus()
      await nextTick()
      control.element.blur()
      await vi.advanceTimersByTimeAsync(200)

      expect(wrapper.find('.search-dropdown').exists()).toBe(false)
      expect(push).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('cancels a pending suggestion debounce when the query is cleared', async () => {
    const wrapper = renderSearchBar()
    try {
      await wrapper.get('input').trigger('focus')
      await wrapper.get('input').setValue('editorial')
      await vi.advanceTimersByTimeAsync(100)
      await wrapper.get('.clear-btn').trigger('click')
      await vi.advanceTimersByTimeAsync(300)
      expect(getSuggestions).not.toHaveBeenCalled()
      expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['editorial', ' editorial '])(
    'retries a suggestion skipped after blur for %j',
    async (keyword) => {
      const wrapper = renderSearchBar()
      try {
        const input = wrapper.get<HTMLInputElement>('input')
        await input.trigger('focus')
        await input.setValue(keyword)
        await input.trigger('blur')
        await vi.advanceTimersByTimeAsync(300)

        expect(getSuggestions).not.toHaveBeenCalled()

        await input.trigger('focus')
        await flushPromises()
        expect(getSuggestions).toHaveBeenCalledExactlyOnceWith(
          'editorial',
          expect.objectContaining({ limit: 10, skipErrorToast: true })
        )
        expect(input.element.value).toBe(keyword)
        expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
        expect(wrapper.get('.dropdown-item .item-text').text()).toBe('editorial')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps the search input at a mobile-friendly tap height', () => {
    expect(searchBarSource).toContain('.search-input')
    expect(searchBarSource).toContain('min-block-size: 2.75rem')
  })
})

describe('SearchBar keyboard options', () => {
  const teardown: Array<() => void> = []
  const savedTerms = Array.from({ length: 8 }, (_, index) => `saved query ${index + 1}`)
  const options = [
    { id: 'post-1', type: 'post', label: 'Northern lights diary' },
    { id: 'author-1', type: 'author', label: 'Northern lights authors' },
  ]

  beforeEach(() => {
    vi.useFakeTimers()
    push.mockReset()
    getSuggestions.mockReset()
    getSuggestions.mockResolvedValue(options)
    route.query = {}
    localStorage.clear()
    localStorage.setItem(
      'search_history',
      JSON.stringify(savedTerms.map((term) => ({ term, timestamp: Date.now() })))
    )
  })

  afterEach(() => {
    teardown.splice(0).forEach((unmount) => unmount())
    vi.useRealTimers()
  })

  function mountBar() {
    const wrapper = mount(SearchBar, {
      attachTo: document.body,
      global: {
        plugins: [i18n],
        stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
      },
    })
    teardown.push(() => wrapper.unmount())
    return wrapper
  }

  async function showSuggestions(wrapper: ReturnType<typeof mountBar>) {
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('nor')
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(2)
    return input
  }

  it('selects visible suggestions without walking through hidden history or changing input', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)

    await input.trigger('keydown', { key: 'ArrowDown' })

    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(options[0]!.label)
    expect(input.element.value).toBe('nor')
    expect(document.activeElement).toBe(input.element)
  })

  it('wraps both arrow directions across the visible suggestions', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)

    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(options[1]!.label)
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(options[0]!.label)
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(options[1]!.label)
    expect(input.element.value).toBe('nor')
  })

  it('limits history selection to the five entries actually displayed', async () => {
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await nextTick()

    expect(wrapper.findAll('.dropdown-item')).toHaveLength(5)
    await input.trigger('keydown', { key: 'ArrowUp' })

    expect(wrapper.findAll('.dropdown-item')).toHaveLength(5)
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(savedTerms[4])
    expect(input.element.value).toBe('')
  })

  it('wraps history Down selection without hiding the popup', async () => {
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await nextTick()

    for (let index = 0; index < 6; index += 1) {
      await input.trigger('keydown', { key: 'ArrowDown' })
    }

    expect(wrapper.findAll('.dropdown-item')).toHaveLength(5)
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(savedTerms[0])
    expect(input.element.value).toBe('')
  })

  it('exposes a unique combobox list and active option while keeping focus on input', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowDown' })

    const listId = input.attributes('aria-controls')
    const activeId = input.attributes('aria-activedescendant')
    expect(input.attributes('role')).toBe('combobox')
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(document.getElementById(listId!)?.getAttribute('role')).toBe('listbox')
    expect(document.getElementById(activeId!)?.getAttribute('aria-selected')).toBe('true')
    expect(document.getElementById(activeId!)?.textContent).toContain(options[0]!.label)
    expect(
      wrapper.findAll('[role="option"]').map((option) => option.attributes('tabindex'))
    ).toEqual(['-1', '-1'])
  })

  it('confirms the highlighted suggestion with Enter and saves its actual text', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'Enter' })
    await nextTick()

    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: options[1]!.label, tab: 'authors' },
    })
    expect(JSON.parse(localStorage.getItem('search_history')!)[0]).toMatchObject({
      term: options[1]!.label,
      tab: 'authors',
    })
  })

  it('confirms a visible history entry even while the input remains empty', async () => {
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await nextTick()
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'Enter' })
    await nextTick()

    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: savedTerms[4] } })
    expect(JSON.parse(localStorage.getItem('search_history')!)[0].term).toBe(savedTerms[4])
  })

  it('keeps simultaneous search bars associated with their own listbox', async () => {
    const wrapper = mount(
      { components: { SearchBar }, template: '<SearchBar /><SearchBar />' },
      {
        global: {
          plugins: [i18n],
          stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
        },
      }
    )
    teardown.push(() => wrapper.unmount())
    const inputs = wrapper.findAll('input')
    await inputs[0]!.trigger('focus')
    await inputs[1]!.trigger('focus')

    const listIds = inputs.map((input) => input.attributes('aria-controls'))
    expect(new Set(listIds).size).toBe(2)
    expect(wrapper.findAll('[role="listbox"]').map((list) => list.attributes('id'))).toEqual(
      listIds
    )
  })

  it('submits the typed query when no option is highlighted', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'Enter' })
    await nextTick()

    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'nor' } })
  })

  it('clears the active suggestion and restores the visible history list', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowDown' })
    await wrapper.get('.clear-btn').trigger('click')
    await nextTick()

    expect(input.element.value).toBe('')
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(5)
    expect(wrapper.findAll('.dropdown-item.selected')).toHaveLength(0)
  })

  it('does not select stale options while the replacement request is loading', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.setValue('northern')
    await input.trigger('keydown', { key: 'ArrowDown' })

    expect(input.element.value).toBe('northern')
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    expect(wrapper.findAll('.dropdown-item.selected')).toHaveLength(0)
  })

  it('finishes loading when a completed query is edited and restored before the debounce', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)

    await input.setValue('nort')
    await input.setValue('nor')
    await vi.advanceTimersByTimeAsync(300)

    expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(
      options.map((item) => item.label)
    )
    expect(getSuggestions.mock.calls.map(([keyword]) => keyword)).toEqual(['nor', 'nor'])
  })

  it('restarts a cancelled query after its text is restored and ignores the old response', async () => {
    const previous = Promise.withResolvers<typeof options>()
    getSuggestions.mockReturnValueOnce(previous.promise)
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('nor')
    await vi.advanceTimersByTimeAsync(300)
    const previousSignal = getSuggestions.mock.calls[0]?.[1].signal as AbortSignal

    await input.setValue('nort')
    await input.setValue('nor')
    expect(previousSignal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(300)

    expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(
      options.map((item) => item.label)
    )

    previous.resolve([{ id: 'obsolete', type: 'post', label: 'Obsolete result' }])
    await flushPromises()
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(
      options.map((item) => item.label)
    )
    expect(getSuggestions.mock.calls.map(([keyword]) => keyword)).toEqual(['nor', 'nor'])
  })

  it('loads suggestions when a cleared query is retyped before the debounce', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)

    await wrapper.get('.clear-btn').trigger('click')
    await input.setValue('nor')
    await vi.advanceTimersByTimeAsync(300)

    expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(
      options.map((item) => item.label)
    )
  })

  it('does not navigate or select when the key belongs to IME composition', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowDown', isComposing: true })
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await nextTick()

    expect(push).not.toHaveBeenCalled()
    expect(input.element.value).toBe('nor')
    expect(wrapper.findAll('.dropdown-item.selected')).toHaveLength(0)
  })

  it('ignores the legacy IME confirmation key code when isComposing is false', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowDown', keyCode: 229 })
    await input.trigger('keydown', { key: 'Enter', keyCode: 229 })
    await input.trigger('keydown', { key: 'Escape', keyCode: 229 })

    expect(push).not.toHaveBeenCalled()
    expect(input.element.value).toBe('nor')
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(wrapper.findAll('.dropdown-item.selected')).toHaveLength(0)
  })

  it('preserves pointer selection of a suggestion', async () => {
    const wrapper = mountBar()
    await showSuggestions(wrapper)
    await wrapper.get('.dropdown-item').trigger('click')
    await nextTick()

    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: options[0]!.label, tab: 'posts' },
    })
  })

  it('clears the active descendant when Escape closes the popup', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Escape' })

    expect(input.attributes('aria-expanded')).toBe('false')
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(0)
  })
})
