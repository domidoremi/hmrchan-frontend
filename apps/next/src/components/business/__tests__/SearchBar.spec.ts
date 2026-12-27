import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { KeepAlive, nextTick, reactive, ref } from 'vue'
import {
  createMemoryHistory,
  createRouter,
  isNavigationFailure,
  NavigationFailureType,
} from 'vue-router'
import SearchBar from '../SearchBar.vue'

const push = vi.fn()
const route = reactive({ query: {} as Record<string, unknown> })
const getSuggestions = vi.fn()
const searchBarSource = readFileSync(
  resolve(process.cwd(), 'src/components/business/SearchBar.vue'),
  'utf8'
)

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push }),
  useRoute: () => route,
}))

vi.mock('@/api/client', () => ({ apiClient: { get: vi.fn() } }))
vi.mock('@/api/searchService', () => ({
  searchService: {
    getSuggestions: (...args: unknown[]) => getSuggestions(...args),
  },
}))

async function createNavigationFailure(type: NavigationFailureType) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/', '/search', '/other'].map((path) => ({ path, component: { render: () => null } })),
  })
  await router.push('/')
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  router.beforeEach(async (to) => {
    if (to.path !== '/search') return true
    if (type === NavigationFailureType.aborted) return false
    entered.resolve()
    await release.promise
    return true
  })
  const navigation = router.push(type === NavigationFailureType.duplicated ? '/' : '/search')
  if (type === NavigationFailureType.cancelled) {
    await entered.promise
    await router.push('/other')
    release.resolve()
  }
  const failure = await navigation
  if (!isNavigationFailure(failure, type)) throw new Error('Expected a router navigation failure')
  return failure
}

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

  it('shows search history instead of an empty suggestions panel for whitespace input', async () => {
    localStorage.setItem(
      'search_history',
      JSON.stringify([{ term: 'saved query', timestamp: Date.now() }])
    )
    const wrapper = mount(SearchBar, {
      global: {
        plugins: [i18n],
        stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
      },
    })

    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.setValue('   ')

    expect(wrapper.find('.search-dropdown').exists()).toBe(true)
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(['saved query'])
    expect(wrapper.find('.dropdown-empty').exists()).toBe(false)
    expect(getSuggestions).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('shows the empty prompt instead of a blank panel for whitespace input without history', async () => {
    const wrapper = mount(SearchBar, {
      global: {
        plugins: [i18n],
        stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
      },
    })

    await wrapper.get('input').trigger('focus')
    await wrapper.get('input').setValue('   ')

    expect(wrapper.find('.dropdown-empty').text()).toContain('Start typing')
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(0)
    expect(getSuggestions).not.toHaveBeenCalled()

    wrapper.unmount()
  })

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

  function notifyHistoryChange(key: string | null = 'search_history', storageArea = localStorage) {
    window.dispatchEvent(
      new StorageEvent('storage', { key, storageArea, newValue: key && storageArea.getItem(key) })
    )
    return nextTick()
  }

  it.each(['empty', 'failed'])(
    'hides the suggestion popup when the response is %s',
    async (outcome) => {
      if (outcome === 'empty') getSuggestions.mockResolvedValueOnce([])
      else getSuggestions.mockRejectedValueOnce(new Error('Suggestions unavailable'))
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.setValue('absent')
      expect(wrapper.find('.dropdown-loading').exists()).toBe(true)

      await vi.advanceTimersByTimeAsync(300)
      await nextTick()

      expect(wrapper.find('.search-dropdown').exists()).toBe(false)
      expect(input.attributes('aria-expanded')).toBe('false')
      expect(input.attributes('aria-controls')).toBeUndefined()
      for (const key of ['ArrowDown', 'ArrowUp']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        input.element.dispatchEvent(event)
        await nextTick()
        expect(event.defaultPrevented).toBe(false)
        expect(wrapper.find('.search-dropdown').exists()).toBe(false)
      }
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'absent' } })
    }
  )

  it('reopens suggestions when typing after an empty response', async () => {
    getSuggestions.mockResolvedValueOnce([])
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('a')
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()
    expect(wrapper.find('.search-dropdown').exists()).toBe(false)

    await input.setValue('nor')
    expect(wrapper.find('.dropdown-loading').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(2)
    expect(input.attributes('aria-expanded')).toBe('true')
  })

  it.each(['search_history', null])(
    'does not restore history cleared in another tab (%s)',
    async (key) => {
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.trigger('keydown', { key: 'ArrowDown' })
      if (key) localStorage.removeItem(key)
      else localStorage.clear()
      await notifyHistoryChange(key)

      expect(input.attributes('aria-expanded')).toBe('false')
      expect(input.attributes('aria-activedescendant')).toBeUndefined()
      await input.setValue('fresh')
      await input.trigger('keydown', { key: 'Enter' })
      expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([
        { term: 'fresh', timestamp: Date.now() },
      ])
    }
  )

  it.each(['cleared', 'replaced'])(
    'uses history %s in another tab before the storage event arrives',
    async (change) => {
      const wrapper = mountBar()
      const input = wrapper.get('input')
      await input.setValue('fresh')
      const current = { term: 'other tab', timestamp: Date.now() - 1000 }
      if (change === 'cleared') localStorage.removeItem('search_history')
      else localStorage.setItem('search_history', JSON.stringify([current]))

      await input.trigger('keydown', { key: 'Enter' })

      expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'fresh' } })
      expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([
        { term: 'fresh', timestamp: Date.now() },
        ...(change === 'cleared' ? [] : [current]),
      ])
    }
  )

  it.each(['Enter', 'click'])(
    'does not confirm a removed history option via %s before a queued storage event',
    async (action) => {
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.trigger('keydown', { key: 'ArrowDown' })
      const selected = wrapper.get('.dropdown-item.selected')
      localStorage.setItem('search_history', JSON.stringify(['replacement']))

      if (action === 'Enter') await input.trigger('keydown', { key: 'Enter' })
      else await selected.trigger('click')

      expect(push).not.toHaveBeenCalled()
      expect(input.element.value).toBe('')
      expect(input.attributes('aria-activedescendant')).toBeUndefined()
      expect(wrapper.get('.item-text').text()).toBe('replacement')
    }
  )

  it('keeps the first ten usable history entries and lets Enter select the first real term', async () => {
    const timestamp = Date.now() - 3000
    const terms = Array.from({ length: 11 }, (_, index) => ({ term: 'term ' + index, timestamp }))
    localStorage.setItem(
      'search_history',
      JSON.stringify([
        '    ',
        { term: ' ', timestamp },
        { term: 'future', timestamp: Date.now() + 60_000 },
        { term: '  term 0  ', timestamp },
        'term 0',
        ...terms,
      ])
    )
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await nextTick()
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(
      terms.slice(0, 5).map(({ term }) => term)
    )
    expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual(terms.slice(0, 10))
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'term 0' } })
  })

  it('discards invalid local history on a storage update without leaving a selectable blank', async () => {
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.trigger('keydown', { key: 'ArrowDown' })
    localStorage.setItem(
      'search_history',
      JSON.stringify([{ term: ' \t ', timestamp: Date.now() }])
    )
    await notifyHistoryChange()
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    expect(wrapper.find('.dropdown-item').exists()).toBe(false)
  })

  it('refreshes history without confirming a replacement at the previous index', async () => {
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.trigger('keydown', { key: 'ArrowDown' })
    localStorage.setItem('search_history', JSON.stringify(['new entry']))
    await notifyHistoryChange('unrelated')
    await notifyHistoryChange('search_history', sessionStorage)
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(savedTerms[0])

    await notifyHistoryChange()
    expect(wrapper.get('.item-text').text()).toBe('new entry')
    await input.trigger('keydown', { key: 'Enter' })
    expect(push).not.toHaveBeenCalled()
  })

  it('uses current storage for delayed events and stops syncing after unmount', async () => {
    const wrapper = mountBar()
    await wrapper.get('input').trigger('focus')
    const delayedClear = new StorageEvent('storage', {
      key: 'search_history',
      storageArea: localStorage,
    })
    localStorage.setItem('search_history', JSON.stringify(['newer search']))
    window.dispatchEvent(delayedClear)
    await nextTick()
    expect(wrapper.get('.item-text').text()).toBe('newer search')

    wrapper.unmount()
    const legacy = JSON.stringify(['later search'])
    localStorage.setItem('search_history', legacy)
    await notifyHistoryChange()
    expect(localStorage.getItem('search_history')).toBe(legacy)
  })

  it('preserves the selected suggestion when another tab clears history', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowDown' })
    localStorage.removeItem('search_history')
    await notifyHistoryChange()
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(options[0]!.label)
    await input.trigger('keydown', { key: 'Enter' })
    expect(JSON.parse(localStorage.getItem('search_history')!)).toHaveLength(1)
  })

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

  it('keeps the active suggestion visible when wrapping without moving input focus', async () => {
    getSuggestions.mockResolvedValueOnce(
      Array.from({ length: 10 }, (_, i) => ({ type: 'post', label: `Result ${i}` }))
    )
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('nor')
    await vi.advanceTimersByTimeAsync(300)

    const dropdown = wrapper.get<HTMLElement>('.search-dropdown').element
    Object.defineProperty(dropdown, 'clientHeight', { value: 120 })
    const items = wrapper.findAll<HTMLElement>('[role="option"]')
    expect(items).toHaveLength(10)
    items.forEach(({ element }, index) => {
      Object.defineProperties(element, {
        offsetTop: { value: 40 + index * 40 },
        offsetHeight: { value: 40 },
      })
    })

    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(dropdown.scrollTop).toBe(320)
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(dropdown.scrollTop).toBe(40)
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(dropdown.scrollTop).toBe(40)
    expect(document.activeElement).toBe(input.element)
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

  it.each(['click', 'Enter'])(
    'submits the visible fallback label by %s for a mixed response',
    async (action) => {
      const { apiClient } = await import('@/api/client')
      const { searchService } =
        await vi.importActual<typeof import('@/api/searchService')>('@/api/searchService')
      vi.mocked(apiClient.get).mockResolvedValueOnce({
        results: [null, { ...options[0], text: ' ' }, { ...options[1], text: 'Other result' }],
      })
      getSuggestions.mockImplementationOnce(searchService.getSuggestions)
      const wrapper = mountBar()
      const input = await showSuggestions(wrapper)
      expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual([
        options[0]!.label,
        'Other result',
      ])
      if (action === 'click') await wrapper.get('.dropdown-item').trigger('click')
      else {
        await input.trigger('keydown', { key: 'ArrowDown' })
        await input.trigger('keydown', { key: 'Enter' })
      }
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: options[0]!.label },
      })
      expect(JSON.parse(localStorage.getItem('search_history')!)[0].term).toBe(options[0]!.label)
    }
  )

  it('confirms the highlighted suggestion with Enter and saves its actual text', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'Enter' })
    await nextTick()

    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: options[1]!.label },
    })
    expect(JSON.parse(localStorage.getItem('search_history')!)[0].term).toBe(options[1]!.label)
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

  it.each(['new query', 'submitted query'])(
    'preserves a later draft %j when an earlier search navigation finishes',
    async (draft) => {
      const navigation = Promise.withResolvers<void>()
      push.mockReturnValueOnce(navigation.promise)
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.setValue('submitted query')
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: 'submitted query' },
      })

      await input.setValue('new query')
      if (draft !== 'new query') await input.setValue(draft)
      navigation.resolve()
      await flushPromises()

      expect(input.element.value).toBe(draft)
      expect(document.activeElement).toBe(input.element)
      await vi.advanceTimersByTimeAsync(300)
      expect(getSuggestions).toHaveBeenCalledExactlyOnceWith(
        draft,
        expect.objectContaining({ limit: 10 })
      )
    }
  )

  it('preserves an IME draft when an earlier search navigation finishes', async () => {
    const navigation = Promise.withResolvers<void>()
    push.mockReturnValueOnce(navigation.promise)
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('submitted query')
    await input.trigger('keydown', { key: 'Enter' })

    await input.trigger('compositionstart')
    input.element.value = 'submitted queryzhong'
    input.element.dispatchEvent(
      new InputEvent('input', { bubbles: true, isComposing: true, data: 'zhong' })
    )
    navigation.resolve()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(350)

    expect(input.element.value).toBe('submitted queryzhong')
    expect(document.activeElement).toBe(input.element)
    expect(getSuggestions).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: 'submitted query' },
    })

    input.element.value = 'submitted query中'
    await input.trigger('compositionend', { data: '中' })
    await vi.advanceTimersByTimeAsync(300)
    expect(getSuggestions).toHaveBeenCalledExactlyOnceWith(
      'submitted query中',
      expect.objectContaining({ limit: 10 })
    )
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(push).toHaveBeenLastCalledWith({ name: 'search', query: { q: 'submitted query中' } })
    expect(input.element.value).toBe('')
  })

  it('lets only the latest search submission close the unchanged input', async () => {
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    push.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('submitted query')
    await input.trigger('keydown', { key: 'Enter' })
    await wrapper.get('.search-submit-btn').trigger('click')
    expect(push).toHaveBeenCalledTimes(2)

    first.resolve()
    await flushPromises()

    expect(input.element.value).toBe('submitted query')
    expect(document.activeElement).toBe(input.element)

    second.resolve()
    await flushPromises()

    expect(input.element.value).toBe('')
    expect(document.activeElement).not.toBe(input.element)
  })

  it.each([
    { outcome: 'aborted', type: NavigationFailureType.aborted, submit: 'Enter' },
    { outcome: 'cancelled', type: NavigationFailureType.cancelled, submit: 'click' },
  ])('preserves the query for retry after $outcome navigation', async ({ type, submit }) => {
    push.mockResolvedValueOnce(await createNavigationFailure(type))
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('submitted query')
    if (submit === 'Enter') await input.trigger('keydown', { key: 'Enter' })
    else await wrapper.get('.search-submit-btn').trigger('click')
    await flushPromises()

    expect(input.element.value).toBe('submitted query')
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.get<HTMLButtonElement>('.search-submit-btn').element.disabled).toBe(false)

    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(push).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenLastCalledWith({ name: 'search', query: { q: 'submitted query' } })
    expect(input.element.value).toBe('')
  })

  it('still closes the query when the search destination is already current', async () => {
    push.mockResolvedValueOnce(await createNavigationFailure(NavigationFailureType.duplicated))
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('submitted query')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(input.element.value).toBe('')
    expect(document.activeElement).not.toBe(input.element)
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

  it.each([
    new DOMException('Interrupted', 'AbortError'),
    new Error('Upstream aborted the request'),
  ])(
    'does not restore previous suggestions after the current request fails: %s',
    async (failure) => {
      const wrapper = mountBar()
      const input = await showSuggestions(wrapper)
      getSuggestions.mockRejectedValueOnce(failure)
      await input.setValue('southern')
      await vi.advanceTimersByTimeAsync(300)
      expect(getSuggestions).toHaveBeenLastCalledWith('southern', expect.anything())
      expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
      expect(input.attributes('aria-expanded')).toBe('false')
      await input.trigger('keydown', { key: 'ArrowDown' })
      await input.trigger('keydown', { key: 'Enter' })
      expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'southern' } })
    }
  )

  it('does not select stale options while the replacement request is loading', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.setValue('northern')
    await input.trigger('keydown', { key: 'ArrowDown' })

    expect(input.element.value).toBe('northern')
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    expect(wrapper.findAll('.dropdown-item.selected')).toHaveLength(0)
  })

  it.each(['debouncing', 'in flight'])(
    'suspends %s suggestions while cached and resumes only on refocus',
    async (phase) => {
      const visible = ref(true)
      const pending = Promise.withResolvers<typeof options>()
      const inFlight = phase === 'in flight'
      if (inFlight) getSuggestions.mockReturnValueOnce(pending.promise)
      const wrapper = mount(
        {
          components: { KeepAlive, SearchBar },
          setup: () => ({ visible }),
          template: '<KeepAlive><SearchBar v-if="visible" /></KeepAlive>',
        },
        {
          global: {
            plugins: [i18n],
            stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
          },
        }
      )
      teardown.push(() => wrapper.unmount())
      const input = wrapper.get('input')
      await input.trigger('focus')
      await input.setValue('nor')
      await vi.advanceTimersByTimeAsync(inFlight ? 300 : 250)
      await input.trigger('blur')
      visible.value = false
      await nextTick()
      expect(getSuggestions.mock.calls[0]?.[1].signal.aborted).toBe(inFlight ? true : undefined)
      await vi.advanceTimersByTimeAsync(300)

      visible.value = true
      await nextTick()
      const restored = wrapper.get<HTMLInputElement>('input')
      expect(restored.element.value).toBe('nor')
      expect(restored.attributes('aria-expanded')).toBe('false')
      expect(getSuggestions).toHaveBeenCalledTimes(inFlight ? 1 : 0)

      await restored.trigger('focus')
      await vi.advanceTimersByTimeAsync(300)
      pending.resolve([{ id: 'old', type: 'post', label: 'Old response' }])
      await flushPromises()
      expect(getSuggestions).toHaveBeenCalledTimes(inFlight ? 2 : 1)
      expect(wrapper.get('.item-text').text()).toBe(options[0]!.label)
    }
  )

  it.each([50, 200])(
    'resumes a ready suggestion on refocus after blurring for %i ms near the debounce deadline',
    async (blurDuration) => {
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.setValue('nor')
      await vi.advanceTimersByTimeAsync(250)
      input.element.blur()
      await vi.advanceTimersByTimeAsync(blurDuration)
      expect(getSuggestions).not.toHaveBeenCalled()

      input.element.focus()
      await nextTick()
      expect(getSuggestions).toHaveBeenCalledExactlyOnceWith('nor', expect.anything())
      await vi.advanceTimersByTimeAsync(300)
      expect(getSuggestions).toHaveBeenCalledTimes(1)
      expect(wrapper.get('.item-text').text()).toBe(options[0]!.label)
    }
  )

  it('resumes a suggestion skipped while blurred only once on refocus', async () => {
    const pending = Promise.withResolvers<typeof options>()
    getSuggestions.mockReturnValueOnce(pending.promise)
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('nor')
    input.element.blur()
    await vi.advanceTimersByTimeAsync(300)
    expect(getSuggestions).not.toHaveBeenCalled()

    input.element.focus()
    await nextTick()
    expect(getSuggestions).toHaveBeenCalledExactlyOnceWith('nor', expect.anything())
    input.element.blur()
    await vi.advanceTimersByTimeAsync(200)
    input.element.focus()
    await nextTick()
    pending.resolve(options)
    await flushPromises()

    input.element.blur()
    await vi.advanceTimersByTimeAsync(200)
    input.element.focus()
    await vi.advanceTimersByTimeAsync(300)
    expect(getSuggestions).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
    expect(wrapper.get('.item-text').text()).toBe(options[0]!.label)
  })

  it('keeps the remaining debounce on refocus even when the previous text is restored', async () => {
    const wrapper = mountBar()
    const input = await showSuggestions(wrapper)
    await input.setValue('nort')
    await input.setValue('nor')
    input.element.blur()
    await vi.advanceTimersByTimeAsync(200)
    input.element.focus()
    await vi.advanceTimersByTimeAsync(99)
    expect(getSuggestions).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(getSuggestions.mock.calls.map(([keyword]) => keyword)).toEqual(['nor', 'nor'])
    expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
  })

  it('syncs a recent search clicked before the dropdown finishes closing', async () => {
    const pending = Promise.withResolvers<typeof options>()
    getSuggestions.mockReturnValueOnce(pending.promise)
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('draft')
    await vi.advanceTimersByTimeAsync(300)
    input.element.blur()
    route.query = { q: 'recent' }
    await nextTick()
    expect(getSuggestions.mock.calls[0]?.[1].signal?.aborted).toBe(true)
    pending.resolve(options)
    await vi.advanceTimersByTimeAsync(200)
    expect(input.element.value).toBe('recent')
    input.element.focus()
    await nextTick()
    expect(wrapper.find('.dropdown-item').exists()).toBe(false)
    expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
  })

  it('protects the new draft when the input has regained focus before navigation', async () => {
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    input.element.blur()
    input.element.focus()
    await input.setValue('new draft')
    route.query = { q: 'previous' }
    await vi.advanceTimersByTimeAsync(300)
    expect(input.element.value).toBe('new draft')
    expect(getSuggestions).toHaveBeenCalledExactlyOnceWith('new draft', expect.any(Object))
  })

  it.each(['skipped', 'in flight', 'completed'])(
    'discards %s suggestions when navigation replaces the blurred query',
    async (state) => {
      const pending = Promise.withResolvers<typeof options>()
      if (state === 'in flight') getSuggestions.mockReturnValueOnce(pending.promise)
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.setValue('nor')
      if (state !== 'skipped') await vi.advanceTimersByTimeAsync(300)
      input.element.blur()
      await vi.advanceTimersByTimeAsync(300)

      route.query = { q: 'another search' }
      await nextTick()
      input.element.focus()
      pending.resolve(options)
      await vi.advanceTimersByTimeAsync(300)

      expect(input.element.value).toBe('another search')
      expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
      expect(wrapper.find('.dropdown-item').exists()).toBe(false)
      expect(getSuggestions).toHaveBeenCalledTimes(state === 'skipped' ? 0 : 1)
    }
  )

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

  it.each(['debouncing', 'in flight', 'completed'])(
    'suspends %s suggestions until IME composition commits the new text',
    async (phase) => {
      const previous = Promise.withResolvers<typeof options>()
      if (phase === 'in flight') getSuggestions.mockReturnValueOnce(previous.promise)
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      input.element.focus()
      await input.setValue('nor')
      await vi.advanceTimersByTimeAsync(phase === 'debouncing' ? 100 : 300)
      const previousSignal = getSuggestions.mock.calls[0]?.[1].signal as AbortSignal | undefined

      await input.trigger('compositionstart')
      input.element.value = 'norzhong'
      input.element.dispatchEvent(
        new InputEvent('input', { bubbles: true, isComposing: true, data: 'zhong' })
      )
      await vi.advanceTimersByTimeAsync(350)
      const previousCalls = phase === 'debouncing' ? [] : ['nor']
      expect(getSuggestions.mock.calls.map(([keyword]) => keyword)).toEqual(previousCalls)
      expect(previousSignal?.aborted).toBe(
        phase === 'debouncing' ? undefined : phase === 'in flight'
      )
      previous.resolve([{ id: 'obsolete', type: 'post', label: 'Obsolete result' }])
      await flushPromises()
      expect(input.element.value).toBe('norzhong')
      expect(wrapper.find('.dropdown-loading').exists()).toBe(false)
      expect(wrapper.find('.dropdown-item').exists()).toBe(false)

      input.element.value = 'nor中'
      await input.trigger('compositionend', { data: '中' })
      await vi.advanceTimersByTimeAsync(299)
      expect(getSuggestions.mock.calls.map(([keyword]) => keyword)).toEqual(previousCalls)
      await vi.advanceTimersByTimeAsync(1)
      expect(getSuggestions.mock.calls.map(([keyword]) => keyword)).toEqual([
        ...previousCalls,
        'nor中',
      ])
      expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(
        options.map((item) => item.label)
      )
    }
  )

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

  async function focusClearHistory() {
    const wrapper = mountBar()
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.trigger('keydown', { key: 'ArrowDown' })
    const clear = wrapper.get<HTMLButtonElement>('.clear-history-btn')
    clear.element.focus()
    await vi.advanceTimersByTimeAsync(1000)
    expect(document.activeElement).toBe(clear.element)
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    return { wrapper, input, clear }
  }

  it('returns focus when another tab removes the focused clear button', async () => {
    const { input } = await focusClearHistory()
    localStorage.removeItem('search_history')
    await notifyHistoryChange()
    expect(document.activeElement).toBe(input.element)
    expect(input.attributes('aria-expanded')).toBe('false')
  })

  it('returns focus to the input after clearing history and accepts new searches', async () => {
    const { wrapper, input, clear } = await focusClearHistory()
    await clear.trigger('click')
    await vi.advanceTimersByTimeAsync(300)
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(localStorage.getItem('search_history')).toBeNull()
    expect(document.activeElement).toBe(input.element)
    await input.setValue('nor')
    await vi.advanceTimersByTimeAsync(300)
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(2)
  })

  it('dismisses the clear button on Escape without deleting or selecting history', async () => {
    const { wrapper, input, clear } = await focusClearHistory()
    await clear.trigger('keydown', { key: 'Escape' })
    await vi.advanceTimersByTimeAsync(300)
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(localStorage.getItem('search_history')).not.toBeNull()
    expect(document.activeElement).toBe(input.element)
    expect(push).not.toHaveBeenCalled()
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.get('.dropdown-item.selected .item-text').text()).toBe(savedTerms[0])
  })

  it('closes history without stealing focus when leaving the clear button', async () => {
    const { input, clear } = await focusClearHistory()
    clear.element.blur()
    await vi.advanceTimersByTimeAsync(300)
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(localStorage.getItem('search_history')).not.toBeNull()
    expect(document.activeElement).not.toBe(input.element)
    expect(push).not.toHaveBeenCalled()
  })

  it.each(['history', 'suggestion'])(
    'keeps the input focused until a held %s option is clicked',
    async (kind) => {
      const wrapper = mountBar()
      const input = wrapper.get<HTMLInputElement>('input')
      if (kind === 'suggestion') await showSuggestions(wrapper)
      else {
        input.element.focus()
        await nextTick()
      }

      const option = wrapper.get<HTMLButtonElement>('.dropdown-item')
      const press = new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true })
      // jsdom does not transfer focus on an uncancelled mousedown.
      if (option.element.dispatchEvent(press)) option.element.focus()
      await vi.advanceTimersByTimeAsync(1000)
      expect(document.activeElement).toBe(input.element)
      expect(wrapper.get('.dropdown-item').element).toBe(option.element)
      expect(push).not.toHaveBeenCalled()
      await option.trigger('mouseup')
      await option.trigger('click')
      expect(push).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: kind === 'suggestion' ? options[0]!.label : savedTerms[0] },
      })
    }
  )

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

describe('SearchBar with unavailable history storage', () => {
  const teardown: Array<() => void> = []

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    push.mockReset()
    getSuggestions.mockReset().mockResolvedValue([])
    route.query = {}
    localStorage.clear()
  })

  afterEach(() => {
    teardown.splice(0).forEach((unmount) => unmount())
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function mountBar() {
    const wrapper = mount(SearchBar, {
      global: {
        plugins: [i18n],
        stubs: { AnimatedIcon: { template: '<span aria-hidden="true" />' } },
      },
    })
    teardown.push(() => wrapper.unmount())
    return wrapper
  }

  it('initializes from the route and permits searching when the storage getter is denied', async () => {
    route.query = { q: 'initial query' }
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })

    const wrapper = mountBar()
    await nextTick()
    const input = wrapper.get<HTMLInputElement>('input')
    expect(input.element.value).toBe('initial query')
    await input.setValue('new query')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'new query' } })
    expect(input.element.value).toBe('')

    await input.setValue('another query')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await input.trigger('focus')
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual([
      'another query',
      'new query',
    ])
  })

  it('does not overwrite another tab when storage cannot be read before submitting', async () => {
    localStorage.setItem('search_history', JSON.stringify(['old entry']))
    const wrapper = mountBar()
    const input = wrapper.get('input')
    await input.setValue('fresh')
    localStorage.removeItem('search_history')
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    read.mockRestore()

    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'fresh' } })
    expect(localStorage.getItem('search_history')).toBeNull()
  })

  it('retains migrated history in memory when writing the legacy format fails', async () => {
    localStorage.setItem('search_history', JSON.stringify(['saved query']))
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exhausted', 'QuotaExceededError')
    })

    const wrapper = mountBar()
    await wrapper.get('input').trigger('focus')

    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(['saved query'])
    await wrapper.get('.dropdown-item').trigger('click')
    await flushPromises()
    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'saved query' } })
  })

  it('updates the visible history and permits clearing it when persistence fails', async () => {
    localStorage.setItem(
      'search_history',
      JSON.stringify([{ term: 'previous query', timestamp: Date.now() }])
    )
    const wrapper = mountBar()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exhausted', 'QuotaExceededError')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    const input = wrapper.get('input')
    await input.setValue('new query')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await input.trigger('focus')

    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'search', query: { q: 'new query' } })
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual([
      'new query',
      'previous query',
    ])
    await input.setValue('another query')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await input.trigger('focus')
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual([
      'another query',
      'new query',
      'previous query',
    ])

    await wrapper.get('.clear-history-btn').trigger('click')
    expect(wrapper.find('.dropdown-item').exists()).toBe(false)

    await input.setValue('after clearing')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await input.trigger('focus')
    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(['after clearing'])
  })

  it('discards invalid history even when removing the stored value fails', async () => {
    localStorage.setItem('search_history', '{incomplete')
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })

    const wrapper = mountBar()
    await wrapper.get('input').trigger('focus')
    expect(wrapper.find('.dropdown-item').exists()).toBe(false)
  })

  it('loads usable legacy and current history while removing expired or invalid records', async () => {
    const timestamp = Date.now() - 60_000
    localStorage.setItem(
      'search_history',
      JSON.stringify([
        'legacy query',
        { term: 'recent query', timestamp },
        { term: 'expired query', timestamp: Date.now() - 31 * 24 * 60 * 60 * 1000 },
        null,
        { term: 123, timestamp },
        { term: 'missing timestamp' },
      ])
    )
    const wrapper = mountBar()
    await wrapper.get('input').trigger('focus')

    expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual([
      'legacy query',
      'recent query',
    ])
    expect(JSON.parse(localStorage.getItem('search_history')!)).toEqual([
      { term: 'legacy query', timestamp: Date.now() },
      { term: 'recent query', timestamp },
    ])
  })
})
