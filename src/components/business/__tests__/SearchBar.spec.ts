import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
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
      toast: {
        actionFailed: 'The action could not be completed. Please try again.',
      },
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
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function mountBar(errorHandler?: (error: unknown) => void) {
    const wrapper = mount(SearchBar, {
      attachTo: document.body,
      global: {
        ...(errorHandler ? { config: { errorHandler } } : {}),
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

  it('keeps search usable when the browser denies local history access', async () => {
    const onError = vi.fn()
    route.query = { q: 'northern lights' }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage is unavailable', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage is unavailable', 'SecurityError')
    })
    const wrapper = mountBar(onError)
    await nextTick()
    const input = wrapper.get<HTMLInputElement>('input')
    expect(input.element.value).toBe('northern lights')
    input.element.focus()
    await input.trigger('keydown', { key: 'Enter' })
    await nextTick()

    expect(onError).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: 'northern lights' },
    })
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(0)
  })

  it.each(['legacy', 'expired'] as const)(
    'preserves readable %s history when its normalized copy cannot be saved',
    async (format) => {
      const onError = vi.fn()
      const saved = JSON.stringify(
        format === 'legacy'
          ? ['kept query']
          : [
              { term: 'kept query', timestamp: Date.now() },
              { term: 'expired query', timestamp: Date.now() - 31 * 24 * 60 * 60 * 1000 },
            ]
      )
      localStorage.setItem('search_history', saved)
      const remove = vi.spyOn(Storage.prototype, 'removeItem')
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError')
      })
      const wrapper = mountBar(onError)
      wrapper.get<HTMLInputElement>('input').element.focus()
      await nextTick()

      expect(wrapper.findAll('.item-text').map((item) => item.text())).toEqual(['kept query'])
      expect(localStorage.getItem('search_history')).toBe(saved)
      expect(remove).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    }
  )

  it('keeps history visible with a retryable error when removing its saved copy fails', async () => {
    const onError = vi.fn()
    const wrapper = mountBar(onError)
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await nextTick()
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(5)
    await input.trigger('keydown', { key: 'ArrowDown' })

    vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {
      throw new DOMException('Storage is unavailable', 'SecurityError')
    })
    await wrapper.get('.clear-history-btn').trigger('click')
    await nextTick()

    expect(onError).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('Please try again')
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(5)
    expect(JSON.parse(localStorage.getItem('search_history')!)).toHaveLength(8)

    await wrapper.get('.clear-history-btn').trigger('click')
    await nextTick()

    expect(localStorage.getItem('search_history')).toBeNull()
    expect(wrapper.findAll('.dropdown-item')).toHaveLength(0)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
  })

  it('still submits the query when the history store has no space left', async () => {
    const onError = vi.fn()
    const wrapper = mountBar(onError)
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.focus()
    await input.setValue('northern lights')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError')
    })

    await input.trigger('keydown', { key: 'Enter' })
    await nextTick()

    expect(onError).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: 'northern lights' },
    })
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
      query: { q: options[0]!.label },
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
